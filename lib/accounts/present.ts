import type { AccountFile } from "@/lib/accounts/secrets";
import type { AccountPublic, AgentId, UsageView } from "@/lib/types";

const CATALOG: { id: AgentId; name: string; connect: AccountPublic["connect"] }[] = [
  { id: "claude", name: "Claude", connect: "cli" },
  { id: "chatgpt", name: "ChatGPT", connect: "oauth" },
  { id: "grok", name: "Grok", connect: "oauth" },
  { id: "cursor", name: "Cursor", connect: "none" },
  { id: "deepseek", name: "Deepseek", connect: "key" },
  { id: "gemini", name: "Gemini", connect: "key" },
  { id: "kimi", name: "Kimi", connect: "key" },
];

const SIGNED_OUT: Record<AgentId, UsageView> = {
  claude: {
    remainingPercent: null,
    summary: "Sign in",
    detail: "Sign in through Claude Code. AgenticRoom does not keep your Claude password, and Claude does not give other apps a remaining percent.",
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
    claudeInstalled: boolean;
    claudeSignedIn: boolean;
    usage: Partial<Record<AgentId, UsageView>>;
    waiting: Partial<Record<AgentId, boolean>>;
    errors: Partial<Record<AgentId, string | null>>;
  },
): AccountPublic[] {
  return CATALOG.map((agent) => {
    const signedIn = signed(agent.id, file, extra);
    const secret = secretFor(agent.id, file);
    const usage = signedIn ? extra.usage[agent.id] || signedUsage(agent.id, file, extra) : SIGNED_OUT[agent.id];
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
      error: extra.errors[agent.id] || null,
    };
  });
}

function signed(id: AgentId, file: AccountFile, extra: { claudeInstalled: boolean; claudeSignedIn: boolean }): boolean {
  if (id === "claude") return extra.claudeInstalled && file.claudeReady && extra.claudeSignedIn;
  if (id === "cursor") return false;
  if (id === "chatgpt") return Boolean(file.chatgpt?.accessToken);
  if (id === "grok") return Boolean(file.grok?.accessToken);
  if (id === "gemini") return Boolean(file.gemini?.apiKey);
  if (id === "deepseek") return Boolean(file.deepseek?.apiKey);
  if (id === "kimi") return Boolean(file.kimi?.apiKey);
  return false;
}

function secretFor(id: AgentId, file: AccountFile): { model: string | null; models: { id: string; name: string }[] } | null {
  if (id === "chatgpt") return file.chatgpt || null;
  if (id === "grok") return file.grok || null;
  if (id === "gemini") return file.gemini || null;
  if (id === "deepseek") return file.deepseek || null;
  if (id === "kimi") return file.kimi || null;
  return null;
}

function labelFor(
  id: AgentId,
  file: AccountFile,
  extra: { claudeInstalled: boolean; claudeSignedIn: boolean },
): string | null {
  if (id === "claude") {
    if (!extra.claudeInstalled) return "Claude Code is not installed";
    return extra.claudeSignedIn && file.claudeReady ? "Signed in through Claude Code" : null;
  }
  if (id === "chatgpt") return file.chatgpt?.email || file.chatgpt?.name || null;
  if (id === "grok") return file.grok?.email || file.grok?.name || null;
  if (id === "gemini" && file.gemini) return "API key saved on this machine";
  if (id === "deepseek" && file.deepseek) return "API key saved on this machine";
  if (id === "kimi" && file.kimi) return "API key saved on this machine";
  return null;
}

function signedUsage(id: AgentId, file: AccountFile, extra: { claudeSignedIn: boolean }): UsageView {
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
  if (id === "claude" && extra.claudeSignedIn) {
    return {
      remainingPercent: null,
      summary: "See /usage",
      detail: "Claude does not give other apps a remaining percent. /usage inside Claude Code shows the plan bars.",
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
