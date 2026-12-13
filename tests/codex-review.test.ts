import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GET as previewGet } from "../app/api/preview/route";
import { GET as siteGet } from "../app/api/site/[project]/[...path]/route";
import { addEndpoint, refreshEndpoint } from "../lib/accounts/connect";
import { endpointReply } from "../lib/accounts/endpoints";
import { emptyAccounts, readAccounts, writeAccounts } from "../lib/accounts/secrets";
import { settleOrphans } from "../lib/agent/cli-run";
import { runAgent } from "../lib/agent/run";
import { loopbackHost, sameOrigin } from "../lib/origin";
import { sitePath } from "../lib/site-path";
import { addProject, listChats, projectFiles, readChat, resetVault, writeChat } from "../lib/vault";
import type { ChatDoc, Settings } from "../lib/types";

const settings: Settings = {
  provider: "local",
  compatibleBaseUrl: "",
  compatibleModel: "",
  compatibleKey: "",
  plugins: { notes: true, terminal: true, web: true, flows: true, cards: true },
  updateFeedUrl: "",
  theme: "phosphor",
};
const HOST = "127.0.0.1:3847";

function freshVault(): string {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "codex-review-vault-"));
  resetVault();
  return process.env.HOST_VAULT;
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void;
function serve(port: number, handler: Handler): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => handler(req, res, raw));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
const close = (server: http.Server) => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
const models = (res: http.ServerResponse) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ data: [{ id: "m1" }] }));
};

function useEndpoint(port: number): void {
  const file = emptyAccounts();
  file.endpoints.push({ id: "local:fake", name: "Fake", kind: "custom", baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: "", model: "m1", models: [{ id: "m1" } as never], vision: [] } as never);
  writeAccounts(file);
}

test("F1: a window with no project never sees another project's files", async () => {
  freshVault();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "codex-proj-"));
  fs.mkdirSync(path.join(folder, "site"));
  fs.writeFileSync(path.join(folder, "README.md"), "SECRET-MARKER-123");
  const project = addProject({ path: folder });
  let sent = "";
  const server = await serve(18201, (req, res, body) => {
    if (req.url === "/v1/models") return models(res);
    sent += body;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}\n\ndata: [DONE]\n\n`);
  });
  try {
    useEndpoint(18201);
    writeChat({ id: "c1", title: "C", projectId: null, status: "idle", messages: [], agent: "local:fake" } as ChatDoc);
    await runAgent({ chatId: "c1", canvasId: "workspace", prompt: "hello", settings });
    assert.ok(sent.includes("hello"));
    assert.ok(!sent.includes("SECRET-MARKER-123"), "null project must not fall back to the first project");
    sent = "";
    await runAgent({ chatId: "c1", canvasId: "workspace", prompt: "hello", projectId: null, settings });
    assert.ok(!sent.includes("SECRET-MARKER-123"), "an explicit null stays null");
    await assert.rejects(runAgent({ chatId: "c1", canvasId: "workspace", prompt: "x", projectId: "gone", settings }), /project was removed/);
    sent = "";
    await runAgent({ chatId: "c1", canvasId: "workspace", prompt: "hello", projectId: project.id, settings });
    assert.ok(sent.includes("SECRET-MARKER-123"), "a real selection still works");
  } finally {
    await close(server);
  }
});

test("F2: polling does not settle a model server's answer that is still being written", async () => {
  freshVault();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const server = await serve(18202, (req, res) => {
    if (req.url === "/v1/models") return models(res);
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "partial" } }] })}\n\n`);
    void gate.then(() => res.end("data: [DONE]\n\n"));
  });
  try {
    useEndpoint(18202);
    writeChat({ id: "c2", title: "C", projectId: null, status: "idle", messages: [], agent: "local:fake" } as ChatDoc);
    const running = runAgent({ chatId: "c2", canvasId: "workspace", prompt: "go", settings });
    for (let i = 0; i < 50 && readChat("c2").status !== "working"; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(readChat("c2").status, "working");
    settleOrphans(listChats());
    const during = readChat("c2");
    assert.equal(during.status, "working");
    assert.ok(!JSON.stringify(during.messages).includes("closed before"));
    release();
    await running;
    assert.equal(readChat("c2").status, "idle");
    // With nothing running, an orphan is still settled.
    writeChat({ ...readChat("c2"), status: "working" });
    settleOrphans(listChats());
    assert.equal(readChat("c2").status, "idle");
  } finally {
    release();
    await close(server);
  }
});

test("F3: a plain JSON answer survives newlines, compact or indented", async () => {
  const answer = { choices: [{ message: { content: "Whole answer" } }] };
  for (const body of [JSON.stringify(answer) + "\n", JSON.stringify(answer, null, 2) + "\n"]) {
    const server = await serve(18203, (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(body);
    });
    try {
      const text = await endpointReply({ baseUrl: "http://127.0.0.1:18203/v1", apiKey: "", model: "m", name: "Fake", vision: [] }, "hi", [], []);
      assert.equal(text, "Whole answer");
    } finally {
      await close(server);
    }
  }
});

