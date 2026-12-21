"use client";

import { EarlierButton, useEarlier } from "@/components/host/earlier";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AttachButton, MessagePictures, PendingPictures, useAttachments } from "@/components/host/attachments";
import { SignInControls } from "@/components/host/accounts";
import { useStickToBottom } from "@/components/host/stick-to-bottom";
import { MiniMarkdown } from "@/components/host/markdown";
import { ProjectFiles } from "@/components/host/project-files";
import type { AccountPublic, CanvasNode, HostState, ImageRef, Step } from "@/lib/types";

export type AccountHooks = {
  accounts: AccountPublic[];
  onAccounts: (accounts: AccountPublic[]) => void;
  onUseLocal: (chatId: string) => void;
  onStop: (chatId: string) => void;
};

export function NodeBody({
  node,
  state,
  previewNonce,
  busy,
  onSend,
  onTerminal,
  accountHooks,
}: {
  node: CanvasNode;
  state: HostState;
  previewNonce: number;
  busy: boolean;
  onSend: (chatId: string, prompt: string, images?: ImageRef[]) => void;
  onTerminal: (projectId: string, command: string) => Promise<string>;
  accountHooks?: AccountHooks;
}) {
  const plugins = state.settings.plugins;
  if (node.kind === "note" && !plugins.notes) return <Off label="Notes are off. Turn them on in Settings." />;
  if (node.kind === "card" && !plugins.cards) return <Off label="Cards are off. Turn them on in Settings." />;
  if (node.kind === "terminal" && !plugins.terminal) return <Off label="The terminal is off. Turn it on in Settings." />;
  if (node.kind === "web" && !plugins.web) return <Off label="Web pages are off. Turn them on in Settings." />;

  if (node.kind === "chat" && node.chatId) {
    return (
      <ChatBody
        node={node}
        state={state}
        busy={busy}
        onSend={onSend}
        accountHooks={accountHooks}
      />
    );
  }
  if (node.kind === "note") {
    const note = state.notes.find((item) => item.path === node.notePath);
    if (!note) return <Off label="This note is no longer in the vault." />;
    return (
      <div className="h-full overflow-auto p-3">
        <MiniMarkdown text={note.body} />
      </div>
    );
  }
  if (node.kind === "card" && node.cardPath) {
    const src = `/api/card?file=${encodeURIComponent(node.cardPath)}&v=${previewNonce}`;
    return (
      <iframe
        title={node.title}
        src={src}
        sandbox="allow-scripts"
        className="h-full w-full bg-[#f7f3ec]"
      />
    );
  }
  if (node.kind === "project" && node.projectId) {
    const project = state.projects.find((item) => item.id === node.projectId);
    const files = state.projectFiles.filter((file) => file.projectId === node.projectId);
    if (!project) return <Off label="This project is not in the vault." />;
    return (
      <div className="flex h-full flex-col gap-2 overflow-auto p-3">
        <p className="text-[13px] leading-5 text-muted-foreground">{project.summary}</p>
        <ProjectFiles projectId={project.id} files={files} truncated={files.length >= 400} allowGit={project.allowGit === true} />
      </div>
    );
  }
  if (node.kind === "web") {
    const src = node.url?.startsWith("/api/preview") || node.url?.startsWith("/api/site/")
      ? `${node.url}${node.url.includes("?") ? "&" : "?"}v=${previewNonce}`
      : node.url;
    if (!src) return <Off label="This web card has no address." />;
    return (
      <iframe title={node.title} src={src} sandbox="allow-scripts" className="h-full w-full bg-white" />
    );
  }
  if (node.kind === "terminal" && node.projectId) {
    return <TerminalBody projectId={node.projectId} onTerminal={onTerminal} />;
  }
  return <Off label="This card has nothing to show." />;
}

