import { NotSignedInError, runAgent } from "@/lib/agent/run";
import { jsonError } from "@/lib/http";
import { readSettings, readState } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const prompt = String(body.prompt || "").trim();
    if (!prompt) throw new Error("Write a prompt first.");
    if (prompt.length > 4000) throw new Error("Keep the prompt under 4000 characters.");
    await runAgent({
      chatId: String(body.chatId || ""),
      canvasId: String(body.canvasId || ""),
      prompt,
      settings: readSettings(),
    });
    return Response.json(await readState(String(body.canvasId || "")));
  } catch (error) {
    if (error instanceof NotSignedInError) {
      return Response.json({ error: error.message, code: "not_signed_in" }, { status: 409 });
    }
    return jsonError(error);
  }
}
