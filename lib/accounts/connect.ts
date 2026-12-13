import type { HistoryTurn } from "@/lib/agent/history";
import { CLI_NAMES, cliAgentsEnabled, launchLogin, runTool, type CliAgent } from "@/lib/agent/cli";
import { commandExists } from "@/lib/terminal";
import { deepseekBalance, grokRemaining, kimiBalance, listedModels } from "@/lib/accounts/meters";
import { listenForCallback, pkceChallenge, postForm, publicFailure, randomToken, verifyIdToken } from "@/lib/accounts/oauth";
import { presentAccounts } from "@/lib/accounts/present";
import { readAccounts, writeAccounts, type AccountFile, type KeySecret, type TokenSecret } from "@/lib/accounts/secrets";
import type { LoadedImage } from "@/lib/attachments";
import { buildEndpoint, discoverLocal, freshEndpointId, endpointReply, probeEndpoint, type EndpointInput, type Found } from "@/lib/accounts/endpoints";
import type { AccountPublic, AgentId, BuiltinAgentId, UsageView } from "@/lib/types";

const NAMES: Record<BuiltinAgentId, string> = {
  claude: "Claude Code",
  codex: "Codex",
  chatgpt: "ChatGPT",
  grok: "Grok",
  cursor: "Cursor",
  deepseek: "Deepseek",
  gemini: "Gemini",
  kimi: "Kimi",
};

export function accountName(agent: AgentId): string {
  if (agent.startsWith("local:")) return readAccounts().endpoints.find((item) => item.id === agent)?.name || agent.slice(6);
  return NAMES[agent as BuiltinAgentId] || agent;
}

/** Whether a window set to this account can send right now. Reads only the vault's account file. */
export function isConnected(agent: AgentId): boolean {
  const file = readAccounts();
  if (agent === "chatgpt") return Boolean(file.chatgpt?.accessToken);
  if (agent === "grok") return Boolean(file.grok?.accessToken);
  if (agent === "gemini") return Boolean(file.gemini?.apiKey);
  if (agent === "deepseek") return Boolean(file.deepseek?.apiKey);
  if (agent === "kimi") return Boolean(file.kimi?.apiKey);
  if (agent.startsWith("local:")) return file.endpoints.some((item) => item.id === agent);
  return false;
}

function withLocal(prompt: string, localReply: string): string {
  return localReply ? `${prompt}\n\nLocal result: ${localReply}` : prompt;
}

type PendingGrok = {
  verifier: string;
  challenge: string;
  nonce: string;
  redirectUri: string;
  state: string;
  cancel: () => Promise<void>;
};
let pendingGrok: PendingGrok | null = null;

const waiting = new Set<AgentId>();
const logins = new Map<CliAgent, { cancel: () => void }>();
const errors = new Map<AgentId, string>();
let usageCache: { at: number; usage: Partial<Record<AgentId, UsageView>> } = { at: 0, usage: {} };
const cliCache: Record<CliAgent, { at: number; installed: boolean; signedIn: boolean }> = {
  claude: { at: 0, installed: false, signedIn: false },
  codex: { at: 0, installed: false, signedIn: false },
};

const CHATGPT_AUTH = "https://auth.openai.com/api/accounts/authorize";
const CHATGPT_TOKEN = "https://auth.openai.com/api/accounts/oauth/token";
const CHATGPT_JWKS = "https://auth.openai.com/.well-known/jwks.json";
const GROK_CLIENT = "b1a00492-073a-47ea-816f-4c329264a828";
const GROK_AUTH = "https://auth.x.ai/oauth2/authorize";
const GROK_TOKEN = "https://auth.x.ai/oauth2/token";
const GROK_JWKS = "https://auth.x.ai/.well-known/jwks.json";

