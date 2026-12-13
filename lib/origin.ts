/**
 * True when a request comes from AgenticRoom's own page. A page on another site can still send a
 * "simple" cross-origin POST to this local server, so the routes that start programs check it.
 */
export function foreignRequest(request: Request): Response | null {
  if (sameOrigin(request)) return null;
  return Response.json({ error: "That request did not come from AgenticRoom." }, { status: 403 });
}

const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

/**
 * Whether a request's Host header names this computer. AgenticRoom has no sign-in of its own, so it
 * only answers requests addressed to loopback, unless the person opted in with AGENTICROOM_ALLOW_LAN=1.
 */
export function loopbackHost(host: string | null): boolean {
  return process.env.AGENTICROOM_ALLOW_LAN === "1" || LOOPBACK_HOST.test(host || "");
}

export function sameOrigin(request: Request): boolean {
  const host = request.headers.get("host") || new URL(request.url).host;
  // The app only ever talks to itself; a page reaching it under another name is a rebinding attempt.
  if (!loopbackHost(host)) return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
