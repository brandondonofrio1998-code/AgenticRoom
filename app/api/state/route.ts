import { jsonError } from "@/lib/http";
import { settleOrphans } from "@/lib/agent/cli-run";
import { listChats, readState } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const canvas = params.get("canvas") || undefined;
    settleOrphans(listChats());
    return Response.json(await readState(canvas, { poll: params.get("poll") === "1" }));
  } catch (error) {
    return jsonError(error);
  }
}
