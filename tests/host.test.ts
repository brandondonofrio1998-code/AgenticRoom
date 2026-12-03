import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { deepseekBalance, grokRemaining, kimiBalance, listedModels } from "../lib/accounts/meters";
import { presentAccounts } from "../lib/accounts/present";
import { planTurn } from "../lib/agent/plan";
import { allowedModelUrl } from "../lib/providers";
import { readSlots } from "../lib/agent/slots";
import { runAgent } from "../lib/agent/run";
import { inside } from "../lib/paths";
import { compareSemver } from "../lib/semver";
import { fromRelease } from "../lib/updates";
import { HOST_VERSION } from "../lib/version";
import { readText, resetVault } from "../lib/vault";

const page = fs.readFileSync(
  path.join(process.cwd(), "seed/vault/projects/northline/site/index.html"),
  "utf8",
);
const htmlPath = "projects/northline/site/index.html";

test("allows only local or known model hosts", () => {
  assert.equal(allowedModelUrl(""), true);
  assert.equal(allowedModelUrl("http://127.0.0.1:11434/v1"), true);
  assert.equal(allowedModelUrl("https://openrouter.ai/api/v1"), true);
  assert.equal(allowedModelUrl("http://169.254.169.254/v1"), false);
  assert.equal(allowedModelUrl("https://evil.example/v1"), false);
});

test("reads a remaining percent only when the account reports one", () => {
  const grok = grokRemaining({ config: { creditUsagePercent: 36, currentPeriod: { end: "2026-12-04" } } });
  assert.equal(grok.remainingPercent, 64);
  assert.equal(grok.summary, "64% left");
  assert.equal(grokRemaining({ config: {} }).remainingPercent, null);
  assert.equal(grokRemaining({ creditUsagePercent: 0 }).remainingPercent, 100);

  const deepseek = deepseekBalance({ balance_infos: [{ currency: "USD", total_balance: "12.50" }] });
  assert.equal(deepseek.remainingPercent, null);
  assert.match(deepseek.summary, /12\.50 USD/);

  const kimi = kimiBalance({ data: { available_balance: 3.5 } });
  assert.equal(kimi.remainingPercent, null);
  assert.equal(kimi.summary, "$3.50 left");

  assert.deepEqual(listedModels({ models: [{ slug: "gpt-test", display_name: "GPT Test", visibility: "list" }, { slug: "hidden", visibility: "hidden" }] }), [
    { id: "gpt-test", name: "GPT Test" },
  ]);
});

test("account rows never include secrets", () => {
  const rows = presentAccounts(
    {
      hostId: "urn:uuid:test",
      claudeReady: false,
      chatgpt: {
        email: "person@example.com",
        name: "Person",
        accessToken: "secret-access",
        refreshToken: "secret-refresh",
        expiresAt: 1,
        model: "gpt-test",
        models: [{ id: "gpt-test", name: "GPT Test" }],
        clientId: "oaiapp_test",
        subject: "subject",
        idToken: "secret-id",
      },
    },
    { claudeInstalled: false, claudeSignedIn: false, usage: {}, waiting: {}, errors: {} },
  );
  const encoded = JSON.stringify(rows);
  assert.equal(encoded.includes("secret-access"), false);
  assert.equal(encoded.includes("secret-refresh"), false);
  const chatgpt = rows.find((row) => row.id === "chatgpt");
  assert.equal(chatgpt?.signedIn, true);
  assert.equal(chatgpt?.accountLabel, "person@example.com");
  assert.equal(chatgpt?.usage.remainingPercent, null);
  const cursor = rows.find((row) => row.id === "cursor");
  assert.equal(cursor?.signedIn, false);
  assert.match(cursor?.usage.detail || "", /Cursor/);
});

test("compares versions", () => {
  assert.equal(compareSemver("0.1.0", "0.1.0"), 0);
  assert.equal(compareSemver("0.1.0", "0.2.0"), -1);
  assert.equal(compareSemver("1.0.0", "0.9.9"), 1);
  assert.throws(() => compareSemver("1.0", "1.0.0"));
});

