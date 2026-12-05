/**
 * True when a request comes from AgenticRoom's own page. A page on another site can still send a
 * "simple" cross-origin POST to this local server, so the routes that start programs check it.
 */
export function foreignRequest(request: Request): Response | null {
  if (sameOrigin(request)) return null;
  return Response.json({ error: "That request did not come from AgenticRoom." }, { status: 403 });
}

export function sameOrigin(request: Request): boolean {
  const host = request.headers.get("host");
  // The desktop app only ever talks to itself; a page reaching it under another name is a rebinding attempt.
  if (process.env.HOST_DESKTOP === "1" && !/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host || "")) return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === (host || new URL(request.url).host);
  } catch {
    return false;
  }
}