export async function listAccounts(refresh = false): Promise<AccountPublic[]> {
  const file = readAccounts();
  const cliAgents = cliAgentsEnabled();
  const none = { installed: false, signedIn: false };
  const cli = cliAgents ? { claude: await cliState("claude"), codex: await cliState("codex") } : { claude: none, codex: none };
  if (refresh || Date.now() - usageCache.at > 45000) {
    usageCache = { at: Date.now(), usage: await collectUsage(file) };
  }
  return presentAccounts(file, {
    cli,
    cliAgents,
    usage: usageCache.usage,
    waiting: {
      claude: waiting.has("claude"),
      codex: waiting.has("codex"),
      chatgpt: waiting.has("chatgpt"),
      grok: waiting.has("grok"),
    },
    errors: {
      claude: errors.get("claude") || null,
      codex: errors.get("codex") || null,
      chatgpt: errors.get("chatgpt") || null,
      grok: errors.get("grok") || null,
      gemini: errors.get("gemini") || null,
      deepseek: errors.get("deepseek") || null,
      kimi: errors.get("kimi") || null,
      ...Object.fromEntries(file.endpoints.map((item) => [item.id, errors.get(item.id) || null])),
    },
  });
}

export async function beginSignIn(provider: "chatgpt" | "grok"): Promise<string> {
  if (provider === "grok" && pendingGrok) {
    // A Grok sign-in that never came back would hold port 56121; start it over instead.
    const stale = pendingGrok;
    pendingGrok = null;
    await stale.cancel();
    waiting.delete("grok");
  }
  if (waiting.has(provider)) throw new Error("A sign-in is already open for that account.");
  errors.delete(provider);
  waiting.add(provider);
  try {
    return provider === "chatgpt" ? await beginChatGpt() : await beginGrok();
  } catch (error) {
    waiting.delete(provider);
    const message = error instanceof Error ? error.message : "Could not start sign-in.";
    errors.set(provider, message);
    throw error;
  }
}

export function launchCliLogin(agent: CliAgent): string {
  const name = CLI_NAMES[agent];
  if (!cliAgentsEnabled()) throw new Error(`${name} runs only in the AgenticRoom desktop app.`);
  logins.get(agent)?.cancel();
  const login = launchLogin(agent);
  if (!login) {
    const message = `${name} is not installed on this computer.`;
    errors.set(agent, message);
    return message;
  }
  errors.delete(agent);
  waiting.add(agent);
  logins.set(agent, login);
  const file = readAccounts();
  if (agent === "claude") file.claudeReady = true;
  else file.codexReady = true;
  writeAccounts(file);
  // When the tool's own sign-in ends, look at the result so the row updates by itself.
  void login.exited.then(async () => {
    if (logins.get(agent) !== login) return; // a newer sign-in replaced this one
    cliCache[agent].at = 0;
    const state = await cliState(agent);
    if (logins.get(agent) !== login) return;
    logins.delete(agent);
    // Clear "waiting" last, so the row never shows a half-updated state.
    if (!state.signedIn) errors.set(agent, `${name} did not finish signing in. Try again.`);
    else errors.delete(agent);
    waiting.delete(agent);
  });
  return `${name} opened its own sign-in in your browser. AgenticRoom never sees that password, and this row updates when you finish.`;
}

export async function checkCli(agent: CliAgent): Promise<void> {
  const name = CLI_NAMES[agent];
  cliCache[agent].at = 0;
  const state = await cliState(agent);
  const file = readAccounts();
  if (agent === "claude") file.claudeReady = true;
  else file.codexReady = true;
  writeAccounts(file);
  if (!state.installed) errors.set(agent, `${name} is not installed on this computer.`);
  else if (!state.signedIn) errors.set(agent, `${name} is not signed in yet.`);
  else errors.delete(agent);
}

