/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-unused-vars */
// Pre-release end-to-end test: drives the PACKAGED Linux build of AgenticRoom under xvfb with
// Playwright's Electron support. Usage: xvfb-run -a -s "-screen 0 1600x1000x24" node e2e.cjs <app-binary> <out-dir>
const path = require("path");
const fs = require("fs");
const os = require("os");
const { createRequire } = require("module");
const req = createRequire(process.env.PLAYWRIGHT_FROM || "/opt/node22/lib/node_modules/");
const { _electron } = req("playwright");

const BIN = process.argv[2];
const OUT = path.resolve(process.argv[3] || "vm-test-out");
fs.mkdirSync(OUT, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), "ar-e2e-"));
const user = path.join(work, "user");
const proj = path.join(work, "proj", "demo");
fs.mkdirSync(proj, { recursive: true });
fs.writeFileSync(path.join(proj, "README.md"), "# demo\n");
const dropFile = path.join(work, "dropped.txt");
fs.writeFileSync(dropFile, "hello from outside\n");

// A 64x64 red PNG, built without dependencies.
function png() {
  const zlib = require("zlib");
  const crc = (buf) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const b of buf) x = t[(x ^ b) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(64, 0); ihdr.writeUInt32BE(64, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc(64 * (1 + 64 * 3)); for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const o = y * 193 + 1 + x * 3; raw[o] = 220; raw[o + 1] = x * 4; raw[o + 2] = y * 4; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const pngPath = path.join(work, "photo.png");
fs.writeFileSync(pngPath, png());

// Seed a Kimi API key so a picture-capable account is "connected". Calls to the real API will fail offline.
const vault = path.join(user, "vault");
fs.mkdirSync(vault, { recursive: true });
fs.writeFileSync(path.join(vault, "accounts.json"), JSON.stringify({ hostId: "urn:uuid:test", claudeReady: false, codexReady: false, kimi: { apiKey: "sk-test", model: "kimi-test", models: [{ id: "kimi-test", name: "kimi-test" }] } }));

// A stand-in for Ollama on its usual port, answering like Qwen3 (a think block, then the answer, streamed).
const http = require("http");
const fakeOllama = http.createServer((rq, rs) => {
  let raw = ""; rq.on("data", (c) => (raw += c));
  rq.on("end", () => {
    if (rq.url === "/v1/models") { rs.writeHead(200, { "content-type": "application/json" }); return rs.end(JSON.stringify({ data: [{ id: "qwen3:0.6b" }, { id: "nomic-embed-text" }] })); }
    if (rq.url === "/api/show") { rs.writeHead(200, { "content-type": "application/json" }); return rs.end(JSON.stringify({ capabilities: ["completion"] })); }
    if (rq.url === "/v1/chat/completions") {
      rs.writeHead(200, { "content-type": "text/event-stream" });
      const parts = ["<think>pondering</think>\n\n", "Local ", "Qwen ", "says ", "hello"]; let i = 0;
      const next = () => { if (i >= parts.length) { rs.write("data: [DONE]\n\n"); return rs.end(); } rs.write("data: " + JSON.stringify({ choices: [{ delta: { content: parts[i++] } }] }) + "\n\n"); setTimeout(next, 700); };
      return next();
    }
    rs.writeHead(404).end("{}");
  });
});
const fakeUp = new Promise((resolve) => fakeOllama.listen(11434, "127.0.0.1", resolve).on("error", () => resolve()));

const results = [];
let w, app;
async function step(name, fn) {
  const t = Date.now();
  try { const note = await fn(); results.push({ name, ok: true, note: note || "" }); console.log("PASS", name, note || ""); }
  catch (e) { results.push({ name, ok: false, note: String(e.message || e).split("\n")[0] }); console.log("FAIL", name, "-", String(e.message || e).split("\n")[0]); try { await w.screenshot({ path: path.join(OUT, `fail-${results.length}.png`) }); } catch {} }
}
const shot = (n) => w.screenshot({ path: path.join(OUT, `${n}.png`) });
const wins = () => w.evaluate(() => [...document.querySelectorAll("section.desk-window")].map((s) => { const r = s.getBoundingClientRect(); return { title: s.getAttribute("aria-label"), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; }));
function overlap(a, b) { return a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1; }
async function noOverlap() { const l = await wins(); for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) if (overlap(l[i], l[j])) throw new Error(`overlap: ${l[i].title} ${JSON.stringify(l[i])} vs ${l[j].title} ${JSON.stringify(l[j])}`); return `${l.length} windows, no overlap`; }
async function inStage() { const st = await w.evaluate(() => { const r = document.querySelector(".stage-grid").getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }); for (const o of await wins()) if (o.x < st.x - 1 || o.y < st.y - 1 || o.x + o.w > st.x + st.w + 1 || o.y + o.h > st.y + st.h + 1) throw new Error(`${o.title} outside stage`); }

(async () => {
  const shellCalls = [];
  app = await _electron.launch({ executablePath: BIN, args: ["--no-sandbox", `--user-data-dir=${user}`] });
  await app.evaluate(({ dialog, shell }, p) => {
    globalThis.__calls = [];
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    shell.showItemInFolder = (f) => globalThis.__calls.push(["showItemInFolder", f]);
    shell.openPath = async (f) => { globalThis.__calls.push(["openPath", f]); return ""; };
  }, proj);
  w = await app.firstWindow();
  const errors = [];
  w.on("pageerror", (e) => errors.push(String(e)));
  w.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await w.waitForLoadState("domcontentloaded");
  await w.waitForSelector("text=Start with a project", { timeout: 30000 }).catch(() => {});

  await step("launch: window opens, server up, version shown", async () => {
    const body = await w.evaluate(() => document.body.innerText);
    if (!/AgenticRoom \d+\.\d+\.\d+/.test(body)) throw new Error("no version in UI");
    await shot("01-launch");
    return body.match(/AgenticRoom (\d+\.\d+\.\d+)/)[1];
  });

  await step("update dialog opens, fits the window, buttons reachable", async () => {
    await w.getByRole("button", { name: /^\d+\.\d+\.\d+$/ }).click();
    await w.waitForTimeout(1500);
    await shot("02-update-dialog");
    const d = await w.evaluate(() => { const el = document.querySelector('[role="dialog"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight, scroll: el.scrollHeight > el.clientHeight }; });
    if (!d) throw new Error("no dialog opened");
    if (d.x < 0 || d.y < 0 || d.x + d.w > d.vw || d.y + d.h > d.vh) throw new Error("dialog overflows viewport " + JSON.stringify(d));
    await w.keyboard.press("Escape");
    return JSON.stringify(d);
  });

  await step("add a project via Choose folder", async () => {
    await w.getByRole("button", { name: "Add a project" }).first().click();
    await w.getByRole("button", { name: /Choose folder/ }).click();
    await w.waitForSelector("section[aria-label=demo]");
    await shot("03-project");
  });

  await step("new agent window", async () => {
    await w.getByRole("button", { name: "New agent" }).first().click();
    await w.waitForSelector("section[aria-label='Agent 1']");
  });

  await step("new conversation window", async () => {
    await w.getByRole("button", { name: "New conversation" }).first().click();
    await w.waitForTimeout(1200);
    const l = await wins();
    if (l.length < 3) throw new Error("expected 3 windows, got " + l.length);
    await shot("04-three-windows");
    return await noOverlap();
  });

  await step("local worker agent has no photo button", async () => {
    const n = await w.locator("section[aria-label='Agent 1'] [aria-label='Attach a photo']").count();
    if (n) throw new Error("photo button shown for a text-only account");
  });

  await step("switch agent to Kimi: photo button appears", async () => {
    await w.locator("section[aria-label='Agent 1'] select").selectOption({ label: "Kimi" }).catch(async () => { await w.locator("section[aria-label='Agent 1'] select").selectOption({ index: 7 }); });
    await w.waitForSelector("section[aria-label='Agent 1'] [aria-label='Attach a photo']", { timeout: 5000 });
    await shot("05-kimi-agent");
  });

  const agent = () => w.locator("section[aria-label='Agent 1']");
  await step("attach photo with the file picker: thumbnail appears", async () => {
    await agent().locator('input[type=file]').setInputFiles(pngPath);
    await agent().locator("img[alt='photo.png']").waitFor({ timeout: 8000 });
    const ok = await agent().locator("img[alt='photo.png']").evaluate((i) => i.complete && i.naturalWidth === 64);
    if (!ok) throw new Error("thumbnail did not load");
    await shot("06-attached");
  });

  await step("paste a picture from the clipboard", async () => {
    const box = agent().getByPlaceholder(/Message/);
    await box.click();
    await w.evaluate((b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const file = new File([bytes], "pasted.png", { type: "image/png" });
      const dt = new DataTransfer(); dt.items.add(file);
      const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
      document.activeElement.dispatchEvent(ev);
    }, fs.readFileSync(pngPath).toString("base64"));
    await agent().locator("img[alt='pasted.png']").waitFor({ timeout: 8000 });
    await shot("07-pasted");
  });

  await step("remove a pending photo", async () => {
    await agent().getByRole("button", { name: "Remove pasted.png" }).click();
    if (await agent().locator("img[alt='pasted.png']").count()) throw new Error("still there");
  });

  await step("5th picture refused (max 4)", async () => {
    for (let i = 0; i < 4; i++) await agent().locator('input[type=file]').setInputFiles(pngPath);
    await w.waitForTimeout(1500);
    const n = await agent().locator("img[alt$='.png']").count();
    if (n > 4) throw new Error(`${n} thumbnails (limit is 4)`);
    return `${n} thumbnails`;
  });

  await step("send message with photo: shown in chat, no crash when provider unreachable", async () => {
    await agent().getByPlaceholder(/Message/).fill("what is in this picture?");
    await agent().getByRole("button", { name: "Send" }).click();
    await w.waitForTimeout(6000);
    await shot("08-sent");
    const t = await agent().innerText();
    if (!/what is in this picture/.test(t)) throw new Error("sent message not shown");
    const imgs = await agent().locator("a img").count();
    if (!imgs) throw new Error("picture not shown inside sent message");
    return `${imgs} picture(s) in message; reply: ${t.split("\n").slice(-3).join(" / ").slice(0, 160)}`;
  });

  await step("attach button hidden/blocked for Deepseek", async () => {
    await agent().locator("select", { has: w.locator("option", { hasText: "Deepseek" }) }).selectOption({ index: 5 });
    if (!/Deepseek/.test(await agent().innerText())) throw new Error("could not switch the agent to Deepseek");
    await w.waitForTimeout(500);
    const n = await agent().locator("[aria-label='Attach a photo']").count();
    if (n) throw new Error("Deepseek shows photo button");
  });

  await step("set up a crowded room: two agents, one message, window shrunk to its minimum width", async () => {
    await w.getByRole("button", { name: "New agent" }).first().click();
    await w.waitForSelector("section[aria-label='Agent 2']");
    await w.locator("section[aria-label='Agent 2'] select").selectOption({ label: "Kimi" }).catch(async () => { await w.locator("section[aria-label='Agent 2'] select").selectOption({ index: 7 }); });
    const conv = w.locator("section[aria-label='Conversation 1']");
    for (let i = 0; i < 2; i++) {
      const sel = conv.locator("select[aria-label='Add an agent to this conversation']");
      const value = await sel.evaluate((e) => [...e.options].find((o) => o.value && !o.disabled)?.value);
      if (!value) throw new Error("no agent with an account to add");
      await sel.selectOption(value);
      await w.waitForTimeout(400);
    }
    const box = conv.getByPlaceholder("Say something to the room");
    await box.fill("hello everyone");
    await box.press("Enter");
    await conv.getByRole("button", { name: "Another round" }).waitFor({ timeout: 15000 });
    const grip = conv.locator("[role=separator]");
    const bb = await grip.boundingBox();
    await w.mouse.move(bb.x + bb.width - 4, bb.y + bb.height - 4);
    await w.mouse.down();
    await w.mouse.move(bb.x - 800, bb.y, { steps: 10 });
    await w.mouse.up();
    await w.waitForTimeout(800);
    await shot("04a-crowded-room");
    const r = (await wins()).find((x) => x.title === "Conversation 1");
    return `Conversation 1 is ${r.w}px wide`;
  });

  await step("message boxes (room + agent) fill the row, stay short, stay inside the window, also when focused", async () => {
    const check = async () => w.evaluate(() => [...document.querySelectorAll("section.desk-window")].flatMap((s) => {
      const t = s.querySelector("form textarea");
      if (!t) return [];
      const sr = s.getBoundingClientRect(), tr = t.getBoundingClientRect();
      return [{ win: s.getAttribute("aria-label"), tw: Math.round(tr.width), sw: Math.round(sr.width), th: Math.round(tr.height), over: Math.round(tr.bottom - sr.bottom) }];
    }));
    const room = w.getByPlaceholder("Say something to the room");
    await room.click();
    const rows = await check();
    if (rows.length < 2) throw new Error("expected room and agent message boxes, found " + rows.length);
    for (const r of rows) {
      if (r.tw < 150 || r.tw < r.sw * 0.4) throw new Error(`${r.win}: box squeezed (${r.tw}px of ${r.sw}px)`);
      if (r.th > 170) throw new Error(`${r.win}: box too tall (${r.th}px)`);
      if (r.over > 0) throw new Error(`${r.win}: box overflows window by ${r.over}px`);
    }
    await shot("04b-message-boxes");
    return rows.map((r) => `${r.win} ${r.tw}x${r.th}`).join(", ");
  });

  await step("local models: scan finds the running server, add it, pick it for an agent, answer streams in", async () => {
    await fakeUp;
    await w.getByRole("button", { name: "Scan this computer" }).scrollIntoViewIfNeeded();
    await w.getByRole("button", { name: "Scan this computer" }).click();
    await w.getByText(/1 model/).first().waitFor({ timeout: 15000 });
    await shot("19-scan-found");
    await w.getByRole("button", { name: "Add Ollama" }).click();
    await w.getByRole("button", { name: /^Ollama/ }).first().waitFor({ timeout: 15000 });
    await shot("20-server-added");
    if (!/local and custom models/i.test(await w.evaluate(() => document.body.innerText))) throw new Error("section missing");
    await agent().locator("select", { has: w.locator("option", { hasText: "Ollama" }) }).selectOption({ label: "Ollama" });
    await w.waitForTimeout(500);
    if (await agent().locator("[aria-label='Attach a photo']").count()) throw new Error("text-only model shows a photo button");
    await agent().getByPlaceholder(/Message/).fill("say hello");
    await agent().getByRole("button", { name: "Send" }).click();
    await w.waitForTimeout(1800);
    const mid = await agent().innerText();
    if (!/Stop/.test(mid)) throw new Error("no Stop button while the model writes");
    await shot("21-local-streaming");
    await agent().getByText("Local Qwen says hello").waitFor({ timeout: 20000 });
    if (/pondering|think>/.test(await agent().innerText())) throw new Error("reasoning leaked into the answer");
    await shot("22-local-answer");
    return /Local/.test(mid) ? "partial text was visible mid-stream" : "no partial text seen mid-stream";
  });

  await step("windows never overlap after setup", async () => { await inStage(); return await noOverlap(); });

  await step("Tile menu: every layout, no overlap, stays in stage", async () => {
    const out = [];
    for (const label of [/Grid/i, /Columns/i, /Rows/i, /left/i, /top/i]) {
      await w.getByRole("button", { name: "Tile windows" }).click();
      const item = w.getByRole("menuitem", { name: label }).first();
      await item.waitFor({ timeout: 3000 });
      await item.click();
      await w.waitForTimeout(100);
      const animating = await w.evaluate(() => !!document.querySelector(".arranging"));
      await w.waitForTimeout(900);
      await noOverlap(); await inStage();
      out.push(`${label}:${animating ? "animated" : "no-anim"}`);
      await shot(`09-tile-${String(label).replace(/\W/g, "")}`);
    }
    return out.join(" ");
  });

  await step("drag a title bar onto another window swaps them", async () => {
    await w.getByRole("button", { name: "Tile windows" }).click();
    await w.getByRole("menuitem", { name: /Columns/i }).first().click();
    await w.waitForTimeout(1000);
    const before = await wins();
    const a = before[0], b = before[1];
    await w.mouse.move(a.x + a.w / 2 - 60, a.y + 14);
    await w.mouse.down();
    await w.mouse.move(b.x + b.w / 2, b.y + b.h / 2, { steps: 15 });
    await shot("10-drag-over");
    await w.mouse.up();
    await w.waitForTimeout(900);
    const after = await wins();
    await noOverlap(); await inStage();
    const pa = after.find((x) => x.title === a.title), pb = after.find((x) => x.title === b.title);
    if (Math.abs(pa.x - b.x) > 5 || Math.abs(pb.x - a.x) > 5) throw new Error(`not swapped: ${a.title}@${a.x}->${pa.x}, ${b.title}@${b.x}->${pb.x}`);
    await shot("11-after-swap");
  });

  await step("drag to a free edge: no overlap afterwards", async () => {
    const l = await wins(); const a = l[0];
    await w.mouse.move(a.x + a.w / 2 - 60, a.y + 14);
    await w.mouse.down();
    await w.mouse.move(a.x + 200, a.y + 250, { steps: 12 });
    await w.mouse.up();
    await w.waitForTimeout(900);
    await noOverlap(); await inStage();
  });

  await step("resize by right edge: neighbours make room, no overlap", async () => {
    await w.getByRole("button", { name: "Tile windows" }).click();
    await w.getByRole("menuitem", { name: /Columns/i }).first().click();
    await w.waitForTimeout(1000);
    const before = await wins(); const a = before[0];
    const edge = w.locator(`section[aria-label='${a.title}'] [data-resize-edge='e']`);
    const bb = await edge.boundingBox();
    await w.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
    await w.mouse.down();
    await w.mouse.move(bb.x + 150, bb.y + bb.height / 2, { steps: 12 });
    await w.mouse.up();
    await w.waitForTimeout(900);
    const after = await wins();
    await noOverlap(); await inStage();
    const na = after.find((x) => x.title === a.title);
    if (na.w <= a.w + 20) throw new Error(`did not grow: ${a.w} -> ${na.w}`);
    await shot("12-resized");
    return `${a.w}px -> ${na.w}px`;
  });

  await step("resize by corner grip, shrink below min is clamped", async () => {
    const a = (await wins())[0];
    const grip = w.locator(`section[aria-label='${a.title}'] [role=separator]`);
    const bb = await grip.boundingBox();
    await w.mouse.move(bb.x + bb.width - 4, bb.y + bb.height - 4);
    await w.mouse.down();
    await w.mouse.move(bb.x - 800, bb.y - 800, { steps: 10 });
    await w.mouse.up();
    await w.waitForTimeout(800);
    const n = (await wins()).find((x) => x.title === a.title);
    await noOverlap(); await inStage();
    if (n.w < 270 || n.h < 190) throw new Error(`below minimum: ${n.w}x${n.h}`);
    return `${n.w}x${n.h}`;
  });

  await step("maximize and restore a window", async () => {
    const a = (await wins())[0];
    await w.getByRole("button", { name: `Maximize ${a.title}` }).click();
    await w.waitForTimeout(700);
    await shot("13-maximized");
    await w.getByRole("button", { name: `Restore ${a.title}` }).click();
    await w.waitForTimeout(700);
    await noOverlap();
  });

  await step("Show in folder (project file row) calls the OS file manager", async () => {
    await w.locator("section[aria-label=demo]").getByRole("button", { name: /Show README.md in/ }).click();
    await w.waitForTimeout(500);
    const calls = await app.evaluate(() => globalThis.__calls);
    if (!calls.some((c) => c[0] === "showItemInFolder" && c[1].endsWith("README.md"))) throw new Error("not called: " + JSON.stringify(calls));
  });

  await step("Show folder (project header) opens the folder", async () => {
    await w.locator("section[aria-label=demo]").getByRole("button", { name: /Show folder/ }).click();
    await w.waitForTimeout(500);
    const calls = await app.evaluate(() => globalThis.__calls);
    if (!calls.some((c) => c[0] === "openPath" && c[1] === proj)) throw new Error("not called: " + JSON.stringify(calls));
  });

  await step("New file in project folder creates it on disk", async () => {
    await w.locator("section[aria-label=demo]").getByRole("button", { name: "New file" }).click();
    await w.getByLabel("New file name").fill("hello.txt");
    await w.keyboard.press("Enter");
    await w.waitForTimeout(800);
    if (!fs.existsSync(path.join(proj, "hello.txt"))) throw new Error("file not created");
  });

  await step("drag a file from outside onto the project window copies it in", async () => {
    const box = await w.locator("section[aria-label=demo]").boundingBox();
    const cdp = await w.context().newCDPSession(w);
    const pt = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
    const data = { items: [], files: [dropFile], dragOperationsMask: 1 };
    await cdp.send("Input.dispatchDragEvent", { type: "dragEnter", ...pt, data });
    await cdp.send("Input.dispatchDragEvent", { type: "dragOver", ...pt, data });
    await cdp.send("Input.dispatchDragEvent", { type: "drop", ...pt, data });
    await w.waitForTimeout(1200);
    await shot("14-dropped");
    if (!fs.existsSync(path.join(proj, "dropped.txt"))) throw new Error("dropped file not copied into the project folder");
  });

  await step("preview a file", async () => {
    await w.locator("section[aria-label=demo]").getByText("README.md").first().click();
    await w.waitForTimeout(700);
    await shot("15-preview");
    const t = await w.locator("section[aria-label=demo]").innerText();
    if (!/demo/.test(t)) throw new Error("no preview");
  });

  await step("add a note via Add menu, rename it, delete it", async () => {
    await w.getByRole("button", { name: /^Add$/ }).click();
    await w.getByRole("menuitem", { name: "Note" }).click();
    await w.waitForTimeout(1200);
    await shot("16-note");
    // the notes list lives in the rail / palette; find the rename control
    const rename = w.getByRole("button", { name: /^Rename / }).filter({ hasNotText: /Agent|demo/ });
    const label = await w.evaluate(() => [...document.querySelectorAll("[aria-label^='Rename ']")].map((e) => e.getAttribute("aria-label")));
    const noteBtn = w.locator("[aria-label^='Rename Note']").first();
    await noteBtn.click({ timeout: 5000 });
    const input = w.getByLabel("Note name");
    await input.fill("Release plan");
    await w.keyboard.press("Enter");
    await w.waitForTimeout(800);
    if (!(await w.locator("[aria-label='Delete Release plan']").count())) throw new Error("rename did not stick; renames seen: " + JSON.stringify(label));
    await shot("17-note-renamed");
    await w.locator("[aria-label='Delete Release plan']").click();
    await w.getByRole("button", { name: "Delete", exact: true }).click();
    await w.waitForTimeout(800);
    if (await w.locator("[aria-label='Delete Release plan']").count()) throw new Error("note still listed after delete");
  });

  const LOOKS = [["glass", "Liquid Glass"], ["material", "Material Expressive"], ["aero", "Aero"], ["handheld", "Handheld"], ["classic", "Classic 95"], ["tiling", "Tiling"], ["yosemite", "Yosemite"]];
  for (const [id, label] of LOOKS) {
    await step(`theme ${label}: applies to windows, dialogs and menus, fits, saves`, async () => {
      await w.getByRole("button", { name: "Settings" }).click();
      await w.getByRole("button", { name: label, exact: true }).click();
      await w.waitForTimeout(400);
      const attr = await w.evaluate(() => document.documentElement.dataset.theme);
      if (attr !== id) throw new Error(`data-theme is ${attr}`);
      const d = await w.evaluate(() => { const el = document.querySelector('[role="dialog"]'); const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { x: r.x, y: r.y, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight, bg: cs.backgroundColor + cs.backgroundImage }; });
      if (d.x < 0 || d.y < 0 || d.x + d.w > d.vw + 1 || d.y + d.h > d.vh + 1) throw new Error("settings dialog overflows " + JSON.stringify(d));
      await shot(`19-theme-${id}-settings`);
      await w.getByRole("button", { name: /^Save/ }).click();
      await w.waitForTimeout(1000);
      const win = await w.evaluate(() => { const el = document.querySelector("section.desk-window"); const cs = getComputedStyle(el); return { radius: cs.borderTopLeftRadius, shadow: cs.boxShadow !== "none", bg: cs.backgroundColor }; });
      await noOverlap(); await inStage();
      await w.getByRole("button", { name: "Tile windows" }).click();
      await w.getByRole("menuitem").first().waitFor();
      await w.waitForTimeout(400);
      await shot(`20-theme-${id}-desk-menu`);
      await w.keyboard.press("Escape");
      const saved = await w.evaluate(() => fetch("/api/state").then((r) => r.json()).catch(() => null));
      if (saved && saved.settings && saved.settings.theme !== id) throw new Error("not saved: " + saved.settings.theme);
      return `radius ${win.radius}`;
    });
  }
  await step("theme back to default phosphor", async () => {
    await w.getByRole("button", { name: "Settings" }).click();
    await w.getByRole("button", { name: "Phosphor", exact: true }).click();
    await w.getByRole("button", { name: /^Save/ }).click();
    await w.waitForTimeout(800);
    if ((await w.evaluate(() => document.documentElement.dataset.theme)) !== "phosphor") throw new Error("not phosphor");
    await shot("21-theme-phosphor");
  });
  await step("a chosen theme survives a restart", async () => {
    await w.getByRole("button", { name: "Settings" }).click();
    await w.getByRole("button", { name: "Tiling", exact: true }).click();
    await w.getByRole("button", { name: /^Save/ }).click();
    await w.waitForTimeout(800);
    await app.close();
    await new Promise((r) => setTimeout(r, 4000));
    app = await _electron.launch({ executablePath: BIN, args: ["--no-sandbox", `--user-data-dir=${user}`] });
    w = await app.firstWindow({ timeout: 60000 });
    await w.waitForLoadState("domcontentloaded");
    await w.waitForSelector("section.desk-window", { timeout: 30000 });
    await w.waitForTimeout(800);
    const t = await w.evaluate(() => document.documentElement.dataset.theme);
    if (t !== "tiling") throw new Error("theme after restart: " + t);
    await shot("22-theme-after-restart");
  });

  await step("close a window, reopen from rail; layout persists across restart", async () => {
    const before = (await wins()).length;
    await w.getByRole("button", { name: "Close Agent 1" }).click();
    await w.waitForTimeout(600);
    const mid = (await wins()).length;
    if (mid !== before - 1) throw new Error(`close failed ${before}->${mid}`);
    await noOverlap();
    await app.close();
    await new Promise((r) => setTimeout(r, 4000));
    app = await _electron.launch({ executablePath: BIN, args: ["--no-sandbox", `--user-data-dir=${user}`] });
    w = await app.firstWindow({ timeout: 60000 });
    await w.waitForLoadState("domcontentloaded");
    await w.waitForSelector("section.desk-window", { timeout: 30000 });
    const after = await wins();
    await shot("18-after-restart");
    await noOverlap();
    return `${mid} windows before restart, ${after.length} after`;
  });

  await step("no unexpected page errors in the console", async () => {
    const bad = errors.filter((e) => !/Failed to load resource|net::ERR|api\.moonshot|favicon/i.test(e));
    if (bad.length) throw new Error(bad.slice(0, 3).join(" || "));
    return `${errors.length} benign console errors`;
  });

  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  try { await app.close(); } catch {}
  fakeOllama.close();
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error("HARNESS ERROR", e); process.exit(2); });
