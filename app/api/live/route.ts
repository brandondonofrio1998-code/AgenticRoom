import { jsonError } from "@/lib/http";
import { pageChat, pageRoom } from "@/lib/paging";
import { chatsChangedSince, roomsChangedSince } from "@/lib/vault";
import type { ChatDoc, RoomDoc } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * What the page needs while an agent is working: only the windows and conversations that changed
 * since the last answer, newest messages only. `now` is what to send as `since` next time.
 */
export async function GET(request: Request) {
  try {
    const raw = new URL(request.url).searchParams.get("since");
    const now = Date.now();
    // Without `since` this only says what time it is on the server, so the page has a starting point.
    const since = raw === null ? Infinity : Number(raw) || 0;
    const chats: ChatDoc[] = chatsChangedSince(since).map(pageChat);
    const rooms: RoomDoc[] = roomsChangedSince(since).map(pageRoom);
    return Response.json({ now, chats, rooms }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