export async function saveKey(provider: "gemini" | "deepseek" | "kimi", apiKey: string): Promise<void> {
  const key = apiKey.trim();
  if (key.length < 8 || key.length > 400) throw new Error("That key does not look usable.");
  const models = await modelsForKey(provider, key);
  const file = readAccounts();
  const next: KeySecret = { apiKey: key, model: models[0]?.id || null, models };
  if (provider === "gemini") file.gemini = next;
  if (provider === "deepseek") file.deepseek = next;
  if (provider === "kimi") file.kimi = next;
  writeAccounts(file);
  errors.delete(provider);
  usageCache.at = 0;
}

export function chooseModel(provider: AgentId, model: string): void {
  const file = readAccounts();
  if (provider.startsWith("local:")) {
    const endpoint = file.endpoints.find((item) => item.id === provider);
    if (!endpoint) throw new Error("That model server was removed.");
    if (!endpoint.models.some((item) => item.id === model)) throw new Error("That model is not on this server.");
    endpoint.model = model;
    writeAccounts(file);
    return;
  }
  const secret = provider === "chatgpt" ? file.chatgpt
    : provider === "grok" ? file.grok
      : provider === "gemini" ? file.gemini
        : provider === "deepseek" ? file.deepseek
          : provider === "kimi" ? file.kimi
            : null;
  if (!secret) throw new Error("Sign in before choosing a model.");
  if (!secret.models.some((item) => item.id === model)) throw new Error("That model is not on this account.");
  secret.model = model;
  writeAccounts(file);
}

export function signOut(provider: AgentId): void {
  const file = readAccounts();
  if (provider === "claude") file.claudeReady = false;
  if (provider === "codex") file.codexReady = false;
  if (provider === "chatgpt") delete file.chatgpt;
  if (provider === "grok") delete file.grok;
  if (provider === "gemini") delete file.gemini;
  if (provider === "deepseek") delete file.deepseek;
  if (provider === "kimi") delete file.kimi;
  if (provider.startsWith("local:")) file.endpoints = file.endpoints.filter((item) => item.id !== provider);
  writeAccounts(file);
  errors.delete(provider);
  usageCache.at = 0;
}

export async function replyWithAccount(
  agent: AgentId,
  prompt: string,
  localReply: string,
  history: HistoryTurn[] = [],
  images: LoadedImage[] = [],
  onText?: (soFar: string) => void,
  signal?: AbortSignal,
): Promise<{ connected: boolean; text: string | null }> {
  const file = readAccounts();
  if (agent.startsWith("local:")) {
    const endpoint = file.endpoints.find((item) => item.id === agent);
    if (!endpoint) return { connected: false, text: null };
    return { connected: true, text: await endpointReply(endpoint, withLocal(prompt, localReply), history, images, onText, undefined, signal) };
  }
  if (images.length && agent === "deepseek") {
    throw new Error("Deepseek cannot look at pictures. Use Grok, ChatGPT, Gemini, Kimi, Claude Code or Codex for this one.");
  }
  if (agent === "chatgpt") {
    if (!file.chatgpt) return { connected: false, text: null };
    return { connected: true, text: await tokenReply(file, "chatgpt", prompt, localReply, history, images) };
  }
  if (agent === "grok") {
    if (!file.grok) return { connected: false, text: null };
    return { connected: true, text: await tokenReply(file, "grok", prompt, localReply, history, images) };
  }
  if (agent === "gemini") {
    if (!file.gemini) return { connected: false, text: null };
    return { connected: true, text: await geminiReply(file.gemini, prompt, localReply, history, images) };
  }
  if (agent === "deepseek") {
    if (!file.deepseek) return { connected: false, text: null };
    return { connected: true, text: await chatReply("https://api.deepseek.com/chat/completions", file.deepseek, prompt, localReply, history, images) };
  }
  if (agent === "kimi") {
    if (!file.kimi) return { connected: false, text: null };
    return { connected: true, text: await chatReply("https://api.moonshot.ai/v1/chat/completions", file.kimi, prompt, localReply, history, images) };
  }
  return { connected: false, text: null };
}

