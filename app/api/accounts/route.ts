import { beginSignIn, checkClaude, finishGrokWithCode, chooseModel, launchClaudeLogin, listAccounts, saveKey, signOut } from "@/lib/accounts/connect";
import { isAgent } from "@/lib/accounts/secrets";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const refresh = new URL(request.url).searchParams.get("refresh") === "1";
    return Response.json({ accounts: await listAccounts(refresh) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const action = String(body.action || "");
    const provider = body.provider;
    if (action === "start") {
      if (provider !== "chatgpt" && provider !== "grok") throw new Error("That account does not use this sign-in.");
      const url = await beginSignIn(provider);
      return Response.json({ url, accounts: await listAccounts() });
    }
    if (action === "grok-code") {
      await finishGrokWithCode(String(body.code || ""));
      return Response.json({ message: "Grok is signed in.", accounts: await listAccounts(true) });
    }
    if (action === "claude-login") {
      const message = launchClaudeLogin();
      return Response.json({ message, accounts: await listAccounts() });
    }
    if (action === "claude-check") {
      await checkClaude();
      return Response.json({ accounts: await listAccounts(true) });
    }
    if (action === "key") {
      if (provider !== "gemini" && provider !== "deepseek" && provider !== "kimi") {
        throw new Error("That account does not use an API key.");
      }
      await saveKey(provider, String(body.key || ""));
      return Response.json({ accounts: await listAccounts(true) });
    }
    if (action === "model") {
      if (!isAgent(provider)) throw new Error("Unknown account.");
      chooseModel(provider, String(body.model || ""));
      return Response.json({ accounts: await listAccounts() });
    }
    if (action === "signout") {
      if (!isAgent(provider)) throw new Error("Unknown account.");
      signOut(provider);
      return Response.json({ accounts: await listAccounts(true) });
    }
    throw new Error("Unknown account action.");
  } catch (error) {
    return jsonError(error);
  }
}
