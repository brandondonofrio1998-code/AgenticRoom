import fs from "fs";
import path from "path";
import { accountName, isConnected, replyWithAccount } from "@/lib/accounts/connect";
import { toRefs, type LoadedImage } from "@/lib/attachments";
import { isCliAgent } from "@/lib/agent/cli";
import { runCliAgent } from "@/lib/agent/cli-run";
import { boundedHistory, type HistoryTurn } from "@/lib/agent/history";
import { ChatBusyError, withChatLock } from "@/lib/agent/lock";
import { planTurn } from "@/lib/agent/plan";
import { allowedModelUrl } from "@/lib/providers";
import { inside } from "@/lib/paths";
import { cliStatus, runAllowed, runProcess } from "@/lib/terminal";
import type { CanvasDoc, CanvasNode, ChatDoc, Settings } from "@/lib/types";
import {
  listProjects,
  placeNode,
  projectRoot,
  readChat,
  uniqueRelative,
  writeChat,
  writeText,
} from "@/lib/vault";

/** Thrown when a window's account is not signed in, so nothing runs in its place. */
export class NotSignedInError extends Error {}
export { ChatBusyError };

const sharedRuns = globalThis as { __agenticRoomStoppers?: Map<string, AbortController> };
const stoppers = (sharedRuns.__agenticRoomStoppers ??= new Map<string, AbortController>());

/** Stops a model server's answer that is still being written in a window. Returns whether one was running. */
export function stopApiAgent(chatId: string): boolean {
  const controller = stoppers.get(chatId);
  if (!controller) return false;
  controller.abort(new Error("stopped"));
  return true;
}

export async function runAgent(input: {
  chatId: string;
  canvasId: string;
  prompt: string;
  /** What to show as the message when the prompt carries extra instructions the person did not type. */
  shown?: string;
  /** Work in this project for this turn only, without changing the window's own project. */
  projectId?: string | null;
  /** Pictures the person attached to this message. */
  images?: LoadedImage[];
  /** Permission rules the person approved for this turn (Claude Code only). */
  allow?: string[];
  settings: Settings;
}): Promise<{ chat: ChatDoc; canvasId: string; changed: string[] }> {
  const chat = readChat(input.chatId);
  // One answer at a time per window, claimed before anything is awaited, so two sends cannot both start.
  return withChatLock(chat.id, async () => {
    if (isCliAgent(chat.agent)) {
      // Claude Code and Codex do the work themselves, in the project folder, and stream into the window.
      await runCliAgent({ chatId: chat.id, prompt: input.prompt, shown: input.shown, projectId: input.projectId, images: input.images, worktree: input.settings.worktrees, codexNetwork: input.settings.codexNetwork, allow: input.allow });
      return { chat: readChat(chat.id), canvasId: input.canvasId, changed: [] };
    }
    return runApiAgent(input);
  });
}

