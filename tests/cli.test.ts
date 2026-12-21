import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { forgetCliState, launchCliLogin, listAccounts } from "../lib/accounts/connect";
import { DELETE as chatsDelete, POST as chatsPost } from "../app/api/chats/route";
import { POST as roomsPost } from "../app/api/rooms/route";
import { roomPrompt, transcriptText } from "../lib/rooms";
import { presentAccounts } from "../lib/accounts/present";
import { GIT_ALLOW_RULES, cliAgentsEnabled, cliArgs, parseClaudeLine, parseCodexLine, validAllowRule, validSession } from "../lib/agent/cli";
import { CliAgentError, runCliAgent, settleOrphans, stopCliAgent } from "../lib/agent/cli-run";
import { sameOrigin } from "../lib/origin";
import { childEnv, findCommand, launchSpec, searchDirs } from "../lib/terminal";
import type { ChatDoc } from "../lib/types";
import { addProject, listChats, listProjects, readCanvas, readChat, resetVault, setProjectAllowGit, writeCanvas, writeChat } from "../lib/vault";

const cwd = "/work/app";
const posix = process.platform !== "win32";

test("Claude Code lines become steps, text and a session", () => {
  const init = parseClaudeLine(JSON.stringify({ type: "system", subtype: "init", session_id: "6bee2470-1a59-4268-94fa-3e5d3d6c3413" }), cwd);
  assert.deepEqual(init, [{ kind: "session", id: "6bee2470-1a59-4268-94fa-3e5d3d6c3413" }]);

  const turn = parseClaudeLine(
    JSON.stringify({
      type: "assistant",
      message: {
        content: [
          { type: "thinking", thinking: "" },
          { type: "text", text: " Looking at the file. " },
          { type: "tool_use", id: "t1", name: "Read", input: { file_path: "/work/app/src/a.ts" } },
          { type: "tool_use", id: "t2", name: "Edit", input: { file_path: "/work/app/src/a.ts" } },
          { type: "tool_use", id: "t3", name: "Bash", input: { command: "npm test\nsecond line" } },
          { type: "tool_use", id: "t4", name: "TodoWrite", input: {} },
          { type: "tool_use", id: "t5", name: "mcp__github__list_prs", input: {} },
        ],
      },
    }),
    cwd,
  );
  assert.deepEqual(turn, [
    { kind: "text", text: "Looking at the file." },
    { kind: "step", key: "t1", label: "Read", detail: "src/a.ts" },
    { kind: "step", key: "t2", label: "Edited", detail: "src/a.ts" },
    { kind: "step", key: "t3", label: "Ran", detail: "npm test second line" },
    { kind: "step", key: "t5", label: "Used", detail: "github · list_prs" },
  ]);
});

test("a Claude Code result ends the run, or fails it", () => {
  const good = parseClaudeLine(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Done.", session_id: "abcdef123456" }), cwd);
  assert.deepEqual(good, [{ kind: "session", id: "abcdef123456" }, { kind: "final", text: "Done." }, { kind: "done" }]);

  const denied = parseClaudeLine(
    JSON.stringify({ type: "result", is_error: false, result: "", permission_denials: [{ tool_name: "Bash", tool_input: { command: "rm -rf build" } }] }),
    cwd,
  );
  assert.deepEqual(denied[0], { kind: "step", label: "Needs your approval", detail: "Ran rm -rf build" });

  const bad = parseClaudeLine(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: "Invalid API key" }), cwd);
  assert.deepEqual(bad, [{ kind: "fail", message: "Invalid API key" }]);

  assert.deepEqual(parseClaudeLine("not json", cwd), []);
  assert.deepEqual(parseClaudeLine(JSON.stringify({ type: "stream_event", event: {} }), cwd), []);
});