async function beginChatGpt(): Promise<string> {
  const file = readAccounts();
  const verifier = randomToken();
  const state = randomToken(16);
  const nonce = randomToken(16);
  const loop = listenForCallback("/auth/callback", state, 0, 180000);
  void loop.result.catch(() => undefined);
  const clientId = file.chatgpt?.clientId || "dynamic_agent_client";
  const port = await loop.ready;
  const redirectUri = `http://127.0.0.1:${port}/auth/callback`;
  void finishChatGpt(loop.result, { verifier, nonce, redirectUri, clientId, hostId: file.hostId });
  const url = new URL(CHATGPT_AUTH);
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
    resource: "https://api.openai.com/v1",
    state,
    nonce,
    code_challenge_method: "S256",
    code_challenge: pkceChallenge(verifier),
    ext_agent_host_id: file.hostId,
  });
  if (clientId === "dynamic_agent_client") params.set("agent_name_hint", "AgenticRoom");
  url.search = params.toString();
  return url.toString();
}

async function finishChatGpt(
  result: Promise<URL>,
  pending: { verifier: string; nonce: string; redirectUri: string; clientId: string; hostId: string },
): Promise<void> {
  try {
    const url = await result;
    const issued = url.searchParams.get("client_id") || pending.clientId;
    if (issued === "dynamic_agent_client") throw new Error("ChatGPT did not finish registering AgenticRoom.");
    const token = await postForm(CHATGPT_TOKEN, {
      grant_type: "authorization_code",
      client_id: issued,
      code: url.searchParams.get("code") || "",
      code_verifier: pending.verifier,
      redirect_uri: pending.redirectUri,
      resource: "https://api.openai.com/v1",
    });
    const idToken = String(token.id_token || "");
    const payload = await verifyIdToken(idToken, {
      issuer: "https://auth.openai.com",
      audience: issued,
      nonce: pending.nonce,
    }, CHATGPT_JWKS);
    const scopes = String(token.scope || "").split(/\s+/);
    if (!scopes.includes("chatgpt.tokens.use.direct")) {
      throw new Error("ChatGPT signed you in, but the plan was not shared with AgenticRoom.");
    }
    const accessToken = String(token.access_token || "");
    const models = await modelList("https://api.openai.com/v1/models", accessToken);
    const file = readAccounts();
    file.chatgpt = {
      clientId: issued,
      subject: String(payload.sub || ""),
      email: typeof payload.email === "string" ? payload.email : "",
      name: typeof payload.name === "string" ? payload.name : "",
      idToken,
      accessToken,
      refreshToken: String(token.refresh_token || ""),
      expiresAt: Date.now() + Number(token.expires_in || 3600) * 1000,
      scopes,
      model: models[0]?.id || null,
      models,
      limitReached: false,
    };
    writeAccounts(file);
    errors.delete("chatgpt");
    usageCache.at = 0;
  } catch (error) {
    errors.set("chatgpt", error instanceof Error ? error.message : "ChatGPT sign-in failed.");
  } finally {
    waiting.delete("chatgpt");
  }
}

async function beginGrok(): Promise<string> {
  const verifier = randomToken();
  const state = randomToken(16);
  const nonce = randomToken(16);
  const loop = listenForCallback("/callback", state, 56121, 180000);
  void loop.result.catch(() => undefined);
  let port = 0;
  try {
    port = await loop.ready;
  } catch {
    throw new Error("Grok sign-in needs port 56121, and it is already in use.");
  }
  if (port !== 56121) throw new Error("Grok sign-in needs port 56121, and it is already in use.");
  const redirectUri = "http://127.0.0.1:56121/callback";
  const challenge = pkceChallenge(verifier);
  const url = new URL(GROK_AUTH);
  url.search = new URLSearchParams({
    client_id: GROK_CLIENT,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: "openid profile email offline_access grok-cli:access api:access",
    state,
    nonce,
    code_challenge_method: "S256",
    code_challenge: challenge,
    plan: "generic",
    referrer: "agenticroom",
  }).toString();
  const pending: PendingGrok = { verifier, challenge, nonce, redirectUri, state, cancel: loop.cancel };
  pendingGrok = pending;
  void finishGrok(loop.result, pending);
  return url.toString();
}

