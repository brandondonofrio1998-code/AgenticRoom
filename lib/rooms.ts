import type { Approval, RoomDoc, RoomMessage } from "@/lib/types";

/** Most of the conversation an agent is shown when it is asked to speak. */
export const TRANSCRIPT_CHARS = 12000;
/** Longest single message kept in the room. Long answers are cut here, with a visible note. */
export const MESSAGE_CHARS = 60000;

/** Cuts a message to MESSAGE_CHARS and says so in the text, so a cut-off conclusion is never silent. */
export function clipMessage(text: string): string {
  const full = text.trim();
  if (full.length <= MESSAGE_CHARS) return full;
  return `${full.slice(0, MESSAGE_CHARS)}\n\n[AgenticRoom cut this message here: ${full.length - MESSAGE_CHARS} more characters were left out.]`;
}

/** True when this agent already spoke after the newest message from the person. */
export function answeredLatest(messages: RoomMessage[], chatId: string): boolean {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message.role === "user") return false;
    if (message.chatId === chatId) return true;
  }
  return false;
}

/**
 * True when the agent's current session is the one that spoke in this room last. If the window's
 * session was reset or replaced, the agent no longer remembers the room and needs the whole transcript.
 */
export function remembersRoom(messages: RoomMessage[], chatId: string, session: { agent: string; id: string } | undefined, agent: string): boolean {
  if (!session || session.agent !== agent) return false;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message.role === "agent" && message.chatId === chatId) return message.session === session.id;
  }
  return false;
}

/**
 * Records the person's answer to refused requests: one request (`itemId`) or every pending one.
 * `run` holds the rules to let through once nothing is pending any more and at least one request was
 * approved; the agent then carries on with all of them at once. It is null while some request still
 * waits, or when everything was denied.
 */
export function decideApprovals(
  approvals: Approval[],
  approve: boolean,
  itemId?: string,
): { approvals: Approval[]; run: Approval[] | null } {
  const targets = approvals.filter((item) => item.status === "pending" && (itemId === undefined || item.id === itemId));
  if (targets.length === 0) throw new Error("There is nothing waiting for approval there.");
  const next = approvals.map((item) => (targets.includes(item) ? { ...item, status: approve ? ("approved" as const) : ("denied" as const) } : item));
  const approved = next.filter((item) => item.status === "approved");
  const waiting = next.some((item) => item.status === "pending");
  return { approvals: next, run: !waiting && approved.length > 0 ? approved : null };
}

/** What each tool is allowed to do in a conversation, so an agent does not wait for an approval nobody can give. */
export function permissionNote(agent: string, canWork: boolean, git = false): string {
  if (!canWork) return "";
  const how = agent === "claude"
    ? "Claude Code runs in acceptEdits mode: you can read and edit files in the project, but other tool calls (shell commands, files outside the project) are refused at first. The person sees each refused request in the room and can approve it; once they do, you are asked to carry on, so just say what you were refused and why you need it."
    : "Codex runs in a workspace-write sandbox with approvals turned off: you can read and edit files in the project, but anything outside it, or anything needing approval, is refused.";
  const gitNote = git && agent === "claude" ? " The person allowed git and gh in this project, so you may run them (branch, add, commit, push, gh pr create) without asking." : "";
  return `${how}${gitNote} Do not retry something that was refused in the same turn.`;
}

export type Speaker = { chatId: string; title: string; account: string };