test("Codex lines become steps, text and a session", () => {
  assert.deepEqual(parseCodexLine(JSON.stringify({ type: "thread.started", thread_id: "01a23f47-1d08-7e40-8e59-e109091c93f2" }), cwd), [
    { kind: "session", id: "01a23f47-1d08-7e40-8e59-e109091c93f2" },
  ]);
  const started = parseCodexLine(JSON.stringify({ type: "item.started", item: { id: "item_1", type: "command_execution", command: "/bin/bash -lc 'ls -la'", status: "in_progress" } }), cwd);
  assert.deepEqual(started, [{ kind: "step", key: "item_1", label: "Running", detail: "ls -la" }]);
  const finished = parseCodexLine(JSON.stringify({ type: "item.completed", item: { id: "item_1", type: "command_execution", command: "/bin/bash -lc 'ls -la'", exit_code: 2, status: "failed" } }), cwd);
  assert.deepEqual(finished, [{ kind: "step", key: "item_1", label: "Command failed", detail: "ls -la" }]);
  const files = parseCodexLine(
    JSON.stringify({ type: "item.completed", item: { id: "item_2", type: "file_change", changes: [{ path: "/work/app/a.ts", kind: "update" }, { path: "/work/app/b.ts", kind: "add" }] } }),
    cwd,
  );
  assert.deepEqual(files.map((event) => (event.kind === "step" ? `${event.label} ${event.detail}` : "")), ["Edited a.ts", "Created b.ts"]);
  assert.deepEqual(parseCodexLine(JSON.stringify({ type: "item.completed", item: { id: "i", type: "agent_message", text: "All set." } }), cwd), [{ kind: "text", text: "All set." }]);
  assert.deepEqual(parseCodexLine(JSON.stringify({ type: "item.completed", item: { id: "i", type: "reasoning", text: "hmm" } }), cwd), []);
  assert.deepEqual(parseCodexLine(JSON.stringify({ type: "turn.completed", usage: {} }), cwd), [{ kind: "done" }]);
  assert.deepEqual(parseCodexLine(JSON.stringify({ type: "turn.failed", error: { message: "Not signed in" } }), cwd), [{ kind: "fail", message: "Not signed in" }]);
  const notice = parseCodexLine(JSON.stringify({ type: "error", message: "Reconnecting... 2/5" }), cwd);
  assert.equal(notice[0].kind, "step", "a reconnect notice does not end the run");
});

test("prompts never go on the command line and session ids are checked", () => {
  assert.deepEqual(cliArgs("claude").slice(0, 4), ["-p", "--output-format", "stream-json", "--verbose"]);
  assert.ok(cliArgs("claude", "abcdef123456").join(" ").includes("--resume abcdef123456"));
  const first = cliArgs("codex");
  assert.equal(first[0], "exec");
  assert.equal(first[first.length - 1], "-");
  assert.ok(first.includes("sandbox_mode=workspace-write"));
  assert.ok(first.includes("approval_policy=never"));
  const next = cliArgs("codex", "01a23f47-1d08-7e40-8e59-e109091c93f2");
  assert.deepEqual(next.slice(0, 2), ["exec", "resume"]);
  assert.throws(() => cliArgs("claude", "abc; rm -rf /"), /not valid/);
  assert.equal(validSession("--help"), false);
  assert.equal(validSession("6bee2470-1a59-4268-94fa-3e5d3d6c3413"), true);
});

test("Windows runs npm shims through cmd with plain arguments only", () => {
  const spec = launchSpec("C:\\Users\\Jo Doe\\AppData\\Roaming\\npm\\codex.cmd", ["exec", "--json", "-"], "win32");
  assert.equal(spec.command, "cmd.exe");
  assert.equal(spec.verbatim, true);
  assert.equal(spec.args[3], '""C:\\Users\\Jo Doe\\AppData\\Roaming\\npm\\codex.cmd" exec --json -"');
  assert.throws(() => launchSpec("C:\\x\\codex.cmd", ["a & calc"], "win32"), /Unsafe/);
  assert.deepEqual(launchSpec("C:\\x\\claude.exe", ["-p"], "win32"), { command: "C:\\x\\claude.exe", args: ["-p"], verbatim: false });
  assert.deepEqual(launchSpec("/usr/bin/claude", ["-p"], "linux"), { command: "/usr/bin/claude", args: ["-p"], verbatim: false });
});

test("tools are found in the usual install folders even with a bare PATH", { skip: !posix }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "home-"));
  fs.mkdirSync(path.join(home, ".local", "bin"), { recursive: true });
  const tool = path.join(home, ".local", "bin", "codextest");
  fs.writeFileSync(tool, "#!/bin/sh\n", { mode: 0o755 });
  const saved = process.env.HOME;
  process.env.HOME = home;
  assert.ok(searchDirs({ PATH: "/usr/bin" }, "linux", home).includes(path.join(home, ".local", "bin")));
  process.env.HOME = saved;
  // findCommand uses os.homedir(); check the PATH route directly.
  assert.equal(findCommand("codextest", { PATH: path.dirname(tool) }, "linux"), tool);
  assert.equal(findCommand("../codextest", { PATH: path.dirname(tool) }, "linux"), null);
  assert.equal(findCommand("nothing-here-xyz", { PATH: path.dirname(tool) }, "linux"), null);
  const env = childEnv({ PATH: "/usr/bin", PORT: "1234", HOSTNAME: "127.0.0.1", ELECTRON_RUN_AS_NODE: "1", HOST_VAULT: "/v", KEEP: "yes" });
  assert.equal(env.PORT, undefined);
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(env.HOST_VAULT, undefined);
  assert.equal(env.KEEP, "yes");
});

