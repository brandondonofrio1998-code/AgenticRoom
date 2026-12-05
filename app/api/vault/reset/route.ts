import { jsonError } from "@/lib/http";
import { sameOrigin } from "@/lib/origin";
import { readState, resetVault } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    // A page on another site can send this POST to the local server, and it wipes the vault.
    if (!sameOrigin(request)) return jsonError(new Error("That request did not come from AgenticRoom."), 403);
    resetVault();
    return Response.json(await readState());
  } catch (error) {
    return jsonError(error);
  }
}
