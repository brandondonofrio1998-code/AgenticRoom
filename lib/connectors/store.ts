import fs from "fs";
import { CATALOG, ENV_NAME, SERVER_ID, catalogEntry, type CatalogEntry, type CustomServer } from "@/lib/connectors/catalog";
import { inside } from "@/lib/paths";
import { ensureVault } from "@/lib/vault";

export type Saved = { enabled: boolean; values: Record<string, string> };
export type ConnectorFile = { servers: Record<string, Saved>; custom: CustomServer[] };

const FILE = "connectors.json";

export function readConnectors(): ConnectorFile {
  const file = inside(ensureVault(), FILE);
  if (!fs.existsSync(file)) return { servers: {}, custom: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<ConnectorFile>;
    const servers: Record<string, Saved> = {};
    for (const [id, value] of Object.entries(raw.servers || {})) {
      if (!catalogEntry(id) || !value || typeof value !== "object") continue;
      const values: Record<string, string> = {};
      for (const [key, text] of Object.entries(value.values || {})) if (typeof text === "string") values[key] = text;
      servers[id] = { enabled: value.enabled !== false, values };
    }
    const custom = (Array.isArray(raw.custom) ? raw.custom : []).filter(isCustom);
    return { servers, custom };
  } catch {
    return { servers: {}, custom: [] };
  }
}

export function writeConnectors(file: ConnectorFile): void {
  // Tokens live in this file, so it is private to the person like accounts.json.
  fs.writeFileSync(inside(ensureVault(), FILE), JSON.stringify(file, null, 2) + "\n", { mode: 0o600 });
}

function isCustom(value: unknown): value is CustomServer {
  if (!value || typeof value !== "object") return false;
  const item = value as CustomServer;
  return (
    typeof item.id === "string" &&
    SERVER_ID.test(item.id) &&
    !catalogEntry(item.id) &&
    typeof item.name === "string" &&
    typeof item.command === "string" &&
    Array.isArray(item.args) &&
    item.args.every((arg) => typeof arg === "string") &&
    !!item.env &&
    typeof item.env === "object" &&
    Object.entries(item.env).every(([key, text]) => ENV_NAME.test(key) && typeof text === "string")
  );
}

/** What a connector needs before it can be used. */
export function missingFields(entry: CatalogEntry, values: Record<string, string>): string[] {
  return entry.fields.filter((field) => field.required && !(values[field.key] || "").trim()).map((field) => field.label);
}

/** Turns a saved form into a stored connector. A blank secret keeps what was saved before. */
export function saveCatalogConnector(id: string, input: Record<string, unknown>, enabled: boolean): void {
  const entry = catalogEntry(id);
  if (!entry) throw new Error("Unknown connector.");
  const file = readConnectors();
  const before = file.servers[id]?.values || {};
  const values: Record<string, string> = {};
  for (const field of entry.fields) {
    const given = typeof input[field.key] === "string" ? (input[field.key] as string).trim() : "";
    if (/[\r\n\0]/.test(given)) throw new Error(`${field.label} must be on one line.`);
    values[field.key] = given || (field.kind === "secret" ? before[field.key] || "" : "");
  }
  const missing = missingFields(entry, values);
  if (missing.length) throw new Error(`Add ${missing.join(" and ")} first.`);
  file.servers[id] = { enabled, values };
  writeConnectors(file);
}

export function setEnabled(id: string, enabled: boolean): void {
  const file = readConnectors();
  if (!file.servers[id]) throw new Error("Connect it first.");
  file.servers[id].enabled = enabled;
  writeConnectors(file);
}

export function removeConnector(id: string): void {
  const file = readConnectors();
  delete file.servers[id];
  file.custom = file.custom.filter((item) => item.id !== id);
  writeConnectors(file);
}

export function saveCustom(input: Record<string, unknown>): CustomServer {
  const name = String(input.name || "").trim();
  const command = String(input.command || "").trim();
  if (!name) throw new Error("Give the connector a name.");
  if (!command || /[\s"'`;&|<>]/.test(command)) throw new Error("Command is the program to start, such as npx, with no spaces.");
  const args = String(input.args || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (args.some((arg) => /[\0]/.test(arg))) throw new Error("Arguments cannot hold control characters.");
  const env: Record<string, string> = {};
  for (const line of String(input.env || "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const at = line.indexOf("=");
    const key = at > 0 ? line.slice(0, at).trim() : "";
    if (!ENV_NAME.test(key)) throw new Error("Put one NAME=value per line for the secrets.");
    env[key] = line.slice(at + 1).trim();
  }
  const file = readConnectors();
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^[^a-z]+/, "").slice(0, 24);
  let id = slug || "custom";
  const taken = new Set([...CATALOG.map((entry) => entry.id), ...file.custom.map((item) => item.id)]);
  for (let n = 2; taken.has(id); n++) id = `${slug || "custom"}-${n}`;
  const server: CustomServer = { id, name, command, args, env };
  file.custom.push(server);
  file.servers[id] = { enabled: true, values: {} };
  writeConnectors(file);
  return server;
}
