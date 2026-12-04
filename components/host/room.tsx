"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { AccountPublic, HostState } from "@/lib/types";

/**
 * A conversation: the place where agent windows meet. The person speaks, then each member answers in
 * turn and sees what the others said. The room has no account of its own.
 */
export function RoomBody({
  roomId,
  state,
  accounts,
  speaking,
  onSay,
  onRound,
  onMembers,
  onStop,
  onOpenAgent,
}: {
  roomId: string;
  state: HostState;
  accounts: AccountPublic[];
  /** The agent window whose turn it is right now, or null when nobody is answering. */
  speaking: { chatId: string | null } | null;
  onSay: (roomId: string, text: string) => void;
  onRound: (roomId: string) => void;
  onMembers: (roomId: string, members: string[]) => void;
  onStop: (roomId: string) => void;
  onOpenAgent: (chatId: string) => void;
}) {
  const room = state.rooms.find((item) => item.id === roomId);
  const [draft, setDraft] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const count = room?.messages.length ?? 0;
  useEffect(() => {
    const box = scroller.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [count, speaking?.chatId]);
  if (!room) return <p className="p-3 text-sm text-muted-foreground">This conversation is not in the vault.</p>;

  const members = room.members.flatMap((id) => state.chats.find((chat) => chat.id === id) || []);
  const addable = state.chats.filter((chat) => !room.members.includes(chat.id));
  const nameOf = (agent?: string) => accounts.find((item) => item.id === agent)?.name || agent || "No account";
  const speaker = speaking?.chatId ? state.chats.find((chat) => chat.id === speaking.chatId) : null;
  const busy = Boolean(speaking);
  const project = state.projects.find((item) => item.id === room.projectId);

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-1.5 border-b px-3 py-2">
        <div className="flex flex-wrap items-center gap-1">
          {members.map((chat) => (
            <span key={chat.id} className="inline-flex items-center gap-1 border border-border bg-background/60 px-1.5 py-0.5 text-[11px]">
              <button type="button" className="hover:text-primary" title="Open this agent's own window. It is the same agent." onClick={() => onOpenAgent(chat.id)}>
                {chat.title} <span className="text-muted-foreground">· {nameOf(chat.agent)}</span>
              </button>
              <button
                type="button"
                aria-label={`Remove ${chat.title} from this conversation`}
                className="text-muted-foreground hover:text-destructive"
                disabled={busy}
                onClick={() => onMembers(room.id, room.members.filter((id) => id !== chat.id))}
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <span className="sr-only">Add an agent to this conversation</span>
            <select
              aria-label="Add an agent to this conversation"
              className="border border-dashed border-border bg-transparent px-1 py-0.5 text-foreground"
              value=""
              disabled={busy}
              onChange={(event) => {
                if (event.target.value) onMembers(room.id, [...room.members, event.target.value]);
              }}
            >
              <option value="">+ Add an agent</option>
              {addable.map((chat) => (
                <option key={chat.id} value={chat.id} disabled={!chat.agent}>
                  {chat.title}
                  {chat.agent ? ` · ${nameOf(chat.agent)}` : " · choose an account first"}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-[11px] text-muted-foreground">
          {project ? `Project: ${project.name}.` : "No project attached."} These are your open agent windows: the same agents, with the same memory, as when you message them directly. Everyone answers in turn; start with @name to speak to one.
        </p>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
        {room.messages.length === 0 && (
          <p className="text-[13px] leading-5 text-muted-foreground">
            {members.length === 0
              ? "A conversation is where your agents meet. Add two or more agents above, each with an account, then say something. Each one answers in turn and hears the others."
              : `Say something. ${members.map((chat) => chat.title).join(", ")} will each answer in turn.`}
          </p>
        )}
        {room.messages.map((message) => (
          <article key={message.id} className="space-y-1">
            <p className="font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
              {message.role === "user" ? "You" : `${message.title || "Agent"} · ${message.by || "agent"}`}
            </p>
            <p className="text-[13px] leading-5 whitespace-pre-wrap">{message.text}</p>
          </article>
        ))}
        {speaker && (
          <p className="text-[12px] text-primary" aria-live="polite">
            {speaker.title} is answering…
          </p>
        )}
      </div>
      <form
        className="flex gap-2 border-t p-2"
        onSubmit={(event) => {
          event.preventDefault();
          const text = draft.trim();
          if (!text || busy || members.length === 0) return;
          setDraft("");
          onSay(room.id, text);
        }}
      >
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder={members.length === 0 ? "Add an agent first" : "Say something to the room"}
          rows={2}
          className="min-h-0 resize-none text-[13px]"
          aria-label={`Message ${room.title}`}
        />
        {busy ? (
          <Button type="button" variant="outline" onClick={() => onStop(room.id)}>
            Stop
          </Button>
        ) : (
          <>
            <Button type="submit" disabled={!draft.trim() || members.length === 0}>
              Send
            </Button>
            {room.messages.length > 0 && members.length > 1 && (
              <Button type="button" variant="outline" title="Everyone answers again, reading what the others just said" onClick={() => onRound(room.id)}>
                Another round
              </Button>
            )}
          </>
        )}
      </form>
    </div>
  );
}