async function runApiAgent(input: Parameters<typeof runAgent>[0]): Promise<{ chat: ChatDoc; canvasId: string; changed: string[] }> {
  const chat = readChat(input.chatId);
  const history = boundedHistory(chat.messages);
  const images = input.images || [];
  if (images.length && !chat.agent) {
    throw new Error("The local worker cannot look at pictures. Choose an account for this window first.");
  }
  if (chat.agent && !isConnected(chat.agent)) {
    throw new NotSignedInError(
      `${accountName(chat.agent)} is not signed in. Sign in from this window, or switch it to the local worker.`,
    );
  }
  const projects = listProjects();
  const wanted = input.projectId === undefined ? chat.projectId : input.projectId;
  // No project means no project: never fall back to another one, whose files would reach the model or be written to.
  const project = wanted ? projects.find((item) => item.id === wanted) || null : null;
  if (wanted && !project) throw new Error("This window's project was removed. Pick a project for it, or clear its project, then try again.");
  const folder = project ? projectRoot(project) : null;
  const htmlRelativePath = folder ? "site/index.html" : null;
  let html: string | null = null;
  if (folder && htmlRelativePath) {
    try {
      html = fs.readFileSync(inside(folder, htmlRelativePath), "utf8");
    } catch {
      html = null;
    }
  }

  if (chat.agent) {
    // A signed-in agent is the agent: it answers for itself. The local worker stays out of its way,
    // so it never edits the page, opens windows or runs commands on that agent's behalf.
    const name = accountName(chat.agent);
    const steps: { label: string; detail: string }[] = [];
    const asked = project ? `${projectSnapshot(project, folder)}\n\n${input.prompt}` : input.prompt;
    let spoken: { connected: boolean; text: string | null };
    let failure = "";
    // A model server answers as it writes, so its words appear in the window while they are made.
    const streaming = chat.agent.startsWith("local:");
    let stream: ReturnType<typeof beginLiveAnswer> | null = null;
    const stopper = new AbortController();
    try {
      if (streaming) {
        stream = beginLiveAnswer(chat, name, input.shown || input.prompt, images);
        stoppers.set(chat.id, stopper);
      }
      spoken = await replyWithAccount(chat.agent, asked, "", history, images, stream?.onText, stopper.signal);
    } catch (error) {
      // A dropped connection or a refused picture must not lose what the person wrote: keep the
      // message (and its pictures) in the chat and say why there was no answer.
      const raw = error instanceof Error ? error.message : "";
      if (/cannot look at pictures/i.test(raw) && !stream) throw error;
      failure = /fetch failed|timed out|timeout|aborted|ENOTFOUND|ECONN|EAI_AGAIN/i.test(raw) || !raw
        ? `Could not reach ${name}. Check your internet connection and try again.`
        : raw;
      spoken = { connected: true, text: null };
    } finally {
      stoppers.delete(chat.id);
    }
    if (!spoken.connected) {
      stream?.finish(`${name} is not available any more.`, []);
      throw new NotSignedInError(`${name} is not signed in. Sign in from this window, or switch it to the local worker.`);
    }
    steps.push(spoken.text ? { label: `Asked ${name}`, detail: "Signed-in account" } : { label: `${name} did not answer`, detail: failure || "Nothing was changed" });
    const finalText = spoken.text || failure || `${name} did not answer. Try again, or check the account in the list.`;
    if (stream) {
      const done = stream.finish(finalText, steps);
      return { chat: done, canvasId: input.canvasId, changed: [] };
    }
    const stamp = () => new Date().toISOString();
    const latest = readChat(chat.id);
    const done: ChatDoc = {
      ...latest,
      status: "idle",
      messages: [
        ...latest.messages,
        { id: nodeId("user"), role: "user", text: input.shown || input.prompt, at: stamp(), steps: [], ...(images.length ? { images: toRefs(images) } : {}) },
        {
          id: nodeId("assistant"),
          role: "assistant",
          text: finalText,
          at: stamp(),
          steps,
          by: name,
        },
      ],
    };
    writeChat(done);
    return { chat: done, canvasId: input.canvasId, changed: [] };
  }

  const plan = planTurn({
    prompt: input.prompt,
    projectName: project?.name || "the vault",
    html,
    htmlRelativePath,
  });

  const changed: string[] = [];
  for (const write of plan.writes) {
    if (!folder) break;
    const target = inside(folder, write.relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, write.contents);
    changed.push(write.relativePath);
  }

  if (plan.note) {
    const file = uniqueRelative(plan.note.file);
    writeText(file, plan.note.markdown);
    changed.push(file);
    placeFresh(input.canvasId, {
      id: nodeId("note"),
      kind: "note",
      title: plan.note.title,
      x: 0,
      y: 0,
      w: 340,
      h: 240,
      z: 1,
      notePath: file,
    });
  }

  if (plan.card) {
    const file = uniqueRelative(plan.card.file);
    writeText(file, plan.card.html);
    changed.push(file);
    placeFresh(input.canvasId, {
      id: nodeId("card"),
      kind: "card",
      title: plan.card.title,
      x: 0,
      y: 0,
      w: 340,
      h: 280,
      z: 1,
      cardPath: file,
    });
  }

  let reply = plan.reply;
  const steps = [...plan.steps];
  if (plan.terminal && folder) {
    const result = await runAllowed(plan.terminal, folder);
    reply = result.output;
    steps.push({ label: result.ok ? "Finished" : "Could not finish", detail: plan.terminal });
  }

  reply = await maybeAskProvider(chat, input.settings, input.prompt, reply, steps, folder, Boolean(plan.idle), history);

  const latest = readChat(input.chatId);
  const next: ChatDoc = {
    ...latest,
    status: "idle",
    messages: [
      ...latest.messages,
      {
        id: nodeId("user"),
        role: "user",
        text: input.shown || input.prompt,
        at: new Date().toISOString(),
        steps: [],
      },
      {
        id: nodeId("assistant"),
        role: "assistant",
        text: reply,
        at: new Date().toISOString(),
        steps,
        by: answeredBy(chat, steps),
      },
    ],
  };
  writeChat(next);
  return { chat: next, canvasId: input.canvasId, changed };
}

