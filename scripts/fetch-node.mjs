import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The installers carry their own Node.js so the agents (Claude Code, Codex) and the tools they
// run never depend on one being installed. Official builds from nodejs.org, checked by SHA-256.
export const NODE_VERSION = "22.23.5";
const targets = [
  { dir: "mac-arm64", file: `node-v${NODE_VERSION}-darwin-arm64.tar.gz`, inner: `node-v${NODE_VERSION}-darwin-arm64/bin/node`, out: "node" },
  { dir: "mac-x64", file: `node-v${NODE_VERSION}-darwin-x64.tar.gz`, inner: `node-v${NODE_VERSION}-darwin-x64/bin/node`, out: "node" },
  { dir: "linux-x64", file: `node-v${NODE_VERSION}-linux-x64.tar.xz`, inner: `node-v${NODE_VERSION}-linux-x64/bin/node`, out: "node" },
  { dir: "linux-arm64", file: `node-v${NODE_VERSION}-linux-arm64.tar.xz`, inner: `node-v${NODE_VERSION}-linux-arm64/bin/node`, out: "node" },
  { dir: "win-x64", file: `node-v${NODE_VERSION}-win-x64.zip`, inner: `node-v${NODE_VERSION}-win-x64/node.exe`, out: "node.exe" },
];

const base = `https://nodejs.org/dist/v${NODE_VERSION}`;
const root = path.join(process.cwd(), "build", "node");

async function download(name) {
  const response = await fetch(`${base}/${name}`);
  if (!response.ok) throw new Error(`Could not download ${name} (${response.status}).`);
  return Buffer.from(await response.arrayBuffer());
}

const have = (t) => {
  const stamp = path.join(root, t.dir, ".version");
  return fs.existsSync(path.join(root, t.dir, t.out)) && fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8") === NODE_VERSION;
};
const todo = targets.filter((t) => !have(t));
if (todo.length === 0) {
  console.log(`Node ${NODE_VERSION} already fetched.`);
  process.exit(0);
}

const sums = new Map((await download("SHASUMS256.txt")).toString("utf8").split("\n").map((line) => line.trim().split(/\s+/).reverse()).filter((p) => p.length === 2));
for (const target of todo) {
  const expected = sums.get(target.file);
  if (!expected) throw new Error(`No checksum published for ${target.file}.`);
  const data = await download(target.file);
  const actual = crypto.createHash("sha256").update(data).digest("hex");
  if (actual !== expected) throw new Error(`Checksum mismatch for ${target.file}.`);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "agenticroom-node-"));
  const archive = path.join(work, target.file);
  fs.writeFileSync(archive, data);
  const zip = target.file.endsWith(".zip");
  // bsdtar (macOS, Windows) reads both formats; GNU tar on Linux needs unzip for zip files.
  const cmd = zip && process.platform === "linux" ? ["unzip", ["-q", archive, target.inner, "-d", work]] : ["tar", ["-xf", archive, "-C", work, target.inner]];
  const result = spawnSync(cmd[0], cmd[1], { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`Could not unpack ${target.file}.`);
  const dest = path.join(root, target.dir);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  fs.copyFileSync(path.join(work, target.inner), path.join(dest, target.out));
  fs.chmodSync(path.join(dest, target.out), 0o755);
  fs.writeFileSync(path.join(dest, ".version"), NODE_VERSION);
  fs.rmSync(work, { recursive: true, force: true });
  console.log(`Fetched Node ${NODE_VERSION} for ${target.dir}.`);
}
