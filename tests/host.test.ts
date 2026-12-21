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
import { commandArgs } from "../lib/terminal";
import { compareSemver } from "../lib/semver";
import { fromRelease } from "../lib/updates";
import { HOST_VERSION } from "../lib/version";
import { addProject, ensureVault, listChats, listProjects, projectFiles, readCanvas, readState, removeProject, resetVault } from "../lib/vault";
import { GAP, MIN_H, MIN_W, TILE_KINDS, clampRect, findOverlap, placeWindow, resizeWindows, resolveDrop, snapMove, tileRects } from "../lib/windows";
import { NotSignedInError } from "../lib/agent/run";
import { finishGrokWithCode } from "../lib/accounts/connect";
import type { ChatDoc, Settings } from "../lib/types";

const page = fs.readFileSync(path.join(process.cwd(), "tests/fixtures/northline.html"), "utf8");
const htmlPath = "site/index.html";

const localSettings: Settings = {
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "host-vault-"));
  process.env.HOST_VAULT = dir;
  return dir;
}

function writeChatFile(vault: string, chat: ChatDoc): void {
  fs.mkdirSync(path.join(vault, "chats"), { recursive: true });
  fs.writeFileSync(path.join(vault, "chats", `${chat.id}.json`), JSON.stringify(chat));
}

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
      codexReady: false,
      endpoints: [],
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
    { cli: { claude: { installed: false, signedIn: false }, codex: { installed: false, signedIn: false } }, cliAgents: false, usage: {}, waiting: {}, errors: {} },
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

