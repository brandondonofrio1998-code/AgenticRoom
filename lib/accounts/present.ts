import type { AccountFile } from "@/lib/accounts/secrets";
import { isLocalUrl } from "@/lib/accounts/endpoints";
import type { AccountPublic, AgentId, BuiltinAgentId, UsageView } from "@/lib/types";

const CATALOG: { id: BuiltinAgentId; name: string; connect: AccountPublic["connect"] }[] = [
  { id: "claude", name: "Claude Code", connect: "cli" },
  { id: "codex", name: "Codex", connect: "cli" },
  { id: "chatgpt", name: "ChatGPT", connect: "oauth" },
  { id: "grok", name: "Grok", connect: "oauth" },
  { id: "cursor", name: "Cursor", connect: "none" },
  { id: "deepseek", name: "Deepseek", connect: "key" },
  { id: "gemini", name: "Gemini", connect: "key" },
  { id: "kimi", name: "Kimi", connect: "key" },
];

const SIGNED_OUT: Record<BuiltinAgentId, UsageView> = {
  claude: {
    remainingPercent: null,
    summary: "Sign in",
    detail: "Runs Claude Code on this computer, signed in with your own Claude account. AgenticRoom never sees your password, and Claude does not give other apps a remaining percent.",
  },
  codex: {
    remainingPercent: null,
    summary: "Sign in",
    detail: "Runs OpenAI Codex on this computer, signed in with your own ChatGPT account. AgenticRoom never sees your password.",
  },
  chatgpt: {
    remainingPercent: null,
    summary: "Sign in",
    detail: "Sign in with ChatGPT to use the models on your plan. ChatGPT does not tell other apps how much of the plan is left.",
  },
  grok: {
    remainingPercent: null,
    summary: "Sign in",
    detail: "Sign in with Grok. A SuperGrok or X Premium plan reports how much of the weekly pool is left.",
  },
  cursor: {
    remainingPercent: null,
    summary: "Stays in Cursor",
    detail: "Cursor does not offer sign-in for other apps, so AgenticRoom cannot read that remaining percent.",
  },
  deepseek: {
    remainingPercent: null,
    summary: "Connect",
    detail: "Deepseek uses an API key. The row shows the account balance, not a percent of a plan.",
  },
  gemini: {
    remainingPercent: null,
    summary: "Connect",
    detail: "Gemini in other apps uses an AI Studio key. The Gemini app plan does not share a remaining percent.",
  },
  kimi: {
    remainingPercent: null,
    summary: "Connect",
    detail: "Kimi uses an API key. The row shows the cash and voucher balance, not a percent of a plan.",
  },
};

export function presentAccounts(
  file: AccountFile,
  extra: {
    cli: Record<"claude" | "codex", { installed: boolean; signedIn: boolean }>;
    /** Whether this server may run Claude Code and Codex at all. */
    cliAgents: boolean;
    usage: Partial<Record<AgentId, UsageView>>;
    waiting: Partial<Record<AgentId, boolean>>;
    errors: Partial<Record<AgentId, string | null>>;
  },
): AccountPublic[] {
  const built = CATALOG.map((agent) => {
    const cli = agent.id === "claude" || agent.id === "codex" ? extra.cli[agent.id] : null;
    const available = cli ? extra.cliAgents : true;
    const signedIn = available && signed(agent.id, file, extra);
    const secret = secretFor(agent.id, file);
    const usage = !available
      ? DESKTOP_ONLY
      : signedIn
        ? extra.usage[agent.id] || signedUsage(agent.id, file)
        : cli && !cli.installed
          ? { ...SIGNED_OUT[agent.id], summary: "Not installed" }
          : SIGNED_OUT[agent.id];
    return {
      id: agent.id,
      name: agent.name,
      connect: agent.connect,
      signedIn,
      accountLabel: labelFor(agent.id, file, extra),
      models: secret?.models || [],
      model: secret?.model || secret?.models[0]?.id || null,
      usage,
      waiting: extra.waiting[agent.id] === true,
      error: available ? extra.errors[agent.id] || null : null,
      available,
      ...(cli ? { installed: cli.installed } : {}),
    };
  });
  const servers = (file.endpoints || []).map((endpoint): AccountPublic => {
    const local = isLocalUrl(endpoint.baseUrl);
    const error = extra.errors[endpoint.id] || null;
    return {
      id: endpoint.id,
      name: endpoint.name,
      connect: "endpoint",
      signedIn: !error,
      accountLabel: endpoint.baseUrl,
      models: endpoint.models,
      model: endpoint.model || endpoint.models[0]?.id || null,
      usage: {
        remainingPercent: null,
        summary: error ? "Not reachable" : local ? "Runs here" : "Your key",
        detail: local
          ? "A model server on this computer or your network. Nothing leaves your machine unless the server sends it on, and no percent applies."
          : "A hosted OpenAI-compatible server reached with your own key. Its usage and balance stay on its website.",
      },
      waiting: false,
      error,
      available: true,
      endpoint: {
        kind: endpoint.kind,
        baseUrl: endpoint.baseUrl,
        local,
        vision: Boolean(endpoint.model && endpoint.vision.includes(endpoint.model)),
        hasKey: Boolean(endpoint.apiKey),
      },
    };
  });
  return [...built, ...servers];
}