/** The transcript as text, newest last, trimmed from the front if it runs long. */
export function transcriptText(messages: RoomMessage[]): string {
  const lines = messages.map((message) => {
    const who = message.role === "user" ? "Person" : `${message.title || "Agent"} (${message.by || "agent"})`;
    const pictures = message.images?.length ? ` [attached ${message.images.length === 1 ? "a picture" : `${message.images.length} pictures`}]` : "";
    const asked = message.approvals?.length
      ? `\n[Approval requests: ${message.approvals.map((item) => `${item.label} ${item.detail} — ${item.status === "pending" ? "waiting for the person" : item.status}`).join("; ")}]`
      : "";
    return `${who}: ${message.text.trim()}${pictures}${asked}`;
  });
  let out = "";
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const next = out ? `${lines[i]}\n\n${out}` : lines[i];
    if (next.length > TRANSCRIPT_CHARS && out) return `(${i + 1} earlier message${i === 0 ? "" : "s"} left out)\n\n${out}`;
    out = next;
  }
  return out;
}

/** What a member has not seen yet: everything after its own last message, or all of it if it has not spoken. */
export function unseenMessages(messages: RoomMessage[], chatId: string): { messages: RoomMessage[]; spoke: boolean } {
  let last = -1;
  messages.forEach((message, index) => {
    if (message.role === "agent" && message.chatId === chatId) last = index;
  });
  return { messages: messages.slice(last + 1), spoke: last >= 0 };
}

/**
 * What one agent is told when it is its turn to speak in a conversation. It sees who is in the
 * room, where the project is, and everything said so far, and it answers once.
 */
export function roomPrompt(input: {
  room: Pick<RoomDoc, "title" | "messages">;
  me: Speaker;
  others: Speaker[];
  project: { name: string; folder: string | null } | null;
  /** True for Claude Code and Codex, which can open and change files themselves. */
  canWork: boolean;
  /**
   * True when the agent keeps its own memory of earlier turns (Claude Code and Codex resume the same
   * session). It then only hears what it missed, because it already remembers what it said itself.
   */
  remembers?: boolean;
  /** Claude Code or Codex, for the note about what it may do without approval. */
  agent?: string;
  /** True when each agent works in its own git worktree, so edits do not collide. */
  worktree?: boolean;
  /** True when the person turned on "Allow git and gh" for this project. */
  allowGit?: boolean;
}): string {
  const { room, me, others, project } = input;
  const seen = input.remembers ? unseenMessages(room.messages, me.chatId) : { messages: room.messages, spoke: false };
  const delta = Boolean(input.remembers && seen.spoke);
  const roster = others.length
    ? others.map((other) => `${other.title} (${other.account})`).join(", ")
    : "nobody else yet";
  const where = project
    ? input.canWork
      ? `The project is "${project.name}", in the folder ${project.folder ?? "of the project"}. You work inside it: read and change the files yourself. Never ask the person for a screenshot or pasted file that you can read from the folder.`
      : `The project is "${project.name}". You cannot open files, but the project's file list and main page are included with this message. Work from those, and ask only for what is truly missing.`
    : "No project is attached to this conversation, so there are no files to read.";
  return [
    `You are ${me.title} (${me.account}), the same agent the person talks to in your own window, taking part in a conversation called "${room.title}". Also in the room: ${roster}.`,
    where,
    "Reply once, as yourself, to the newest message in the conversation. Be brief and concrete. Build on what the others already said instead of repeating it. Do not start new windows or conversations.",
    permissionNote(input.agent || "", input.canWork, input.allowGit),
    input.worktree && input.canWork
      ? "If a file needs changing, say who will do it. You work in your own git worktree on your own branch, so other agents cannot overwrite your edits; commit your work there and say which branch holds it."
      : "If a file needs changing, say who will do it. Other agents may be editing the same folder at the same time, so read a file again right before you edit it and keep edits small.",
    "",
    delta ? "What was said since you last spoke here (you remember the rest):" : "The conversation so far:",
    "",
    transcriptText(seen.messages),
  ].filter((line, index, all) => line !== "" || all[index - 1] !== "").join("\n");
}

/** A short title for the message an agent window shows for a conversation turn. */
export function shownTurn(room: { title: string }, latest: string): string {
  const text = latest.trim().replace(/\s+/g, " ");
  return `In “${room.title}”: ${text.length > 160 ? `${text.slice(0, 157)}…` : text}`;
}
