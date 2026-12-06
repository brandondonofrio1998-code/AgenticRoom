import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import type { ListedModel } from "@/lib/accounts/meters";
import { inside } from "@/lib/paths";
import type { AgentId } from "@/lib/types";
import { ensureVault } from "@/lib/vault";

export type KeySecret = {
  apiKey: string;
  model: string | null;
  models: ListedModel[];
};

export type TokenSecret = {
  email: string;
  name: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  model: string | null;
  models: ListedModel[];
  clientId?: string;
  subject?: string;
  idToken?: string;
  scopes?: string[];
  limitReached?: boolean;
};

/** A model server the person added. `id` is `local:<slug>`. */
export type EndpointSecret = {
  id: AgentId;
  name: string;
  /** Which preset it came from: "ollama", "lmstudio", "openrouter", "custom"... */
  kind: string;
  /** OpenAI-compatible root, ending in /v1 for most servers. */
  baseUrl: string;
  /** Optional. Local servers usually need none. */
  apiKey: string;
  model: string | null;
  models: ListedModel[];
  /** Model ids that report they can look at pictures, when the server says so. */
  vision: string[];
};

export type AccountFile = {
  hostId: string;
  /** Claude Code and Codex are used when their own tool is signed in, unless the person signs them out here. */
  claudeReady: boolean;
  codexReady: boolean;
  chatgpt?: TokenSecret;
  grok?: TokenSecret;
  gemini?: KeySecret;
  deepseek?: KeySecret;
  kimi?: KeySecret;
  endpoints: EndpointSecret[];
};

const FILE = "accounts.json";

export function emptyAccounts(): AccountFile {
  return { hostId: `urn:uuid:${randomUUID()}`, claudeReady: true, codexReady: true, endpoints: [] };
}

export function readAccounts(): AccountFile {
  const root = ensureVault();
  const file = path.join(root, FILE);
  if (!fs.existsSync(file)) return emptyAccounts();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<AccountFile>;
    return {
      hostId: typeof parsed.hostId === "string" && parsed.hostId ? parsed.hostId : emptyAccounts().hostId,
      claudeReady: parsed.claudeReady !== false,
      codexReady: parsed.codexReady !== false,
      chatgpt: parsed.chatgpt,
      grok: parsed.grok,
      gemini: parsed.gemini,
      deepseek: parsed.deepseek,
      kimi: parsed.kimi,
      endpoints: Array.isArray(parsed.endpoints) ? parsed.endpoints.filter((item) => item && isEndpointId(item.id) && typeof item.baseUrl === "string") : [],
    };
  } catch {
    return emptyAccounts();
  }
}

export function writeAccounts(file: AccountFile): void {
  const target = inside(ensureVault(), FILE);
  fs.writeFileSync(target, JSON.stringify(file, null, 2) + "\n", { mode: 0o600 });
}

export function isEndpointId(value: unknown): value is AgentId {
  return typeof value === "string" && /^local:[a-z0-9][a-z0-9-]{0,39}$/.test(value);
}

export function isAgent(value: unknown): value is AgentId {
  return (
    isEndpointId(value) ||
    value === "claude" ||
    value === "codex" ||
    value === "chatgpt" ||
    value === "grok" ||
    value === "cursor" ||
    value === "deepseek" ||
    value === "gemini" ||
    value === "kimi"
  );
}

export type { ListedModel };
