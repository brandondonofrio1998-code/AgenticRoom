import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { startCli, type CliEvent } from "../lib/agent/cli";
import { probeHttp } from "../lib/connectors/probe";
import { addEdge, listCanvases, placeNode, resetVault } from "../lib/vault";

const posix = process.platform !== "win32";

test("an accented letter split across two chunks of output arrives whole", { skip: !posix }, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "utf8-bin-"));
  fs.writeFileSync(
    path.join(bin, "claude"),
    `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end", async () => {
  const line = Buffer.from(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "caf\\u00e9 \\u{1F600}" }) + "\\n");
  const at = line.indexOf(0xc3) + 1; // between the two bytes of the e-acute
  process.stdout.write(line.subarray(0, at));
  await new Promise((r) => setTimeout(r, 150));
  process.stdout.write(line.subarray(at, at + 2));
  await new Promise((r) => setTimeout(r, 150));
  process.stdout.write(line.subarray(at + 2));
});
`,
    { mode: 0o755 },
  );
  const savedPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${savedPath}`;
  process.env.HOST_DESKTOP = "1";
  try {
    const events: CliEvent[] = [];
    const run = startCli("claude", { cwd: bin, prompt: "hi" }, (event) => events.push(event));
    await run.done;
    const text = JSON.stringify(events);
    assert.ok(text.includes("café"), text);
    assert.ok(!text.includes("�"), "no replacement characters");
  } finally {
    process.env.PATH = savedPath;
    delete process.env.HOST_DESKTOP;
    fs.rmSync(bin, { recursive: true, force: true });
  }
});

function serve(handler: (body: { id?: number; method?: string }) => string | null, type = "application/json") {
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      let parsed: { id?: number; method?: string } = {};
      try {
        parsed = JSON.parse(body);
      } catch {
        // A page that is not JSON-RPC.
      }
      const reply = handler(parsed);
      response.writeHead(200, { "content-type": reply?.startsWith("<") ? "text/html" : type });
      response.end(reply ?? "");
    });
  });
  return new Promise<{ url: string; close: () => void }>((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      resolve({ url: `http://127.0.0.1:${port}/mcp`, close: () => server.close() });
    }),
  );
}

const resolved = (url: string) => ({ id: "x", name: "Probe", env: {}, transport: { type: "http" as const, url } }) as unknown as Parameters<typeof probeHttp>[0];

test("a web page that is not an MCP server does not pass the connector test", async () => {
  const page = await serve(() => "<html><body>Welcome</body></html>");
  try {
    const result = await probeHttp(resolved(page.url), 5000);
    assert.equal(result.ok, false);
  } finally {
    page.close();
  }
});

test("a real MCP answer passes, as plain JSON or as an event stream", async () => {
  const tools = [{ name: "search" }, { name: "save" }];
  const json = await serve((message) =>
    message.method === "initialize"
      ? JSON.stringify({ jsonrpc: "2.0", id: 1, result: { serverInfo: { name: "Demo" } } })
      : message.method === "tools/list"
        ? JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools } })
        : "",
  );
  const stream = await serve((message) =>
    message.method === "initialize"
      ? `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/message" })}\n\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { serverInfo: { name: "Demo" } } })}\n\n`
      : message.method === "tools/list"
        ? `data: ${JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools } })}\n\n`
        : "",
    "text/event-stream",
  );
  try {
    for (const server of [json, stream]) {
      const result = await probeHttp(resolved(server.url), 5000);
      assert.equal(result.ok, true);
      assert.deepEqual((result as { tools: string[] }).tools, ["search", "save"]);
    }
  } finally {
    json.close();
    stream.close();
  }
});

test("a service that answers with the wrong shape is not accepted", async () => {
  const odd = await serve((message) => (message.method === "initialize" ? JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }) : JSON.stringify({ jsonrpc: "2.0", id: 2, result: { nothing: true } })));
  try {
    assert.equal((await probeHttp(resolved(odd.url), 5000)).ok, false);
  } finally {
    odd.close();
  }
});

test("flows between long ids that share a start keep their own ids", () => {
  process.env.HOST_VAULT = fs.mkdtempSync(path.join(os.tmpdir(), "edge-vault-"));
  resetVault();
  const canvasId = listCanvases()[0].id;
  const prefix = "chat-with-a-very-long-shared-start-0000000000";
  for (const id of [`${prefix}a`, `${prefix}b`, `${prefix}c`]) {
    placeNode(canvasId, { id, kind: "chat", title: id, x: 10, y: 10, w: 100, h: 100, z: 0 });
  }
  addEdge(canvasId, `${prefix}a`, `${prefix}b`);
  const canvas = addEdge(canvasId, `${prefix}a`, `${prefix}c`);
  const ids = canvas.edges.map((edge) => edge.id);
  assert.equal(new Set(ids).size, 2, ids.join(","));
  assert.ok(ids.every((id) => id.length <= 48));
  delete process.env.HOST_VAULT;
});
