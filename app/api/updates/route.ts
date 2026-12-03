import { jsonError } from "@/lib/http";
import { checkUpdates } from "@/lib/updates";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await checkUpdates(true));
  } catch (error) {
    return jsonError(error);
  }
}