/**
 * Accounts like ChatGPT cannot open files. Give them the project's file list and its main page,
 * so they work from the real project instead of asking the person to paste it.
 */
export function projectSnapshot(project: { name: string }, folder: string | null): string {
  if (!folder) return `Project: ${project.name} (no folder yet).`;
  const names: string[] = [];
  const skip = new Set(["node_modules", ".git", ".next", "dist", "build", "out"]);
  const walk = (dir: string, depth: number) => {
    if (names.length >= 80 || depth > 3) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (names.length >= 80) return;
      if (entry.name.startsWith(".") || skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else names.push(path.relative(folder, full).replace(/\\/g, "/"));
    }
  };
  walk(folder, 0);
  let main = "";
  for (const candidate of ["site/index.html", "index.html", "README.md"]) {
    try {
      main = fs.readFileSync(inside(folder, candidate), "utf8").slice(0, 6000);
      if (main) {
        main = `\n\nContents of ${candidate}:\n${main}`;
        break;
      }
    } catch {
      // Try the next candidate.
    }
  }
  const list = names.length ? names.join("\n") : "(no files yet)";
  return `Project: ${project.name}. Files in its folder:\n${list}${main}`;
}

function placeFresh(canvasId: string, node: CanvasNode): CanvasDoc {
  return placeNode(canvasId, node);
}

async function maybeAskProvider(
  chat: ChatDoc,
  settings: Settings,
  prompt: string,
  localReply: string,
  steps: { label: string; detail: string }[],
  projectFolder: string | null,
  idle: boolean,
  history: HistoryTurn[],
): Promise<string> {
  if (chat.agent && chat.agent !== "cursor") {
    const name = accountName(chat.agent);
    const context = idle ? "" : localReply;
    try {
      const spoken = await replyWithAccount(chat.agent, prompt, context, history);
      if (!spoken.connected) {
        throw new NotSignedInError(`${name} is not signed in. Sign in from this window, or switch it to the local worker.`);
      }
      if (!spoken.text) {
        steps.push({ label: `${name} did not answer`, detail: idle ? "Nothing was changed" : "Kept the local worker's edit" });
        return idle ? `${name} did not answer. Try again, or check the account in the list.` : localReply;
      }
      steps.push({ label: `Asked ${name}`, detail: "Signed-in account" });
      return idle ? spoken.text : `${localReply}\n\n${spoken.text}`;
    } catch (error) {
      if (error instanceof NotSignedInError) throw error;
      const reason = error instanceof Error ? error.message : "No answer came back.";
      steps.push({ label: `${name} did not answer`, detail: reason });
      return idle ? `${name} did not answer: ${reason}` : localReply;
    }
  }

  if (settings.provider === "local") return localReply;

  if (settings.provider === "compatible") {
    const prose = await compatibleReply(settings, prompt, localReply, history);
    steps.push({
      label: prose ? "Asked the connected model" : "Connected model did not answer",
      detail: settings.compatibleModel || settings.compatibleBaseUrl || "OpenAI-compatible",
    });
    return prose ? `${localReply}\n\n${prose}` : localReply;
  }

  const binary = settings.provider === "claude" ? "claude" : "codex";
  const available = process.env.HOST_ALLOW_CLI === "1" && cliStatus()[binary];
  if (!available || !projectFolder) {
    steps.push({ label: `${binary} is not installed here`, detail: "Kept the local worker's edit" });
    return localReply;
  }
  const args = binary === "claude" ? ["-p", prompt] : ["exec", prompt];
  const result = await runProcess(binary, args, projectFolder, 60000);
  steps.push({ label: `Ran ${binary}`, detail: result.ok ? "Returned text" : "Exited with an error" });
  return result.ok ? `${localReply}\n\n${result.output}` : `${localReply}\n\n${binary} said: ${result.output}`;
}

