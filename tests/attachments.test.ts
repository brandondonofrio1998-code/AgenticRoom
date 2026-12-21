import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GET as attachmentGet, POST as attachmentPost } from "../app/api/attachments/route";
import { POST as agentPost } from "../app/api/agent/route";
import { emptyAccounts, writeAccounts } from "../lib/accounts/secrets";
import { cliArgs } from "../lib/agent/cli";
import { runAgent } from "../lib/agent/run";
import { copyIntoProject, loadImages, saveImage, sniffImage } from "../lib/attachments";
import { roomPrompt } from "../lib/rooms";
import { addProject, readChat, resetVault, writeChat } from "../lib/vault";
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

// A real 1x1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

function freshVault(): void {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "attach-vault-"));
  resetVault();
}

test("only real pictures are accepted, judged by their bytes", () => {
  freshVault();
  assert.equal(sniffImage(PNG)?.mime, "image/png");
  assert.throws(() => saveImage("notes.png", Buffer.from("<script>alert(1)</script>")), /not a PNG/);
  assert.throws(() => saveImage("big.png", Buffer.concat([PNG, Buffer.alloc(9 * 1024 * 1024)])), /8 MB/);
  const saved = saveImage("My Photo!.PNG", PNG);
  assert.equal(saved.mime, "image/png");
  assert.match(saved.name, /^My Photo\.png$/);
  assert.equal(loadImages([saved.id])[0].base64, PNG.toString("base64"));
  assert.throws(() => loadImages(["../../etc/passwd"]), /no longer in the vault/);
  assert.throws(() => loadImages(["a", "b", "c", "d", "e"]), /at most 4/);
});

test("the attachments route stores a picture and serves it back with its own type", async () => {
  freshVault();
  const form = new FormData();
  form.append("file", new File([new Uint8Array(PNG)], "shot.png", { type: "image/png" }));
  const posted = await attachmentPost(new Request("http://127.0.0.1:3847/api/attachments", { method: "POST", body: form }));
  assert.equal(posted.status, 200);
  const { image } = (await posted.json()) as { image: { id: string } };
  const got = await attachmentGet(new Request(`http://127.0.0.1:3847/api/attachments?id=${image.id}`));
  assert.equal(got.headers.get("content-type"), "image/png");
  assert.equal(got.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await attachmentGet(new Request("http://127.0.0.1:3847/api/attachments?id=nope"))).status, 404);
  const bad = new FormData();
  bad.append("file", new File(["hello"], "x.png", { type: "image/png" }));
  assert.equal((await attachmentPost(new Request("http://127.0.0.1:3847/api/attachments", { method: "POST", body: bad }))).status, 400);
});

test("a signed-in API account is sent the picture as vision input and the message keeps it", async () => {
  freshVault();
  writeAccounts({ ...emptyAccounts(), kimi: { apiKey: "sk-test-key-1234", model: "m", models: [{ id: "m", name: "m" }] } as never });
  writeChat({ id: "kimichat", title: "K", projectId: null, status: "idle", messages: [], agent: "kimi" } as ChatDoc);
  const saved = saveImage("shot.png", PNG);
  const bodies: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: "I see a pixel" } }] }), { status: 200 });
  }) as typeof fetch;
  try {
    await runAgent({ chatId: "kimichat", canvasId: "workspace", prompt: "what is this?", images: loadImages([saved.id]), settings });
  } finally {
    globalThis.fetch = realFetch;
  }
  const sent = JSON.parse(bodies[0]).messages.at(-1).content;
  assert.equal(sent[0].type, "text");
  assert.equal(sent[1].type, "image_url");
  assert.match(sent[1].image_url.url, /^data:image\/png;base64,/);
  const user = readChat("kimichat").messages.find((message) => message.role === "user");
  assert.equal(user?.images?.[0].id, saved.id);
});