/**
 * xAI sometimes shows the authorization code on its own page instead of sending the browser
 * back to AgenticRoom. The person pastes that code (or the whole address) here, and it is
 * exchanged with the same PKCE verifier the waiting sign-in started with.
 */
export async function finishGrokWithCode(input: string): Promise<void> {
  const pending = pendingGrok;
  if (!pending) throw new Error("Choose Sign in with Grok first, then paste the code it shows.");
  const text = input.trim();
  if (!text) throw new Error("Paste the code from the Grok sign-in page.");
  let code = text;
  if (/^https?:\/\//i.test(text)) {
    const url = new URL(text);
    if (url.searchParams.get("state") && url.searchParams.get("state") !== pending.state) {
      throw new Error("That address is from a different sign-in. Choose Sign in with Grok again.");
    }
    code = url.searchParams.get("code") || "";
  } else if (text.includes("code=")) {
    code = new URLSearchParams(text.slice(text.indexOf("?") + 1)).get("code") || "";
  }
  if (!code || code.length > 2048) throw new Error("That does not look like a Grok sign-in code.");
  pendingGrok = null;
  await pending.cancel();
  try {
    await exchangeGrok(code, pending);
    errors.delete("grok");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Grok sign-in failed.";
    errors.set("grok", /invalid_grant/.test(message) ? "Grok did not accept that code. It works once and expires in a few minutes. Choose Sign in with Grok to get a new one." : message);
    throw new Error(errors.get("grok"));
  } finally {
    waiting.delete("grok");
  }
}

async function finishGrok(result: Promise<URL>, pending: PendingGrok): Promise<void> {
  let url: URL;
  try {
    url = await result;
  } catch (error) {
    // Cancelled because a pasted code or a fresh attempt took over: that path reports for itself.
    if (pendingGrok !== pending) return;
    pendingGrok = null;
    errors.set("grok", error instanceof Error ? error.message : "Grok sign-in failed.");
    waiting.delete("grok");
    return;
  }
  if (pendingGrok === pending) pendingGrok = null;
  try {
    await exchangeGrok(url.searchParams.get("code") || "", pending);
    errors.delete("grok");
  } catch (error) {
    errors.set("grok", error instanceof Error ? error.message : "Grok sign-in failed.");
  } finally {
    waiting.delete("grok");
  }
}

async function exchangeGrok(code: string, pending: PendingGrok): Promise<void> {
  const token = await postForm(GROK_TOKEN, {
    grant_type: "authorization_code",
    client_id: GROK_CLIENT,
    code,
    redirect_uri: pending.redirectUri,
    code_verifier: pending.verifier,
    code_challenge: pending.challenge,
    code_challenge_method: "S256",
  });
  const idToken = String(token.id_token || "");
  const payload = idToken
    ? await verifyIdToken(idToken, { issuer: "https://auth.x.ai", audience: GROK_CLIENT, nonce: pending.nonce }, GROK_JWKS)
    : {};
  const accessToken = String(token.access_token || "");
  const models = await modelList("https://api.x.ai/v1/models", accessToken);
  const file = readAccounts();
  file.grok = {
    email: typeof payload.email === "string" ? payload.email : "",
    name: typeof payload.name === "string" ? payload.name : "",
    accessToken,
    refreshToken: String(token.refresh_token || ""),
    expiresAt: Date.now() + Number(token.expires_in || 3600) * 1000,
    model: models.find((item) => item.id.includes("grok"))?.id || models[0]?.id || null,
    models,
  };
  writeAccounts(file);
  usageCache.at = 0;
}

