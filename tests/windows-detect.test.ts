// Runs only on Windows (the "Windows detection" workflow). Needs `npm i -g @openai/codex` first.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { runTool } from "../lib/agent/cli";
import { childEnv, findCommand, searchDirs } from "../lib/terminal";

const win = process.platform === "win32";
const system = process.env.SystemRoot || "C:\\Windows";
const minimal = { Path: `${system}\\System32;${system}` };

test("Codex is found with the normal environment", { skip: !win }, () => {
  const found = findCommand("codex");
  console.log("normal:", found);
  assert.ok(found && /codex\.(cmd|exe)$/i.test(found));
});

test("Codex is found with a minimal PATH and no APPDATA", { skip: !win }, () => {
  const env = { ...minimal, SystemRoot: system };
  assert.ok(!(env as Record<string, string>).APPDATA);
  const found = findCommand("codex", env);
  console.log("minimal:", found, "| dirs:", searchDirs(env).slice(-8).join(" ; "));
  assert.ok(found && /codex\.(cmd|exe)$/i.test(found));
});

test("CODEX_PATH overrides the search", { skip: !win }, () => {
  const real = findCommand("codex");
  assert.ok(real);
  assert.equal(findCommand("codex", { ...minimal, CODEX_PATH: `"${real}"` }), real);
  assert.equal(findCommand("codex", { ...minimal, CODEX_PATH: "codex.cmd" }), findCommand("codex", minimal));
});

test("the found Codex actually starts and prints its version", { skip: !win }, async () => {
  const result = await runTool("codex", ["--version"], 60000);
  console.log("version:", result.ok, result.output);
  assert.equal(result.found, true);
  assert.equal(result.ok, true);
  assert.match(result.output, /\d+\.\d+\.\d+/);
});

test("childEnv keeps Path usable for the child", { skip: !win }, () => {
  const env = childEnv({ ...minimal });
  assert.ok((env.Path || "").toLowerCase().includes(path.join("npm")));
});