test("terminal commands use what each system has", () => {
  assert.deepEqual(commandArgs("ls", "linux"), ["ls", "-la"]);
  assert.deepEqual(commandArgs("ls", "win32"), ["cmd", "/d", "/c", "dir"]);
  assert.deepEqual(commandArgs("npm test", "win32"), ["cmd", "/d", "/c", "npm", "test"]);
  assert.deepEqual(commandArgs("git status", "win32"), ["git", "status", "--short"]);
  assert.equal(commandArgs("rm -rf /", "linux"), null);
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

test("a how-question never opens windows, notes or cards", () => {
  for (const prompt of [
    "How do I add a new agent?",
    "how can I start another chat window",
    "What is the way to make a card?",
    "Is it possible to open a new agent for this?",
    "How do I write a note?",
  ]) {
    const plan = planTurn({ prompt, projectName: "Northline", html: page, htmlRelativePath: htmlPath });
    assert.equal(plan.card, undefined, prompt);
    assert.equal(plan.note, undefined, prompt);
    assert.equal(plan.writes.length, 0, prompt);
  }
  // The worker never opens windows at all any more, even when told to.
  const order = planTurn({ prompt: "Add a new agent called Reviewer", projectName: "Northline", html: page, htmlRelativePath: htmlPath });
  assert.equal("newAgent" in order, false);
  assert.equal(order.writes.length, 0);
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

test("a new vault starts empty: one workspace, default settings, nothing sampled", async () => {
  const vault = freshVault();
  resetVault();
  const state = await readState();
  assert.equal(state.canvases.length, 1);
  assert.equal(state.canvas.name, "Workspace");
  assert.equal(state.canvas.nodes.length, 0);
  assert.equal(state.chats.length, 0);
  assert.equal(state.projects.length, 0);
  assert.equal(state.notes.length, 0);
  assert.equal(state.settings.provider, "local");
  assert.equal(state.settings.theme, "phosphor");
  assert.equal(fs.existsSync(path.join(vault, "projects", "northline")), false);
  delete process.env.HOST_VAULT;
});

test("an older vault drops the sample content once and keeps the person's own work", () => {
  const vault = freshVault();
  const seed = path.join(process.cwd(), "seed", "vault");
  fs.cpSync(seed, vault, { recursive: true });
  fs.rmSync(path.join(vault, "meta.json"));
  fs.rmSync(path.join(vault, "canvases", "workspace.json"));
  fs.mkdirSync(path.join(vault, "projects", "northline", "site"), { recursive: true });
  fs.writeFileSync(path.join(vault, "projects", "northline", "project.json"), JSON.stringify({ id: "northline", name: "Northline", folder: "projects/northline", summary: "" }));
  fs.writeFileSync(path.join(vault, "projects", "northline", "site", "index.html"), page);
  fs.mkdirSync(path.join(vault, "notes"));
  fs.writeFileSync(path.join(vault, "notes", "welcome.md"), "# How this canvas works\n");
  fs.writeFileSync(path.join(vault, "notes", "mine.md"), "# Mine\n");
  for (const id of ["pricing", "changelog", "desk"]) {
    writeChatFile(vault, { id, title: id, projectId: "northline", status: "idle", messages: [] });
  }
  writeChatFile(vault, { id: "chatmine", title: "Mine", projectId: "northline", status: "idle", messages: [] });
  const node = (id: string, extra: object) => ({ id, kind: "chat", title: id, x: 0, y: 0, w: 300, h: 300, z: 1, ...extra });
  fs.writeFileSync(
    path.join(vault, "canvases", "studio.json"),
    JSON.stringify({
      id: "studio",
      name: "Studio",
      pan: { x: 0, y: 0 },
      zoom: 1,
      nodes: [node("node-pricing", { chatId: "pricing" }), node("node-mine", { chatId: "chatmine" }), node("node-web", { kind: "web", projectId: "northline" })],
      edges: [{ id: "e", from: "node-pricing", to: "node-mine" }],
    }),
  );
  fs.writeFileSync(
    path.join(vault, "canvases", "field-notes.json"),
    JSON.stringify({ id: "field-notes", name: "Field notes", pan: { x: 0, y: 0 }, zoom: 1, nodes: [node("node-desk", { chatId: "desk" })], edges: [] }),
  );

  ensureVault();
  assert.deepEqual(listChats().map((chat) => chat.id), ["chatmine"]);
  assert.equal(listProjects().length, 0);
  assert.equal(fs.existsSync(path.join(vault, "notes", "welcome.md")), false);
  assert.equal(fs.existsSync(path.join(vault, "notes", "mine.md")), true);
  assert.equal(fs.existsSync(path.join(vault, "canvases", "field-notes.json")), false);
  const studio = readCanvas("studio");
  assert.equal(studio.name, "Workspace");
  assert.deepEqual(studio.nodes.map((item) => item.id), ["node-mine"]);
  assert.equal(studio.edges.length, 0);

  // Only once: something the person later names "welcome.md" stays.
  fs.writeFileSync(path.join(vault, "notes", "welcome.md"), "# Welcome back\n");
  ensureVault();
  assert.equal(fs.existsSync(path.join(vault, "notes", "welcome.md")), true);
  delete process.env.HOST_VAULT;
});

test("projects are real folders, listed without node_modules, and removing one leaves the folder", () => {
  freshVault();
  resetVault();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "host-project-"));
  fs.mkdirSync(path.join(folder, "src"));
  fs.writeFileSync(path.join(folder, "src", "app.ts"), "export {};\n");
  fs.mkdirSync(path.join(folder, "node_modules", "big"), { recursive: true });
  fs.writeFileSync(path.join(folder, "node_modules", "big", "index.js"), "");
  assert.throws(() => addProject({ path: "relative/path" }), /full path/);
  assert.throws(() => addProject({ path: path.join(folder, "missing") }), /does not exist/);
  const project = addProject({ path: folder });
  assert.equal(project.path, path.resolve(folder));
  assert.equal(project.name, path.basename(folder));
  assert.equal(addProject({ path: folder }).id, project.id, "adding the same folder twice reuses it");
  assert.deepEqual(projectFiles(project).map((file) => file.name), ["src/app.ts"]);
  removeProject(project.id);
  assert.equal(listProjects().length, 0);
  assert.equal(fs.existsSync(path.join(folder, "src", "app.ts")), true);

  const inVault = addProject({ name: "My App" });
  assert.equal(inVault.id, "my-app");
  assert.equal(inVault.path, undefined);
  delete process.env.HOST_VAULT;
});

test("starting over keeps sign-ins", () => {
  const vault = freshVault();
  resetVault();
  fs.writeFileSync(path.join(vault, "accounts.json"), JSON.stringify({ hostId: "x", claudeReady: true }));
  addProject({ name: "Gone" });
  resetVault();
  assert.equal(listProjects().length, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(vault, "accounts.json"), "utf8")).claudeReady, true);
  delete process.env.HOST_VAULT;
});

test("a window whose account is not signed in refuses to send instead of using the local worker", async () => {
  const vault = freshVault();
  resetVault();
  writeChatFile(vault, { id: "chatgrok", title: "Grok", projectId: null, status: "idle", messages: [], agent: "grok" });
  await assert.rejects(
    runAgent({ chatId: "chatgrok", canvasId: "workspace", prompt: "Make a note called Hi.", settings: localSettings }),
    (error: unknown) => error instanceof NotSignedInError && /Grok is not signed in/.test(error.message),
  );
  const chat = listChats().find((item) => item.id === "chatgrok");
  assert.equal(chat?.messages.length, 0, "nothing was answered in its place");
  assert.equal(fs.existsSync(path.join(vault, "notes", "hi.md")), false);
  delete process.env.HOST_VAULT;
});

test("a pasted Grok code needs a sign-in that is waiting", async () => {
  freshVault();
  resetVault();
  await assert.rejects(finishGrokWithCode("abc123"), /Sign in with Grok first/);
  delete process.env.HOST_VAULT;
});

