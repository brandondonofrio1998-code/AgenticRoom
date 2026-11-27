import { jsonError } from "@/lib/http";
import { allowedModelUrl } from "@/lib/providers";
import type { Settings } from "@/lib/types";
import { readState, saveSettings } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Partial<Settings> & { canvasId?: string };
    if (body.compatibleBaseUrl && !allowedModelUrl(body.compatibleBaseUrl)) {
      throw new Error("Use http://127.0.0.1, or https on OpenAI, OpenRouter, Groq, xAI, or Gemini.");
    }
    saveSettings(body);
    return Response.json(await readState(body.canvasId));
  } catch (error) {
    return jsonError(error);
  }
}
