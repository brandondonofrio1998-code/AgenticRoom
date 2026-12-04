import type { ChatDoc } from "@/lib/types";

/** How many times two paired windows hand work back and forth after one message. */
export const MAX_HOPS = 4;

const SAME_FOLDER =
  "You are working in the same project folder at the same time as your partner, so read a file again right before you edit it, keep edits small, and never undo their changes.";

/** What one agent says to its partner when it hands its answer over. */
export function handoffPrompt(input: { fromTitle: string; fromName: string; text: string; hop: number }): string {
  const last = input.hop >= MAX_HOPS;
  return [
    `From ${input.fromTitle} (${input.fromName}):`,
    "",
    input.text.trim(),
    "",
    `${SAME_FOLDER} Check their work, then do your part.`,
    last
      ? "This is the last hand-off, so finish what you can and write a short summary for the person."
      : "If nothing is left for them to do, end your reply with the single word DONE.",
  ].join("\n");
}

/** What each agent hears when one message is sent to both windows at once. */
export function togetherPrompt(input: { prompt: string; partnerTitle: string; partnerName: string }): string {
  return [
    input.prompt.trim(),
    "",
    `${input.partnerTitle} (${input.partnerName}) got this same request at the same moment. ${SAME_FOLDER}`,
    "Take the part you are best placed to do, say which part that is, and leave the rest to them.",
  ].join("\n");
}

/** True when an answer ends with the agreed word, so the hand-offs can stop. */
export function endsWithDone(text: string): boolean {
  return /(^|\s)DONE[.!]?\s*$/.test(text.trim());
}

/** The partner of a window, when that window still exists and points back. */
export function partnerOf(chats: ChatDoc[], id: string): ChatDoc | null {
  const chat = chats.find((item) => item.id === id);
  const other = chat?.partner ? chats.find((item) => item.id === chat.partner) : undefined;
  return other && other.partner === id ? other : null;
}

/** The short form of a hand-off shown in the window instead of the full instructions. */
export function handoffShown(input: { fromTitle: string; text: string }): string {
  return `From ${input.fromTitle}:\n\n${input.text.trim()}`;
}
