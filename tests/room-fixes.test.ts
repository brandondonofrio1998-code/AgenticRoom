import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { agentWorkdir } from "../lib/agent/worktree";
import { importFiles } from "../lib/project-files";
import { MESSAGE_CHARS, TRANSCRIPT_CHARS, answeredLatest, clipMessage, remembersRoom, roomPrompt, transcriptText } from "../lib/rooms";
import { addProject, resetVault } from "../lib/vault";
import type { RoomMessage } from "../lib/types";

const user = (id: string, text = "hi"): RoomMessage => ({ id, role: "user", text, at: "2026-01-01T00:00:00Z" });
const agent = (id: string, chatId: string, session?: string): RoomMessage => ({ id, role: "agent", text: "ok", at: "2026-01-01T00:00:00Z", chatId, ...(session ? { session } : {}) });

test("long messages are cut with a visible note, not silently", () => {
  assert.equal(clipMessage("short"), "short");
  const long = "x".repeat(MESSAGE_CHARS + 50);
  const clipped = clipMessage(long);
  assert.ok(clipped.startsWith("x".repeat(MESSAGE_CHARS)));
  assert.match(clipped, /cut this message here: 50 more characters/);
  assert.ok(MESSAGE_CHARS > 6000);
});

test("the transcript names how many earlier messages were left out", () => {
  const big = (id: string) => ({ ...user(id), text: "y".repeat(TRANSCRIPT_CHARS / 2 + 10) });
  const out = transcriptText([big("1"), big("2"), big("3")]);
  assert.match(out, /^\(2 earlier messages left out\)/);
  assert.equal(transcriptText([user("1")]).includes("left out"), false);
});

test("an agent that already answered the newest message is not asked again", () => {
  assert.equal(answeredLatest([user("1")], "a"), false);
  assert.equal(answeredLatest([user("1"), agent("2", "a")], "a"), true);
  assert.equal(answeredLatest([user("1"), agent("2", "a")], "b"), false);
  assert.equal(answeredLatest([user("1"), agent("2", "a"), user("3")], "a"), false);
});

test("an agent only counts as remembering the room when its session is the one that spoke", () => {
  const messages = [user("1"), agent("2", "a", "sess-old-1")];
  assert.equal(remembersRoom(messages, "a", { agent: "claude", id: "sess-old-1" }, "claude"), true);
  assert.equal(remembersRoom(messages, "a", { agent: "claude", id: "sess-new-2" }, "claude"), false);
  assert.equal(remembersRoom(messages, "a", { agent: "codex", id: "sess-old-1" }, "claude"), false);
  assert.equal(remembersRoom(messages, "a", undefined, "claude"), false);
  assert.equal(remembersRoom([user("1"), agent("2", "a")], "a", { agent: "claude", id: "s" }, "claude"), false);
});

test("the room prompt states the permission mode and the worktree arrangement", () => {
  const base = { room: { title: "R", messages: [user("1")] }, me: { chatId: "a", title: "A", account: "Claude Code" }, others: [], project: { name: "P", folder: "/p" }, canWork: true };
  const claude = roomPrompt({ ...base, agent: "claude" });
  assert.match(claude, /acceptEdits/);
  assert.match(claude, /other agents may be editing the same folder/i);
  assert.match(roomPrompt({ ...base, agent: "codex" }), /sandbox/);
  assert.match(roomPrompt({ ...base, agent: "claude", worktree: true }), /own git worktree/);
});

test("a failed batch import leaves none of its files behind", async () => {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "room-vault-"));
  resetVault();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "room-project-"));
  const project = addProject({ path: folder });
  await assert.rejects(importFiles(project, "", [new File(["a"], "good.txt"), new File(["b"], "bad:name.txt")]));
  assert.deepEqual(fs.readdirSync(folder).filter((name) => name !== "project.json"), []);
  // Two files with one name in the same batch both arrive, under different names.
  const added = await importFiles(project, "", [new File(["1"], "same.txt"), new File(["2"], "same.txt")]);
  assert.equal(new Set(added).size, 2);
});

test("each agent window gets its own git worktree and branch", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "wt-repo-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, stdio: "ignore" });
  git("init", "-q");
  fs.writeFileSync(path.join(repo, "a.txt"), "x");
  git("add", ".");
  git("commit", "-qm", "init");
  const one = agentWorkdir(repo, "chat-one", "Claude");
  const two = agentWorkdir(repo, "chat-two", "Codex");
  assert.notEqual(one.dir, two.dir);
  assert.ok(fs.existsSync(path.join(one.dir, "a.txt")));
  assert.match(one.branch || "", /^agenticroom\/claude-/);
  fs.writeFileSync(path.join(one.dir, "only-one.txt"), "x");
  assert.ok(!fs.existsSync(path.join(two.dir, "only-one.txt")));
  assert.ok(!fs.existsSync(path.join(repo, "only-one.txt")));
  // Asking again reuses the same folder.
  assert.equal(agentWorkdir(repo, "chat-one", "Claude").dir, one.dir);
  // A folder that is not a repository falls back to itself, with a reason.
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), "wt-plain-"));
  const fallback = agentWorkdir(plain, "chat-one", "Claude");
  assert.equal(fallback.dir, plain);
  assert.ok(fallback.note);
});

test("refused Claude Code tool calls become approval requests with exact rules", async () => {
  const { approvalRule, parseClaudeLine } = await import("../lib/agent/cli");
  const line = JSON.stringify({ type: "result", is_error: false, result: "", permission_denials: [{ tool_name: "Bash", tool_input: { command: "git clone https://github.com/a/b /tmp/b" } }] });
  const events = parseClaudeLine(line, "/work");
  assert.deepEqual(events[1], { kind: "denied", label: "Ran", detail: "git clone https://github.com/a/b /tmp/b", rule: "Bash(git clone https://github.com/a/b /tmp/b)" });
  assert.equal(approvalRule("Bash", { command: "rm -rf $(echo x)" }), null);
  assert.equal(approvalRule("Bash", { command: "ls *" }), null);
  assert.equal(approvalRule("Write", { file_path: "/tmp/x.txt" }), "Write(/tmp/x.txt)");
  assert.equal(approvalRule("Write", { file_path: "relative.txt" }), null);
  assert.equal(approvalRule("WebFetch", { url: "https://example.com/a?b=1" }), "WebFetch(domain:example.com)");
  assert.equal(approvalRule("mcp__github__get_file", {}), "mcp__github__get_file");
  assert.equal(approvalRule("Task", {}), null);
});

test("the transcript tells other agents what was approved or denied", () => {
  const message: RoomMessage = { ...agent("2", "a"), approvals: [{ id: "x", label: "Ran", detail: "ls /tmp", rule: "Bash(ls /tmp)", status: "approved" }] };
  assert.match(transcriptText([user("1"), message]), /Ran ls \/tmp — approved/);
});
