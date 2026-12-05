import type { ChatMessage } from "@/lib/types";

export type HistoryTurn = { role: "user" | "assistant"; text: string };

const MAX_TURNS = 20;
const MAX_TURN_CHARS = 4000;
const MAX_TOTAL_CHARS = 24000;

/**
 * The recent conversation to send to an API-backed agent, so a follow-up has something to follow.
 * Keeps the newest turns, trims each one, and stops at a total size so a long chat cannot blow the limit.
 * Messages still streaming and empty messages are left out.
 */
export function boundedHistory(messages: ChatMessage[]): HistoryTurn[] {
  const turns: HistoryTurn[] = [];
  let total = 0;
  for (let i = messages.length - 1; i >= 0 && turns.length < MAX_TURNS; i--) {
    const message = messages[i];
    const text = message.text?.trim();
    if (message.live || !text) continue;
    const clipped = text.length > MAX_TURN_CHARS ? `${text.slice(0, MAX_TURN_CHARS)}…` : text;
    if (total + clipped.length > MAX_TOTAL_CHARS && turns.length > 0) break;
    total += clipped.length;
    turns.unshift({ role: message.role, text: clipped });
  }
  // Providers expect the conversation to open with the person.
  while (turns.length && turns[0].role !== "user") turns.shift();
  return turns;
}