function ChatBody({
  node,
  state,
  busy,
  onSend,
  accountHooks,
}: {
  node: CanvasNode;
  state: HostState;
  busy: boolean;
  onSend: (chatId: string, prompt: string, images?: ImageRef[]) => void;
  accountHooks?: AccountHooks;
}) {
  const chat = state.chats.find((item) => item.id === node.chatId);
  const [draft, setDraft] = useState("");
  const attach = useAttachments();
  const history = useEarlier("chat", chat?.id, chat?.messages ?? [], chat?.hidden);
  const lastMessage = chat?.messages[chat.messages.length - 1];
  const progress = `${chat?.messages.length}:${lastMessage?.id}:${lastMessage?.text.length}:${lastMessage?.steps.length}`;
  // Keep the newest words in view while an agent writes, unless the person scrolled up to read.
  const scroll = useStickToBottom(progress, lastMessage?.role === "user" ? chat?.messages.length : undefined);
  if (!chat) return <Off label="this agent is not in the vault." />;
  const last = chat.messages[chat.messages.length - 1];
  const working = busy || chat.status === "working";
  const project = state.projects.find((item) => item.id === chat.projectId);
  const account = chat.agent ? accountHooks?.accounts.find((item) => item.id === chat.agent) : undefined;
  // Accounts load separately from the vault; until they arrive, do not claim either way.
  const blocked = Boolean(chat.agent && accountHooks && (!account || !account.signedIn));
  const speaker = account?.name || (chat.agent ? chat.agent : "Local worker");
  const onThisComputer = chat.agent === "claude" || chat.agent === "codex";
  const onServer = Boolean(chat.agent?.startsWith("local:"));
  const unavailable = Boolean(account && account.available === false);
  const needsFolder = onThisComputer && !project;
  // Pictures need an account that can see them: the local worker and Deepseek cannot.
  const canSeePictures = Boolean(chat.agent) && chat.agent !== "deepseek" && chat.agent !== "cursor" && (!onServer || Boolean(account?.endpoint?.vision));
  const hasContent = Boolean(draft.trim()) || attach.images.length > 0;

  return (
    <div className="flex h-full flex-col">
      <div ref={scroll.ref} onScroll={scroll.onScroll} className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
        {chat.messages.length === 0 && !blocked && (
          <p className="text-[13px] leading-5 text-muted-foreground">
            {onThisComputer
              ? project
                ? `${speaker} runs on this computer and works in ${project.name}. It can read and change files there, and its steps show here as it goes.`
                : `${speaker} runs on this computer and works inside a project folder. Add a project or choose a folder first.`
              : chat.agent
                ? `${speaker} answers here`
                : "The local worker answers here"}
            {!onThisComputer && (project ? `, working in ${project.name}.` : ". Add a project to give it a folder to work in.")}
          </p>
        )}
        <EarlierButton more={history.more} loading={history.loading} failed={history.failed} onClick={() => void history.loadMore()} />
        {history.all.map((message) => (
          <article key={message.id} className="space-y-1">
            <p className="font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
              {message.role === "user" ? "You" : message.by || "Agent"}
            </p>
            {message.role === "assistant" && message.steps.length > 0 && (message.id === last?.id || message.live) && (
              <StepList id={message.id} steps={message.steps} live={Boolean(message.live)} />
            )}
            <MessagePictures images={message.images} />
            {message.text && <p className="text-[13px] leading-5 whitespace-pre-wrap">{message.text}</p>}
            {message.live && (
              <p className="text-[12px] text-primary" aria-live="polite">
                {message.text || message.steps.length ? "Working…" : `${message.by || "Agent"} is starting…`}
              </p>
            )}
          </article>
        ))}
        {busy && !chat.messages.some((message) => message.live) && <p className="text-[12px] text-primary">Working…</p>}
        {blocked && accountHooks && (
          <div role="alert" className="space-y-2 border border-primary/60 bg-primary/5 p-3">
            <p className="font-heading text-base text-primary">
              {!account
                ? "Checking this account…"
                : unavailable
                  ? `${account.name} runs in the desktop app`
                  : account.installed === false
                    ? `${account.name} is not installed`
                    : `${account.name} is not signed in`}
            </p>
            {account && (
              <>
                <p className="text-[12px] leading-5 text-muted-foreground">
                  {unavailable
                    ? `${account.name} runs as a program on a computer, so it cannot answer from a browser or a phone. Switch this window to another account.`
                    : account.installed === false
                      ? `Install ${account.name} to send from this window, or switch it to the local worker.`
                      : `Messages here go to ${account.name}. Sign in to send, or switch this window to the local worker.`}
                </p>
                {!unavailable && <SignInControls account={account} onChange={accountHooks.onAccounts} compact />}
                <Button size="sm" variant="ghost" onClick={() => accountHooks.onUseLocal(chat.id)}>
                  Use the local worker instead
                </Button>
              </>
            )}
          </div>
        )}
      </div>
      <PendingPictures attach={attach} />
      <form
        className="flex shrink-0 flex-wrap gap-2 border-t p-2"
        onSubmit={(event) => {
          event.preventDefault();
          const prompt = draft.trim();
          if ((!prompt && attach.images.length === 0) || attach.uploading || working || blocked || !node.chatId) return;
          const images = attach.images;
          setDraft("");
          attach.clear();
          onSend(node.chatId, prompt, images);
        }}
      >
        {canSeePictures && <AttachButton attach={attach} disabled={working || blocked} />}
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onPaste={canSeePictures ? attach.onPaste : undefined}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder={
            blocked
              ? unavailable
                ? `${account?.name} is desktop only`
                : account?.installed === false
                  ? `Install ${account.name} to send`
                  : `Sign in to ${account?.name || "this account"} to send`
              : needsFolder
                ? "Add a project folder first"
                : `Message ${speaker}`
          }
          rows={2}
          className="min-h-[3.25rem] max-h-40 min-w-40 flex-1 basis-40 resize-none text-[13px]"
          aria-label={`Message ${chat.title}`}
        />
        {working && (onThisComputer || onServer) && accountHooks ? (
          <Button type="button" variant="outline" onClick={() => node.chatId && accountHooks.onStop(node.chatId)}>
            Stop
          </Button>
        ) : (
          <>
            <Button type="submit" disabled={working || blocked || attach.uploading || !hasContent}>
              Send
            </Button>
          </>
        )}
      </form>
    </div>
  );
}