test("the app version matches package.json", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"));
  assert.equal(HOST_VERSION, pkg.version);
});

test("reads the latest GitHub release", () => {
  const newer = fromRelease({ tag_name: "v9.0.0", body: " Notes ", html_url: "https://example.test/r" }, "now");
  assert.equal(newer.state, "available");
  assert.equal(newer.latest, "9.0.0");
  assert.equal(newer.notes, "Notes");
  assert.equal(fromRelease({ tag_name: `v${HOST_VERSION}` }, "now").state, "current");
  assert.throws(() => fromRelease({ tag_name: "nightly" }, "now"));
});

test("rejects paths that leave the vault", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "host-vault-"));
  assert.equal(inside(root, "notes/a.md"), path.join(root, "notes/a.md"));
  assert.throws(() => inside(root, "../etc/passwd"));
  assert.throws(() => inside(root, "notes/../../etc/passwd"));
});

test("reads the seeded page slots", () => {
  const slots = readSlots(page);
  assert.equal(slots["hero-title"], "Write the trail while you are still on it.");
  assert.equal(slots["pro-price"], "$8 a month");
});

test("answers from the page without writing", () => {
  const plan = planTurn({
    prompt: "What does the hero say?",
    projectName: "Northline",
    html: page,
    htmlRelativePath: htmlPath,
  });
  assert.equal(plan.writes.length, 0);
  assert.match(plan.reply, /Write the trail while you are still on it/);
  assert.match(plan.reply, /\$8 a month/);
});

test("changes the hero headline", () => {
  const plan = planTurn({
    prompt: "Change the hero headline to Keep the trail close.",
    projectName: "Northline",
    html: page,
    htmlRelativePath: htmlPath,
  });
  assert.equal(plan.writes.length, 1);
  assert.equal(readSlots(plan.writes[0].contents)["hero-title"], "Keep the trail close");
});

test("updates the pro price and mentions flows", () => {
  const plan = planTurn({
    prompt: "Set the Pro price to $12 a month and mention flows.",
    projectName: "Northline",
    html: page,
    htmlRelativePath: htmlPath,
  });
  const slots = readSlots(plan.writes[0].contents);
  assert.equal(slots["pro-price"], "$12 a month");
  assert.match(slots["pro-blurb"], /flows/i);
});

test("builds a countdown card", () => {
  const plan = planTurn({
    prompt: "Make a countdown card called Friday launch.",
    projectName: "Northline",
    html: page,
    htmlRelativePath: htmlPath,
  });
  assert.equal(plan.card?.title, "Friday launch");
  assert.match(plan.card?.html || "", /Friday/);
  assert.equal(plan.writes.length, 0);
});

test("passes a finished answer into the changelog", () => {
  const plan = planTurn({
    prompt: "From Pricing:\n\nPro is now $12 a month.",
    projectName: "Northline",
    html: page,
    htmlRelativePath: htmlPath,
  });
  assert.equal(readSlots(plan.writes[0].contents)["changelog-body"], "Pro is now $12 a month.");
});

test("agent run writes the page inside a fresh vault", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "host-run-"));
  process.env.HOST_VAULT = dir;
  resetVault();
  const result = await runAgent({
    chatId: "pricing",
    canvasId: "studio",
    prompt: "Change the hero headline to Keep the trail close.",
    settings: {
      provider: "local",
      compatibleBaseUrl: "",
      compatibleModel: "",
      compatibleKey: "",
      plugins: { notes: true, terminal: true, web: true, flows: true, cards: true },
      updateFeedUrl: "",
      theme: "phosphor",
    },
  });
  const saved = readText(htmlPath);
  assert.equal(readSlots(saved)["hero-title"], "Keep the trail close");
  assert.ok(result.changed.includes(htmlPath));
  const chat = result.chat.messages.at(-1);
  assert.equal(chat?.role, "assistant");
  assert.match(chat?.text || "", /Keep the trail close/);
  delete process.env.HOST_VAULT;
});
