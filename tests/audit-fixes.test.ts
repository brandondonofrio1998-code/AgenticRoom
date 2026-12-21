import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { POST as projectsPost, DELETE as projectsDelete } from "../app/api/projects/route";
import { POST as settingsPost } from "../app/api/settings/route";
import { PUT as canvasPut } from "../app/api/canvas/route";
import { POST as nodesPost, PATCH as nodesPatch, DELETE as nodesDelete } from "../app/api/nodes/route";
import { POST as terminalPost } from "../app/api/terminal/route";
import { GET as previewGet } from "../app/api/preview/route";
import { POST as roomsPost } from "../app/api/rooms/route";
import { inside } from "../lib/paths";
import { ChatBusyError, runAgent } from "../lib/agent/run";
import { writeAccounts, emptyAccounts } from "../lib/accounts/secrets";
import { CACHE_MS, FAILED_CACHE_MS, checkUpdates, forgetUpdateCheck } from "../lib/updates";
import { addProject, listChats, listProjects, readChat, readRoom, readSettings, readState, resetVault, saveSettings, vaultRoot, writeChat, writeRoom } from "../lib/vault";
import type { ChatDoc, Settings } from "../lib/types";

const settings: Settings = {
  provider: "local",
  compatibleBaseUrl: "",
  compatibleModel: "",
  compatibleKey: "",
  plugins: { notes: true, terminal: true, web: true, flows: true, cards: true },
  updateFeedUrl: "",
  theme: "phosphor",
  colorMode: "system",
  worktrees: false,
  codexNetwork: true,
};

function freshVault(): string {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "audit-vault-"));
  resetVault();
  return process.env.HOST_VAULT;
}

const HOST = "127.0.0.1:3847";
const req = (route: string, method: string, body: unknown, origin?: string) =>
  new Request(`http://${HOST}/api/${route}`, {
    method,
    headers: { host: HOST, "content-type": "text/plain", ...(origin ? { origin } : {}) },
    body: JSON.stringify(body),
  });
const EVIL = "https://evil.example";

function walkRoutes(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkRoutes(full, out);
    else if (entry.name === "route.ts") out.push(full);
  }
  return out;
}

test("every route that changes anything checks where the request came from", () => {
  const unguarded: string[] = [];
  for (const file of walkRoutes(path.join(process.cwd(), "app", "api"))) {
    const source = fs.readFileSync(file, "utf8");
    const handlers = [...source.matchAll(/export async function (POST|PUT|PATCH|DELETE)\(/g)];
    for (const match of handlers) {
      const start = match.index!;
      const next = source.indexOf("\nexport ", start + 10);
      const body = source.slice(start, next === -1 ? undefined : next);
      if (!/sameOrigin\(|foreignRequest\(/.test(body)) unguarded.push(`${path.relative(process.cwd(), file)} ${match[1]}`);
    }
  }
  assert.deepEqual(unguarded, []);
});

test("projects, settings, canvas, windows and the terminal refuse another site", async () => {
  freshVault();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "audit-proj-"));
  assert.equal((await projectsPost(req("projects", "POST", { path: folder }, EVIL))).status, 403);
  assert.equal(listProjects().length, 0);
  const added = addProject({ path: folder });
  assert.equal((await projectsDelete(req("projects", "DELETE", { projectId: added.id }, EVIL))).status, 403);
  assert.equal(listProjects().length, 1);
  assert.equal((await settingsPost(req("settings", "POST", { theme: "amber" }, EVIL))).status, 403);
  assert.equal(readSettings().theme, "phosphor");
  assert.equal((await canvasPut(req("canvas", "PUT", { id: "workspace", nodes: [] }, EVIL))).status, 403);
  assert.equal((await nodesPost(req("nodes", "POST", { canvasId: "workspace", kind: "note" }, EVIL))).status, 403);
  assert.equal((await nodesPatch(req("nodes", "PATCH", { canvasId: "workspace", nodeId: "x", title: "y" }, EVIL))).status, 403);
  assert.equal((await nodesDelete(req("nodes", "DELETE", { canvasId: "workspace", nodeId: "x" }, EVIL))).status, 403);
  assert.equal((await terminalPost(req("terminal", "POST", { projectId: added.id, command: "ls" }, EVIL))).status, 403);
  // The same calls from the app's own page go through.
  assert.equal((await settingsPost(req("settings", "POST", { theme: "amber" }, `http://${HOST}`))).status, 200);
  assert.equal(readSettings().theme, "amber");
  // A page in a sandboxed frame sends the origin "null", which is not the app.
  assert.equal((await settingsPost(req("settings", "POST", { theme: "paper" }, "null"))).status, 403);
});

test("inside() refuses a link that points out of the folder", { skip: process.platform === "win32" }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "audit-root-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "audit-outside-"));
  fs.writeFileSync(path.join(outside, "secret.txt"), "secret");
  fs.writeFileSync(path.join(root, "ok.txt"), "ok");
  fs.symlinkSync(outside, path.join(root, "link"));
  fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "file-link"));
  assert.equal(inside(root, "ok.txt"), path.join(path.resolve(root), "ok.txt"));
  assert.equal(inside(root, "new/dir/file.txt"), path.join(path.resolve(root), "new/dir/file.txt"));
  assert.throws(() => inside(root, "link/secret.txt"), /leaves the vault/);
  assert.throws(() => inside(root, "link/not-yet.txt"), /leaves the vault/);
  assert.throws(() => inside(root, "file-link"), /leaves the vault/);
  assert.throws(() => inside(root, "../x"), /leaves the vault/);
});

