import { addEndpoint, refreshEndpoint, scanLocalServers, beginSignIn, checkCli, finishGrokWithCode, chooseModel, launchCliLogin, listAccounts, saveKey, signOut } from "@/lib/accounts/connect";
import { isCliAgent } from "@/lib/agent/cli";
import { isAgent, isEndpointId } from "@/lib/accounts/secrets";
import { jsonError } from "@/lib/http";
import { sameOrigin } from "@/lib/origin";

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
    if (!sameOrigin(request)) return jsonError(new Error("That request did not come from AgenticRoom."), 403);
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
    if (action === "cli-login") {
      if (!isCliAgent(provider)) throw new Error("That account does not use a command-line sign-in.");
      const message = launchCliLogin(provider);
      return Response.json({ message, accounts: await listAccounts() });
    }
    if (action === "cli-check") {
      if (!isCliAgent(provider)) throw new Error("That account does not use a command-line sign-in.");
      await checkCli(provider);
      return Response.json({ accounts: await listAccounts(true) });
    }
    if (action === "key") {
      if (provider !== "gemini" && provider !== "deepseek" && provider !== "kimi") {
        throw new Error("That account does not use an API key.");
      }
      await saveKey(provider, String(body.key || ""));
      return Response.json({ accounts: await listAccounts(true) });
    }
    if (action === "scan") {
      return Response.json({ found: await scanLocalServers(), accounts: await listAccounts() });
    }
    if (action === "endpoint-add") {
      const id = await addEndpoint({
        kind: String(body.kind || "custom"),
        name: String(body.name || ""),
        baseUrl: String(body.baseUrl || ""),
        apiKey: String(body.key || ""),
      });
      return Response.json({ id, accounts: await listAccounts(true) });
    }
    if (action === "endpoint-refresh") {
      if (!isEndpointId(provider)) throw new Error("That is not a model server.");
      await refreshEndpoint(provider, typeof body.key === "string" ? body.key : undefined);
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
