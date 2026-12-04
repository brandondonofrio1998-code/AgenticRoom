import { isAgent } from "@/lib/accounts/secrets";
import { isRunning } from "@/lib/agent/cli-run";
import { jsonError } from "@/lib/http";
import { sameOrigin } from "@/lib/origin";
import { readChat, readState, writeChat } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return jsonError(new Error("That request did not come from AgenticRoom."), 403);
    const body = await request.json();
    const chat = readChat(String(body.chatId || ""));
    if (isRunning(chat.id)) throw new Error("Wait for the agent in this window to finish, or stop it, before switching accounts.");
    if (body.agent === null || body.agent === "") delete chat.agent;
    else if (isAgent(body.agent)) chat.agent = body.agent;
    else throw new Error("Unknown account.");
    if (chat.session && chat.session.agent !== chat.agent) delete chat.session;
    writeChat(chat);
    return Response.json(await readState(String(body.canvasId || "")));
  } catch (error) {
    return jsonError(error);
  }
}
