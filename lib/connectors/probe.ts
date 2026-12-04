import { spawn } from "child_process";
import { childEnv, findCommand, launchSpec } from "@/lib/terminal";
import type { Resolved } from "@/lib/connectors/mcp";

export type ProbeResult = { ok: true; tools: string[]; server: string } | { ok: false; error: string };

const PROTOCOL = "2025-06-18";

const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "AgenticRoom", version: "1" } },
};

function toolNames(result: unknown): string[] {
  const tools = (result as { tools?: { name?: unknown }[] } | undefined)?.tools;
  return Array.isArray(tools) ? tools.map((tool) => String(tool?.name || "")).filter(Boolean) : [];
}

/** Starts a stdio server, says hello, and asks what tools it has. */
export function probeStdio(server: Resolved, timeoutMs = 45000): Promise<ProbeResult> {
  const t = server.transport;
  if (t.type !== "stdio") return Promise.resolve({ ok: false, error: "Not a local server." });
  const bin = findCommand(t.command);
  if (!bin) return Promise.resolve({ ok: false, error: `${t.command} is not installed on this computer.` });
  return new Promise((resolve) => {
    let spec;
    try {
      spec = launchSpec(bin, t.args);
    } catch (error) {
      resolve({ ok: false, error: error instanceof Error ? error.message : "Could not start it." });
      return;
    }
    const child = spawn(spec.command, spec.args, {
      env: { ...childEnv(), ...server.env } as NodeJS.ProcessEnv,
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: spec.verbatim,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let finished = false;
    let buffer = "";
    let stderr = "";
    let name = server.name;
    const finish = (result: ProbeResult) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      child.kill();
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ ok: false, error: stderr.trim().split("\n").slice(-2).join(" ").slice(0, 240) || "It did not answer in time. The first run can take a while to download." }),
      timeoutMs,
    );
    const send = (message: unknown) => child.stdin?.write(JSON.stringify(message) + "\n");
    child.stdin?.on("error", () => undefined);
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 4000) stderr += chunk.toString("utf8");
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let at = buffer.indexOf("\n");
      while (at >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        at = buffer.indexOf("\n");
        if (!line.startsWith("{")) continue;
        let message: { id?: number; result?: unknown; error?: { message?: string } };
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.error) finish({ ok: false, error: String(message.error.message || "The server refused.") });
        else if (message.id === 1) {
          name = (message.result as { serverInfo?: { name?: string } })?.serverInfo?.name || name;
          send({ jsonrpc: "2.0", method: "notifications/initialized" });
          send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
        } else if (message.id === 2) finish({ ok: true, tools: toolNames(message.result), server: name });
      }
    });
    child.on("error", (error) => finish({ ok: false, error: error.message }));
    child.on("close", (code) =>
      finish({ ok: false, error: stderr.trim().split("\n").slice(-2).join(" ").slice(0, 240) || `It stopped (exit ${code}).` }),
    );
    send(initialize);
  });
}

function sseJson(text: string): { id?: number; result?: unknown; error?: { message?: string } } | null {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed);
  for (const line of trimmed.split("\n")) {
    if (line.startsWith("data:") && line.slice(5).trim().startsWith("{")) return JSON.parse(line.slice(5));
  }
  return null;
}

/** Same hello for a server on the web. */
export async function probeHttp(server: Resolved, timeoutMs = 20000): Promise<ProbeResult> {
  const t = server.transport;
  if (t.type !== "http") return { ok: false, error: "Not a web server." };
  const token = t.bearerEnv ? server.env[t.bearerEnv] : "";
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
  const post = async (body: unknown, session?: string) => {
    const response = await fetch(t.url, {
      method: "POST",
      headers: { ...headers, ...(session ? { "mcp-session-id": session, "mcp-protocol-version": PROTOCOL } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response;
  };
  try {
    const first = await post(initialize);
    if (first.status === 401 || first.status === 403) return { ok: false, error: "The service refused that token." };
    if (!first.ok) return { ok: false, error: `The service answered ${first.status}.` };
    const session = first.headers.get("mcp-session-id") || undefined;
    const hello = sseJson(await first.text());
    const name = (hello?.result as { serverInfo?: { name?: string } } | undefined)?.serverInfo?.name || server.name;
    await post({ jsonrpc: "2.0", method: "notifications/initialized" }, session).then((r) => r.text()).catch(() => "");
    const second = await post({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, session);
    if (!second.ok) return { ok: false, error: `The service answered ${second.status}.` };
    const list = sseJson(await second.text());
    if (list?.error) return { ok: false, error: String(list.error.message || "The service refused.") };
    return { ok: true, tools: toolNames(list?.result), server: name };
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.name === "TimeoutError" ? "The service did not answer in time." : "Could not reach the service." };
  }
}

export function probe(server: Resolved): Promise<ProbeResult> {
  return server.transport.type === "http" ? probeHttp(server) : probeStdio(server);
}
