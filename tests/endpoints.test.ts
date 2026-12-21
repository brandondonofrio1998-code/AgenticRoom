import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { POST as accountsPost } from "../app/api/accounts/route";
import {
  allowedEndpointUrl,
  discoverLocal,
  endpointReply,
  normalizeBaseUrl,
  probeEndpoint,
  stripThinking,
  visionByName,
} from "../lib/accounts/endpoints";
import { isAgent, readAccounts } from "../lib/accounts/secrets";
import { accountName, isConnected } from "../lib/accounts/connect";
import { runAgent } from "../lib/agent/run";
import { loadImages, saveImage } from "../lib/attachments";
import { readChat, resetVault, writeChat } from "../lib/vault";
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
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

function freshVault(): void {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "endpoint-vault-"));
  resetVault();
}

type Seen = { url: string; auth: string; body: Record<string, unknown> };

/** A stand-in for Ollama: the same paths and event format as the real server, answering as Qwen3 does, with a think block first. */
function fakeOllama(port: number, seen: Seen[], opts: { slow?: boolean; wholeJson?: boolean; key?: string } = {}) {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const auth = String(req.headers.authorization || "");
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      seen.push({ url: req.url || "", auth, body });
      if (opts.key && auth !== `Bearer ${opts.key}`) {
        res.writeHead(401).end("{}");
        return;
      }
      if (req.url === "/v1/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ object: "list", data: [{ id: "qwen3:0.6b", object: "model" }, { id: "qwen2.5vl:3b" }, { id: "nomic-embed-text" }] }));
      } else if (req.url === "/api/show") {
        const caps = body.model === "qwen2.5vl:3b" ? ["completion", "vision"] : ["completion"];
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ capabilities: caps }));
      } else if (req.url === "/v1/chat/completions") {
        if (opts.wholeJson) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ choices: [{ message: { content: "<think>hmm</think>Whole answer" } }] }));
          return;
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        const pieces = ["<think>", "Let me think", "</think>\n\n", "Hello ", "from ", "Qwen"];
        let i = 0;
        const next = () => {
          if (i >= pieces.length) {
            res.write("data: [DONE]\n\n");
            res.end();
            return;
          }
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: pieces[i++] } }] })}\n\n`);
          setTimeout(next, opts.slow ? 400 : 1);
        };
        next();
      } else {
        res.writeHead(404).end("{}");
      }
    });
  });
  return new Promise<http.Server>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

const close = (server: http.Server) => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });

test("addresses are cleaned up and only safe ones are allowed", () => {
  assert.equal(normalizeBaseUrl("localhost:11434"), "http://localhost:11434/v1");
  assert.equal(normalizeBaseUrl("http://127.0.0.1:1234/v1/chat/completions"), "http://127.0.0.1:1234/v1");
  assert.equal(normalizeBaseUrl("https://openrouter.ai/api/v1/"), "https://openrouter.ai/api/v1");
  assert.throws(() => normalizeBaseUrl("ftp://x"), /http/);
  assert.throws(() => normalizeBaseUrl("http://user:pw@host/v1"), /key box/);
  assert.equal(allowedEndpointUrl("http://127.0.0.1:11434/v1"), true);
  assert.equal(allowedEndpointUrl("http://192.168.1.20:8080/v1"), true);
  assert.equal(allowedEndpointUrl("http://my-pc:8080/v1"), true);
  assert.equal(allowedEndpointUrl("https://api.together.xyz/v1"), true);
  assert.equal(allowedEndpointUrl("http://api.together.xyz/v1"), false, "plain http over the internet is refused");
  assert.equal(allowedEndpointUrl("http://169.254.169.254/v1"), false, "cloud metadata is never reachable");
  assert.equal(allowedEndpointUrl("https://169.254.169.254/latest"), false);
});

test("reasoning blocks are stripped and vision is guessed from names", () => {
  assert.equal(stripThinking("<think>a\nb</think>\n\nAnswer"), "Answer");
  assert.equal(stripThinking("<think>still thinking"), "");
  assert.equal(stripThinking("plain"), "plain");
  assert.equal(visionByName("qwen2.5vl:3b"), true);
  assert.equal(visionByName("llava:7b"), true);
  assert.equal(visionByName("qwen3:0.6b"), false);
  assert.equal(visionByName("llama3.1:8b"), false);
});

test("a running server is found on its usual port, listing models and which can see", async () => {
  const seen: Seen[] = [];
  // A developer may already run a real Ollama on this port; then the real one is what gets found.
  const server = await fakeOllama(11434, seen).catch(() => null);
  try {
    const found = await discoverLocal();
    const ollama = found.find((item) => item.kind === "ollama");
    assert.ok(ollama, "Ollama was found");
    if (server) {
      assert.deepEqual(ollama.models.map((m) => m.id), ["qwen3:0.6b", "qwen2.5vl:3b"], "embedding models are left out");
      assert.deepEqual(ollama.vision, ["qwen2.5vl:3b"]);
    }
  } finally {
    if (server) await close(server);
  }
});

test("a stream is read piece by piece, thinking is hidden, and the key is sent", async () => {
  const seen: Seen[] = [];
  const server = await fakeOllama(18101, seen, { key: "k-secret" });
  try {
    const base = "http://127.0.0.1:18101/v1";
    await assert.rejects(probeEndpoint(base, ""), /refused the key/);
    const probe = await probeEndpoint(base, "k-secret");
    assert.equal(probe.models.length, 2);
    const partial: string[] = [];
    const text = await endpointReply({ baseUrl: base, apiKey: "k-secret", model: "qwen3:0.6b", name: "Fake", vision: [] }, "hi", [{ role: "user", text: "earlier" }, { role: "assistant", text: "yes" }], [], (t) => partial.push(t));
    assert.equal(text, "Hello from Qwen");
    assert.deepEqual(partial.at(-1), "Hello from Qwen");
    assert.ok(partial.every((p) => !p.includes("think")), "reasoning never shows");
    const chat = seen.find((item) => item.url === "/v1/chat/completions")!;
    assert.equal(chat.body.stream, true);
    assert.equal((chat.body.messages as { role: string }[]).length, 4, "system + 2 history + prompt");
    await assert.rejects(
      endpointReply({ baseUrl: base, apiKey: "k-secret", model: "qwen3:0.6b", name: "Fake", vision: [] }, "hi", [], loadImagesFor()),
      /cannot look at pictures/,
    );
  } finally {
    await close(server);
  }
});

function loadImagesFor() {
  freshVault();
  return loadImages([saveImage("p.png", PNG).id]);
}

test("a server that ignores streaming still answers, and a dead server says so plainly", async () => {
  const seen: Seen[] = [];
  const server = await fakeOllama(18102, seen, { wholeJson: true });
  try {
    const text = await endpointReply({ baseUrl: "http://127.0.0.1:18102/v1", apiKey: "", model: "qwen3:0.6b", name: "Fake", vision: [] }, "hi", [], []);
    assert.equal(text, "Whole answer");
  } finally {
    await close(server);
  }
  await assert.rejects(
    endpointReply({ baseUrl: "http://127.0.0.1:18102/v1", apiKey: "", model: "m", name: "Fake", vision: [] }, "hi", [], []),
    /Could not reach Fake/,
  );
  await assert.rejects(probeEndpoint("http://127.0.0.1:18102/v1", ""), /Could not reach/);
});

test("stopping keeps what was written so far", async () => {
  const server = await fakeOllama(18103, [], { slow: true });
  try {
    const stopper = new AbortController();
    const text = await endpointReply(
      { baseUrl: "http://127.0.0.1:18103/v1", apiKey: "", model: "qwen3:0.6b", name: "Fake", vision: [] },
      "hi", [], [], (t) => { if (t.includes("Hello")) stopper.abort(new Error("stopped")); }, 5000, stopper.signal,
    );
    assert.match(text || "", /^Hello[\s\S]*\(Stopped\.\)$/);
  } finally {
    await close(server);
  }
});

test("adding a server through the API makes it an account that a window can answer with, streaming into the chat", async () => {
  freshVault();
  const seen: Seen[] = [];
  const server = await fakeOllama(18104, seen);
  try {
    const call = (body: object) => accountsPost(new Request("http://127.0.0.1:3847/api/accounts", { method: "POST", body: JSON.stringify(body), headers: { host: "127.0.0.1:3847" } }));
    const refused = await call({ action: "endpoint-add", kind: "custom", name: "Nope", baseUrl: "http://example.com/v1" });
    assert.equal(refused.status, 400, "plain http to the internet is refused");
    const added = (await (await call({ action: "endpoint-add", kind: "ollama", name: "My Ollama", baseUrl: "127.0.0.1:18104" })).json()) as { id: string; accounts: { id: string; model: string; endpoint?: { vision: boolean; local: boolean }; signedIn: boolean }[] };
    assert.equal(added.id, "local:my-ollama");
    const row = added.accounts.find((a) => a.id === added.id)!;
    assert.equal(row.signedIn, true);
    assert.equal(row.endpoint?.local, true);
    assert.equal(row.endpoint?.vision, false);
    assert.equal(isAgent("local:my-ollama"), true);
    assert.equal(isAgent("local:../etc"), false);
    assert.equal(isConnected("local:my-ollama"), true);
    assert.equal(accountName("local:my-ollama"), "My Ollama");
    const dup = await call({ action: "endpoint-add", kind: "ollama", name: "Again", baseUrl: "http://127.0.0.1:18104/v1" });
    assert.equal(dup.status, 400, "the same server twice is refused");
    assert.ok(!JSON.stringify(added).includes("apiKey"), "keys never leave the server");

    const picked = await call({ action: "model", provider: "local:my-ollama", model: "qwen2.5vl:3b" });
    assert.equal(picked.status, 200);
    assert.equal((await call({ action: "model", provider: "local:my-ollama", model: "nope" })).status, 400);

    writeChat({ id: "qchat", title: "Q", projectId: null, status: "idle", messages: [], agent: "local:my-ollama" } as ChatDoc);
    const images = loadImages([saveImage("p.png", PNG).id]);
    await runAgent({ chatId: "qchat", canvasId: "workspace", prompt: "what is this?", images, settings });
    const chat = readChat("qchat");
    assert.equal(chat.status, "idle");
    assert.equal(chat.messages.length, 2);
    const answer = chat.messages[1];
    assert.equal(answer.text, "Hello from Qwen");
    assert.equal(answer.by, "My Ollama");
    assert.equal(answer.live, false);
    assert.equal(chat.messages[0].images?.length, 1);
    const sent = (seen.filter((s) => s.url === "/v1/chat/completions").at(-1)!.body.messages as { content: unknown }[]).at(-1)!.content as { type: string }[];
    assert.equal(sent[1].type, "image_url");

    // A text-only model refuses pictures with a plain message and keeps the person's words.
    await call({ action: "model", provider: "local:my-ollama", model: "qwen3:0.6b" });
    await runAgent({ chatId: "qchat", canvasId: "workspace", prompt: "again", images, settings });
    const after = readChat("qchat");
    assert.equal(after.status, "idle");
    assert.match(after.messages.at(-1)!.text, /cannot look at pictures/);
    assert.equal(after.messages.at(-2)!.images?.length, 1);

    // Removing it signs the window out: nothing falls back to another agent.
    await call({ action: "signout", provider: "local:my-ollama" });
    assert.equal(readAccounts().endpoints.length, 0);
    await assert.rejects(runAgent({ chatId: "qchat", canvasId: "workspace", prompt: "x", settings }), /not signed in/);
  } finally {
    await close(server);
  }
});

test("a server that goes away shows as not reachable and comes back on refresh", async () => {
  freshVault();
  const seen: Seen[] = [];
  let server = await fakeOllama(18105, seen);
  const call = (body: object) => accountsPost(new Request("http://127.0.0.1:3847/api/accounts", { method: "POST", body: JSON.stringify(body), headers: { host: "127.0.0.1:3847" } }));
  await call({ action: "endpoint-add", kind: "custom", name: "Box", baseUrl: "http://127.0.0.1:18105/v1" });
  await close(server);
  let rows = ((await (await call({ action: "endpoint-refresh", provider: "local:box" })).json()) as { accounts: { id: string; signedIn: boolean; error: string | null }[] }).accounts;
  assert.equal(rows.find((r) => r.id === "local:box")!.signedIn, false);
  assert.match(rows.find((r) => r.id === "local:box")!.error || "", /Could not reach/);
  server = await fakeOllama(18105, seen);
  try {
    rows = ((await (await call({ action: "endpoint-refresh", provider: "local:box" })).json()) as { accounts: { id: string; signedIn: boolean }[] }).accounts as never;
    assert.equal(rows.find((r) => r.id === "local:box")!.signedIn, true);
  } finally {
    await close(server);
  }
});