/** What an agent did, newest last. Long runs fold into a count so the conversation stays readable. */
function StepList({ id, steps, live }: { id: string; steps: Step[]; live: boolean }) {
  const list = (items: Step[], offset: number) => (
    <ol className="space-y-0.5">
      {items.map((step, index) => (
        <li key={`${id}-${offset + index}`} className="truncate text-[12px] text-muted-foreground" title={step.detail ? `${step.label} · ${step.detail}` : step.label}>
          <span className="text-foreground">{step.label}</span>
          {step.detail ? ` · ${step.detail}` : ""}
        </li>
      ))}
    </ol>
  );
  if (steps.length <= 4) return list(steps, 0);
  if (live) {
    return (
      <div className="space-y-0.5">
        <p className="text-[11px] text-muted-foreground">{steps.length - 4} earlier steps</p>
        {list(steps.slice(-4), steps.length - 4)}
      </div>
    );
  }
  return (
    <details className="group">
      <summary className="cursor-pointer text-[12px] text-muted-foreground select-none hover:text-foreground">
        {steps.length} steps
      </summary>
      <div className="pt-1">{list(steps, 0)}</div>
    </details>
  );
}

function TerminalBody({
  projectId,
  onTerminal,
}: {
  projectId: string;
  onTerminal: (projectId: string, command: string) => Promise<string>;
}) {
  const [output, setOutput] = useState("Commands stay inside this project: list files, git status, or npm test when a package.json exists.");
  const [command, setCommand] = useState("ls");
  const [running, setRunning] = useState(false);

  async function run(next: string) {
    setRunning(true);
    setOutput(await onTerminal(projectId, next));
    setRunning(false);
  }

  return (
    <div className="flex h-full flex-col gap-2 p-3">
      <div className="flex flex-wrap gap-1">
        {["ls", "git status", "npm test"].map((item) => (
          <Button key={item} type="button" size="sm" variant="outline" disabled={running} onClick={() => run(item)}>
            {item}
          </Button>
        ))}
      </div>
      <form
        className="flex gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          void run(command);
        }}
      >
        <Input
          value={command}
          onChange={(event) => setCommand(event.target.value)}
          aria-label="Command"
          className="font-mono text-[12px]"
        />
        <Button type="submit" size="sm" disabled={running}>
          Run
        </Button>
      </form>
      <pre className="min-h-0 flex-1 overflow-auto rounded-sm border border-border bg-background p-2 font-mono text-[11px] leading-4 whitespace-pre-wrap text-primary">
        {output}
      </pre>
    </div>
  );
}

function Off({ label }: { label: string }) {
  return <p className="p-3 text-[13px] leading-5 text-muted-foreground">{label}</p>;
}
