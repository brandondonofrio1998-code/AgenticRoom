import fs from "fs";
import os from "os";
import path from "path";
import { catalogEntry, type CatalogEntry, type CustomServer } from "@/lib/connectors/catalog";
import { missingFields, readConnectors, type ConnectorFile } from "@/lib/connectors/store";
import { findCommand } from "@/lib/terminal";

/** One connector, ready to hand to a tool. Secrets are kept apart in `env`, never put in a config file. */
export type Resolved = {
  id: string;
  name: string;
  transport:
    | { type: "stdio"; command: string; args: string[]; envNames: string[] }
    | { type: "http"; url: string; bearerEnv?: string };
  env: Record<string, string>;
};

export type Skipped = { name: string; reason: string };

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
}

function envName(id: string, key: string): string {
  return `AR_${id}_${key}`.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
}

/** Windows starts npx and uvx through cmd, because they are .cmd scripts there. */
function launch(command: string, args: string[], platform: NodeJS.Platform): { command: string; args: string[] } {
  return platform === "win32" && (command === "npx" || command === "uvx") ? { command: "cmd", args: ["/c", command, ...args] } : { command, args };
}

export function resolveCatalog(entry: CatalogEntry, values: Record<string, string>, platform: NodeJS.Platform = process.platform): Resolved {
  const t = entry.transport;
  if (t.type === "http") {
    const bearer = t.bearer ? values[t.bearer] || "" : "";
    const bearerEnv = bearer ? envName(entry.id, t.bearer || "token") : undefined;
    return {
      id: entry.id,
      name: entry.name,
      transport: { type: "http", url: t.url, bearerEnv },
      env: bearerEnv ? { [bearerEnv]: bearer } : {},
    };
  }
  const env: Record<string, string> = {};
  for (const [name, template] of Object.entries(t.env || {})) env[name] = fill(template, values);
  const args = t.args.map((arg) => fill(arg, values)).filter((arg, at) => arg !== "" || t.args[at] === "");
  const spec = launch(t.command, args, platform);
  return { id: entry.id, name: entry.name, transport: { type: "stdio", ...spec, envNames: Object.keys(env) }, env };
}

export function resolveCustom(server: CustomServer, platform: NodeJS.Platform = process.platform): Resolved {
  const spec = launch(server.command, server.args, platform);
  return {
    id: server.id,
    name: server.name,
    transport: { type: "stdio", ...spec, envNames: Object.keys(server.env) },
    env: { ...server.env },
  };
}

/** Every connector that is switched on and complete, plus the ones that had to be left out and why. */
export function activeConnectors(
  file: ConnectorFile = readConnectors(),
  has: (command: string) => boolean = (command) => findCommand(command) !== null,
  platform: NodeJS.Platform = process.platform,
): { active: Resolved[]; skipped: Skipped[] } {
  const active: Resolved[] = [];
  const skipped: Skipped[] = [];
  for (const [id, saved] of Object.entries(file.servers)) {
    if (!saved.enabled) continue;
    const entry = catalogEntry(id);
    const custom = file.custom.find((item) => item.id === id);
    if (entry) {
      if (missingFields(entry, saved.values).length) {
        skipped.push({ name: entry.name, reason: "it needs setup" });
        continue;
      }
      if (entry.runtime && !has(entry.runtime)) {
        skipped.push({ name: entry.name, reason: `${entry.runtime} is not installed` });
        continue;
      }
      active.push(resolveCatalog(entry, saved.values, platform));
    } else if (custom) {
      if (!has(custom.command)) {
        skipped.push({ name: custom.name, reason: `${custom.command} is not installed` });
        continue;
      }
      active.push(resolveCustom(custom, platform));
    }
  }
  return { active, skipped };
}

/** A TOML literal string. Codex reads -c values as TOML. */
function toml(value: string): string {
  if (/['\r\n\0]/.test(value)) throw new Error("That value cannot be passed to Codex.");
  return `'${value}'`;
}

/** The `-c` settings that add these servers to one Codex run. */
export function codexArgs(servers: Resolved[]): string[] {
  const out: string[] = [];
  for (const server of servers) {
    const key = `mcp_servers.${server.id}`;
    const t = server.transport;
    if (t.type === "http") {
      out.push("-c", `${key}.url=${toml(t.url)}`);
      if (t.bearerEnv) out.push("-c", `${key}.bearer_token_env_var=${toml(t.bearerEnv)}`);
    } else {
      out.push("-c", `${key}.command=${toml(t.command)}`);
      out.push("-c", `${key}.args=[${t.args.map(toml).join(",")}]`);
      if (t.envNames.length) out.push("-c", `${key}.env_vars=[${t.envNames.map(toml).join(",")}]`);
    }
  }
  return out;
}

/** The config file for `claude --mcp-config`. Secrets appear only as ${NAME} and come from the environment. */
export function claudeConfig(servers: Resolved[]): { mcpServers: Record<string, unknown> } {
  const mcpServers: Record<string, unknown> = {};
  for (const server of servers) {
    const t = server.transport;
    if (t.type === "http") {
      mcpServers[server.id] = {
        type: "http",
        url: t.url,
        ...(t.bearerEnv ? { headers: { Authorization: `Bearer \${${t.bearerEnv}}` } } : {}),
      };
    } else {
      mcpServers[server.id] = {
        type: "stdio",
        command: t.command,
        args: t.args,
        ...(t.envNames.length ? { env: Object.fromEntries(t.envNames.map((name) => [name, `\${${name}}`])) } : {}),
      };
    }
  }
  return { mcpServers };
}

export type McpSetup = {
  args: string[];
  env: Record<string, string>;
  names: string[];
  skipped: Skipped[];
  cleanup: () => void;
};

/** Everything one Claude Code or Codex run needs to use the connectors that are on. */
export function prepareMcp(agent: "claude" | "codex", file: ConnectorFile = readConnectors()): McpSetup {
  const { active, skipped } = activeConnectors(file);
  const none: McpSetup = { args: [], env: {}, names: [], skipped, cleanup: () => undefined };
  if (!active.length) return none;
  const env: Record<string, string> = {};
  for (const server of active) Object.assign(env, server.env);
  const names = active.map((server) => server.name);
  if (agent === "codex") {
    try {
      return { ...none, args: codexArgs(active), env, names };
    } catch (error) {
      return { ...none, skipped: [...skipped, { name: "Connectors", reason: error instanceof Error ? error.message : "could not be passed" }] };
    }
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agenticroom-mcp-"));
  const config = path.join(dir, "mcp.json").split(path.sep).join("/");
  fs.writeFileSync(config, JSON.stringify(claudeConfig(active), null, 2), { mode: 0o600 });
  return {
    args: ["--mcp-config", config, "--allowedTools", active.map((server) => `mcp__${server.id}`).join(",")],
    env,
    names,
    skipped,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}
