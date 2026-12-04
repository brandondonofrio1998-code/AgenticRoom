import { spawn } from "child_process";
import fs from "fs";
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

export function cliStatus(): { claude: boolean; codex: boolean } {
  return { claude: commandExists("claude"), codex: commandExists("codex") };
}

export function commandExists(name: string): boolean {
  if (!/^[a-z0-9.+_-]+$/i.test(name)) return false;
  return (process.env.PATH || "").split(path.delimiter).some((dir) => {
    try {
      fs.accessSync(path.join(dir, name), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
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
