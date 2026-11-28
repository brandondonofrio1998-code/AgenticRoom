import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { planTurn } from "../lib/agent/plan";
import { allowedModelUrl } from "../lib/providers";
import { readSlots } from "../lib/agent/slots";
import { runAgent } from "../lib/agent/run";
import { inside } from "../lib/paths";
import { compareSemver } from "../lib/semver";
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

test("compares versions", () => {
  assert.equal(compareSemver("0.1.0", "0.1.0"), 0);
  assert.equal(compareSemver("0.1.0", "0.2.0"), -1);
  assert.equal(compareSemver("1.0.0", "0.9.9"), 1);
  assert.throws(() => compareSemver("1.0", "1.0.0"));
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
