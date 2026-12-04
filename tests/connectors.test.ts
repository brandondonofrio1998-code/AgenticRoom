import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CATALOG, catalogEntry } from "../lib/connectors/catalog";
import { activeConnectors, claudeConfig, codexArgs, prepareMcp, resolveCatalog } from "../lib/connectors/mcp";
import { probeStdio } from "../lib/connectors/probe";
import { listConnectors } from "../lib/connectors/public";
import { readConnectors, removeConnector, saveCatalogConnector, saveCustom, setEnabled } from "../lib/connectors/store";
import { cliArgs } from "../lib/agent/cli";
import { launchSpec } from "../lib/terminal";
import { resetVault } from "../lib/vault";

function freshVault() {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "vault-"));
  resetVault();
}

const always = () => true;

test("every catalog entry is well formed", () => {
  const ids = new Set<string>();
  for (const entry of CATALOG) {
    assert.match(entry.id, /^[a-z][a-z0-9-]*$/);
    assert.ok(!ids.has(entry.id));
    ids.add(entry.id);
    const text = JSON.stringify(entry.transport);
    for (const [, key] of text.matchAll(/\{(\w+)\}/g)) assert.ok(entry.fields.some((f) => f.key === key), `${entry.id} uses {${key}}`);
  }
});

test("saving keeps secrets private and a blank secret keeps the old one", () => {
  freshVault();
  assert.throws(() => saveCatalogConnector("github", {}, true), /Personal access token/);
  saveCatalogConnector("github", { token: "ghp_secret" }, true);
  saveCatalogConnector("github", { token: "" }, true);
  assert.equal(readConnectors().servers.github.values.token, "ghp_secret");
  const mode = fs.statSync(path.join(process.env.HOST_VAULT!, "connectors.json")).mode & 0o777;
  if (process.platform !== "win32") assert.equal(mode, 0o600);
  const github = listConnectors().connectors.find((item) => item.id === "github")!;
  assert.equal(github.connected, true);
  assert.equal(github.fields[0].saved, true);
  assert.equal(github.fields[0].value, "");
  assert.ok(!JSON.stringify(listConnectors()).includes("ghp_secret"));
  setEnabled("github", false);
  assert.equal(activeConnectors(readConnectors(), always).active.length, 0);
  removeConnector("github");
  assert.equal(readConnectors().servers.github, undefined);
});

test("a web connector reaches Claude Code and Codex with its token only in the environment", () => {
  freshVault();
  saveCatalogConnector("github", { token: "ghp_secret" }, true);
  const { active } = activeConnectors(readConnectors(), always);
  const config = JSON.stringify(claudeConfig(active));
  assert.ok(config.includes("Bearer ${AR_GITHUB_TOKEN}") && !config.includes("ghp_secret"));
  const codex = codexArgs(active);
  assert.deepEqual(codex, ["-c", "mcp_servers.github.url='https://api.githubcopilot.com/mcp/'", "-c", "mcp_servers.github.bearer_token_env_var='AR_GITHUB_TOKEN'"]);
  assert.ok(!codex.join(" ").includes("ghp_secret"));
  assert.equal(active[0].env.AR_GITHUB_TOKEN, "ghp_secret");
});

test("a local connector is filled in and gets its secret through the environment", () => {
  const notion = resolveCatalog(catalogEntry("notion")!, { token: "ntn_x" }, "linux");
  assert.deepEqual(notion.transport, { type: "stdio", command: "npx", args: ["-y", "@notionhq/notion-mcp-server"], envNames: ["NOTION_TOKEN"] });
  assert.deepEqual(notion.env, { NOTION_TOKEN: "ntn_x" });
  const codex = codexArgs([notion]).join(" ");
  assert.ok(codex.includes("mcp_servers.notion.args=['-y','@notionhq/notion-mcp-server']"));
  assert.ok(codex.includes("env_vars=['NOTION_TOKEN']") && !codex.includes("ntn_x"));
  const vault = resolveCatalog(catalogEntry("obsidian")!, { vault: "/notes/My Vault" }, "linux");
  assert.deepEqual((vault.transport as { args: string[] }).args, ["-y", "@modelcontextprotocol/server-filesystem", "/notes/My Vault"]);
  const win = resolveCatalog(catalogEntry("memory")!, {}, "win32");
  assert.equal((win.transport as { command: string }).command, "cmd");
});

