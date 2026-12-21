import { cliState, accountName } from "@/lib/accounts/connect";
import { readAccounts } from "@/lib/accounts/secrets";
import { CLI_NAMES, GIT_ALLOW_RULES, cliAgentsEnabled, startCli, validAllowRule, validSession, type CliAgent, type CliEvent, type CliRun } from "@/lib/agent/cli";
import type { Approval, ChatDoc, ChatMessage, Step } from "@/lib/types";
import { listProjects, projectRoot, readChat, writeChat } from "@/lib/vault";
import { prepareMcp, type McpSetup } from "@/lib/connectors/mcp";
import { isChatBusy } from "@/lib/agent/lock";
import fs from "fs";
import { agentWorkdir, gitWritableRoots } from "@/lib/agent/worktree";
import { copyIntoProject, toRefs, type LoadedImage } from "@/lib/attachments";

/** Thrown for a problem the person can fix, such as a missing sign-in or folder. */
export class CliAgentError extends Error {
  code: "not_signed_in" | "not_available" | "no_folder" | "busy";

  constructor(message: string, code: "not_signed_in" | "not_available" | "no_folder" | "busy") {
    super(message);
    this.code = code;
  }
}

// Next may load this file once per route; the runs have to be shared between them.
const shared = globalThis as { __agenticRoomRuns?: Map<string, CliRun> };
const running = (shared.__agenticRoomRuns ??= new Map<string, CliRun>());

export function isRunning(chatId: string): boolean {
  return running.has(chatId);
}

/** Stops the agent working in a window. Whatever it wrote so far stays in the window. */
export function stopCliAgent(chatId: string): boolean {
  const run = running.get(chatId);
  if (!run) return false;
  run.stop();
  return true;
}

/**
 * A window left "working" by an app that closed mid-run has nothing running behind it.
 * Settle it so the window does not wait forever.
 */
export function settleOrphans(chats: ChatDoc[]): void {
  for (const chat of chats) {
    if (chat.status !== "working" || running.has(chat.id) || isChatBusy(chat.id)) continue;
    const messages = chat.messages.map((message) =>
      message.live
        ? {
            ...message,
            live: false,
            text: message.text || "AgenticRoom closed before this finished.",
            steps: [...message.steps, { label: "Stopped", detail: "AgenticRoom closed during the run" }],
          }
        : message,
    );
    writeChat({ ...chat, status: "idle", messages });
  }
}

