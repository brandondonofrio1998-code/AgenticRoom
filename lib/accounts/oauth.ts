import { createHash, randomBytes, createPublicKey, verify as verifySignature, type JsonWebKey as CryptoJwk } from "crypto";
import http from "http";

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function listenForCallback(
  pathname: string,
  state: string,
  port: number,
  timeoutMs: number,
): { ready: Promise<number>; result: Promise<URL>; cancel: () => Promise<void> } {
  let done = false;
  let resolveResult: (url: URL) => void = () => undefined;
  let rejectResult: (error: Error) => void = () => undefined;
  const result = new Promise<URL>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });
  const server = http.createServer((request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    if (url.pathname !== pathname) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<!doctype html><title>AgenticRoom</title><p>Signed in. You can close this tab and return to AgenticRoom.</p>");
    if (url.searchParams.get("state") !== state) {
      finish(new Error("Sign-in state did not match. Try again."));
      return;
    }
    const error = url.searchParams.get("error");
    if (error) {
      finish(new Error(error === "access_denied" ? "Sign-in was cancelled." : "Sign-in did not finish."));
      return;
    }
    finish(null, url);
  });
  const timer = setTimeout(() => finish(new Error("Sign-in timed out. Try again.")), timeoutMs);
  let closed: Promise<void> = Promise.resolve();
  const finish = (error: Error | null, url?: URL) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    closed = new Promise<void>((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
    if (error) rejectResult(error);
    else if (url) resolveResult(url);
  };
  const cancel = () => {
    finish(new Error("Sign-in was replaced."));
    return closed;
  };
  server.on("error", (error) => {
    finish(error instanceof Error ? error : new Error("Could not open the sign-in callback."));
  });
  const ready = new Promise<number>((resolve, reject) => {
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : port);
    });
    server.on("error", (error) => {
      reject(error instanceof Error ? error : new Error("Could not open the sign-in callback."));
    });
  });
  return { ready, result, cancel };
}

type Jwk = CryptoJwk & { kid?: string };

export async function verifyIdToken(
  token: string,
  expected: { issuer: string; audience: string; nonce: string },
  jwksUri: string,
): Promise<Record<string, unknown>> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Sign-in token was not a JWT.");
  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as { alg?: string; kid?: string };
  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
  const response = await fetch(jwksUri, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("Could not check the sign-in signature.");
  const jwks = (await response.json()) as { keys?: Jwk[] };
  const jwk = jwks.keys?.find((key) => key.kid === header.kid) || jwks.keys?.[0];
  if (!jwk) throw new Error("Sign-in token had no matching key.");
  const key = createPublicKey({ key: jwk, format: "jwk" });
  const data = Buffer.from(`${parts[0]}.${parts[1]}`);
  const signature = Buffer.from(parts[2], "base64url");
  const signed = header.alg === "ES256"
    ? verifySignature("sha256", data, { key, dsaEncoding: "ieee-p1363" }, signature)
    : header.alg === "RS256"
      ? verifySignature("RSA-SHA256", data, key, signature)
      : false;
  if (!signed) throw new Error("Sign-in token signature did not verify.");
  if (payload.iss !== expected.issuer) throw new Error("Sign-in token came from an unexpected issuer.");
  const audience = payload.aud;
  const audiences = Array.isArray(audience) ? audience : [audience];
  if (!audiences.includes(expected.audience)) throw new Error("Sign-in token was for a different app.");
  if (payload.nonce !== expected.nonce) throw new Error("Sign-in token nonce did not match.");
  if (typeof payload.exp !== "number" || payload.exp * 1000 < Date.now()) {
    throw new Error("Sign-in token expired.");
  }
  return payload;
}

export async function postForm(url: string, fields: Record<string, string>): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(fields),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new Error(`Could not reach ${new URL(url).host}. Check the internet connection and try again.`);
  }
  const text = await response.text();
  if (!response.ok) {
    throw new Error(publicFailure(response.status, text));
  }
  return JSON.parse(text) as Record<string, unknown>;
}

export function publicFailure(status: number, body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { code?: string } | string; code?: string };
    const code = typeof parsed.error === "string" ? parsed.error : parsed.error?.code || parsed.code;
    return `The account refused the request (${status}${code ? `, ${String(code).slice(0, 80)}` : ""}).`;
  } catch {
    return `The account refused the request (${status}).`;
  }
}
