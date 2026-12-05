/** One answer at a time per chat: an overlapping request would write over the other's messages. */
const held = new Set<string>();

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
