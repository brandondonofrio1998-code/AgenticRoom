import { jsonError } from "@/lib/http";
import { readState, resetVault } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    resetVault();
    return Response.json(await readState());
  } catch (error) {
    return jsonError(error);
  }
}
