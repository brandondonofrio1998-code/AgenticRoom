import { spawn } from "child_process";
import path from "path";
import { childEnv, findCommand, launchSpec } from "@/lib/terminal";
import type { Step } from "@/lib/types";

/** The two agents that run as a command-line tool on this computer. */
export type CliAgent = "claude" | "codex";

export const CLI_NAMES: Record<CliAgent, string> = { claude: "Claude Code", codex: "Codex" };

export function isCliAgent(value: unknown): value is CliAgent {
  return value === "claude" || value === "codex";
}

/** Claude Code and Codex may start only where the desktop app (or a developer) allows it. */
export function cliAgentsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.HOST_DESKTOP === "1" || env.HOST_ALLOW_CLI === "1";
}

/** One thing a running agent did or said, in the same shape for both tools. */
export type CliEvent =
  | { kind: "text"; text: string }
  | { kind: "step"; key?: string; label: string; detail: string }
  | { kind: "session"; id: string }
  | { kind: "denied"; label: string; detail: string; rule: string }
  | { kind: "final"; text: string }
  | { kind: "fail"; message: string }
  | { kind: "done" };

const SESSION_ID = /^[A-Za-z0-9._-]{8,80}$/;

export function validSession(id: unknown): id is string {
  return typeof id === "string" && SESSION_ID.test(id);
}

/** Per-run choices for how Codex's sandbox is set up. Claude Code ignores them. */
export type CodexSandbox = {
  /** The folder Codex works in; passed as --cd on a new session (`exec resume` has no such flag). */
  cwd?: string;
  /** Extra folders Codex may write to, mainly the repository's .git folder, which the sandbox keeps read-only. */
  writableRoots?: string[];
  /** Let commands in the sandbox reach the internet (git push, gh, npm). */
  network?: boolean;
};

