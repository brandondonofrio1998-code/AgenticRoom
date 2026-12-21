"use client";

import { EarlierButton, useEarlier } from "@/components/host/earlier";
import { useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AttachButton, MessagePictures, PendingPictures, useAttachments } from "@/components/host/attachments";
import { useStickToBottom } from "@/components/host/stick-to-bottom";
import type { AccountPublic, HostState, ImageRef } from "@/lib/types";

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
  onProject,
  onStop,
  onApprove,
  onOpenAgent,
}: {
  roomId: string;
  state: HostState;
  accounts: AccountPublic[];
  /** The agent window whose turn it is right now, or null when nobody is answering. */
  speaking: { chatId: string | null } | null;
  onSay: (roomId: string, text: string, images?: ImageRef[]) => void;
  onRound: (roomId: string) => void;
  onMembers: (roomId: string, members: string[]) => void;
  onProject: (roomId: string, projectId: string | null) => void;
  onStop: (roomId: string) => void;
  onApprove: (roomId: string, messageId: string, approve: boolean, itemId?: string) => void;
  onOpenAgent: (chatId: string) => void;
}) {
  const room = state.rooms.find((item) => item.id === roomId);
  const [draft, setDraft] = useState("");
  const attach = useAttachments();
  const history = useEarlier("room", room?.id, room?.messages ?? [], room?.hidden);
  const count = room?.messages.length ?? 0;
  const lastRoomMessage = room?.messages[count - 1];
  // The agent whose turn it is writes into its own window's messages, so watch those too.
  const speakerChat = speaking?.chatId ? state.chats.find((chat) => chat.id === speaking.chatId) : undefined;
  const speakerLast = speakerChat?.messages[speakerChat.messages.length - 1];
  const scroll = useStickToBottom(
    `${count}:${lastRoomMessage?.id}:${lastRoomMessage?.text.length}:${speaking?.chatId}:${speakerLast?.text.length}:${speakerLast?.steps.length}`,
    lastRoomMessage?.role === "user" ? count : undefined,
  );
  if (!room) return <p className="p-3 text-sm text-muted-foreground">This conversation is not in the vault.</p>;

  const members = room.members.flatMap((id) => state.chats.find((chat) => chat.id === id) || []);
  const addable = state.chats.filter((chat) => !room.members.includes(chat.id));
  const nameOf = (agent?: string) => accounts.find((item) => item.id === agent)?.name || agent || "No account";
  const speaker = speaking?.chatId ? state.chats.find((chat) => chat.id === speaking.chatId) : null;
  const busy = Boolean(speaking);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="max-h-[45%] shrink-0 space-y-2.5 overflow-y-auto border-b bg-muted/20 px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-14 shrink-0 text-[11px] tracking-wide text-muted-foreground uppercase">Agents</span>
          {members.map((chat) => (
            <span key={chat.id} className="inline-flex items-center gap-1.5 border border-border bg-background/70 py-0.5 pr-1 pl-2 text-[12px]">
              <button type="button" className="hover:text-primary" title="Open this agent's own window. It is the same agent." onClick={() => onOpenAgent(chat.id)}>
                {chat.title} <span className="text-muted-foreground">· {nameOf(chat.agent)}</span>
              </button>
              <button
                type="button"
                aria-label={`Remove ${chat.title} from this conversation`}
                title="Take out of this conversation (the agent keeps its window)"
                className="p-0.5 text-muted-foreground hover:text-destructive"
                disabled={busy}
                onClick={() => onMembers(room.id, room.members.filter((id) => id !== chat.id))}
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          <select
            aria-label="Add an agent to this conversation"
            className="border border-dashed border-border bg-transparent px-1.5 py-0.5 text-[12px] text-foreground"
            value=""
            disabled={busy || addable.length === 0}
            onChange={(event) => {
              if (event.target.value) onMembers(room.id, [...room.members, event.target.value]);
            }}
          >
            <option value="">{addable.length === 0 && state.chats.length > 0 ? "Everyone is here" : state.chats.length === 0 ? "Create an agent window first" : "+ Add an agent"}</option>
            {addable.map((chat) => (
              <option key={chat.id} value={chat.id} disabled={!chat.agent}>
                {chat.title}
                {chat.agent ? ` · ${nameOf(chat.agent)}` : " · choose an account first"}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-14 shrink-0 text-[11px] tracking-wide text-muted-foreground uppercase">Project</span>
          <select
            aria-label="Project for this conversation"
            className="border border-border bg-background/70 px-1.5 py-0.5 text-[12px] text-foreground"
            value={room.projectId || ""}
            disabled={busy}
            onChange={(event) => onProject(room.id, event.target.value || null)}
          >
            <option value="">No project</option>
            {state.projects.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <span className="text-[11px] text-muted-foreground">Agents work in this project&apos;s folder. Start a message with @name to talk to one agent.</span>
        </div>
      </div>
      <div ref={scroll.ref} onScroll={scroll.onScroll} className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
        {room.messages.length === 0 && (
          <p className="text-[13px] leading-5 text-muted-foreground">
            {members.length === 0
              ? "A conversation is where your agents meet. Add two or more agents above, each with an account, then say something. Each one answers in turn and hears the others."
              : `Say something. ${members.map((chat) => chat.title).join(", ")} will each answer in turn.`}
          </p>
        )}
        <EarlierButton more={history.more} loading={history.loading} failed={history.failed} onClick={() => void history.loadMore()} />
        {history.all.map((message) => (
          <article key={message.id} className="space-y-1">
            <p className="font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
              {message.role === "user" ? "You" : `${message.title || "Agent"} · ${message.by || "agent"}`}
            </p>
            <MessagePictures images={message.images} />
            {!(message.images?.length && message.text === "(a picture)") && (
              <p className="text-[13px] leading-5 whitespace-pre-wrap">{message.text}</p>
            )}
            {message.approvals && message.approvals.length > 0 && (
              <div className="space-y-1.5 border border-primary/50 p-2 text-[12px]" role="group" aria-label="Approval requests">
                <p className="font-mono text-[10px] tracking-wide text-primary uppercase">{message.title || "Agent"} needs your approval</p>
                <ul className="space-y-1">
                  {message.approvals.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 break-all">
                      <span className="min-w-0 flex-1">
                        <span className="text-muted-foreground">{item.label}</span> <code>{item.detail}</code>
                        {item.status !== "pending" && <span className="text-muted-foreground"> — {item.status}</span>}
                      </span>
                      {item.status === "pending" && (
                        <span className="flex shrink-0 gap-1">
                          <Button type="button" size="xs" disabled={busy} onClick={() => onApprove(room.id, message.id, true, item.id)}>
                            Approve
                          </Button>
                          <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => onApprove(room.id, message.id, false, item.id)}>
                            Deny
                          </Button>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                {message.approvals.filter((item) => item.status === "pending").length > 1 && (
                  <div className="flex gap-2">
                    <Button type="button" size="sm" disabled={busy} onClick={() => onApprove(room.id, message.id, true)}>
                      Approve all
                    </Button>
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onApprove(room.id, message.id, false)}>
                      Deny all
                    </Button>
                  </div>
                )}
              </div>
            )}
          </article>
        ))}
        {speaker && (
          <p className="text-[12px] text-primary" aria-live="polite">
            {speaker.title} is answering…
          </p>
        )}
      </div>
      <PendingPictures attach={attach} />
      <form
        className="flex shrink-0 flex-wrap gap-2 border-t p-2"
        onSubmit={(event) => {
          event.preventDefault();
          const text = draft.trim();
          if ((!text && attach.images.length === 0) || attach.uploading || busy || members.length === 0) return;
          const images = attach.images;
          setDraft("");
          attach.clear();
          onSay(room.id, text, images);
        }}
      >
        <AttachButton attach={attach} disabled={busy || members.length === 0} />
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onPaste={attach.onPaste}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder={members.length === 0 ? "Add an agent first" : "Say something to the room"}
          rows={2}
          className="min-h-[3.25rem] max-h-40 min-w-40 flex-1 basis-40 resize-none text-[13px]"
          aria-label={`Message ${room.title}`}
        />
        {busy ? (
          <Button type="button" variant="outline" onClick={() => onStop(room.id)}>
            Stop
          </Button>
        ) : (
          <>
            <Button type="submit" disabled={(!draft.trim() && attach.images.length === 0) || attach.uploading || members.length === 0}>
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