async function compatibleReply(
  settings: Settings,
  prompt: string,
  localReply: string,
  history: HistoryTurn[],
): Promise<string | null> {
  if (!settings.compatibleBaseUrl || !allowedModelUrl(settings.compatibleBaseUrl)) return null;
  let url: URL;
  try {
    url = new URL(settings.compatibleBaseUrl.replace(/\/$/, "") + "/chat/completions");
  } catch {
    return null;
  }
  try {
    const response = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(20000),
      headers: {
        "content-type": "application/json",
        ...(settings.compatibleKey ? { authorization: `Bearer ${settings.compatibleKey}` } : {}),
      },
      body: JSON.stringify({
        model: settings.compatibleModel || "local",
        messages: [
          {
            role: "system",
            content:
              "You are an agent inside AgenticRoom. The local worker already edited files when it could. Add a short note about the work. Do not invent file changes.",
          },
          ...history.map((turn) => ({ role: turn.role, content: turn.text })),
          { role: "user", content: `${prompt}\n\nLocal result: ${localReply}` },
        ],
      }),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return body.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

function answeredBy(chat: ChatDoc, steps: { label: string }[]): string {
  if (!chat.agent || chat.agent === "cursor") return "Local worker";
  const name = accountName(chat.agent);
  return steps.some((step) => step.label === `Asked ${name}`) ? name : "Local worker";
}

/**
 * Puts the person's message and an empty live answer into the window, then keeps the answer current
 * (at most a few times a second) as the model writes. `finish` replaces it with the final message.
 * If the window is removed mid-answer, writes stop quietly.
 */
function beginLiveAnswer(chat: ChatDoc, name: string, shown: string, images: LoadedImage[]) {
  const now = () => new Date().toISOString();
  const answerId = nodeId("assistant");
  const base = readChat(chat.id);
  writeChat({
    ...base,
    status: "working",
    messages: [
      ...base.messages,
      { id: nodeId("user"), role: "user", text: shown, at: now(), steps: [], ...(images.length ? { images: toRefs(images) } : {}) },
      { id: answerId, role: "assistant", text: "", at: now(), steps: [], by: name, live: true },
    ],
  });
  let latest = "";
  let dirty = false;
  const ticker = setInterval(() => {
    if (!dirty) return;
    dirty = false;
    try {
      const current = readChat(chat.id);
      writeChat({ ...current, messages: current.messages.map((m) => (m.id === answerId ? { ...m, text: latest, live: true } : m)) });
    } catch {
      // The window was removed mid-answer.
    }
  }, 300);
  return {
    onText(soFar: string) {
      latest = soFar;
      dirty = true;
    },
    finish(text: string, steps: { label: string; detail: string }[]): ChatDoc {
      clearInterval(ticker);
      const current = readChat(chat.id);
      const done: ChatDoc = {
        ...current,
        status: "idle",
        messages: current.messages.map((m) => (m.id === answerId ? { ...m, text, steps, live: false, at: now() } : m)),
      };
      writeChat(done);
      return done;
    },
  };
}

function nodeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}
