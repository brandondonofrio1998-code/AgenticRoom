import { NextResponse, type NextRequest } from "next/server";

/**
 * AgenticRoom has no sign-in, so its API answers only requests addressed to this computer
 * (127.0.0.1, localhost, [::1]). That stops other machines and DNS-rebinding pages from reading
 * the workspace. Set AGENTICROOM_ALLOW_LAN=1, and start the server on another address, to opt out.
 */
export function middleware(request: NextRequest) {
  if (process.env.AGENTICROOM_ALLOW_LAN === "1") return NextResponse.next();
  const host = request.headers.get("host") || "";
  if (/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) return NextResponse.next();
  return NextResponse.json({ error: "AgenticRoom only answers requests to this computer." }, { status: 403 });
}

export const config = { matcher: "/api/:path*" };
