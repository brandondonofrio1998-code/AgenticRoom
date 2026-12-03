import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

// Runs a packaged server from a folder outside the repo, so a missing module cannot be
// found by walking up into the repo's own node_modules.
const bundles = [
  "dist/win-unpacked/resources/standalone",
  "dist/mac-arm64/AgenticRoom.app/Contents/Resources/standalone",
  "dist/mac/AgenticRoom.app/Contents/Resources/standalone",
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
    const agent = await fetch(`${base}/api/agent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: "pricing", canvasId: "studio", prompt: "Set the Pro price to $12 a month and mention flows." }),
    });
    if (!agent.ok) throw new Error(`agent answered ${agent.status}: ${await agent.text()}`);
    const page = fs.readFileSync(path.join(vault, "projects/northline/site/index.html"), "utf8");
    if (!page.includes("$12")) throw new Error("the sample edit did not reach the vault");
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
