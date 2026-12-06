import { ChatBusyError, NotSignedInError, runAgent, stopApiAgent } from "@/lib/agent/run";
import { CliAgentError, stopCliAgent } from "@/lib/agent/cli-run";
import { loadImages } from "@/lib/attachments";
import { jsonError } from "@/lib/http";
import { sameOrigin } from "@/lib/origin";
import { readSettings, readState } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return jsonError(new Error("That request did not come from AgenticRoom."), 403);
    const body = await request.json();
    const prompt = String(body.prompt || "").trim();
    const images = loadImages(body.images);
    if (!prompt && images.length === 0) throw new Error("Write a prompt first.");
    if (prompt.length > 4000) throw new Error("Keep the prompt under 4000 characters.");
    await runAgent({
      chatId: String(body.chatId || ""),
      canvasId: String(body.canvasId || ""),
      prompt: prompt || "Please look at the attached picture.",
      images,
      shown: typeof body.shown === "string" ? body.shown.slice(0, 4000) : undefined,
      settings: readSettings(),
    });
    return Response.json(await readState(String(body.canvasId || "")));
  } catch (error) {
    if (error instanceof CliAgentError) {
      return Response.json({ error: error.message, code: error.code }, { status: 409 });
    }
    if (error instanceof ChatBusyError) {
      return Response.json({ error: error.message, code: "busy" }, { status: 409 });
    }
    if (error instanceof NotSignedInError) {
      return Response.json({ error: error.message, code: "not_signed_in" }, { status: 409 });
    }
    return jsonError(error);
  }
}

/** Stops the Claude Code or Codex run in a window. */
export async function DELETE(request: Request) {
  try {
    if (!sameOrigin(request)) return jsonError(new Error("That request did not come from AgenticRoom."), 403);
    const body = await request.json();
    const chatId = String(body.chatId || "");
    stopCliAgent(chatId);
    stopApiAgent(chatId);
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