test("the Node.js inside the app is searched first and handed to agents", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bundled-node-"));
  fs.writeFileSync(path.join(dir, "node"), "#!/bin/sh\n", { mode: 0o755 });
  const env = { PATH: "/usr/bin", HOST_NODE_DIR: dir };
  assert.equal(searchDirs(env, "linux", "/home/x")[0], dir);
  // childEnv writes the search path as "Path" on Windows and "PATH" elsewhere.
  const child = childEnv(env);
  assert.equal((child.Path ?? child.PATH)?.split(path.delimiter)[0], dir);
  assert.equal(findCommand("node", env, "linux"), path.join(dir, "node"));
  // A folder that does not exist is ignored.
  assert.notEqual(searchDirs({ PATH: "/usr/bin", HOST_NODE_DIR: path.join(dir, "missing") }, "linux", "/home/x")[0], path.join(dir, "missing"));
  fs.rmSync(dir, { recursive: true });
});

test("Windows install folders are searched even without APPDATA, and CODEX_PATH wins", () => {
  const home = "C:\\Users\\brand";
  const dirs = searchDirs({ Path: "C:\\Windows" }, "win32", home);
  assert.ok(dirs.some((dir) => /AppData.Roaming.npm$/.test(dir)), "npm's global bin");
  assert.ok(dirs.some((dir) => /AppData.Local.pnpm$/.test(dir)), "pnpm's global bin");
  const tool = path.join(os.tmpdir(), `codexpath-${process.pid}.tool`);
  fs.writeFileSync(tool, "x", { mode: 0o755 });
  assert.equal(findCommand("codex", { PATH: "/nowhere", CODEX_PATH: tool }, "linux"), tool);
  assert.equal(findCommand("codex", { PATH: "/nowhere", CODEX_PATH: "relative/codex", HOST_SEARCH_PATH_ONLY: "1" }, "linux"), null);
  fs.rmSync(tool);
});

test("requests from another site are refused", () => {
  const make = (origin: string | null, host = "127.0.0.1:3847") =>
    new Request("http://127.0.0.1:3847/api/agent", { method: "POST", headers: { ...(origin ? { origin } : {}), host } });
  assert.equal(sameOrigin(make("http://127.0.0.1:3847")), true);
  assert.equal(sameOrigin(make(null)), true);
  assert.equal(sameOrigin(make("https://evil.example")), false);
  process.env.HOST_DESKTOP = "1";
  assert.equal(sameOrigin(make("http://evil.example:3847", "evil.example:3847")), false, "a rebound host name is refused");
  assert.equal(sameOrigin(make("http://127.0.0.1:3847")), true);
  delete process.env.HOST_DESKTOP;
});

test("Claude Code and Codex are listed as desktop only elsewhere", () => {
  const file = { hostId: "x", claudeReady: true, codexReady: true, endpoints: [] };
  const cli = { claude: { installed: true, signedIn: true }, codex: { installed: false, signedIn: false } };
  const web = presentAccounts(file, { cli, cliAgents: false, usage: {}, waiting: {}, errors: {} });
  for (const id of ["claude", "codex"]) {
    const row = web.find((item) => item.id === id);
    assert.equal(row?.available, false);
    assert.equal(row?.signedIn, false);
    assert.equal(row?.usage.summary, "Desktop app only");
  }
  const desktop = presentAccounts(file, { cli, cliAgents: true, usage: {}, waiting: {}, errors: {} });
  assert.equal(desktop.find((item) => item.id === "claude")?.signedIn, true);
  assert.equal(desktop.find((item) => item.id === "claude")?.name, "Claude Code");
  const codex = desktop.find((item) => item.id === "codex");
  assert.equal(codex?.installed, false);
  assert.equal(codex?.usage.summary, "Not installed");
  assert.equal(web.find((item) => item.id === "chatgpt")?.available, true);
});

// ---- A running agent, with stand-in tools that print what the real ones print.