test("windows snap to the workspace edges and to each other", () => {
  const bounds = { w: 1200, h: 800 };
  const left = snapMove({ x: 15, y: 300, w: 400, h: 300 }, [], bounds);
  assert.equal(left.rect.x, GAP);
  assert.ok(left.guides.some((line) => line.axis === "x" && line.pos === GAP));

  const other = { x: 6, y: 6, w: 400, h: 500 };
  const beside = snapMove({ x: 418, y: 40, w: 300, h: 300 }, [other], bounds);
  assert.equal(beside.rect.x, other.x + other.w + GAP, "locks just right of the neighbour");
  assert.ok(beside.guides.some((line) => line.axis === "x" && line.pos === other.x + other.w + GAP));

  const aligned = snapMove({ x: 103, y: 520, w: 300, h: 200 }, [other], bounds);
  assert.equal(aligned.rect.x + aligned.rect.w, other.x + other.w, "a right edge lines up with the neighbour's right edge");
  const overhang = snapMove({ x: 110, y: 520, w: 300, h: 200 }, [other], { w: 1200, h: 800 });
  assert.notEqual(overhang.rect.x + overhang.rect.w, other.x + other.w + GAP, "never locks just past a neighbour's far edge");

  const free = snapMove({ x: 500, y: 300, w: 300, h: 200 }, [other], bounds);
  assert.deepEqual(free.rect, { x: 500, y: 300, w: 300, h: 200 });
  assert.equal(free.guides.length, 0);

  const loose = snapMove({ x: 15, y: 300, w: 400, h: 300 }, [], bounds, 0);
  assert.equal(loose.rect.x, 15, "a zero threshold moves freely");

  const off = snapMove({ x: -300, y: 2000, w: 400, h: 300 }, [], bounds);
  assert.ok(off.rect.x >= 0 && off.rect.y + off.rect.h <= bounds.h, "stays inside the workspace");
});

test("resizing pushes the neighbours that share the edge, and never overlaps", () => {
  const bounds = { w: 1200, h: 800 };
  const left = { x: 6, y: 6, w: 580, h: 788 };
  const right = { x: 592, y: 6, w: 602, h: 788 };
  const grown = resizeWindows({ a: left, b: right }, "a", "e", 100, 0, bounds, 0);
  assert.equal(grown.layout.a.w, 680);
  assert.equal(grown.layout.b.x, 692, "the neighbour keeps its gap");
  assert.equal(grown.layout.b.x + grown.layout.b.w, right.x + right.w, "and keeps its far edge");
  const shrunk = resizeWindows({ a: left, b: right }, "a", "e", -100, 0, bounds, 0);
  assert.equal(shrunk.layout.b.x, 492, "shrinking gives the neighbour the space");
  const far = resizeWindows({ a: left, b: right }, "a", "e", 900, 0, bounds, 0);
  assert.equal(far.layout.b.w, MIN_W, "the neighbour stops at its minimum");
  const fromRight = resizeWindows({ a: left, b: right }, "b", "w", -100, 0, bounds, 0);
  assert.equal(fromRight.layout.b.x, 492);
  assert.equal(fromRight.layout.a.w, 480, "the divider works from either side");
  assert.equal(findOverlap(fromRight.layout), null);

  // A divider between stacked windows moves them together.
  const stack = { a: { x: 6, y: 6, w: 580, h: 390 }, c: { x: 6, y: 402, w: 580, h: 392 }, b: right };
  const both = resizeWindows(stack, "a", "e", 50, 0, bounds, 0);
  assert.equal(both.layout.c.w, 630);
  assert.equal(findOverlap(both.layout), null);

  // Growing into free space stops at a window in the way, and snaps to the workspace edge.
  const blocker = { x: 700, y: 6, w: 400, h: 500 };
  const stopped = resizeWindows({ a: { x: 6, y: 6, w: 300, h: 400 }, o: blocker }, "a", "e", 900, 0, bounds, 0);
  assert.equal(stopped.layout.a.x + stopped.layout.a.w, blocker.x - GAP);
  const edge = resizeWindows({ a: { x: 6, y: 6, w: 300, h: 400 } }, "a", "se", 2000, 2000, bounds, 0);
  assert.equal(edge.layout.a.x + edge.layout.a.w, bounds.w - GAP);
  assert.equal(edge.layout.a.y + edge.layout.a.h, bounds.h - GAP);
  const tiny = resizeWindows({ a: { x: 6, y: 6, w: 400, h: 400 } }, "a", "se", -2000, -2000, bounds, 0);
  assert.ok(tiny.layout.a.w >= MIN_W && tiny.layout.a.h >= MIN_H);
  const snapped = resizeWindows({ a: { x: 6, y: 6, w: 300, h: 400 } }, "a", "e", 888, 0, bounds);
  assert.equal(snapped.guides[0]?.axis, "x");
  const top = resizeWindows({ a: { x: 6, y: 300, w: 400, h: 300 }, o: { x: 6, y: 6, w: 400, h: 288 } }, "a", "n", 0, -50, bounds, 0);
  assert.equal(top.layout.a.y, 250);
  assert.equal(top.layout.o.h, 238, "dragging a top edge shrinks the window above");
});

