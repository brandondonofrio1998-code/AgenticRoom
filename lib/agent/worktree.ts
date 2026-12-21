import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

export type Workdir = { dir: string; branch: string | null; note: string | null };

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", timeout: 20000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "agent";

/**
 * Gives one agent window its own checkout of the project's git repository, on its own branch, in a
 * sibling folder named `<repo>-agenticroom-worktrees/<window id>`. Two agents then never edit the same
 * files. When the project is not a git repository (or git fails) the agent keeps the project folder
 * and `note` says why.
 */
export function agentWorkdir(root: string, chatId: string, title: string): Workdir {
  const shared = (note: string): Workdir => ({ dir: root, branch: null, note });
  let top: string;
  try {
    top = fs.realpathSync(git(root, ["rev-parse", "--show-toplevel"]));
    git(root, ["rev-parse", "--verify", "HEAD"]);
  } catch {
    return shared("This project is not a git repository with a commit yet, so the agent works in the project folder itself.");
  }
  const relative = path.relative(top, fs.realpathSync(root));
  const base = path.join(path.dirname(top), `${path.basename(top)}-agenticroom-worktrees`);
  const dir = path.join(base, chatId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "agent");
  const branch = `agenticroom/${slug(title)}-${chatId.replace(/[^A-Za-z0-9]/g, "").slice(0, 8)}`;
  try {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(base, { recursive: true });
      try {
        git(top, ["worktree", "add", "-b", branch, dir, "HEAD"]);
      } catch {
        // The branch already exists from an earlier worktree that was deleted: reuse it.
        git(top, ["worktree", "add", dir, branch]);
      }
    }
    const actual = git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
    return { dir: relative ? path.join(dir, relative) : dir, branch: actual, note: null };
  } catch (error) {
    const reason = error instanceof Error ? error.message.split("\n")[0].slice(0, 160) : "git failed";
    return shared(`Could not make a git worktree (${reason}), so the agent works in the project folder itself.`);
  }
}

/**
 * Folders Codex's workspace-write sandbox must be allowed to write so that git works: the
 * repository's own `.git` folder. The sandbox keeps `.git` read-only even inside the working folder,
 * and a worktree's `.git` is only a file that points into the main repository's `.git`, which is
 * outside the worktree. That folder is `git rev-parse --git-common-dir`; a worktree also needs its own
 * `.git/worktrees/<name>` folder (`--absolute-git-dir`), which the sandbox protects separately (checked
 * with `codex sandbox`, codex-cli 0.179.0). Empty when the folder is not in a git repository.
 */
export function gitWritableRoots(cwd: string): string[] {
  try {
    const common = git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const own = git(cwd, ["rev-parse", "--absolute-git-dir"]);
    // In a worktree these differ (`.git/worktrees/<name>`), and the sandbox keeps that folder read-only
    // even when its parent is writable, so both are listed.
    return [common, own].filter((dir) => dir && path.isAbsolute(dir)).map((dir) => fs.realpathSync(dir)).filter((dir, i, all) => all.indexOf(dir) === i);
  } catch {
    return [];
  }
}
