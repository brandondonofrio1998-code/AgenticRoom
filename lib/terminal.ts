import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

const COMMANDS: Record<string, string[]> = {
  ls: ["ls", "-la"],
  "git status": ["git", "status", "--short"],
  "git diff --stat": ["git", "diff", "--stat"],
  "npm test": ["npm", "test"],
  "npm run lint": ["npm", "run", "lint"],
};

// Windows has no ls, and npm there is a .cmd script that Node will only start through cmd.
const WINDOWS: Record<string, string[]> = {
  ls: ["cmd", "/d", "/c", "dir"],
  "npm test": ["cmd", "/d", "/c", "npm", "test"],
  "npm run lint": ["cmd", "/d", "/c", "npm", "run", "lint"],
};

export function commandArgs(command: string, platform: NodeJS.Platform = process.platform): string[] | null {
  if (!COMMANDS[command]) return null;
  return [...(platform === "win32" && WINDOWS[command] ? WINDOWS[command] : COMMANDS[command])];
}

type Env = Record<string, string | undefined>;

export function cliStatus(): { claude: boolean; codex: boolean } {
  return { claude: commandExists("claude"), codex: commandExists("codex") };
}

export function commandExists(name: string): boolean {
  return findCommand(name) !== null;
}

/**
 * Folders to look in for a command-line tool. A desktop app opened from the Dock or the Start
 * menu does not get the PATH a terminal has, so the usual install folders are added to it.
 */
export function searchDirs(
  env: Env = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir(),
): string[] {
  const dirs = (env.PATH || env.Path || "").split(path.delimiter).filter(Boolean);
  const extra = [
    path.join(home, ".local", "bin"),
    path.join(home, ".claude", "local"),
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".volta", "bin"),
    path.join(home, ".bun", "bin"),
  ];
  if (platform === "win32") {
    if (env.APPDATA) extra.push(path.join(env.APPDATA, "npm"));
    if (env.LOCALAPPDATA) extra.push(path.join(env.LOCALAPPDATA, "Programs", "claude"));
  } else {
    extra.push("/opt/homebrew/bin", "/usr/local/bin");
    try {
      const versions = path.join(home, ".nvm", "versions", "node");
      for (const version of fs.readdirSync(versions)) extra.push(path.join(versions, version, "bin"));
    } catch {
      // No nvm here.
    }
  }
  return [...new Set([...dirs, ...extra])];
}

/** The full path of a command on this computer, or null. Only plain names are looked up. */
export function findCommand(
  name: string,
  env: Env = process.env,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (!/^[a-z0-9.+_-]+$/i.test(name)) return null;
  const suffixes = platform === "win32" ? [".exe", ".cmd", ".bat"] : [""];
  for (const dir of searchDirs(env, platform)) {
    for (const suffix of suffixes) {
      const candidate = path.join(dir, name + suffix);
      try {
        if (!fs.statSync(candidate).isFile()) continue;
        if (platform !== "win32") fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // Not here.
      }
    }
  }
  return null;
}

/**
 * How to start a found command. Windows runs npm's .cmd shims through cmd.exe; the arguments
 * must be plain flags (anything a person typed goes through stdin instead).
 */
export function launchSpec(
  bin: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[]; verbatim: boolean } {
  if (platform === "win32" && /\.(cmd|bat)$/i.test(bin)) {
    // Inside double quotes cmd treats these as plain text; it never allows & | < > ^ % ! or a double quote.
    if (!args.every((arg) => /^[A-Za-z0-9._:=\/\\@+,\[\]' -]+$/.test(arg))) throw new Error("Unsafe command argument.");
    const quoted = args.map((arg) => (/^[A-Za-z0-9._:=\/-]+$/.test(arg) ? arg : `"${arg}"`));
    return { command: "cmd.exe", args: ["/d", "/s", "/c", `""${bin}" ${quoted.join(" ")}"`], verbatim: true };
  }
  return { command: bin, args, verbatim: false };
}

/** The environment for a tool AgenticRoom starts: the app's own server settings stay behind. */
export function childEnv(env: Env = process.env): Env {
  const next: Env = { ...env };
  for (const key of Object.keys(next)) {
    if (key === "ELECTRON_RUN_AS_NODE" || key === "PORT" || key === "HOSTNAME" || key === "NODE_ENV" || key.startsWith("HOST_")) {
      delete next[key];
    }
  }
  const key = process.platform === "win32" ? "Path" : "PATH";
  next[key] = searchDirs(env).join(path.delimiter);
  if (key === "Path") delete next.PATH;
  return next;
}

export async function runAllowed(
  command: string,
  cwd: string,
): Promise<{ ok: boolean; output: string }> {
  const args = commandArgs(command);
  if (!args) return { ok: false, output: "That command is not available in AgenticRoom." };

  if (command.startsWith("git") && !fs.existsSync(path.join(cwd, ".git"))) {
    return { ok: false, output: "This project does not have its own git repository yet." };
  }
  if (command.startsWith("npm") && !fs.existsSync(path.join(cwd, "package.json"))) {
    return { ok: false, output: "This project does not have a package.json, so there is nothing to run." };
  }

  return runProcess(args[0], args.slice(1), cwd, 15000);
}

export function runProcess(
  bin: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { cwd, shell: false, env: process.env });
    let output = "";
    const take = (chunk: Buffer) => {
      if (output.length > 8000) return;
      output += chunk.toString("utf8");
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      resolve({ ok: false, output: output || "The command took too long and was stopped." });
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, output: error.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, output: output.trim() || (code === 0 ? "Done." : `Exited ${code}.`) });
    });
  });
}
