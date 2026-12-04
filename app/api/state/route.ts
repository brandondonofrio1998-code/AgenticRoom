import { jsonError } from "@/lib/http";
import { settleOrphans } from "@/lib/agent/cli-run";
import { listChats, readState } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const canvas = new URL(request.url).searchParams.get("canvas") || undefined;
    settleOrphans(listChats());
    return Response.json(await readState(canvas));
  } catch (error) {
    return jsonError(error);
  }
}
