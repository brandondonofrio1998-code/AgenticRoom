const MODEL_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "api.openai.com",
  "openrouter.ai",
  "api.groq.com",
  "api.x.ai",
  "generativelanguage.googleapis.com",
]);

/** Local models, or a short list of public APIs. Anything else is refused. */
export function allowedModelUrl(value: string): boolean {
  if (!value.trim()) return true;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (!MODEL_HOSTS.has(url.hostname)) return false;
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (local) return url.protocol === "http:" || url.protocol === "https:";
  return url.protocol === "https:";
}
