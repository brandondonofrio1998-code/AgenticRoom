import { isAgent } from "@/lib/accounts/secrets";
import { jsonError } from "@/lib/http";
import { readChat, readState, writeChat } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const chat = readChat(String(body.chatId || ""));
    if (body.agent === null || body.agent === "") delete chat.agent;
    else if (isAgent(body.agent)) chat.agent = body.agent;
    else throw new Error("Unknown account.");
    writeChat(chat);
    return Response.json(await readState(String(body.canvasId || "")));
  } catch (error) {
    return jsonError(error);
  }
}