test("dropping a window swaps with the one it covers, or lands in free space", () => {
  const bounds = { w: 1200, h: 800 };
  const layout = { a: { x: 6, y: 6, w: 580, h: 788 }, b: { x: 592, y: 6, w: 602, h: 788 } };
  const swap = resolveDrop(layout, "a", { x: 400, y: 100, w: 580, h: 788 }, bounds);
  assert.equal(swap.swapWith, "b");
  assert.deepEqual(swap.layout.a, layout.b);
  assert.deepEqual(swap.layout.b, layout.a);
  assert.equal(findOverlap(swap.layout), null);
  const free = resolveDrop({ a: { x: 6, y: 6, w: 300, h: 300 }, b: { x: 600, y: 6, w: 300, h: 300 } }, "a", { x: 100, y: 400, w: 300, h: 300 }, bounds);
  assert.equal(free.swapWith, null);
  const nudge = resolveDrop({ a: { x: 6, y: 6, w: 300, h: 300 }, b: { x: 600, y: 6, w: 300, h: 300 } }, "a", { x: 330, y: 10, w: 300, h: 300 }, bounds);
  assert.equal(findOverlap(nudge.layout), null, "a small overlap is nudged clear");
});

test("every tile layout fills the workspace without overlap, and new windows find room", () => {
  const bounds = { w: 1200, h: 800 };
  for (const { kind } of TILE_KINDS) {
    for (const count of [1, 2, 3, 4, 5, 7]) {
      const rects = tileRects(count, bounds, kind);
      assert.equal(rects.length, count);
      for (const r of rects) {
        assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= bounds.w && r.y + r.h <= bounds.h, `inside for ${kind} ${count}`);
      }
      assert.equal(findOverlap(Object.fromEntries(rects.map((r, i) => [String(i), r]))), null, `no overlap for ${kind} ${count}`);
    }
  }
  const main = tileRects(3, bounds, "main-left");
  assert.ok(main[0].w > main[1].w && main[0].h > main[1].h, "the first window is the big one");
  assert.equal(tileRects(3, { w: 700, h: 600 }).every((r) => r.w >= MIN_W), true, "drops columns when narrow");
  assert.equal(tileRects(5, { w: 700, h: 600 }, "columns").every((r) => r.w >= MIN_W), true, "falls back when too narrow");

  const first = placeWindow({}, bounds).rect;
  assert.equal(first.x, GAP);
  const second = placeWindow({ a: first }, bounds).rect;
  assert.equal(second.x, first.x + first.w + GAP);
  // Keep adding windows: they always fit without overlap, splitting or re-tiling when full.
  let layout: Record<string, ReturnType<typeof clampRect>> = {};
  for (let i = 0; i < 9; i += 1) {
    const placed = placeWindow(layout, bounds);
    layout = { ...layout, ...placed.changes, [`w${i}`]: placed.rect };
    assert.equal(findOverlap(layout), null, `no overlap after ${i + 1} windows`);
    for (const r of Object.values(layout)) assert.ok(r.x + r.w <= bounds.w && r.y + r.h <= bounds.h);
  }
  assert.deepEqual(clampRect({ x: 5000, y: 5000, w: 400, h: 300 }, bounds), { x: 800, y: 500, w: 400, h: 300 });
});

test("agent run edits the page inside the project folder", async () => {
  const vault = freshVault();
  resetVault();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "host-site-"));
  fs.mkdirSync(path.join(folder, "site"));
  fs.writeFileSync(path.join(folder, "site", "index.html"), page);
  const project = addProject({ path: folder });
  writeChatFile(vault, { id: "chatlocal", title: "Local", projectId: project.id, status: "idle", messages: [] });
  const result = await runAgent({
    chatId: "chatlocal",
    canvasId: "workspace",
    prompt: "Change the hero headline to Keep the trail close.",
    settings: localSettings,
  });
  const saved = fs.readFileSync(path.join(folder, "site", "index.html"), "utf8");
  assert.equal(readSlots(saved)["hero-title"], "Keep the trail close");
  assert.ok(result.changed.includes(htmlPath));
  const chat = result.chat.messages.at(-1);
  assert.equal(chat?.role, "assistant");
  assert.match(chat?.text || "", /Keep the trail close/);
  delete process.env.HOST_VAULT;
});