function standIn(dir: string, name: "claude" | "codex", mode: "ok" | "slow" = "ok") {
  const script = `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
const log = process.env.STANDIN_LOG;
if (args[0] === "auth" || args[0] === "login") {
  console.log(args[0] === "auth" ? JSON.stringify({ loggedIn: process.env.STANDIN_SIGNED !== "no" }) : "Logged in using ChatGPT");
  process.exit(process.env.STANDIN_SIGNED === "no" ? 1 : 0);
}
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", async () => {
  fs.appendFileSync(log, JSON.stringify({ name: ${JSON.stringify(name)}, args, input, cwd: process.cwd(), port: process.env.PORT || null }) + "\\n");
  const out = (o) => console.log(JSON.stringify(o));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  ${
    name === "claude"
      ? `
  const id = "11111111-2222-3333-4444-555555555555";
  out({ type: "system", subtype: "init", session_id: id });
  out({ type: "assistant", message: { content: [{ type: "text", text: "Reading the page." }, { type: "tool_use", id: "a", name: "Read", input: { file_path: process.cwd() + "/index.html" } }] } });
  ${mode === "slow" ? "await sleep(60000);" : "await sleep(500);"}
  fs.writeFileSync("made-by-claude.txt", input);
  out({ type: "assistant", message: { content: [{ type: "tool_use", id: "b", name: "Write", input: { file_path: process.cwd() + "/made-by-claude.txt" } }, { type: "text", text: "Wrote the file." }] } });
  out({ type: "result", subtype: "success", is_error: false, result: "Wrote the file.", session_id: id });`
      : `
  const id = "99999999-8888-7777-6666-555555555555";
  out({ type: "thread.started", thread_id: id });
  out({ type: "turn.started" });
  out({ type: "item.started", item: { id: "i1", type: "command_execution", command: "ls", status: "in_progress" } });
  ${mode === "slow" ? "await sleep(60000);" : "await sleep(500);"}
  out({ type: "item.completed", item: { id: "i1", type: "command_execution", command: "ls", exit_code: 0, status: "completed" } });
  fs.writeFileSync("made-by-codex.txt", input);
  out({ type: "item.completed", item: { id: "i2", type: "file_change", changes: [{ path: process.cwd() + "/made-by-codex.txt", kind: "add" }] } });
  out({ type: "item.completed", item: { id: "i3", type: "agent_message", text: "Created the file." } });
  out({ type: "turn.completed", usage: {} });`
  }
});
`;
  const file = path.join(dir, name);
  fs.writeFileSync(file, script, { mode: 0o755 });
}

function setup(agent: "claude" | "codex") {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), "cli-vault-"));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "cli-bin-"));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "cli-proj-"));
  const log = path.join(bin, "calls.log");
  fs.writeFileSync(path.join(folder, "index.html"), "<h1>Hi</h1>");
  process.env.HOST_VAULT = vault;
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  process.env.STANDIN_LOG = log;
  process.env.PORT = "4321";
  process.env.HOST_DESKTOP = "1";
  delete process.env.STANDIN_SIGNED;
  resetVault();
  forgetCliState();
  const project = addProject({ path: folder });
  const chat: ChatDoc = { id: `chat-${agent}`, title: agent, projectId: project.id, status: "idle", messages: [], agent };
  writeChat(chat);
  return { vault, bin, folder, log, chat };
}

function teardown(bin: string) {
  process.env.PATH = (process.env.PATH || "").replace(`${bin}${path.delimiter}`, "");
  for (const key of ["HOST_VAULT", "STANDIN_LOG", "STANDIN_SIGNED", "PORT", "HOST_DESKTOP"]) delete process.env[key];
  forgetCliState();
}

const calls = (log: string) => fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { args: string[]; input: string; cwd: string; port: string | null });

