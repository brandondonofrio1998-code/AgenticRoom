import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { POST as resetRoute } from "../app/api/vault/reset/route";
import { boundedHistory } from "../lib/agent/history";
import { ChatBusyError, runAgent } from "../lib/agent/run";
import { writeAccounts, emptyAccounts } from "../lib/accounts/secrets";
import { readChat, resetVault, writeChat } from "../lib/vault";
import type { ChatDoc, ChatMessage, Settings } from "../lib/types";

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

const msg = (id: string, role: "user" | "assistant", text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  role,
  text,
  at: "2026-01-01T00:00:00.000Z",
  steps: [],
  ...extra,
});

function deepseekVault(messages: ChatMessage[]): void {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "review-vault-"));
  resetVault();
  writeAccounts({ ...emptyAccounts(), deepseek: { apiKey: "sk-test-key-1234", model: "m", models: [{ id: "m", label: "m" }] } as never });
  const chat: ChatDoc = { id: "chatds", title: "DS", projectId: null, status: "idle", messages, agent: "deepseek" };
  writeChat(chat);
}

function stubFetch(handler: (body: { messages: { role: string; content: string }[] }) => Promise<void> | void): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    await handler(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

test("resetting the vault refuses a request from another site", async () => {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "review-vault-"));
  resetVault();
  const make = (origin?: string) =>
    new Request("http://127.0.0.1:3847/api/vault/reset", { method: "POST", headers: { host: "127.0.0.1:3847", ...(origin ? { origin } : {}) } });
  assert.equal((await resetRoute(make("https://evil.example"))).status, 403);
  assert.equal((await resetRoute(make("http://127.0.0.1:3847"))).status, 200);
  assert.equal((await resetRoute(make())).status, 200);
});

test("history keeps the newest turns, trims them, and skips unfinished ones", () => {
  const many = Array.from({ length: 50 }, (_, i) => msg(`m${i}`, i % 2 === 0 ? "user" : "assistant", `turn ${i}`));
  const turns = boundedHistory(many);
  assert.ok(turns.length <= 20);
  assert.equal(turns.at(-1)?.text, "turn 49");
  assert.equal(turns[0].role, "user");
  const big = boundedHistory([msg("a", "user", "x".repeat(10000)), msg("b", "assistant", "live", { live: true }), msg("c", "assistant", "")]);
  assert.equal(big.length, 1);
  assert.ok(big[0].text.length <= 4001);
});

test("an API-backed chat sends the earlier conversation", async () => {
  deepseekVault([msg("1", "user", "My name is Rae."), msg("2", "assistant", "Hi Rae.")]);
  let sent: { role: string; content: string }[] = [];
  const restore = stubFetch((body) => {
    sent = body.messages;
  });
  try {
    await runAgent({ chatId: "chatds", canvasId: "workspace", prompt: "What is my name?", settings });
  } finally {
    restore();
  }
  const roles = sent.map((m) => m.role);
  assert.deepEqual(roles, ["system", "user", "assistant", "user"]);
  assert.equal(sent[1].content, "My name is Rae.");
  assert.match(sent[3].content, /What is my name\?/);
});

test("overlapping sends to one chat are refused and no message is lost", async () => {
  deepseekVault([]);
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const restore = stubFetch(async () => {
    // While the provider is still thinking, something else writes to the chat.
    const during = readChat("chatds");
    writeChat({ ...during, messages: [...during.messages, msg("side", "assistant", "written meanwhile")] });
    await gate;
  });
  try {
    const first = runAgent({ chatId: "chatds", canvasId: "workspace", prompt: "first", settings });
    await new Promise((resolve) => setTimeout(resolve, 20));
    await assert.rejects(runAgent({ chatId: "chatds", canvasId: "workspace", prompt: "second", settings }), ChatBusyError);
    release();
    await first;
  } finally {
    restore();
  }
  const texts = readChat("chatds").messages.map((m) => m.text);
  assert.ok(texts.includes("written meanwhile"), "a message written during the call survives");
  assert.ok(texts.includes("first") && texts.includes("ok"));
  assert.ok(!texts.includes("second"));
  // The lock is released afterwards.
  const again = stubFetch(() => undefined);
  try {
    await runAgent({ chatId: "chatds", canvasId: "workspace", prompt: "third", settings });
  } finally {
    again();
  }
});
