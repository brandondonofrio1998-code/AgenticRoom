import { cliAgentsEnabled } from "@/lib/agent/cli";
import { CATALOG } from "@/lib/connectors/catalog";
import { readConnectors, missingFields } from "@/lib/connectors/store";
import { findCommand } from "@/lib/terminal";

export type ConnectorPublic = {
  id: string;
  name: string;
  tagline: string;
  about: string;
  category: string;
  hue: number;
  custom: boolean;
  connected: boolean;
  enabled: boolean;
  /** Why it cannot run yet, when it cannot. */
  problem: string | null;
  runtime: string | null;
  docs: string | null;
  fields: { key: string; label: string; kind: string; required: boolean; placeholder: string; help: string; value: string; saved: boolean }[];
  command?: string;
  args?: string;
  envNames?: string[];
};

/** What the page may see: saved secrets are reported as saved, never sent back. */
export function listConnectors(): { connectors: ConnectorPublic[]; available: boolean } {
  const file = readConnectors();
  const available = cliAgentsEnabled();
  const items: ConnectorPublic[] = CATALOG.map((entry) => {
    const saved = file.servers[entry.id];
    const values = saved?.values || {};
    const runtimeMissing = entry.runtime && !findCommand(entry.runtime);
    return {
      id: entry.id,
      name: entry.name,
      tagline: entry.tagline,
      about: entry.about,
      category: entry.category,
      hue: entry.hue,
      custom: false,
      connected: !!saved && missingFields(entry, values).length === 0,
      enabled: !!saved && saved.enabled,
      problem: runtimeMissing ? (entry.runtime === "npx" ? "Needs Node.js on this computer" : "Needs uv on this computer") : null,
      runtime: entry.runtime || null,
      docs: entry.docs || null,
      fields: entry.fields.map((field) => ({
        key: field.key,
        label: field.label,
        kind: field.kind,
        required: !!field.required,
        placeholder: field.placeholder || "",
        help: field.help || "",
        value: field.kind === "secret" ? "" : values[field.key] || "",
        saved: !!values[field.key],
      })),
    };
  });
  for (const server of file.custom) {
    const saved = file.servers[server.id];
    items.push({
      id: server.id,
      name: server.name,
      tagline: `${server.command} ${server.args.join(" ")}`.trim().slice(0, 80),
      about: "A connector you added yourself.",
      category: "Yours",
      hue: 100,
      custom: true,
      connected: true,
      enabled: !!saved && saved.enabled,
      problem: findCommand(server.command) ? null : `${server.command} is not installed`,
      runtime: null,
      docs: null,
      fields: [],
      command: server.command,
      args: server.args.join("\n"),
      envNames: Object.keys(server.env),
    });
  }
  return { connectors: items, available };
}