async function collectUsage(file: AccountFile): Promise<Partial<Record<AgentId, UsageView>>> {
  const usage: Partial<Record<AgentId, UsageView>> = {};
  if (file.grok?.accessToken) {
    try {
      const token = await freshToken(file, "grok");
      const response = await fetch("https://cli-chat-proxy.grok.com/v1/billing?format=credits", {
        headers: { authorization: `Bearer ${token}`, "x-xai-token-auth": "xai-grok-cli" },
        signal: AbortSignal.timeout(12000),
      });
      if (response.ok) usage.grok = grokRemaining(await response.json());
    } catch {
      usage.grok = { remainingPercent: null, summary: "Usage unavailable", detail: "Grok did not report the weekly pool just now." };
    }
  }
  if (file.deepseek?.apiKey) {
    try {
      const response = await fetch("https://api.deepseek.com/user/balance", {
        headers: { authorization: `Bearer ${file.deepseek.apiKey}`, accept: "application/json" },
        signal: AbortSignal.timeout(12000),
      });
      if (response.ok) usage.deepseek = deepseekBalance(await response.json());
    } catch {
      usage.deepseek = { remainingPercent: null, summary: "Balance unavailable", detail: "Deepseek did not report a balance just now." };
    }
  }
  if (file.kimi?.apiKey) {
    try {
      const response = await fetch("https://api.moonshot.ai/v1/users/me/balance", {
        headers: { authorization: `Bearer ${file.kimi.apiKey}`, accept: "application/json" },
        signal: AbortSignal.timeout(12000),
      });
      if (response.ok) usage.kimi = kimiBalance(await response.json());
    } catch {
      usage.kimi = { remainingPercent: null, summary: "Balance unavailable", detail: "Kimi did not report a balance just now." };
    }
  }
  return usage;
}

async function modelsForKey(provider: "gemini" | "deepseek" | "kimi", key: string): Promise<{ id: string; name: string }[]> {
  if (provider === "gemini") {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(publicFailure(response.status, await response.text()));
    return listedModels(await response.json());
  }
  const url = provider === "deepseek" ? "https://api.deepseek.com/models" : "https://api.moonshot.ai/v1/models";
  return modelList(url, key);
}

async function modelList(url: string, token: string): Promise<{ id: string; name: string }[]> {
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) return [];
  return listedModels(await response.json());
}

async function freshToken(file: AccountFile, provider: "chatgpt" | "grok"): Promise<string> {
  const secret = provider === "chatgpt" ? file.chatgpt : file.grok;
  if (!secret) throw new Error("That account is not signed in.");
  if (secret.expiresAt > Date.now() + 60000) return secret.accessToken;
  const token = provider === "chatgpt"
    ? await postForm(CHATGPT_TOKEN, {
      grant_type: "refresh_token",
      client_id: secret.clientId || "",
      refresh_token: secret.refreshToken,
      resource: "https://api.openai.com/v1",
    })
    : await postForm(GROK_TOKEN, {
      grant_type: "refresh_token",
      client_id: GROK_CLIENT,
      refresh_token: secret.refreshToken,
    });
  secret.accessToken = String(token.access_token || secret.accessToken);
  if (token.refresh_token) secret.refreshToken = String(token.refresh_token);
  secret.expiresAt = Date.now() + Number(token.expires_in || 3600) * 1000;
  // Save onto the current file, and only if the account is still signed in: signing out meanwhile must stick.
  const current = readAccounts();
  const saved = provider === "chatgpt" ? current.chatgpt : current.grok;
  if (saved) {
    saved.accessToken = secret.accessToken;
    saved.refreshToken = secret.refreshToken;
    saved.expiresAt = secret.expiresAt;
    writeAccounts(current);
  }
  return secret.accessToken;
}

async function tokenReply(file: AccountFile, provider: "chatgpt" | "grok", prompt: string, localReply: string, history: HistoryTurn[], images: LoadedImage[]): Promise<string | null> {
  const secret = provider === "chatgpt" ? file.chatgpt : file.grok;
  if (!secret?.model) return null;
  const token = await freshToken(file, provider);
  if (provider === "grok") return chatReply("https://api.x.ai/v1/chat/completions", { ...secret, apiKey: token }, prompt, localReply, history, images);
  return chatGptReply(file, token, secret, prompt, localReply, history, images);
}

