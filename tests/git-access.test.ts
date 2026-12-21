import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { cliArgs, tomlPaths } from "../lib/agent/cli";
import { agentWorkdir, gitWritableRoots } from "../lib/agent/worktree";

const SESSION = "01a23f47-1d08-7e40-8e59-e109091c93f2";

test("a new Codex session gets --cd, network access and the git folder as a writable root", () => {
  const args = cliArgs("codex", undefined, [], [], { cwd: "/work/app", writableRoots: ["/work/app/.git"], network: true });
  assert.deepEqual(args.slice(0, 3), ["exec", "--cd", "/work/app"]);
  assert.ok(args.includes("sandbox_workspace_write.network_access=true"));
  assert.ok(args.includes("sandbox_workspace_write.writable_roots=['/work/app/.git']"));
  assert.ok(args.includes("sandbox_mode=workspace-write"));
  assert.equal(args[args.length - 1], "-");
  // Every -c is followed by its value, so none can swallow the prompt marker.
  args.forEach((arg, index) => arg === "-c" && assert.match(args[index + 1], /^[a-z_.]+=/));
});

test("a resumed Codex session has the same sandbox settings but no --cd (exec resume has none)", () => {
  const args = cliArgs("codex", SESSION, [], [], { cwd: "/work/app", writableRoots: ["/work/app/.git"] });
  assert.deepEqual(args.slice(0, 2), ["exec", "resume"]);
  assert.equal(args.includes("--cd"), false);
  assert.ok(args.includes("sandbox_workspace_write.network_access=true"), "network is on unless the setting turns it off");
  assert.ok(args.includes("sandbox_workspace_write.writable_roots=['/work/app/.git']"));
  assert.equal(args[args.length - 2], SESSION);
});

test("the Settings switch turns Codex's network access off", () => {
  assert.ok(cliArgs("codex", undefined, [], [], { network: false }).includes("sandbox_workspace_write.network_access=false"));
  assert.equal(cliArgs("codex").some((arg) => arg.startsWith("sandbox_workspace_write.writable_roots")), false);
});

test("Claude Code's arguments do not change with the Codex sandbox", () => {
  assert.deepEqual(cliArgs("claude", undefined, [], [], { cwd: "/x", network: false, writableRoots: ["/x/.git"] }), cliArgs("claude"));
});

test("writable roots are written as TOML literal strings and unsafe paths are left out", () => {
  assert.equal(tomlPaths(["/a b/.git", "/a b/.git", "/it's/.git", "/x\n/.git"], "linux"), "['/a b/.git']");
  assert.equal(tomlPaths(["C:\\Users\\Jo Doe\\app\\.git"], "win32"), "['C:\\Users\\Jo Doe\\app\\.git']");
  assert.equal(tomlPaths(["C:\\Users\\José\\app\\.git"], "win32"), "[]", "cmd shims accept only plain characters");
});

function repo(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ar-git-")));
  const run = (args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  run(["init", "-q"]);
  run(["-c", "user.email=a@b.c", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"]);
  return dir;
}

test("the writable root is the repository's .git, also from a worktree", () => {
  const dir = repo();
  assert.deepEqual(gitWritableRoots(dir), [path.join(dir, ".git")]);
  const work = agentWorkdir(dir, "chat-1", "Agent");
  assert.ok(work.branch, work.note || "worktree made");
  assert.notEqual(work.dir, dir);
  assert.deepEqual(gitWritableRoots(work.dir), [path.join(dir, ".git")], "a worktree's .git file points into the main repository");
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), "ar-nogit-"));
  assert.deepEqual(gitWritableRoots(plain), []);
});
