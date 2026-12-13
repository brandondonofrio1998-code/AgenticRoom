import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";

// What gets built:
//   Windows        -> the Windows installer only (a Windows machine cannot make the Mac builds).
//   macOS / Linux  -> everything, as before (CI uses this for releases).
//   --all or PACK_ALL=1 forces everything; --win-only or PACK_WIN_ONLY=1 forces Windows only.
const args = new Set(process.argv.slice(2));
const all = args.has("--all") || process.env.PACK_ALL === "1";
const winOnly = args.has("--win-only") || process.env.PACK_WIN_ONLY === "1" || (process.platform === "win32" && !all);

const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" };
if (process.platform === "linux") env.USE_SYSTEM_WINE = "true";
if (winOnly) env.PACK_TARGETS = "win-x64";
else delete env.PACK_TARGETS;

/** Run a command and never fail silently: spawn errors (ENOENT, EACCES) are printed. */
function spawn(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { stdio: "inherit", env });
  if (result.error) console.error(`Could not run ${command}: ${result.error.message}`);
  else if (result.signal) console.error(`${command} was stopped by ${result.signal}.`);
  return result;
}

function must(command, commandArgs) {
  const result = spawn(command, commandArgs);
  if (result.status !== 0) process.exit(result.status ?? 1);
}

must(process.execPath, ["scripts/fetch-node.mjs"]);

// Run electron-builder's own script with this Node: no npx.cmd shim, no shell, same on every OS.
const builderCli = path.join(path.dirname(createRequire(import.meta.url).resolve("electron-builder/package.json")), "cli.js");
function run(builderArgs) {
  must(process.execPath, [builderCli, ...builderArgs, "--publish", "never"]);
}

run(["--win", "nsis", "--x64"]);
if (!winOnly) {
  if (process.platform === "darwin") {
    run(["--mac", "dmg", "--x64", "--arm64"]);
  } else {
    run(["--mac", "dir", "--x64", "--arm64"]);
    must(process.execPath, ["scripts/make-dmg.mjs"]);
  }
  // Linux: AppImage, deb, rpm, pacman and tar.gz for x64 and arm64 (targets are listed in package.json).
  // deb, rpm and pacman are made by fpm, which electron-builder downloads; rpm also needs rpmbuild.
  run(["--linux", "--x64", "--arm64"]);
}
must(process.execPath, ["scripts/smoke-server.mjs"]);