async function chatGptReply(file: AccountFile, token: string, secret: TokenSecret, prompt: string, localReply: string, history: HistoryTurn[], images: LoadedImage[] = []): Promise<string | null> {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: secret.model,
      input: [...history.map((turn) => ({ role: turn.role, content: turn.text })), { role: "user", content: images.length ? [{ type: "input_text", text: withLocal(prompt, localReply) }, ...images.map((image) => ({ type: "input_image", image_url: `data:${image.mime};base64,${image.base64}` }))] : withLocal(prompt, localReply) }],
      store: false,
      stream: true,
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (response.status === 429) {
    const current = readAccounts();
    if (current.chatgpt) {
      current.chatgpt.limitReached = true;
      writeAccounts(current);
    }
    usageCache.at = 0;
    throw new Error("ChatGPT limit reached. The reset time stays in ChatGPT settings.");
  }
  if (!response.ok || !response.body) return null;
  let text = "";
  let completed = false;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        const event = JSON.parse(data) as { type?: string; delta?: string };
        if (event.type === "response.output_text.delta" && event.delta) text += event.delta;
        if (event.type === "response.completed") completed = true;
        if (event.type === "response.failed") return null;
      } catch {
        continue;
      }
    }
  }
  return completed ? text.trim() || null : null;
}

async function chatReply(url: string, secret: { apiKey: string; model: string | null }, prompt: string, localReply: string, history: HistoryTurn[], images: LoadedImage[] = []): Promise<string | null> {
  if (!secret.model) return null;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${secret.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: secret.model,
      messages: [
        { role: "system", content: "You are an agent inside AgenticRoom. The local worker already edited files when it could. Add a short note. Do not invent file changes." },
        ...history.map((turn) => ({ role: turn.role, content: turn.text })),
        {
          role: "user",
          content: images.length
            ? [{ type: "text", text: withLocal(prompt, localReply) }, ...images.map((image) => ({ type: "image_url", image_url: { url: `data:${image.mime};base64,${image.base64}` } }))]
            : withLocal(prompt, localReply),
        },
      ],
    }),
    signal: AbortSignal.timeout(images.length ? 60000 : 30000),
  });
  if (!response.ok && images.length) {
    throw new Error(`The model did not accept the picture${response.status === 400 || response.status === 404 ? ". Pick a model that can see images in the account list" : ""} (${response.status}).`);
  }
  if (!response.ok) return null;
  const body = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  return body.choices?.[0]?.message?.content?.trim() || null;
}

async function geminiReply(secret: KeySecret, prompt: string, localReply: string, history: HistoryTurn[], images: LoadedImage[] = []): Promise<string | null> {
  if (!secret.model) return null;
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(secret.model)}:generateContent?key=${encodeURIComponent(secret.apiKey)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [
          ...history.map((turn) => ({ role: turn.role === "assistant" ? "model" : "user", parts: [{ text: turn.text }] })),
          { role: "user", parts: [{ text: withLocal(prompt, localReply) }, ...images.map((image) => ({ inline_data: { mime_type: image.mime, data: image.base64 } }))] },
        ],
      }),
      signal: AbortSignal.timeout(30000),
    },
  );
  if (!response.ok) return null;
  const body = (await response.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  return body.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim() || null;
}

export type EndpointsView = { found: Found[] };

/** Looks for model servers running on this computer that are not saved yet. */
export async function scanLocalServers(): Promise<Found[]> {
  const saved = new Set(readAccounts().endpoints.map((item) => item.baseUrl));
  return (await discoverLocal()).filter((item) => !saved.has(item.baseUrl));
}