/** `shown` is what the window displays as the person's message when the agent is sent more than they typed. */
export async function runCliAgent(input: { chatId: string; prompt: string; shown?: string; projectId?: string | null; images?: LoadedImage[]; worktree?: boolean; codexNetwork?: boolean; allow?: string[] }): Promise<void> {
  const chat = readChat(input.chatId);
  const agent = chat.agent as CliAgent;
  const name = CLI_NAMES[agent];
  if (running.has(chat.id)) throw new CliAgentError(`${name} is still working in this window.`, "busy");
  if (!cliAgentsEnabled()) {
    throw new CliAgentError(`${name} runs only in the AgenticRoom desktop app. Switch this window to another account.`, "not_available");
  }
  const state = await cliState(agent);
  const file = readAccounts();
  const allowed = agent === "claude" ? file.claudeReady : file.codexReady;
  if (!state.installed) {
    throw new CliAgentError(`${name} is not installed on this computer. Install it, sign in, then try again.`, "not_signed_in");
  }
  if (!state.signedIn || !allowed) {
    throw new CliAgentError(`${accountName(agent)} is not signed in. Sign in from this window, or switch it to the local worker.`, "not_signed_in");
  }
  const projects = listProjects();
  const wanted = input.projectId === undefined ? chat.projectId : input.projectId;
  const project = projects.find((item) => item.id === wanted) || null;
  const projectFolder = project ? projectRoot(project) : null;
  if (!project || !projectFolder || !fs.existsSync(projectFolder)) {
    throw new CliAgentError(`${name} works inside a project folder. Add a project, or choose a folder, then try again.`, "no_folder");
  }
  // With worktrees on, this window works on its own branch in its own folder, so agents do not collide.
  const workdir = input.worktree ? agentWorkdir(projectFolder, chat.id, chat.title) : null;
  const folder = workdir?.dir ?? projectFolder;

  // Pictures go where the agent can open them: copied into the project, named in the prompt, and for Codex also attached.
  const images = input.images || [];
  let imagePaths: string[] = [];
  let prompt = input.prompt;
  if (images.length) {
    try {
      imagePaths = copyIntoProject(toRefs(images), folder);
    } catch (error) {
      throw new CliAgentError(error instanceof Error ? error.message : "Could not save the picture into the project.", "no_folder");
    }
    prompt = `${prompt}\n\nThe person attached ${imagePaths.length === 1 ? "a picture" : `${imagePaths.length} pictures`}. Open and look at ${imagePaths.length === 1 ? "it" : "them"} before you answer:\n${imagePaths.map((file) => `- ${file}`).join("\n")}`;
  }

  // A session only continues in the folder it started in, so moving to or from a worktree starts a fresh one.
  const resume = chat.session && chat.session.agent === agent && validSession(chat.session.id) && (chat.workdir ?? projectFolder) === folder ? chat.session.id : undefined;
  const now = () => new Date().toISOString();
  const answer: ChatMessage = {
    id: `assistant-${Math.random().toString(36).slice(2, 10)}`,
    role: "assistant",
    text: "",
    at: now(),
    steps: workdir?.branch ? [{ label: "Worktree", detail: `${workdir.branch} in ${folder}` }] : workdir?.note ? [{ label: "No worktree", detail: workdir.note }] : [],
    by: name,
    live: true,
  };
  writeChat({
    ...chat,
    workdir: folder,
    status: "working",
    messages: [
      ...chat.messages,
      { id: `user-${Math.random().toString(36).slice(2, 10)}`, role: "user", text: input.shown || input.prompt, at: now(), steps: [], ...(images.length ? { images: toRefs(images) } : {}) },
      answer,
    ],
  });

  const paragraphs: string[] = [];
  const steps: Step[] = [...answer.steps];
  const approvals: Approval[] = [];
  const keyed = new Map<string, number>();
  let session: string | undefined;
  let finalText = "";
  let failure: string | null = null;
  let dirty = true;

  const flush = (live: boolean, extra?: Partial<ChatMessage>) => {
    const current = readChat(chat.id);
    const messages = current.messages.map((message) =>
      message.id === answer.id ? { ...message, text: paragraphs.join("\n\n"), steps: [...steps], live, ...(approvals.length ? { approvals: [...approvals] } : {}), ...extra } : message,
    );
    writeChat({
      ...current,
      status: live ? "working" : "idle",
      messages,
      ...(session ? { session: { agent, id: session } } : {}),
    });
    dirty = false;
  };

  const onEvent = (event: CliEvent) => {
    dirty = true;
    if (event.kind === "text") paragraphs.push(event.text);
    else if (event.kind === "final") finalText = event.text;
    else if (event.kind === "session") session = event.id;
    else if (event.kind === "denied") {
      if (!approvals.some((item) => item.rule === event.rule)) approvals.push({ id: `ap-${Math.random().toString(36).slice(2, 8)}`, label: event.label, detail: event.detail, rule: event.rule, status: "pending" });
    }
    else if (event.kind === "fail") failure = event.message;
    else if (event.kind === "step") {
      const step = { label: event.label, detail: event.detail };
      const at = event.key ? keyed.get(event.key) : undefined;
      if (at !== undefined) steps[at] = step;
      else {
        steps.push(step);
        if (event.key) keyed.set(event.key, steps.length - 1);
      }
    }
  };

  // Rules the person approved in the room: exact tool calls this run may make. Claude Code only.
  // A project the person turned "Allow git and gh" on for also lets Claude Code run any git and gh command there.
  const ruleList = [...(project.allowGit ? GIT_ALLOW_RULES : []), ...(input.allow || [])];
  const allowArgs = agent === "claude" ? [...new Set(ruleList)].filter(validAllowRule).flatMap((rule) => ["--allowedTools", rule]) : [];
  let mcp: McpSetup | null = null;
  try {
    mcp = prepareMcp(agent);
  } catch {
    // Connectors are optional: a broken connectors file must not stop the agent.
  }
  if (mcp?.names.length) steps.push({ label: "Connectors", detail: mcp.names.join(", ") });
  for (const item of mcp?.skipped || []) steps.push({ label: `${item.name} skipped`, detail: item.reason });

  let run: CliRun;
  try {
    run = startCli(agent, { cwd: folder, prompt, images: imagePaths, resume, extraArgs: [...(mcp?.args || []), ...allowArgs], extraEnv: mcp?.env, sandbox: agent === "codex" ? { writableRoots: gitWritableRoots(folder), network: input.codexNetwork !== false } : undefined }, onEvent);
  } catch (error) {
    mcp?.cleanup();
    paragraphs.push(error instanceof Error ? error.message : `${name} could not start.`);
    steps.push({ label: `${name} did not start`, detail: "" });
    flush(false);
    return;
  }
  running.set(chat.id, run);
  const ticker = setInterval(() => {
    try {
      if (dirty) flush(true);
    } catch {
      // The window was removed mid-run; the final write below reports it.
    }
  }, 300);

  try {
    const result = await run.done;
    clearInterval(ticker);
    if (!paragraphs.length && finalText) paragraphs.push(finalText);
    if (result.stopped) {
      steps.push({ label: "Stopped", detail: "You stopped this run" });
      if (!paragraphs.length) paragraphs.push("Stopped before it answered.");
    } else if (result.idle) {
      steps.push({ label: "Stopped", detail: "No activity for 10 minutes" });
      if (!paragraphs.length) paragraphs.push(`${name} stopped answering, so AgenticRoom ended the run.`);
    } else if (failure || (result.code !== 0 && !paragraphs.length)) {
      const reason = failure || result.stderr.trim().split("\n").filter((line) => !/^\d{4}-\d\d-\d\dT/.test(line)).slice(-3).join(" ").slice(0, 300) || `${name} exited with an error.`;
      steps.push({ label: `${name} stopped`, detail: reason });
      if (!paragraphs.length) paragraphs.push(`${name} stopped: ${reason}`);
    } else if (!paragraphs.length) {
      paragraphs.push(`${name} finished without a reply.`);
    }
    if (!failure) {
      for (let i = steps.length - 1; i >= 0; i--) if (steps[i].label === "Codex notice") steps.splice(i, 1);
    }
    flush(false);
  } catch (error) {
    clearInterval(ticker);
    paragraphs.push(error instanceof Error ? error.message : `${name} stopped.`);
    try {
      flush(false);
    } catch {
      // Nothing left to write to.
    }
  } finally {
    mcp?.cleanup();
    running.delete(chat.id);
  }
}
