import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const hfsplus = process.env.HFSPLUS || "hfsplus";
const dmg = process.env.DMG || "dmg";
const mkfs = process.env.MKFS_HFSPLUS || "mkfs.hfsplus";
const rcodesign = process.env.RCODESIGN || "rcodesign";

function run(cmd, args, stdio = "inherit") {
  const result = spawnSync(cmd, args, { stdio, encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = `${result.stdout || ""}${result.stderr || ""}`.trim().slice(-2000);
    throw new Error(`${cmd} failed (${result.status})${detail ? `\n${detail}` : ""}`);
  }
  return result.stdout || "";
}

function commandExists(cmd) {
  if (cmd.includes("/") && fs.existsSync(cmd)) return true;
  const result = spawnSync("bash", ["-lc", `command -v ${cmd}`], { encoding: "utf8" });
  return result.status === 0;
}

if (!commandExists(mkfs)) {
  console.error("Install hfsprogs for mkfs.hfsplus, or set MKFS_HFSPLUS.");
  process.exit(1);
}
if (!commandExists(hfsplus) || !commandExists(dmg)) {
  console.error("Build mozilla/libdmg-hfsplus, then set HFSPLUS and DMG to its hfsplus and dmg binaries.");
  process.exit(1);
}
// Apple silicon refuses bundles whose signature seal is missing or stale; an ad-hoc seal needs no Apple account.
if (!commandExists(rcodesign)) {
  console.error("Install rcodesign (apple-codesign) or set RCODESIGN, so the app bundle gets an ad-hoc signature.");
  process.exit(1);
}

const targets = [
  {
    app: "dist/mac-arm64/AgenticRoom.app",
    name: `AgenticRoom-${pkg.version}-mac-apple-silicon.dmg`,
    note: "This disk image is the Apple silicon (arm64) build.",
  },
  {
    app: "dist/mac/AgenticRoom.app",
    name: `AgenticRoom-${pkg.version}-mac-intel.dmg`,
    note: "This disk image is the Intel (x64) build. Apple silicon Macs can run it with Rosetta.",
  },
];

let made = 0;
for (const target of targets) {
  const appPath = path.join(root, target.app);
  if (!fs.existsSync(appPath)) continue;
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "host-dmg-"));
  const payload = path.join(stage, "payload");
  fs.mkdirSync(payload);
  const bundle = path.join(payload, "AgenticRoom.app");
  fs.cpSync(appPath, bundle, { recursive: true, verbatimSymlinks: true });
  run(rcodesign, ["sign", bundle], "pipe");
  fs.symlinkSync("/Applications", path.join(payload, "Applications"));
  fs.writeFileSync(
    path.join(payload, "Read Me.txt"),
    [
      "Drag AgenticRoom into Applications.",
      "",
      target.note,
      "",
      "This copy is not notarized by Apple, so macOS blocks the first launch.",
      "Open AgenticRoom once and choose Done. Then open System Settings > Privacy & Security,",
      "scroll to Security, and click Open Anyway next to AgenticRoom. Enter your password and confirm.",
      "",
    ].join("\n"),
  );
  const bytes = Number(run("du", ["-sb", appPath], "pipe").split(/\s+/)[0]);
  const image = path.join(stage, "host.hfs");
  const size = Math.ceil((bytes * 1.5 + 64 * 1024 * 1024) / 4096) * 4096;
  fs.writeFileSync(image, "");
  fs.truncateSync(image, size);
  run(mkfs, ["-v", "AgenticRoom", image], "pipe");
  run(hfsplus, ["--symlinks=clone_link", image, "addall", payload], "pipe");
  const out = path.join(root, "dist", target.name);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  run(dmg, ["-c", "lzma", "-l", "9", "-r", "2048", "build", image, out]);
  fs.rmSync(stage, { recursive: true, force: true });
  console.log(`Wrote ${out}`);
  made += 1;
}

if (made === 0) {
  console.error("No AgenticRoom.app was found in dist/mac or dist/mac-arm64.");
  process.exit(1);
}