test("F4: a slow refresh does not bring back a server removed meanwhile, or undo other changes", async () => {
  freshVault();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const server = await serve(18204, (req, res) => {
    if (req.url === "/v1/models") void gate.then(() => models(res));
    else res.writeHead(404).end("{}");
  });
  try {
    useEndpoint(18204);
    const pending = refreshEndpoint("local:fake");
    await new Promise((r) => setTimeout(r, 50));
    const during = readAccounts();
    during.endpoints = [];
    during.deepseek = { apiKey: "sk-new", model: null, models: [] } as never;
    writeAccounts(during);
    release();
    await pending;
    const after = readAccounts();
    assert.equal(after.endpoints.length, 0, "removed server stays removed");
    assert.equal((after.deepseek as { apiKey?: string } | undefined)?.apiKey, "sk-new", "other changes survive");
  } finally {
    release();
    await close(server);
  }
});

test("F4: adding a server keeps accounts saved while it was being checked", async () => {
  freshVault();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const server = await serve(18205, (req, res) => {
    if (req.url === "/v1/models") void gate.then(() => models(res));
    else res.writeHead(404).end("{}");
  });
  try {
    writeAccounts(emptyAccounts());
    const pending = addEndpoint({ kind: "custom", name: "Late", baseUrl: "http://127.0.0.1:18205/v1", apiKey: "" });
    await new Promise((r) => setTimeout(r, 50));
    const during = readAccounts();
    during.kimi = { apiKey: "sk-kimi", model: null, models: [] } as never;
    writeAccounts(during);
    release();
    await pending;
    const after = readAccounts();
    assert.equal(after.endpoints.length, 1);
    assert.equal((after.kimi as { apiKey?: string } | undefined)?.apiKey, "sk-kimi");
  } finally {
    release();
    await close(server);
  }
});

test("F5: the file list counts empty folders against its limit", () => {
  freshVault();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "codex-empty-"));
  for (let i = 0; i < 500; i++) fs.mkdirSync(path.join(folder, `d${String(i).padStart(3, "0")}`));
  const project = addProject({ path: folder });
  assert.ok(projectFiles(project).length <= 400);
});

test("F6: relative assets in a multi-file preview resolve to the project's files", async () => {
  freshVault();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "codex-site-"));
  fs.mkdirSync(path.join(folder, "site", "css"), { recursive: true });
  fs.writeFileSync(path.join(folder, "site", "index.html"), '<html><head><title>x</title></head><body><link rel="stylesheet" href="css/styles.css"></body></html>');
  fs.writeFileSync(path.join(folder, "site", "css", "styles.css"), "body{color:red}");
  fs.writeFileSync(path.join(folder, "secret.txt"), "top");
  const project = addProject({ path: folder });

  const pageUrl = new URL(sitePath(project.id, "site/index.html"), "http://" + HOST);
  const cssUrl = new URL("css/styles.css", pageUrl);
  const [, , , id, ...rest] = cssUrl.pathname.split("/");
  assert.equal(decodeURIComponent(id), project.id);
  const css = await siteGet(new Request(cssUrl, { headers: { host: HOST } }), { params: Promise.resolve({ project: id, path: rest.map(decodeURIComponent) }) });
  assert.equal(css.status, 200);
  assert.equal(css.headers.get("content-type"), "text/css; charset=utf-8");
  assert.match(css.headers.get("content-security-policy") || "", /^sandbox/);
  assert.equal(await css.text(), "body{color:red}");
  const escape = await siteGet(new Request(`http://${HOST}/x`), { params: Promise.resolve({ project: project.id, path: ["..", "..", "etc", "passwd"] }) });
  assert.equal(escape.status, 404);

  // Older cards still link to the query-string address; their page gets a base so assets still load.
  const old = await previewGet(new Request(`http://${HOST}/api/preview?project=${project.id}&file=site/index.html`, { headers: { host: HOST } }));
  assert.match(await old.text(), new RegExp(`<base href="/api/site/${project.id}/site/">`));
});

test("F7: only requests addressed to this computer are answered", () => {
  const make = (host: string, origin?: string) => new Request("http://x/api/state", { method: "POST", headers: { host, ...(origin ? { origin } : {}) } });
  assert.equal(sameOrigin(make("127.0.0.1:3847")), true);
  assert.equal(sameOrigin(make("localhost:3847")), true);
  assert.equal(sameOrigin(make("192.168.1.9:3847")), false, "a LAN address is refused even without an Origin header");
  assert.equal(sameOrigin(make("192.168.1.9:3847", "http://192.168.1.9:3847")), false);
  assert.equal(sameOrigin(make("evil.example")), false, "a rebinding name is refused");
  process.env.AGENTICROOM_ALLOW_LAN = "1";
  try {
    assert.equal(loopbackHost("192.168.1.9:3847"), true, "opt-in only");
  } finally {
    delete process.env.AGENTICROOM_ALLOW_LAN;
  }
  const scripts = JSON.parse(fs.readFileSync("package.json", "utf8")).scripts as Record<string, string>;
  assert.ok(!/0\.0\.0\.0/.test(scripts.dev + scripts.start), "source-run servers listen on loopback");
});

test("B1: the branch clean-up workflow can never delete dev or main", () => {
  const text = fs.readFileSync(".github/workflows/delete-merged-branch.yml", "utf8");
  assert.match(text, /startsWith\(github\.event\.pull_request\.head\.ref, 'claude\/'\)/);
  assert.match(text, /head\.ref != 'dev'/);
  assert.doesNotMatch(text, /\|\| true/);
});
