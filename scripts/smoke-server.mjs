import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

// Runs a packaged server from a folder outside the repo, so a missing module cannot be
// found by walking up into the repo's own node_modules.
const fixtures = path.resolve("tests/fixtures");
const bundles = [
  "dist/win-unpacked/resources/standalone",
  "dist/mac-arm64/AgenticRoom.app/Contents/Resources/standalone",
  "dist/mac/AgenticRoom.app/Contents/Resources/standalone",
  "dist/linux-unpacked/resources/standalone",
  "dist/linux-arm64-unpacked/resources/standalone",
  ...process.argv.slice(2),
].filter((dir) => fs.existsSync(dir));

function freePort() {
  return new Promise((resolve) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function check(bundle) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "agenticroom-smoke-"));
  const root = path.join(work, "standalone");
  const vault = path.join(work, "vault");
  const project = path.join(work, "my-project");
  fs.cpSync(bundle, root, { recursive: true, verbatimSymlinks: true });
  const port = await freePort();
  const server = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: { ...process.env, NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: String(port), HOST_VAULT: vault },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  server.stdout.on("data", (chunk) => (output += chunk));
  server.stderr.on("data", (chunk) => (output += chunk));
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; ; i += 1) {
      if (server.exitCode !== null) throw new Error(`server exited (${server.exitCode})`);
      if (i > 100) throw new Error("server did not answer");
      const ok = await fetch(base).then((r) => r.ok, () => false);
      if (ok) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const post = async (route, body, method = "POST") => {
      const response = await fetch(`${base}${route}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`${route} answered ${response.status}: ${text.slice(0, 400)}`);
      return JSON.parse(text);
    };
    const state = await fetch(`${base}/api/state`).then((r) => r.json());
    if (state.chats.length || state.projects.length || state.canvas.nodes.length) {
      throw new Error("a new vault should start empty");
    }
    // A real project folder outside the vault, like one picked with Choose folder.
    const site = path.join(project, "site");
    fs.mkdirSync(site, { recursive: true });
    fs.copyFileSync(path.join(fixtures, "northline.html"), path.join(site, "index.html"));
    const added = await post("/api/projects", { path: project, canvasId: state.canvas.id });
    await post("/api/nodes", { canvasId: state.canvas.id, kind: "chat", projectId: added.project.id });
    const after = await fetch(`${base}/api/state`).then((r) => r.json());
    const chat = after.chats[0];
    if (!chat) throw new Error("the new conversation was not saved");
    await post("/api/agent", { chatId: chat.id, canvasId: state.canvas.id, prompt: "Set the Pro price to $12 a month and mention flows." });
    const page = fs.readFileSync(path.join(site, "index.html"), "utf8");
    if (!page.includes("$12")) throw new Error("the sample edit did not reach the project folder");
    const preview = await fetch(`${base}/api/preview?project=${added.project.id}&file=site/index.html`);
    if (!preview.ok || !(await preview.text()).includes("$12")) throw new Error("the preview did not serve the edited page");
    console.log(`Server OK: ${bundle}`);
  } catch (error) {
    throw new Error(`${bundle}: ${error.message}\n${output.slice(-2000)}`);
  } finally {
    server.kill();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (bundles.length === 0) {
  console.error("No packaged server found in dist/.");
  process.exit(1);
}
for (const bundle of bundles) await check(bundle);