test("the preview does not serve a file reached through a link, and is sandboxed", { skip: process.platform === "win32" }, async () => {
  freshVault();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "audit-site-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "audit-secret-"));
  fs.writeFileSync(path.join(outside, "secret.txt"), "secret");
  fs.mkdirSync(path.join(folder, "site"));
  fs.writeFileSync(path.join(folder, "site", "index.html"), "<p>hi</p>");
  fs.symlinkSync(path.join(outside, "secret.txt"), path.join(folder, "site", "leak.txt"));
  const project = addProject({ path: folder });
  const get = (file: string) => previewGet(new Request(`http://${HOST}/api/preview?project=${project.id}&file=${encodeURIComponent(file)}`, { headers: { host: HOST } }));
  const page = await get("site/index.html");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy") || "", /^sandbox/);
  assert.doesNotMatch(page.headers.get("content-security-policy") || "", /allow-same-origin/);
  assert.equal((await get("site/leak.txt")).status, 404);
});

test("one damaged file does not break the whole app", async () => {
  const vault = freshVault();
  fs.mkdirSync(path.join(vault, "chats"), { recursive: true });
  fs.mkdirSync(path.join(vault, "rooms"), { recursive: true });
  fs.writeFileSync(path.join(vault, "chats", "broken.json"), "{ not json");
  fs.writeFileSync(path.join(vault, "rooms", "broken.json"), "");
  fs.writeFileSync(path.join(vault, "canvases", "broken.json"), "[");
  fs.writeFileSync(path.join(vault, "settings.json"), "oops");
  const state = await readState();
  assert.equal(state.canvas.id.length > 0, true);
  assert.equal(state.settings.provider, "local");
});

test("writes leave no temporary files, and settings.json is private", { skip: process.platform === "win32" }, () => {
  const vault = freshVault();
  saveSettings({ theme: "amber", compatibleKey: "sk-secret" });
  const mode = fs.statSync(path.join(vault, "settings.json")).mode & 0o777;
  assert.equal(mode, 0o600);
  const stray: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (entry.name.endsWith(".tmp")) stray.push(entry.name);
    }
  };
  walk(vault);
  assert.deepEqual(stray, []);
});

test("a saved API key can be cleared, and is kept when left alone", () => {
  freshVault();
  saveSettings({ compatibleKey: "sk-secret" });
  saveSettings({ compatibleKey: "", theme: "paper" });
  assert.equal(readSettings().compatibleKey, "sk-secret");
  saveSettings({ clearKey: true });
  assert.equal(readSettings().compatibleKey, "");
});