for (const agent of ["claude", "codex"] as const) {
  test(`${agent} works in the project folder, streams into the window, and continues the conversation`, { skip: !posix }, async () => {
    const { bin, folder, log } = setup(agent);
    standIn(bin, agent);
    const id = `chat-${agent}`;

    const first = runCliAgent({ chatId: id, prompt: "Make a file; with $weird `chars`" });
    // The window is written about every 300 ms; wait for the first step rather than a fixed pause.
    for (let i = 0; i < 60 && !(readChat(id).messages.at(-1)?.steps.length); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    const midway = readChat(id);
    assert.equal(midway.status, "working", "the window shows it is working while the agent runs");
    const live = midway.messages[midway.messages.length - 1];
    assert.equal(live.live, true);
    assert.ok(live.steps.length >= 1, "a step is visible before the run ends");
    await first;

    const done = readChat(id);
    assert.equal(done.status, "idle");
    assert.deepEqual(done.messages.map((message) => message.role), ["user", "assistant"]);
    const answer = done.messages[1];
    assert.equal(answer.live, false);
    assert.equal(answer.by, agent === "claude" ? "Claude Code" : "Codex");
    assert.match(answer.text, agent === "claude" ? /Wrote the file\./ : /Created the file\./);
    assert.ok(answer.steps.length >= 2);
    assert.ok(done.session && done.session.agent === agent && done.session.id.length > 8, "the conversation id is kept");
    const file = path.join(folder, agent === "claude" ? "made-by-claude.txt" : "made-by-codex.txt");
    assert.equal(fs.readFileSync(file, "utf8"), "Make a file; with $weird `chars`", "the prompt arrives intact through stdin");

    const [firstCall] = calls(log).filter((call) => call.input.startsWith("Make"));
    assert.equal(fs.realpathSync(firstCall.cwd), fs.realpathSync(folder), "it ran in the project folder");
    assert.equal(firstCall.port, null, "the app's own server port is not passed on");
    assert.equal(firstCall.args.includes("--resume"), false);
    assert.equal(firstCall.args.some((arg) => arg.includes("weird")), false, "nothing the person typed is on the command line");

    await runCliAgent({ chatId: id, prompt: "Now change it" });
    const second = calls(log).filter((call) => call.input === "Now change it")[0];
    assert.ok(second.args.includes(done.session!.id), "the follow-up resumes the same conversation");
    assert.equal(readChat(id).messages.length, 4);
    teardown(bin);
  });

  test(`${agent} can be stopped, and what it wrote stays`, { skip: !posix }, async () => {
    const { bin } = setup(agent);
    standIn(bin, agent, "slow");
    const id = `chat-${agent}`;
    const run = runCliAgent({ chatId: id, prompt: "Take your time" });
    await new Promise((resolve) => setTimeout(resolve, 700));
    assert.equal(stopCliAgent(id), true);
    await run;
    const chat = readChat(id);
    assert.equal(chat.status, "idle");
    const answer = chat.messages[1];
    assert.equal(answer.live, false);
    assert.ok(answer.steps.some((step) => step.label === "Stopped"));
    assert.equal(stopCliAgent(id), false, "nothing is left to stop");
    teardown(bin);
  });
}

test("a second message waits while the first is still running", { skip: !posix }, async () => {
  const { bin } = setup("claude");
  standIn(bin, "claude", "slow");
  const run = runCliAgent({ chatId: "chat-claude", prompt: "One" });
  await new Promise((resolve) => setTimeout(resolve, 400));
  await assert.rejects(runCliAgent({ chatId: "chat-claude", prompt: "Two" }), (error: unknown) => error instanceof CliAgentError && error.code === "busy");
  stopCliAgent("chat-claude");
  await run;
  teardown(bin);
});

test("a missing, signed-out or disallowed agent says what to do and writes nothing", { skip: !posix }, async () => {
  const originalPath = process.env.PATH;
  const { bin } = setup("codex");
  // Only the test's own folder (plus the system basics) is searched, so a real Codex on this machine cannot be found.
  process.env.HOST_SEARCH_PATH_ONLY = "1";
  process.env.PATH = [bin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter);

  const id = "chat-codex";
  await assert.rejects(runCliAgent({ chatId: id, prompt: "Hi" }), (error: unknown) => error instanceof CliAgentError && /not installed/.test(error.message));
  standIn(bin, "codex");
  forgetCliState();
  process.env.STANDIN_SIGNED = "no";
  await assert.rejects(runCliAgent({ chatId: id, prompt: "Hi" }), (error: unknown) => error instanceof CliAgentError && error.code === "not_signed_in" && /not signed in/.test(error.message));
  delete process.env.STANDIN_SIGNED;
  forgetCliState();
  delete process.env.HOST_DESKTOP;
  await assert.rejects(runCliAgent({ chatId: id, prompt: "Hi" }), (error: unknown) => error instanceof CliAgentError && error.code === "not_available");
  assert.equal(cliAgentsEnabled({}), false);
  process.env.HOST_DESKTOP = "1";
  writeChat({ ...readChat(id), projectId: null });
  await assert.rejects(runCliAgent({ chatId: id, prompt: "Hi" }), (error: unknown) => error instanceof CliAgentError && error.code === "no_folder");
  assert.equal(readChat(id).messages.length, 0, "refusals leave the window untouched");
  teardown(bin);
  delete process.env.HOST_SEARCH_PATH_ONLY;
  process.env.PATH = originalPath;
});

test("a window left working by a closed app is settled", () => {
  const { bin } = setup("claude");
  writeChat({
    id: "orphan",
    title: "Orphan",
    projectId: null,
    status: "working",
    agent: "claude",
    messages: [{ id: "m", role: "assistant", text: "", at: "now", steps: [], live: true }],
  });
  settleOrphans(listChats());
  const chat = readChat("orphan");
  assert.equal(chat.status, "idle");
  assert.equal(chat.messages[0].live, false);
  assert.match(chat.messages[0].text, /closed before this finished/);
  teardown(bin);
});

test("a sign-in finishes on its own and the row updates without pressing anything", { skip: !posix }, async () => {
  const { bin } = setup("claude");
  standIn(bin, "claude");
  const rowFor = async () => (await listAccounts(true)).find((row) => row.id === "claude")!;
  const settle = async () => {
    for (let i = 0; i < 60 && (await rowFor()).waiting; i++) await new Promise((resolve) => setTimeout(resolve, 50));
  };

  process.env.STANDIN_SIGNED = "no";
  forgetCliState();
  launchCliLogin("claude");
  await settle();
  let row = await rowFor();
  assert.equal(row.waiting, false);
  assert.equal(row.signedIn, false);
  assert.match(row.error || "", /did not finish signing in/);

  delete process.env.STANDIN_SIGNED;
  launchCliLogin("claude");
  await settle();
  row = await rowFor();
  assert.equal(row.signedIn, true);
  assert.equal(row.error, null);
  teardown(bin);
});

test("the window shows what the person typed while the agent gets the hand-off instructions", { skip: !posix }, async () => {
  const { bin, log } = setup("codex");
  standIn(bin, "codex");
  await runCliAgent({ chatId: "chat-codex", prompt: "From A:\n\nwork\n\nSame folder rules. DONE?", shown: "From A:\n\nwork" });
  assert.equal(readChat("chat-codex").messages[0].text, "From A:\n\nwork");
  assert.match(calls(log)[0].input, /Same folder rules/);
  teardown(bin);
});

test("renaming a chat window saves the new name and rejects an empty one", async () => {
  setup("claude");
  writeChat({ id: "r1", title: "Old name", projectId: null, status: "idle", messages: [] });
  const rename = (title: string) =>
    chatsPost(new Request("http://127.0.0.1:3847/api/chats", { method: "POST", headers: { host: "127.0.0.1:3847" }, body: JSON.stringify({ chatId: "r1", canvasId: "workspace", title }) }));
  assert.equal((await rename("  Release   helper ")).status, 200);
  assert.equal(readChat("r1").title, "Release helper");
  assert.equal((await rename("   ")).status, 400);
  assert.equal(readChat("r1").title, "Release helper");
  for (const key of ["HOST_VAULT", "STANDIN_LOG", "PORT", "HOST_DESKTOP"]) delete process.env[key];
});

test("deleting a chat removes it, its canvas card, its flows, and the pairing", async () => {
  setup("claude");
  for (const id of ["d1", "d2"]) writeChat({ id, title: id, projectId: null, status: "idle", messages: [] });
  writeChat({ ...readChat("d2"), partner: "d1" });
  const canvas = readCanvas("workspace");
  canvas.nodes.push({ id: "node-d1", kind: "chat", title: "d1", x: 0, y: 0, w: 300, h: 300, z: 1, chatId: "d1" });
  canvas.nodes.push({ id: "node-d2", kind: "chat", title: "d2", x: 0, y: 0, w: 300, h: 300, z: 2, chatId: "d2" });
  canvas.edges.push({ id: "edge-1", from: "node-d1", to: "node-d2" });
  writeCanvas(canvas);
  const del = (chatId: string) =>
    chatsDelete(new Request("http://127.0.0.1:3847/api/chats", { method: "DELETE", headers: { host: "127.0.0.1:3847" }, body: JSON.stringify({ chatId, canvasId: "workspace" }) }));
  assert.equal((await del("d1")).status, 200);
  assert.equal(listChats().some((chat) => chat.id === "d1"), false);
  assert.equal(readChat("d2").partner, undefined);
  const after = readCanvas("workspace");
  assert.equal(after.nodes.some((node) => node.chatId === "d1"), false);
  assert.equal(after.edges.length, 0);
  assert.equal((await del("d1")).status >= 400, true, "already gone");
  for (const key of ["HOST_VAULT", "STANDIN_LOG", "PORT", "HOST_DESKTOP"]) delete process.env[key];
});

test("a conversation prompt names the room, the others, the folder, and what was said", () => {
  const messages = [
    { id: "1", role: "user" as const, text: "Is the pricing page done?", at: "" },
    { id: "2", role: "agent" as const, text: "Almost, the footer is missing.", at: "", title: "Builder", by: "Claude Code" },
  ];
  const prompt = roomPrompt({
    room: { title: "Pricing review", messages },
    me: { chatId: "b", title: "Reviewer", account: "Codex" },
    others: [{ chatId: "a", title: "Builder", account: "Claude Code" }],
    project: { name: "Northline", folder: "/work/northline" },
    canWork: true,
  });
  assert.match(prompt, /You are Reviewer \(Codex\)/);
  assert.match(prompt, /"Pricing review"/);
  assert.match(prompt, /Builder \(Claude Code\)/);
  assert.match(prompt, /\/work\/northline/);
  assert.match(prompt, /Never ask the person for a screenshot/);
  assert.match(prompt, /Person: Is the pricing page done\?/);
  assert.match(prompt, /Builder \(Claude Code\): Almost/);
  const chatOnly = roomPrompt({ room: { title: "r", messages }, me: { chatId: "b", title: "Chat", account: "ChatGPT" }, others: [], project: { name: "N", folder: null }, canWork: false });
  assert.match(chatOnly, /cannot open files/);
  assert.match(chatOnly, /nobody else yet/);
  assert.match(transcriptText([{ id: "x", role: "user", text: "a".repeat(20000), at: "" }]).slice(0, 10), /^Person: a/);
});

test("a conversation runs each member in turn and keeps the transcript", { skip: !posix }, async () => {
  const { bin } = setup("claude");
  standIn(bin, "claude");
  const call = (body: Record<string, unknown>) =>
    roomsPost(new Request("http://127.0.0.1:3847/api/rooms", { method: "POST", headers: { host: "127.0.0.1:3847" }, body: JSON.stringify({ canvasId: "workspace", ...body }) }));
  writeChat({ id: "plain", title: "No account", projectId: null, status: "idle", messages: [] });
  assert.equal((await call({ action: "create", members: ["plain"] })).status, 400, "an agent needs an account to join");
  const made = (await (await call({ action: "create", title: "Standup", members: ["chat-claude"] })).json()) as { createdRoom: string };
  const roomId = made.createdRoom;
  assert.equal((await call({ action: "say", roomId, text: "Make a file" })).status, 200);
  assert.equal((await call({ action: "turn", roomId, chatId: "chat-claude" })).status, 200);
  const room = (await import("../lib/vault")).readRoom(roomId);
  assert.deepEqual(room.messages.map((message) => message.role), ["user", "agent"]);
  assert.equal(room.messages[1].chatId, "chat-claude");
  assert.match(room.messages[1].text, /Wrote the file/);
  const own = readChat("chat-claude").messages[0];
  assert.match(own.text, /^In “Standup”: Make a file/, "the agent's own window shows a short note, not the whole prompt");
  assert.equal((await call({ action: "rename", roomId, title: "  Daily   sync " })).status, 200);
  assert.equal((await import("../lib/vault")).readRoom(roomId).title, "Daily sync");
  // Deleting an agent removes it from the room, and the room keeps its history.
  await chatsDelete(new Request("http://127.0.0.1:3847/api/chats", { method: "DELETE", headers: { host: "127.0.0.1:3847" }, body: JSON.stringify({ chatId: "chat-claude", canvasId: "workspace" }) }));
  assert.deepEqual((await import("../lib/vault")).readRoom(roomId).members, []);
  assert.equal((await import("../lib/vault")).readRoom(roomId).messages.length, 2);
  teardown(bin);
});

test("the agent in a conversation is the same session as its own window", { skip: !posix }, async () => {
  const { bin, log } = setup("claude");
  standIn(bin, "claude");
  const call = (body: Record<string, unknown>) =>
    roomsPost(new Request("http://127.0.0.1:3847/api/rooms", { method: "POST", headers: { host: "127.0.0.1:3847" }, body: JSON.stringify({ canvasId: "workspace", ...body }) }));
  const { createdRoom: roomId } = (await (await call({ action: "create", title: "Sync", members: ["chat-claude"] })).json()) as { createdRoom: string };
  await call({ action: "say", roomId, text: "First question" });
  await call({ action: "turn", roomId, chatId: "chat-claude" });
  const session = readChat("chat-claude").session?.id;
  assert.ok(session, "the window now has a session");
  // Talking to the window directly resumes that very session.
  await runCliAgent({ chatId: "chat-claude", prompt: "Direct question" });
  // Back in the room, it resumes it again, and only hears what it has not seen.
  await call({ action: "say", roomId, text: "Second question" });
  await call({ action: "turn", roomId, chatId: "chat-claude" });
  const runs = calls(log);
  assert.equal(runs.length, 3);
  assert.equal(runs[0].args.includes("--resume"), false);
  for (const run of runs.slice(1)) assert.equal(run.args[run.args.indexOf("--resume") + 1], session);
  assert.match(runs[2].input, /since you last spoke here/);
  assert.doesNotMatch(runs[2].input, /First question/);
  assert.match(runs[2].input, /Second question/);
  assert.equal(readChat("chat-claude").messages.length, 6, "all three exchanges live in one window");
  teardown(bin);
});

test("Linux looks in the folders a launcher entry's short PATH leaves out", () => {
  const dirs = searchDirs({ PATH: "/usr/bin", npm_config_prefix: "/opt/npm-global", PNPM_HOME: "/home/x/pn" }, "linux", "/home/x");
  for (const dir of ["/usr/local/bin", "/snap/bin", "/home/linuxbrew/.linuxbrew/bin", "/home/x/.cargo/bin", "/opt/npm-global/bin", "/home/x/pn"]) {
    assert.ok(dirs.includes(dir), dir);
  }
  assert.equal(new Set(dirs).size, dirs.length);
});

test("only the git and gh wildcard rules pass the allow-rule check; other wildcards stay blocked", () => {
  assert.deepEqual([...GIT_ALLOW_RULES], ["Bash(git *)", "Bash(gh *)"]);
  for (const rule of GIT_ALLOW_RULES) assert.equal(validAllowRule(rule), true);
  for (const rule of ["Bash(*)", "Bash(rm *)", "Bash(git:*)", "Bash(git *) ", "Bash(git*)", "Bash(git **)", "Bash(gh)", "Bash(ls *)", "Write(/tmp/*)", "WebFetch(domain:*)", "Bash(git status)\nBash(*)"]) {
    assert.equal(validAllowRule(rule), rule === "Bash(gh)", rule);
  }
  assert.equal(validAllowRule("Bash(git status)"), true, "one exact command is still fine");
  assert.equal(validAllowRule("mcp__github__get_file"), true);
});

test("Claude Code starts with git and gh rules only in a project that allows them", { skip: !posix }, async () => {
  const { bin, log, chat } = setup("claude");
  standIn(bin, "claude");
  await runCliAgent({ chatId: chat.id, prompt: "first" });
  setProjectAllowGit(chat.projectId!, true);
  assert.equal(listProjects().find((item) => item.id === chat.projectId)?.allowGit, true);
  await runCliAgent({ chatId: chat.id, prompt: "second", allow: ["Bash(git status)", "Bash(rm *)"] });
  const [off, on] = calls(log);
  assert.equal(off.args.includes("--allowedTools"), false, "off by default");
  const allowed = on.args.flatMap((arg, i) => (on.args[i - 1] === "--allowedTools" ? [arg] : []));
  assert.deepEqual(allowed, ["Bash(git *)", "Bash(gh *)", "Bash(git status)"], "git, gh and the approved exact rule; the wildcard rule is dropped");
  setProjectAllowGit(chat.projectId!, false);
  assert.equal(listProjects().find((item) => item.id === chat.projectId)?.allowGit, undefined);
  teardown(bin);
});

test("Codex starts in the project with network on and its .git folder writable", { skip: !posix }, async () => {
  const { bin, log, folder, chat } = setup("codex");
  standIn(bin, "codex");
  const { execFileSync } = await import("node:child_process");
  execFileSync("git", ["init", "-q"], { cwd: folder });
  await runCliAgent({ chatId: chat.id, prompt: "one" });
  await runCliAgent({ chatId: chat.id, prompt: "two", codexNetwork: false });
  const [first, second] = calls(log);
  const real = fs.realpathSync(folder);
  assert.deepEqual(first.args.slice(0, 3), ["exec", "--cd", folder]);
  assert.ok(first.args.includes("sandbox_workspace_write.network_access=true"));
  assert.ok(first.args.includes(`sandbox_workspace_write.writable_roots=['${path.join(real, ".git")}']`));
  assert.deepEqual(second.args.slice(0, 2), ["exec", "resume"]);
  assert.ok(second.args.includes("sandbox_workspace_write.network_access=false"), "the Settings switch turns it off");
  assert.ok(second.args.includes(`sandbox_workspace_write.writable_roots=['${path.join(real, ".git")}']`), "a resumed session keeps the git folder writable");
  teardown(bin);
});

test("the room prompt tells Claude Code when git and gh are allowed", () => {
  const base = { room: { title: "R", messages: [] }, me: { chatId: "a", title: "A", account: "Claude Code" }, others: [], project: { name: "P", folder: "/p" }, canWork: true, agent: "claude" };
  assert.match(roomPrompt({ ...base, allowGit: true }), /allowed git and gh/);
  assert.doesNotMatch(roomPrompt(base), /allowed git and gh/);
  assert.doesNotMatch(roomPrompt({ ...base, agent: "codex", allowGit: true }), /allowed git and gh/);
});

test("with worktrees on, the room prompt names the agent's own worktree, not the main project folder", { skip: !posix }, async () => {
  const { execFileSync } = await import("node:child_process");
  const { bin, log, folder, chat } = setup("claude");
  standIn(bin, "claude");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=a@b.c", "-c", "user.name=t", ...args], { cwd: folder, stdio: "ignore" });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  const { saveSettings, readRoom } = await import("../lib/vault");
  const call = (body: Record<string, unknown>) =>
    roomsPost(new Request("http://127.0.0.1:3847/api/rooms", { method: "POST", headers: { host: "127.0.0.1:3847" }, body: JSON.stringify({ canvasId: "workspace", ...body }) }));
  const made = (await (await call({ action: "create", title: "Wt", members: [chat.id] })).json()) as { createdRoom: string };
  await call({ action: "say", roomId: made.createdRoom, text: "Go" });

  await call({ action: "turn", roomId: made.createdRoom, chatId: chat.id });
  assert.ok(calls(log)[0].input.includes(`in the folder ${folder}`), "worktrees off: the project folder");

  saveSettings({ worktrees: true });
  await call({ action: "turn", roomId: made.createdRoom, chatId: chat.id, again: true });
  const run = calls(log)[1];
  const tree = path.join(path.dirname(fs.realpathSync(folder)), `${path.basename(folder)}-agenticroom-worktrees`, chat.id);
  assert.ok(fs.existsSync(tree), "the worktree was made");
  assert.equal(fs.realpathSync(run.cwd), fs.realpathSync(tree), "the agent runs in its worktree");
  assert.ok(run.input.includes(`in the folder ${fs.realpathSync(tree)}`) || run.input.includes(`in the folder ${tree}`), "the prompt names the worktree");
  assert.equal(run.input.includes(`in the folder ${folder}.`), false, "and not the main project folder");
  assert.ok(readRoom(made.createdRoom).messages.length >= 3);
  fs.rmSync(path.dirname(tree), { recursive: true, force: true });
  teardown(bin);
});