test("connectors that cannot run are skipped with a reason", () => {
  freshVault();
  saveCatalogConnector("memory", {}, true);
  const none = activeConnectors(readConnectors(), () => false);
  assert.deepEqual(none, { active: [], skipped: [{ name: "Memory", reason: "npx is not installed" }] });
  assert.throws(() => codexArgs([{ id: "x", name: "X", transport: { type: "http", url: "http://a'b" }, env: {} }]), /cannot be passed/);
});

test("a hand-made connector is validated", () => {
  freshVault();
  assert.throws(() => saveCustom({ name: "", command: "npx" }), /name/);
  assert.throws(() => saveCustom({ name: "X", command: "npx -y evil" }), /Command/);
  assert.throws(() => saveCustom({ name: "X", command: "npx", env: "no equals" }), /NAME=value/);
  const server = saveCustom({ name: "My Tool", command: "my-tool", args: "--a\n--b", env: "TOKEN=abc" });
  assert.equal(server.id, "my-tool");
  assert.deepEqual(server.args, ["--a", "--b"]);
  assert.equal(saveCustom({ name: "My Tool", command: "my-tool" }).id, "my-tool-2");
  const shown = listConnectors().connectors.find((item) => item.id === "my-tool")!;
  assert.deepEqual(shown.envNames, ["TOKEN"]);
  assert.ok(!JSON.stringify(shown).includes("abc"));
});

test("a run gets the right extra arguments for each tool", { skip: process.platform === "win32" }, () => {
  freshVault();
  saveCatalogConnector("github", { token: "t" }, true);
  const claude = prepareMcp("claude");
  try {
    assert.equal(claude.args[0], "--mcp-config");
    assert.ok(fs.existsSync(claude.args[1]));
    assert.deepEqual(claude.args.slice(2), ["--allowedTools", "mcp__github"]);
    assert.deepEqual(cliArgs("claude", "abcdef123456", claude.args).slice(-2), ["--resume", "abcdef123456"]);
  } finally {
    claude.cleanup();
  }
  assert.ok(!fs.existsSync(claude.args[1]));
  const codex = prepareMcp("codex");
  const args = cliArgs("codex", undefined, codex.args);
  assert.equal(args.at(-1), "-");
  assert.ok(args.includes("mcp_servers.github.url='https://api.githubcopilot.com/mcp/'"));
  assert.deepEqual(cliArgs("claude").includes("--mcp-config"), false);
});

test("Windows shims accept quoted connector settings and still refuse shell characters", () => {
  const spec = launchSpec("C:\\n\\codex.cmd", ["exec", "-c", "mcp_servers.a.args=['-y','b']"], "win32");
  assert.equal(spec.args[3], `""C:\\n\\codex.cmd" exec -c "mcp_servers.a.args=['-y','b']""`);
  assert.throws(() => launchSpec("C:\\n\\codex.cmd", ["a%PATH%"], "win32"), /Unsafe/);
  assert.throws(() => launchSpec("C:\\n\\codex.cmd", ['a"b'], "win32"), /Unsafe/);
});

test("the test button speaks MCP to a local server", { skip: process.platform === "win32" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-"));
  const script = path.join(dir, "server.mjs");
  fs.writeFileSync(
    script,
    `import readline from "node:readline";
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.method === "initialize") console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { serverInfo: { name: "fake" }, capabilities: {} } }));
  if (m.method === "tools/list") console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "one" }, { name: "two" }] } }));
});`,
  );
  const node = process.execPath;
  const dirOfNode = path.dirname(node);
  const saved = process.env.PATH;
  process.env.PATH = `${dirOfNode}${path.delimiter}${saved}`;
  try {
    const ok = await probeStdio({ id: "f", name: "F", env: {}, transport: { type: "stdio", command: path.basename(node), args: [script], envNames: [] } }, 10000);
    assert.deepEqual(ok, { ok: true, tools: ["one", "two"], server: "fake" });
    const bad = await probeStdio({ id: "f", name: "F", env: {}, transport: { type: "stdio", command: path.basename(node), args: ["-e", "console.error('boom');process.exit(3)"], envNames: [] } }, 10000);
    assert.equal(bad.ok, false);
    assert.match((bad as { error: string }).error, /boom/);
  } finally {
    process.env.PATH = saved;
  }
});