export async function addEndpoint(input: EndpointInput): Promise<AgentId> {
  const before = readAccounts();
  if (before.endpoints.length >= 12) throw new Error("That is plenty of servers. Remove one before adding another.");
  const baseUrl = input.baseUrl.trim();
  if (baseUrl && before.endpoints.find((item) => item.baseUrl === baseUrl)) throw new Error("That server is already in the list.");
  let endpoint = await buildEndpoint(input, before.endpoints.map((item) => item.id));
  // The probe took a while. Read the file again so nothing changed meanwhile is written over.
  const file = readAccounts();
  if (file.endpoints.length >= 12) throw new Error("That is plenty of servers. Remove one before adding another.");
  if (file.endpoints.some((item) => item.baseUrl === endpoint.baseUrl && item.apiKey === endpoint.apiKey)) {
    throw new Error("That server is already in the list.");
  }
  if (file.endpoints.some((item) => item.id === endpoint.id)) {
    endpoint = { ...endpoint, id: freshEndpointId(endpoint.name, file.endpoints.map((item) => item.id)) };
  }
  file.endpoints.push(endpoint);
  writeAccounts(file);
  errors.delete(endpoint.id);
  return endpoint.id;
}

/** Asks a saved server for its models again, after the person pulled or loaded a new one. */
export async function refreshEndpoint(id: AgentId, apiKey?: string): Promise<void> {
  const start = readAccounts().endpoints.find((item) => item.id === id);
  if (!start) throw new Error("That model server was removed.");
  const key = apiKey !== undefined && apiKey.trim() ? apiKey.trim().slice(0, 400) : start.apiKey;
  let probe: Awaited<ReturnType<typeof probeEndpoint>> | null = null;
  let failure = "";
  try {
    probe = await probeEndpoint(start.baseUrl, key);
  } catch (error) {
    failure = error instanceof Error ? error.message : "Could not reach that server.";
  }
  // Read the file again now: the server may have been removed or another account changed while we waited.
  const file = readAccounts();
  const endpoint = file.endpoints.find((item) => item.id === id);
  if (!endpoint) {
    errors.delete(id);
    return;
  }
  if (apiKey !== undefined && apiKey.trim()) endpoint.apiKey = key;
  if (probe) {
    endpoint.models = probe.models;
    endpoint.vision = probe.vision;
    if (!endpoint.model || !probe.models.some((item) => item.id === endpoint.model)) endpoint.model = probe.models[0]?.id || null;
    errors.delete(id);
  } else {
    errors.set(id, failure);
  }
  writeAccounts(file);
}

/** Forgets the saved sign-in checks so the next one asks the tool again. */
export function forgetCliState(): void {
  cliCache.claude.at = 0;
  cliCache.codex.at = 0;
}

/** Whether a command-line agent is installed here and signed in, checked with the tool itself. */
export async function cliState(agent: CliAgent): Promise<{ installed: boolean; signedIn: boolean }> {
  const cached = cliCache[agent];
  if (Date.now() - cached.at < 20000) return cached;
  if (!commandExists(agent)) {
    cliCache[agent] = { at: Date.now(), installed: false, signedIn: false };
    return cliCache[agent];
  }
  const result = agent === "claude" ? await runTool("claude", ["auth", "status"], 8000) : await runTool("codex", ["login", "status"], 8000);
  const signedIn = result.ok && (agent === "claude" ? claudeLoggedIn(result.output) : /logged in/i.test(result.output) && !/not logged in/i.test(result.output));
  cliCache[agent] = { at: Date.now(), installed: true, signedIn };
  return cliCache[agent];
}

/** `claude auth status` prints JSON; older builds print text. */
export function claudeLoggedIn(output: string): boolean {
  try {
    const parsed = JSON.parse(output) as { loggedIn?: unknown };
    return parsed.loggedIn === true;
  } catch {
    const text = output.toLowerCase();
    return /sign-in:|signed in|logged in|login method/.test(text) && !/not signed|not logged/.test(text);
  }
}