test("Deepseek and the local worker say plainly that they cannot see pictures", async () => {
  freshVault();
  writeAccounts({ ...emptyAccounts(), deepseek: { apiKey: "sk-test-key-1234", model: "m", models: [{ id: "m", name: "m" }] } as never });
  writeChat({ id: "dschat", title: "D", projectId: null, status: "idle", messages: [], agent: "deepseek" } as ChatDoc);
  writeChat({ id: "localchat", title: "L", projectId: null, status: "idle", messages: [] } as ChatDoc);
  const images = loadImages([saveImage("shot.png", PNG).id]);
  await assert.rejects(runAgent({ chatId: "dschat", canvasId: "workspace", prompt: "look", images, settings }), /Deepseek cannot look at pictures/);
  await assert.rejects(runAgent({ chatId: "localchat", canvasId: "workspace", prompt: "look", images, settings }), /local worker cannot look/);
});

test("Codex gets one -i per picture, each followed by a flag so the prompt is not swallowed", () => {
  const args = cliArgs("codex", undefined, [], ["/p/a.png", "/p/b.png"]);
  assert.deepEqual(args.slice(0, 6), ["exec", "-i", "/p/a.png", "-i", "/p/b.png", "--json"]);
  assert.equal(args.at(-1), "-");
  const resumed = cliArgs("codex", "0199aaaa-bbbb-cccc-dddd-eeeeffff0000", [], ["/p/a.png"]);
  assert.deepEqual(resumed.slice(0, 4), ["exec", "resume", "-i", "/p/a.png"]);
  assert.equal(resumed.at(-2), "0199aaaa-bbbb-cccc-dddd-eeeeffff0000");
  assert.ok(!cliArgs("claude", undefined, [], ["/p/a.png"]).includes("-i"));
});

test("pictures for Claude Code and Codex are copied into the project, out of git's way", () => {
  freshVault();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "attach-proj-"));
  const saved = saveImage("shot.png", PNG);
  const [file] = copyIntoProject([saved], folder);
  assert.ok(file.startsWith(path.join(folder, ".agenticroom", "attachments")));
  assert.ok(fs.readFileSync(file).equals(PNG));
  assert.equal(fs.readFileSync(path.join(folder, ".agenticroom", ".gitignore"), "utf8"), "*\n");
});

test("a Claude Code window is told where the picture is, and the agent route accepts picture-only messages", { skip: process.platform === "win32" }, async () => {
  freshVault();
  process.env.HOST_DESKTOP = "1";
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "attach-bin-"));
  const log = path.join(bin, "stdin.txt");
  fs.writeFileSync(
    path.join(bin, "claude"),
    `#!/usr/bin/env node
const fs = require("fs");
if (process.argv[2] === "auth") { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  fs.writeFileSync(${JSON.stringify(log)}, input);
  console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "seen" }));
});
`,
    { mode: 0o755 },
  );
  const savedPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${savedPath}`;
  try {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "attach-cli-proj-"));
    const project = addProject({ path: folder, name: "P" });
    writeChat({ id: "cc", title: "CC", projectId: project.id, status: "idle", messages: [], agent: "claude" } as ChatDoc);
    const saved = saveImage("shot.png", PNG);
    const response = await agentPost(
      new Request("http://127.0.0.1:3847/api/agent", {
        method: "POST",
        headers: { host: "127.0.0.1:3847" },
        body: JSON.stringify({ chatId: "cc", canvasId: "workspace", prompt: "", images: [saved.id] }),
      }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    const prompt = fs.readFileSync(log, "utf8");
    assert.match(prompt, /attached a picture/);
    assert.ok(prompt.includes(path.join(folder, ".agenticroom", "attachments")), prompt);
    assert.equal(readChat("cc").messages[0].images?.length, 1);
  } finally {
    process.env.PATH = savedPath;
  }
});

test("the room transcript mentions attached pictures", () => {
  const prompt = roomPrompt({
    room: { title: "R", messages: [{ id: "m", role: "user", text: "look", at: "", images: [{ id: "a", name: "a.png", mime: "image/png" }] }] },
    me: { chatId: "c", title: "Me", account: "Grok" },
    others: [],
    project: null,
    canWork: false,
  });
  assert.match(prompt, /Person: look \[attached a picture\]/);
});