test("a reset that cannot build its replacement keeps the vault", () => {
  const vault = freshVault();
  saveSettings({ theme: "amber" });
  const here = process.cwd();
  process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "audit-noseed-")));
  try {
    assert.throws(() => resetVault());
  } finally {
    process.chdir(here);
  }
  assert.equal(vaultRoot(), vault);
  assert.equal(readSettings().theme, "amber");
  assert.deepEqual(fs.readdirSync(path.dirname(vault)).filter((name) => name.startsWith(path.basename(vault) + ".")), []);
});

test("a failed update check is retried within seconds, a good one is cached", async () => {
  forgetUpdateCheck();
  const realFetch = globalThis.fetch;
  const realNow = Date.now;
  let calls = 0;
  let online = false;
  globalThis.fetch = (async () => {
    calls += 1;
    if (!online) throw new Error("offline");
    return new Response(JSON.stringify({ tag_name: "v99.0.0", body: "", html_url: "https://example.test" }), { status: 200 });
  }) as typeof fetch;
  let now = realNow();
  Date.now = () => now;
  try {
    assert.equal((await checkUpdates()).state, "unreachable");
    assert.equal((await checkUpdates()).state, "unreachable");
    assert.equal(calls, 1, "cached for a moment");
    online = true;
    now += FAILED_CACHE_MS + 1;
    assert.equal((await checkUpdates()).state, "available");
    now += FAILED_CACHE_MS + 1;
    await checkUpdates();
    assert.equal(calls, 2, "a good answer is cached for longer");
    now += CACHE_MS + 1;
    await checkUpdates();
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = realFetch;
    Date.now = realNow;
    forgetUpdateCheck();
  }
});

test("a room turn does not move the window to the room's project", async () => {
  freshVault();
  writeAccounts({ ...emptyAccounts(), deepseek: { apiKey: "sk-test-key-1234", model: "m", models: [{ id: "m", label: "m" }] } as never });
  const roomFolder = fs.mkdtempSync(path.join(os.tmpdir(), "audit-room-"));
  const ownFolder = fs.mkdtempSync(path.join(os.tmpdir(), "audit-own-"));
  fs.writeFileSync(path.join(roomFolder, "ROOMFILE.txt"), "x");
  fs.writeFileSync(path.join(ownFolder, "OWNFILE.txt"), "x");
  const roomProject = addProject({ path: roomFolder, name: "Room project" });
  const ownProject = addProject({ path: ownFolder, name: "Own project" });
  const chat: ChatDoc = { id: "chatds", title: "DS", projectId: ownProject.id, status: "idle", messages: [], agent: "deepseek" };
  writeChat(chat);
  writeRoom({ id: "room1", title: "R", projectId: roomProject.id, members: ["chatds"], messages: [{ id: "m1", role: "user", text: "hello", at: "2026-01-01T00:00:00.000Z" }] });
  const prompts: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    prompts.push(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 });
  }) as typeof fetch;
  try {
    const turn = await roomsPost(req("rooms", "POST", { action: "turn", roomId: "room1", chatId: "chatds", canvasId: "workspace" }));
    assert.equal(turn.status, 200);
    assert.match(prompts[0], /ROOMFILE/, "the turn used the room's project");
    assert.equal(readChat("chatds").projectId, ownProject.id, "the window keeps its own project");
    prompts.length = 0;
    await runAgent({ chatId: "chatds", canvasId: "workspace", prompt: "direct", settings });
    assert.match(prompts[0], /OWNFILE/, "a direct chat uses the window's project");
    assert.doesNotMatch(prompts[0], /ROOMFILE/);
    assert.equal(readRoom("room1").messages.length, 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("two sends to a Claude Code or Codex window cannot both start", async () => {
  freshVault();
  process.env.HOST_ALLOW_CLI = "1";
  const chat: ChatDoc = { id: "chatcli", title: "CLI", projectId: null, status: "idle", messages: [], agent: "claude" };
  writeChat(chat);
  const first = runAgent({ chatId: "chatcli", canvasId: "workspace", prompt: "first", settings }).catch((error) => error);
  const second = runAgent({ chatId: "chatcli", canvasId: "workspace", prompt: "second", settings });
  await assert.rejects(second, ChatBusyError);
  await first;
  assert.ok(!readChat("chatcli").messages.some((message) => message.text === "second"));
  assert.equal(listChats().length, 1);
});
