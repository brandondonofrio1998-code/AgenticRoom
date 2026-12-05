import { spawnSync } from "node:child_process";
import process from "node:process";

const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" };
if (process.platform === "linux") env.USE_SYSTEM_WINE = "true";

const fetched = spawnSync("node", ["scripts/fetch-node.mjs"], { stdio: "inherit", env });
if (fetched.status !== 0) process.exit(fetched.status ?? 1);

function run(args) {
  const result = spawnSync("npx", ["electron-builder", ...args, "--publish", "never"], { stdio: "inherit", env });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(["--win", "nsis", "--x64"]);
if (process.platform === "darwin") {
  run(["--mac", "dmg", "--x64", "--arm64"]);
} else {
  run(["--mac", "dir", "--x64", "--arm64"]);
  const dmg = spawnSync("node", ["scripts/make-dmg.mjs"], { stdio: "inherit", env });
  if (dmg.status !== 0) process.exit(dmg.status ?? 1);
}
const smoke = spawnSync("node", ["scripts/smoke-server.mjs"], { stdio: "inherit", env });
if (smoke.status !== 0) process.exit(smoke.status ?? 1);
