"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MiniMarkdown } from "@/components/host/markdown";
import type { CanvasNode, HostState } from "@/lib/types";

const SUGGESTIONS: { label: string; prompt: string }[] = [
  { label: "New headline", prompt: "Change the hero headline to Keep the trail close." },
  { label: "Pro is $12", prompt: "Set the Pro price to $12 a month and mention flows." },
  { label: "Friday card", prompt: "Make a countdown card called Friday launch." },
];

export function NodeBody({
  node,
  state,
  previewNonce,
  busy,
  onSend,
  onTerminal,
  onPass,
}: {
  node: CanvasNode;
  state: HostState;
  previewNonce: number;
  busy: boolean;
  onSend: (chatId: string, prompt: string) => void;
  onTerminal: (projectId: string, command: string) => Promise<string>;
  onPass: (fromId: string, toId: string) => void;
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
        onPass={onPass}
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
        <ul className="space-y-1 font-mono text-[12px]">
          {files.map((file) => (
            <li key={file.path} className="truncate text-foreground">
              {file.name}
            </li>
          ))}
          {files.length === 0 && <li className="text-muted-foreground">No files yet.</li>}
        </ul>
      </div>
    );
  }
  if (node.kind === "web") {
    const src = node.url?.startsWith("/api/preview")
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
  onPass,
}: {
  node: CanvasNode;
  state: HostState;
  busy: boolean;
  onSend: (chatId: string, prompt: string) => void;
  onPass: (fromId: string, toId: string) => void;
}) {
  const chat = state.chats.find((item) => item.id === node.chatId);
  const [draft, setDraft] = useState("");
  const others = state.canvas.nodes.filter((item) => item.kind === "chat" && item.id !== node.id);
  if (!chat) return <Off label="This agent is not in the vault." />;
  const last = chat.messages[chat.messages.length - 1];

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
        {chat.messages.length === 0 && (
          <p className="text-[13px] leading-5 text-muted-foreground">
            This agent edits {state.projects.find((item) => item.id === chat.projectId)?.name || "the vault"}. Ask it to change the page.
          </p>
        )}
        {chat.messages.map((message) => (
          <article key={message.id} className="space-y-1">
            <p className="font-mono text-[10px] tracking-wide text-muted-foreground uppercase">
              {message.role === "user" ? "You" : chat.title}
            </p>
            {message.role === "assistant" && message.steps.length > 0 && message.id === last?.id && (
              <ol className="space-y-1">
                {message.steps.map((step, index) => (
                  <li key={`${message.id}-${index}`} className="text-[12px] text-muted-foreground">
                    <span className="text-foreground">{step.label}</span>
                    {step.detail ? ` · ${step.detail}` : ""}
                  </li>
                ))}
              </ol>
            )}
            <p className="text-[13px] leading-5 whitespace-pre-wrap">{message.text}</p>
          </article>
        ))}
        {busy && <p className="text-[12px] text-primary">Working through the project files…</p>}
      </div>
      {chat.messages.length < 3 && (
        <div className="flex flex-wrap gap-1 px-3 pb-1">
          {SUGGESTIONS.map((suggestion) => (
            <button
              key={suggestion.label}
              type="button"
              className="border border-border bg-background px-2 py-1 text-[11px] text-muted-foreground hover:text-primary"
              onClick={() => setDraft(suggestion.prompt)}
            >
              {suggestion.label}
            </button>
          ))}
        </div>
      )}
      {state.settings.plugins.flows && others.length > 0 && (
        <label className="flex items-center gap-2 px-3 pb-1 text-[11px] text-muted-foreground">
          Pass finished work to
          <select
            className="rounded-md border bg-card px-1 py-0.5 text-foreground"
            defaultValue=""
            onChange={(event) => {
              if (event.target.value) onPass(node.id, event.target.value);
              event.target.value = "";
            }}
          >
            <option value="">Choose an agent</option>
            {others.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <form
        className="flex gap-2 border-t p-2"
        onSubmit={(event) => {
          event.preventDefault();
          const prompt = draft.trim();
          if (!prompt || busy || !node.chatId) return;
          setDraft("");
          onSend(node.chatId, prompt);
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
          placeholder="Ask for a change"
          rows={2}
          className="min-h-0 resize-none text-[13px]"
          aria-label={`Message ${chat.title}`}
        />
        <Button type="submit" disabled={busy || !draft.trim()}>
          Send
        </Button>
      </form>
    </div>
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
