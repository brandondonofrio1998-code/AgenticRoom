import type { HistoryTurn } from "@/lib/agent/history";
import type { LoadedImage } from "@/lib/attachments";
import type { EndpointSecret, ListedModel } from "@/lib/accounts/secrets";

/** Ready-made settings for model servers people run or rent. Every one speaks the OpenAI chat protocol. */
export type EndpointPreset = {
  kind: string;
  name: string;
  baseUrl: string;
  local: boolean;
  needsKey: boolean;
  hint: string;
};

export const ENDPOINT_PRESETS: EndpointPreset[] = [
  { kind: "ollama", name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", local: true, needsKey: false, hint: "Runs Qwen, Llama, Gemma, Mistral and more on this computer. Install it, then `ollama pull qwen3`." },
  { kind: "lmstudio", name: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1", local: true, needsKey: false, hint: "Start the Local Server tab in LM Studio and load a model." },
  { kind: "llamacpp", name: "llama.cpp server", baseUrl: "http://127.0.0.1:8080/v1", local: true, needsKey: false, hint: "Start it with `llama-server -m model.gguf`." },
  { kind: "vllm", name: "vLLM", baseUrl: "http://127.0.0.1:8000/v1", local: true, needsKey: false, hint: "Start it with `vllm serve <model>`." },
  { kind: "jan", name: "Jan", baseUrl: "http://127.0.0.1:1337/v1", local: true, needsKey: false, hint: "Turn on Local API Server in Jan's settings." },
  { kind: "koboldcpp", name: "KoboldCpp", baseUrl: "http://127.0.0.1:5001/v1", local: true, needsKey: false, hint: "Its OpenAI-compatible API is on by default." },
  { kind: "textgen", name: "Text Generation WebUI", baseUrl: "http://127.0.0.1:5000/v1", local: true, needsKey: false, hint: "Start it with --api." },
  { kind: "localai", name: "LocalAI", baseUrl: "http://127.0.0.1:8081/v1", local: true, needsKey: false, hint: "Common alternate port for LocalAI." },
  { kind: "gpt4all", name: "GPT4All", baseUrl: "http://127.0.0.1:4891/v1", local: true, needsKey: false, hint: "Turn on the local API server in GPT4All." },
  { kind: "openrouter", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", local: false, needsKey: true, hint: "One key for hundreds of hosted models, Qwen included." },
  { kind: "groq", name: "Groq", baseUrl: "https://api.groq.com/openai/v1", local: false, needsKey: true, hint: "Fast hosted open models." },
  { kind: "together", name: "Together AI", baseUrl: "https://api.together.xyz/v1", local: false, needsKey: true, hint: "Hosted open models such as Qwen and Llama." },
  { kind: "mistral", name: "Mistral", baseUrl: "https://api.mistral.ai/v1", local: false, needsKey: true, hint: "Mistral's own API." },
  { kind: "openai", name: "OpenAI API key", baseUrl: "https://api.openai.com/v1", local: false, needsKey: true, hint: "A pay-as-you-go OpenAI key." },
  { kind: "custom", name: "Other server", baseUrl: "", local: false, needsKey: false, hint: "Any server that speaks the OpenAI chat API: a URL ending in /v1." },
];

export function presetFor(kind: string): EndpointPreset {
  return ENDPOINT_PRESETS.find((item) => item.kind === kind) || ENDPOINT_PRESETS[ENDPOINT_PRESETS.length - 1];
}

/** Turns whatever was typed into the server's root: adds http:// to a bare host, drops /chat/completions, adds /v1 to a bare address. */
export function normalizeBaseUrl(input: string): string {
  let text = input.trim();
  if (!text) throw new Error("Type the server's address, for example http://127.0.0.1:11434/v1.");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error("That does not look like an address.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("The address must start with http:// or https://.");
  if (url.username || url.password) throw new Error("Put the key in the key box, not in the address.");
  url.search = "";
  url.hash = "";
  let pathname = url.pathname.replace(/\/+$/, "");
  pathname = pathname.replace(/\/(chat\/completions|completions|models)$/i, "");
  if (!pathname) pathname = "/v1";
  url.pathname = pathname;
  return url.toString().replace(/\/+$/, "");
}

function privateHost(host: string): boolean {
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".internal")) return true;
  if (host === "[::1]" || host === "::1") return true;
  if (!host.includes(".")) return true; // a bare machine name on the home network
  const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** Whether this address is where a local server runs: this computer or the home network. */
export function isLocalUrl(value: string): boolean {
  try {
    return privateHost(new URL(value).hostname);
  } catch {
    return false;
  }
}

/** Plain http is fine on this computer and the home network. Everywhere else needs https. Cloud metadata addresses are never allowed. */
export function allowedEndpointUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (/^169\.254\./.test(url.hostname) || url.hostname === "metadata.google.internal") return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && privateHost(url.hostname);
}

export function slugFor(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
  return slug || "model";
}

/** A name that no saved server uses yet. */
export function freshEndpointId(name: string, taken: string[]): EndpointSecret["id"] {
  const base = slugFor(name);
  let id = `local:${base}`;
  for (let n = 2; taken.includes(id); n++) id = `local:${base}-${n}`;
  return id as EndpointSecret["id"];
}

function headers(apiKey: string): Record<string, string> {
  return apiKey ? { authorization: `Bearer ${apiKey}`, accept: "application/json" } : { accept: "application/json" };
}

function root(baseUrl: string): string {
  return baseUrl.replace(/\/v1$/i, "");
}

const VISION_NAME = /(llava|vision|(^|[-_:/ .])vl([-_:/ .]|$)|minicpm-v|moondream|pixtral|bakllava|gemma-?3|gemma3|llama-?4|gpt-4o|gpt-4\.1|gpt-5|gpt-4-turbo|claude|gemini|grok-[0-9a-z.-]*vision|qwen2\.?5-?vl|qwen3-?vl|mistral-small-3|smolvlm|internvl|phi-?3\.?5?-?vision|phi-4-multimodal)/i;

/** A guess from the model's name, used when the server does not say. */
export function visionByName(id: string): boolean {
  return VISION_NAME.test(id);
}

async function getJson(url: string, apiKey: string, ms: number): Promise<unknown> {
  const response = await fetch(url, { headers: headers(apiKey), signal: AbortSignal.timeout(ms) });
  if (!response.ok) {
    const error = new Error(`${response.status}`);
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }
  return response.json();
}

function rows(body: unknown): { id: string; name?: string }[] {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const list = Array.isArray(record.data) ? record.data : Array.isArray(record.models) ? record.models : [];
  const out: { id: string; name?: string }[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const id = typeof row.id === "string" ? row.id : typeof row.name === "string" ? row.name : typeof row.model === "string" ? row.model : "";
    if (!id) continue;
    out.push({ id: id.replace(/^models\//, ""), name: typeof row.name === "string" && row.name !== id ? row.name : undefined });
  }
  return out;
}

const NOT_CHAT = /(embed|rerank|whisper|tts|moderation|dall-e|stable-diffusion|^text-embedding)/i;

export type ProbeResult = { models: ListedModel[]; vision: string[] };

/** Asks a server which models it has. Throws a plain-language reason when it cannot be reached. */
export async function probeEndpoint(baseUrl: string, apiKey: string, timeoutMs = 6000): Promise<ProbeResult> {
  if (!allowedEndpointUrl(baseUrl)) throw new Error("That address is not allowed. Use https for servers outside your own network.");
  let listed: { id: string; name?: string }[] = [];
  try {
    listed = rows(await getJson(`${baseUrl}/models`, apiKey, timeoutMs));
  } catch (error) {
    const status = (error as Error & { status?: number }).status;
    if (status === 401 || status === 403) throw new Error("The server refused the key. Check it and try again.");
    // Ollama also answers on its own path even when the /v1 list is off.
    try {
      listed = rows(await getJson(`${root(baseUrl)}/api/tags`, apiKey, timeoutMs));
    } catch {
      throw new Error(status === 404
        ? "Something answered, but it has no model list at that address. Check that the address ends in /v1."
        : "Could not reach that server. Check that it is running and the address is right.");
    }
  }
  const chat = listed.filter((item) => !NOT_CHAT.test(item.id));
  const models = (chat.length ? chat : listed).slice(0, 500).map((item) => ({ id: item.id, name: item.name || item.id }));
  const vision = new Set<string>(models.filter((item) => visionByName(item.id)).map((item) => item.id));
  // Servers that report capabilities are better than a guess from the name.
  await Promise.all([
    ollamaVision(baseUrl, models.slice(0, 60), apiKey, vision),
    lmStudioVision(baseUrl, apiKey, vision, models),
  ]);
  return { models, vision: [...vision] };
}

async function ollamaVision(baseUrl: string, models: ListedModel[], apiKey: string, vision: Set<string>): Promise<void> {
  if (!/:11434(\/|$)/.test(baseUrl)) return;
  await Promise.all(models.map(async (model) => {
    try {
      const response = await fetch(`${root(baseUrl)}/api/show`, {
        method: "POST",
        headers: { ...headers(apiKey), "content-type": "application/json" },
        body: JSON.stringify({ model: model.id }),
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) return;
      const body = (await response.json()) as { capabilities?: unknown };
      if (Array.isArray(body.capabilities)) {
        if (body.capabilities.includes("vision")) vision.add(model.id);
        else vision.delete(model.id);
      }
    } catch {
      // Keep the guess from the name.
    }
  }));
}

async function lmStudioVision(baseUrl: string, apiKey: string, vision: Set<string>, models: ListedModel[]): Promise<void> {
  if (!/:1234(\/|$)/.test(baseUrl)) return;
  try {
    const body = (await getJson(`${root(baseUrl)}/api/v0/models`, apiKey, 4000)) as { data?: { id?: string; type?: string }[] };
    for (const item of body.data || []) {
      if (!item.id || !models.some((model) => model.id === item.id)) continue;
      if (item.type === "vlm") vision.add(item.id);
      else if (item.type === "llm") vision.delete(item.id);
    }
  } catch {
    // Older LM Studio builds do not have this path.
  }
}

export type Found = { kind: string; name: string; baseUrl: string; models: ListedModel[]; vision: string[] };

/** Looks for model servers already running on this computer, on their usual ports. */
export async function discoverLocal(extraHosts: string[] = []): Promise<Found[]> {
  const candidates = ENDPOINT_PRESETS.filter((item) => item.local);
  const seen = new Set<string>();
  const hosts = ["127.0.0.1", ...extraHosts];
  const found: Found[] = [];
  await Promise.all(hosts.flatMap((host) => candidates.map(async (preset) => {
    const baseUrl = preset.baseUrl.replace("127.0.0.1", host);
    if (seen.has(baseUrl)) return;
    seen.add(baseUrl);
    try {
      const result = await probeEndpoint(baseUrl, "", 1500);
      found.push({ kind: preset.kind, name: preset.name, baseUrl, models: result.models, vision: result.vision });
    } catch {
      // Nothing listening there.
    }
  })));
  // llama.cpp, LocalAI, vLLM, KoboldCpp... can share a port. Name a server by the port's usual owner, once.
  const unique = new Map<string, Found>();
  for (const item of found) unique.set(item.baseUrl, item);
  return [...unique.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export type EndpointInput = { kind: string; name: string; baseUrl: string; apiKey: string };

/** Checks the address and key against the live server, and returns what to save. */
export async function buildEndpoint(input: EndpointInput, taken: string[]): Promise<EndpointSecret> {
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  if (!allowedEndpointUrl(baseUrl)) throw new Error("Servers outside your own network need an https address.");
  const apiKey = input.apiKey.trim();
  if (apiKey.length > 400) throw new Error("That key is too long to be right.");
  const preset = presetFor(input.kind);
  const name = (input.name.trim() || preset.name).slice(0, 40);
  const probe = await probeEndpoint(baseUrl, apiKey);
  if (!probe.models.length) throw new Error("The server answered, but it lists no models. Load or pull one first.");
  return {
    id: freshEndpointId(name, taken),
    name,
    kind: preset.kind,
    baseUrl,
    apiKey,
    model: probe.models[0].id,
    models: probe.models,
    vision: probe.vision,
  };
}

const THINK = /<think>[\s\S]*?<\/think>\s*/gi;

/** Qwen3, Deepseek-R1 and friends print their reasoning inside <think> tags. The answer is what follows. */
export function stripThinking(text: string): string {
  let out = text.replace(THINK, "");
  const open = out.search(/<think>/i); // still thinking, nothing answered yet
  if (open >= 0) out = out.slice(0, open);
  return out.trim();
}

export class EndpointError extends Error {}

/**
 * One streamed chat turn. Local models can take minutes to load and answer, so there is no overall
 * limit: the turn ends when the server stops sending for `idleMs`. `onText` gets the answer so far.
 */
export async function endpointReply(
  endpoint: Pick<EndpointSecret, "baseUrl" | "apiKey" | "model" | "name" | "vision">,
  prompt: string,
  history: HistoryTurn[],
  images: LoadedImage[],
  onText?: (soFar: string) => void,
  idleMs = 240000,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!endpoint.model) return null;
  if (!allowedEndpointUrl(endpoint.baseUrl)) throw new EndpointError("That server's address is not allowed any more.");
  if (images.length && !endpoint.vision.includes(endpoint.model)) {
    throw new EndpointError(`${endpoint.model} cannot look at pictures. Pick a model that can see images (for example a -vl or vision model) in the account list.`);
  }
  const controller = new AbortController();
  let raw = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error("idle")), idleMs);
  };
  signal?.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
  arm();
  try {
    const response = await fetch(`${endpoint.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { ...headers(endpoint.apiKey), "content-type": "application/json" },
      body: JSON.stringify({
        model: endpoint.model,
        stream: true,
        messages: [
          { role: "system", content: "You are an agent inside AgenticRoom. Answer the person directly and briefly. Do not invent file changes." },
          ...history.map((turn) => ({ role: turn.role, content: turn.text })),
          {
            role: "user",
            content: images.length
              ? [{ type: "text", text: prompt }, ...images.map((image) => ({ type: "image_url", image_url: { url: `data:${image.mime};base64,${image.base64}` } }))]
              : prompt,
          },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = (await response.text().catch(() => "")).slice(0, 300);
      if (response.status === 401 || response.status === 403) throw new EndpointError(`${endpoint.name} refused the key.`);
      if (response.status === 404) throw new EndpointError(`${endpoint.name} does not have a model called ${endpoint.model}. Pick another in the account list.`);
      if (response.status === 429) throw new EndpointError(`${endpoint.name} says the limit is reached. Try again in a bit.`);
      throw new EndpointError(`${endpoint.name} answered with an error (${response.status}). ${body}`.trim());
    }
    if (!response.body) return null;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let whole = "";
    // Everything the server sent, kept in case it ignored stream:true and answered with plain JSON.
    let everything = "";
    let finished = false;
    while (!finished) {
      const chunk = await reader.read();
      if (chunk.done) break;
      arm();
      const decoded = decoder.decode(chunk.value, { stream: true });
      if (everything.length < 4_000_000) everything += decoded;
      buffer += decoded;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data) continue;
        if (data === "[DONE]") {
          finished = true;
          break;
        }
        try {
          const event = JSON.parse(data) as {
            error?: { message?: string } | string;
            choices?: { delta?: { content?: string | null }; message?: { content?: string | null } }[];
          };
          if (event.error) throw new EndpointError(typeof event.error === "string" ? event.error : event.error.message || `${endpoint.name} reported an error.`);
          const piece = event.choices?.[0]?.delta?.content;
          if (piece) {
            raw += piece;
            onText?.(stripThinking(raw));
          }
          const full = event.choices?.[0]?.message?.content;
          if (full) whole = full; // a server that ignored stream:true sends the whole answer at once
        } catch (error) {
          if (error instanceof EndpointError) throw error;
        }
      }
    }
    // A server that ignored stream:true answers with plain JSON, not events.
    if (!raw && !whole && everything.trim().startsWith("{")) {
      try {
        const body = JSON.parse(everything) as { choices?: { message?: { content?: string } }[] };
        whole = body.choices?.[0]?.message?.content || "";
      } catch {
        // Not JSON after all.
      }
    }
    return stripThinking(raw || whole) || null;
  } catch (error) {
    if (error instanceof EndpointError) throw error;
    if (controller.signal.aborted) {
      if (signal?.aborted) return stripThinking(raw) ? `${stripThinking(raw)}\n\n(Stopped.)` : "Stopped before it answered.";
      throw new EndpointError(`${endpoint.name} stopped answering for ${Math.round(idleMs / 60000)} minutes, so AgenticRoom gave up.`);
    }
    const text = error instanceof Error ? `${error.message} ${(error as { cause?: { code?: string } }).cause?.code || ""}` : "";
    if (/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET/i.test(text)) {
      throw new EndpointError(`Could not reach ${endpoint.name} at ${endpoint.baseUrl}. Check that it is running.`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
