import type { ChatDoc, RoomDoc } from "@/lib/types";

/** How many of the newest messages a window or conversation sends with each state. Older ones load on request. */
export const HISTORY_PAGE = 60;

type Doc = { messages: { id: string }[]; hidden?: number };

function newest<T extends Doc>(doc: T): T {
  if (doc.messages.length <= HISTORY_PAGE) return doc;
  const cut = doc.messages.length - HISTORY_PAGE;
  return { ...doc, messages: doc.messages.slice(cut), hidden: cut };
}

export const pageChat = (chat: ChatDoc): ChatDoc => newest(chat);
export const pageRoom = (room: RoomDoc): RoomDoc => newest(room);

/** The page of messages just before one the person already has, and how many are older still. */
export function earlier<T extends { id: string }>(messages: T[], beforeId: string): { messages: T[]; remaining: number } {
  const at = messages.findIndex((message) => message.id === beforeId);
  const end = at < 0 ? messages.length : at;
  const start = Math.max(0, end - HISTORY_PAGE);
  return { messages: messages.slice(start, end), remaining: start };
}
