/** One answer at a time per chat: an overlapping request would write over the other's messages. */
// Next may load this file once per route; every route has to see the same set.
const shared = globalThis as { __agenticRoomHeld?: Set<string> };
const held = (shared.__agenticRoomHeld ??= new Set<string>());

/** True while any worker (CLI agent or model server) is answering in this window. */
export function isChatBusy(chatId: string): boolean {
  return held.has(chatId);
}

export class ChatBusyError extends Error {}

export async function withChatLock<T>(chatId: string, work: () => Promise<T>): Promise<T> {
  if (held.has(chatId)) throw new ChatBusyError("This window is still answering. Wait for it to finish, then send again.");
  held.add(chatId);
  try {
    return await work();
  } finally {
    held.delete(chatId);
  }
}