/** A TOML array of literal strings. Paths with a quote or a line break cannot be written that way and are left out. */
export function tomlPaths(paths: string[], platform: NodeJS.Platform = process.platform): string {
  // Windows npm shims run through cmd, which accepts only plain characters in arguments.
  const plain = platform === "win32" ? /^[A-Za-z0-9._:\\/@+, -]+$/ : /^[^'\r\n\0]+$/;
  const ok = [...new Set(paths)].filter((item) => item.length > 0 && !item.includes("'") && plain.test(item));
  return `[${ok.map((item) => `'${item}'`).join(", ")}]`;
}

/** Arguments for one turn. The prompt itself always goes through stdin, never the command line. */
export function cliArgs(agent: CliAgent, resume?: string, extra: string[] = [], images: string[] = [], sandbox: CodexSandbox = {}): string[] {
  if (resume && !validSession(resume)) throw new Error("That conversation id is not valid.");
  if (agent === "claude") {
    return [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      "acceptEdits",
      ...extra,
      ...(resume ? ["--resume", resume] : []),
    ];
  }
  // Each picture gets its own -i, and every -i is followed by another flag so it cannot swallow the prompt.
  const pictures = images.flatMap((file) => ["-i", file]);
  // `exec resume` accepts -c but not --cd or --add-dir, so the sandbox is configured with -c in both cases.
  const roots = (sandbox.writableRoots || []).length ? ["-c", `sandbox_workspace_write.writable_roots=${tomlPaths(sandbox.writableRoots || [])}`] : [];
  const common = [
    ...pictures,
    "--json",
    "--skip-git-repo-check",
    "-c",
    "sandbox_mode=workspace-write",
    "-c",
    "approval_policy=never",
    "-c",
    `sandbox_workspace_write.network_access=${sandbox.network === false ? "false" : "true"}`,
    ...roots,
  ];
  const where = !resume && sandbox.cwd && !sandbox.cwd.startsWith("-") ? ["--cd", sandbox.cwd] : [];
  return resume ? ["exec", "resume", ...common, ...extra, resume, "-"] : ["exec", ...where, ...common, ...extra, "-"];
}

function clip(value: string, length = 90): string {
  const line = value.replace(/\s+/g, " ").trim();
  return line.length > length ? `${line.slice(0, length - 1)}…` : line;
}

/** Shows a path inside the project as a short relative one. */
function shown(file: unknown, cwd: string): string {
  if (typeof file !== "string" || !file) return "";
  const relative = path.isAbsolute(file) ? path.relative(cwd, file) : file;
  if (!relative || relative.startsWith("..")) return clip(file);
  return clip(relative.split(path.sep).join("/"));
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** A plain-language line for one Claude Code tool call. */
export function claudeToolStep(name: string, rawInput: unknown, cwd: string): Step | null {
  const input = asObject(rawInput);
  switch (name) {
    case "Read":
      return { label: "Read", detail: shown(input.file_path, cwd) };
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return { label: "Edited", detail: shown(input.file_path || input.notebook_path, cwd) };
    case "Write":
      return { label: "Wrote", detail: shown(input.file_path, cwd) };
    case "Bash":
      return { label: "Ran", detail: clip(str(input.command)) };
    case "Grep":
      return { label: "Searched", detail: clip(str(input.pattern)) };
    case "Glob":
      return { label: "Listed files", detail: clip(str(input.pattern)) };
    case "WebFetch":
      return { label: "Fetched", detail: clip(str(input.url)) };
    case "WebSearch":
      return { label: "Searched the web", detail: clip(str(input.query)) };
    case "Task":
    case "Agent":
      return { label: "Delegated", detail: clip(str(input.description)) };
    case "TodoWrite":
      return null;
    default:
      return name.startsWith("mcp__")
        ? { label: "Used", detail: name.split("__").slice(1).join(" · ") }
        : { label: name, detail: "" };
  }
}

/**
 * The only wildcard rules that may be passed to Claude Code: every `git` and every `gh` command.
 * `Bash(git *)` is the current prefix syntax (`claude --help` shows it); the older `Bash(git:*)` means the same.
 * Switched on per project; other wildcards stay blocked.
 */
export const GIT_ALLOW_RULES = ["Bash(git *)", "Bash(gh *)"] as const;

/** True for a rule that may go to `--allowedTools`: the git/gh rules above, or one exact, wildcard-free rule. */
export function validAllowRule(rule: string): boolean {
  if ((GIT_ALLOW_RULES as readonly string[]).includes(rule)) return true;
  return /^[\w:.-]+(\([^()\r\n*]{1,300}\))?$/.test(rule);
}

/**
 * The permission rule that approving one refused tool call would add, or null when it cannot be
 * stated safely (the person then runs it themselves). Rules are exact: one command, one path, one site.
 */
export function approvalRule(name: string, rawInput: unknown): string | null {
  const input = asObject(rawInput);
  const safe = (value: string) => value.length > 0 && value.length <= 300 && !/[()*\r\n\0]/.test(value);
  switch (name) {
    case "Bash": {
      const command = str(input.command).trim();
      return safe(command) ? `Bash(${command})` : null;
    }
    case "Edit":
    case "MultiEdit":
    case "Write": {
      const file = str(input.file_path);
      return safe(file) && path.isAbsolute(file) ? `${name === "MultiEdit" ? "Edit" : name}(${file})` : null;
    }
    case "WebFetch": {
      try {
        const host = new URL(str(input.url)).hostname;
        return /^[a-z0-9.-]+$/i.test(host) ? `WebFetch(domain:${host})` : null;
      } catch {
        return null;
      }
    }
    default:
      return /^mcp__[A-Za-z0-9_-]+__[A-Za-z0-9_-]+$/.test(name) ? name : null;
  }
}

/** Reads one line of `claude -p --output-format stream-json`. Lines it does not know are ignored. */
export function parseClaudeLine(line: string, cwd: string): CliEvent[] {
  const event = parseJson(line);
  if (!event) return [];
  const type = event.type;
  const out: CliEvent[] = [];
  if (type === "system" && event.subtype === "init" && validSession(event.session_id)) {
    out.push({ kind: "session", id: event.session_id });
  }
  if (type === "assistant") {
    const content = asObject(event.message).content;
    if (Array.isArray(content)) {
      for (const block of content) {
        const item = asObject(block);
        if (item.type === "text" && str(item.text).trim()) out.push({ kind: "text", text: str(item.text).trim() });
        if (item.type === "tool_use") {
          const step = claudeToolStep(str(item.name), item.input, cwd);
          if (step) out.push({ kind: "step", key: str(item.id) || undefined, ...step });
        }
      }
    }
  }
  if (type === "result") {
    if (validSession(event.session_id)) out.push({ kind: "session", id: event.session_id });
    if (Array.isArray(event.permission_denials)) {
      for (const denial of event.permission_denials) {
        const item = asObject(denial);
        const step = claudeToolStep(str(item.tool_name), item.tool_input, cwd);
        if (!step) continue;
        const detail = `${step.label} ${step.detail}`.trim();
        out.push({ kind: "step", label: "Needs your approval", detail });
        const rule = approvalRule(str(item.tool_name), item.tool_input);
        if (rule) out.push({ kind: "denied", label: step.label, detail: step.detail, rule });
      }
    }
    if (event.is_error === true || (typeof event.subtype === "string" && event.subtype.startsWith("error"))) {
      out.push({ kind: "fail", message: str(event.result) || "Claude Code stopped without an answer." });
    } else {
      if (str(event.result).trim()) out.push({ kind: "final", text: str(event.result).trim() });
      out.push({ kind: "done" });
    }
  }
  return out;
}

/** Reads one line of `codex exec --json`. */
export function parseCodexLine(line: string, cwd: string): CliEvent[] {
  const event = parseJson(line);
  if (!event) return [];
  const type = event.type;
  if (type === "thread.started" && validSession(event.thread_id)) return [{ kind: "session", id: event.thread_id }];
  if (type === "turn.completed") return [{ kind: "done" }];
  if (type === "turn.failed") {
    return [{ kind: "fail", message: str(asObject(event.error).message) || "Codex stopped without an answer." }];
  }
  if (type === "error") {
    // Mostly "Reconnecting…" notices; the run is only over when turn.failed says so.
    return str(event.message) ? [{ kind: "step", key: "notice", label: "Codex notice", detail: clip(str(event.message), 140) }] : [];
  }
  if (type !== "item.started" && type !== "item.completed") return [];
  const item = asObject(event.item);
  const id = str(item.id) || undefined;
  const finished = type === "item.completed";
  switch (item.type) {
    case "agent_message":
      return finished && str(item.text).trim() ? [{ kind: "text", text: str(item.text).trim() }] : [];
    case "command_execution": {
      const command = clip(str(item.command).replace(/^(?:\/\S*\/)?(?:bash|zsh|sh)\s+-lc\s+/, "").replace(/^(['"])(.*)\1$/, "$2"));
      if (!finished) return [{ kind: "step", key: id, label: "Running", detail: command }];
      const failed = item.status === "failed" || (typeof item.exit_code === "number" && item.exit_code !== 0);
      return [{ kind: "step", key: id, label: failed ? "Command failed" : "Ran", detail: command }];
    }
    case "file_change": {
      if (!finished || !Array.isArray(item.changes)) return [];
      return item.changes.map((change, index) => {
        const entry = asObject(change);
        const verb = entry.kind === "add" ? "Created" : entry.kind === "delete" ? "Deleted" : "Edited";
        return { kind: "step", key: id ? `${id}:${index}` : undefined, label: verb, detail: shown(entry.path, cwd) } as CliEvent;
      });
    }
    case "mcp_tool_call":
      return [{ kind: "step", key: id, label: finished ? "Used" : "Using", detail: `${str(item.server)} · ${str(item.tool)}` }];
    case "web_search":
      return finished ? [{ kind: "step", key: id, label: "Searched the web", detail: clip(str(item.query)) }] : [];
    case "error":
      return finished && str(item.message) ? [{ kind: "step", key: "notice", label: "Codex notice", detail: clip(str(item.message), 140) }] : [];
    default:
      return [];
  }
}

function parseJson(line: string): Record<string, unknown> | null {
  const text = line.trim();
  if (!text.startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function parseCliLine(agent: CliAgent, line: string, cwd: string): CliEvent[] {
  return agent === "claude" ? parseClaudeLine(line, cwd) : parseCodexLine(line, cwd);
}

export type CliRun = {
  /** Resolves when the process has ended. */
  done: Promise<{ code: number | null; stderr: string; stopped: boolean; idle: boolean }>;
  stop: () => void;
};

const IDLE_MS = 10 * 60 * 1000;

/** Starts one turn of an agent in a folder and reports what it does as it goes. */
export function startCli(
  agent: CliAgent,
  input: { cwd: string; prompt: string; images?: string[]; resume?: string; extraArgs?: string[]; extraEnv?: Record<string, string>; sandbox?: CodexSandbox },
  onEvent: (event: CliEvent) => void,
  idleMs: number = IDLE_MS,
): CliRun {
  const found = findCommand(agent);
  if (!found) throw new Error(`${CLI_NAMES[agent]} is not installed on this computer.`);
  const spec = launchSpec(found, cliArgs(agent, input.resume, input.extraArgs, input.images, { cwd: input.cwd, ...input.sandbox }));
  const child = spawn(spec.command, spec.args, {
    cwd: input.cwd,
    env: { ...childEnv(), ...input.extraEnv } as NodeJS.ProcessEnv,
    shell: false,
    windowsHide: true,
    windowsVerbatimArguments: spec.verbatim,
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stopped = false;
  let idle = false;
  let stderr = "";
  let buffer = "";
  let timer: NodeJS.Timeout | null = null;

  const kill = () => {
    if (child.exitCode !== null || child.killed) return;
    if (process.platform === "win32" && child.pid) {
      spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true }).on("error", () => undefined);
    } else {
      child.kill("SIGTERM");
      setTimeout(() => child.exitCode === null && child.kill("SIGKILL"), 3000).unref();
    }
  };
  const bump = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      idle = true;
      kill();
    }, idleMs);
  };
  bump();

  const feed = (line: string) => {
    for (const event of parseCliLine(agent, line, input.cwd)) onEvent(event);
  };
  // A character can arrive split across two chunks; setEncoding keeps the half until the rest comes.
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    bump();
    buffer += chunk;
    let at = buffer.indexOf("\n");
    while (at >= 0) {
      feed(buffer.slice(0, at));
      buffer = buffer.slice(at + 1);
      at = buffer.indexOf("\n");
    }
  });
  child.stderr?.on("data", (chunk: string) => {
    bump();
    if (stderr.length < 4000) stderr += chunk;
  });
  child.stdin?.on("error", () => undefined);
  child.stdin?.end(input.prompt);

  const done = new Promise<{ code: number | null; stderr: string; stopped: boolean; idle: boolean }>((resolve) => {
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      resolve({ code: null, stderr: error.message, stopped, idle });
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (buffer.trim()) feed(buffer);
      resolve({ code, stderr, stopped, idle });
    });
  });

  return {
    done,
    stop: () => {
      stopped = true;
      kill();
    },
  };
}

/** Runs a short command (a sign-in check) and returns what it printed. */
export function runTool(
  agent: CliAgent,
  args: string[],
  timeoutMs: number,
): Promise<{ found: boolean; ok: boolean; output: string }> {
  const found = findCommand(agent);
  if (!found) return Promise.resolve({ found: false, ok: false, output: "" });
  return new Promise((resolve) => {
    const spec = launchSpec(found, args);
    const child = spawn(spec.command, spec.args, {
      env: childEnv() as NodeJS.ProcessEnv,
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: spec.verbatim,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const take = (chunk: string) => {
      if (output.length < 4000) output += chunk;
    };
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    const timer = setTimeout(() => {
      child.kill();
      resolve({ found: true, ok: false, output });
    }, timeoutMs);
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ found: true, ok: false, output });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ found: true, ok: code === 0, output: output.trim() });
    });
  });
}

/**
 * Starts a tool's own sign-in (it opens the browser) and reports when it ends, so the app can
 * check the result without the person pressing anything. Null when the tool is not installed.
 */
export function launchLogin(agent: CliAgent, timeoutMs = 5 * 60 * 1000): { exited: Promise<void>; cancel: () => void } | null {
  const found = findCommand(agent);
  if (!found) return null;
  const spec = launchSpec(found, agent === "claude" ? ["auth", "login"] : ["login"]);
  const child = spawn(spec.command, spec.args, {
    env: childEnv() as NodeJS.ProcessEnv,
    shell: false,
    windowsHide: false,
    windowsVerbatimArguments: spec.verbatim,
    stdio: "ignore",
  });
  const cancel = () => {
    if (child.exitCode === null && !child.killed) child.kill();
  };
  const timer = setTimeout(cancel, timeoutMs);
  const exited = new Promise<void>((resolve) => {
    child.on("error", () => {
      clearTimeout(timer);
      resolve();
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  return { exited, cancel };
}
