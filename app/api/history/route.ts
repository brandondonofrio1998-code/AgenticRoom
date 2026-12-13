import { jsonError } from "@/lib/http";
import { earlier } from "@/lib/paging";
import { readChat, readRoom } from "@/lib/vault";

export const dynamic = "force-dynamic";

/** Older messages of a window or conversation: the page just before the message the person already has. */
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const kind = params.get("kind");
    const id = params.get("id") || "";
    const before = params.get("before") || "";
    const doc = kind === "room" ? readRoom(id) : readChat(id);
    return Response.json(earlier(doc.messages as { id: string }[], before), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error, 404);
  }
}