const DESKTOP_ONLY: UsageView = {
  remainingPercent: null,
  summary: "Desktop app only",
  detail: "Claude Code and Codex run as programs on your computer, so they are available in the AgenticRoom desktop app and not in a browser or on a phone.",
};

type Extra = Parameters<typeof presentAccounts>[1];

function signed(id: BuiltinAgentId, file: AccountFile, extra: Extra): boolean {
  if (id === "claude") return extra.cli.claude.installed && file.claudeReady && extra.cli.claude.signedIn;
  if (id === "codex") return extra.cli.codex.installed && file.codexReady && extra.cli.codex.signedIn;
  if (id === "cursor") return false;
  if (id === "chatgpt") return Boolean(file.chatgpt?.accessToken);
  if (id === "grok") return Boolean(file.grok?.accessToken);
  if (id === "gemini") return Boolean(file.gemini?.apiKey);
  if (id === "deepseek") return Boolean(file.deepseek?.apiKey);
  if (id === "kimi") return Boolean(file.kimi?.apiKey);
  return false;
}

function secretFor(id: BuiltinAgentId, file: AccountFile): { model: string | null; models: { id: string; name: string }[] } | null {
  if (id === "chatgpt") return file.chatgpt || null;
  if (id === "grok") return file.grok || null;
  if (id === "gemini") return file.gemini || null;
  if (id === "deepseek") return file.deepseek || null;
  if (id === "kimi") return file.kimi || null;
  return null;
}

function labelFor(id: BuiltinAgentId, file: AccountFile, extra: Extra): string | null {
  if ((id === "claude" || id === "codex") && extra.cliAgents) {
    const name = id === "claude" ? "Claude Code" : "Codex";
    if (!extra.cli[id].installed) return `${name} is not installed on this computer`;
    return signed(id, file, extra) ? `Signed in through ${name}` : null;
  }
  if (id === "chatgpt") return file.chatgpt?.email || file.chatgpt?.name || null;
  if (id === "grok") return file.grok?.email || file.grok?.name || null;
  if (id === "gemini" && file.gemini) return "API key saved on this machine";
  if (id === "deepseek" && file.deepseek) return "API key saved on this machine";
  if (id === "kimi" && file.kimi) return "API key saved on this machine";
  return null;
}

function signedUsage(id: BuiltinAgentId, file: AccountFile): UsageView {
  if (id === "chatgpt") {
    if (file.chatgpt?.limitReached) {
      return {
        remainingPercent: 0,
        summary: "Limit reached",
        detail: "ChatGPT refused a request because the plan or the app limit is used up. Reset time stays in ChatGPT settings.",
      };
    }
    return {
      remainingPercent: null,
      summary: "Open ChatGPT settings",
      detail: "ChatGPT does not tell other apps how much of the plan is left. A limit shows up here when a request is refused.",
    };
  }
  if (id === "claude") {
    return {
      remainingPercent: null,
      summary: "See /usage",
      detail: "Claude does not give other apps a remaining percent. /usage inside Claude Code shows the plan bars.",
    };
  }
  if (id === "codex") {
    return {
      remainingPercent: null,
      summary: "See /status",
      detail: "Codex does not give other apps a remaining percent. /status inside Codex shows what is left on the plan.",
    };
  }
  if (id === "gemini") {
    return {
      remainingPercent: null,
      summary: "No percent from Gemini",
      detail: "The key lists the models on that project. Gemini does not report a remaining percent.",
    };
  }
  if (id === "grok") {
    return {
      remainingPercent: null,
      summary: "Checking Grok",
      detail: "The weekly pool percent appears after the account answers.",
    };
  }
  return SIGNED_OUT[id];
}
