"use client";

import { useCallback, useEffect, useState } from "react";
import { PanelLeft, PanelLeftClose, Plus, RefreshCw, Settings, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { AccountsSection } from "@/components/host/accounts";
import { NodeBody } from "@/components/host/nodes";
import { SettingsDialog, UpdateDialog } from "@/components/host/settings-dialog";
import type { AccountPublic, CanvasNode, HostState, UpdateStatus } from "@/lib/types";

type Pane =
  | { id: string; kind: "chat"; chatId: string }
  | { id: string; kind: "project"; projectId: string }
  | { id: string; kind: "note"; notePath: string }
  | { id: string; kind: "node"; nodeId: string };

const OPEN_KEY = "host-open-panes";
const RAIL_KEY = "host-rail-open";

export function Workspace() {
  const [state, setState] = useState<HostState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyChatId, setBusyChatId] = useState<string | null>(null);
  const [previewNonce, setPreviewNonce] = useState(0);
  const [navOpen, setNavOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(true);
  const [narrow, setNarrow] = useState(false);
  const [panes, setPanes] = useState<Pane[]>([]);
  const [panesReady, setPanesReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<AccountPublic[]>([]);
  const [installHint, setInstallHint] = useState(false);

  const loadAccounts = useCallback(async (refresh = false) => {
    const payload = await request<{ accounts: AccountPublic[] }>(`/api/accounts${refresh ? "?refresh=1" : ""}`);
    setAccounts(payload.accounts);
  }, []);

  const load = useCallback(async (canvasId?: string) => {
    const query = canvasId ? `?canvas=${encodeURIComponent(canvasId)}` : "";
    const next = await request<HostState>(`/api/state${query}`);
    setState(next);
    setError(null);
    return next;
  }, []);

  useEffect(() => {
    load()
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "AgenticRoom could not open the vault."))
      .finally(() => setLoading(false));
    loadAccounts().catch(() => undefined);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    const dismissed = window.localStorage.getItem("host-install-hint");
    const installed = window.matchMedia("(display-mode: standalone)").matches;
    const narrow = window.matchMedia("(max-width: 800px)").matches;
    if (!dismissed && !installed && narrow) setInstallHint(true);
    if (window.localStorage.getItem(RAIL_KEY) === "0") setRailOpen(false);
  }, [load, loadAccounts]);

  useEffect(() => {
    if (!accounts.some((account) => account.waiting)) return;
    const timer = window.setInterval(() => {
      loadAccounts().catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [accounts, loadAccounts]);

  useEffect(() => {
    document.documentElement.dataset.theme = state?.settings.theme || "phosphor";
  }, [state?.settings.theme]);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const apply = () => setNarrow(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (!state || panesReady) return;
    const stored = readPanes();
    if (stored) {
      setPanes(stored);
    } else {
      const chats = state.canvas.nodes
        .filter((node) => node.kind === "chat" && node.chatId)
        .sort((a, b) => a.x - b.x);
      setPanes(chats.map((node) => ({ id: `chat:${node.chatId}`, kind: "chat", chatId: node.chatId! })));
    }
    setPanesReady(true);
  }, [state, panesReady]);

  useEffect(() => {
    if (!panesReady) return;
    window.localStorage.setItem(OPEN_KEY, JSON.stringify(panes));
  }, [panes, panesReady]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (event.key === "?" && !typing) setHelpOpen(true);
      if (event.key === "Escape") setHelpOpen(false);
      if ((event.key === "[" || event.key === "\\") && !typing) {
        setRailOpen((open) => {
          const next = !open;
          window.localStorage.setItem(RAIL_KEY, next ? "1" : "0");
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function reveal(pane: Pane) {
    setPanes((current) => (current.some((item) => item.id === pane.id) ? current : [...current, pane]));
    window.setTimeout(() => {
      document.getElementById(`pane-${pane.id}`)?.scrollIntoView({ inline: "nearest", block: "nearest" });
    }, 40);
  }

  function closePane(id: string) {
    setPanes((current) => current.filter((pane) => pane.id !== id));
  }

  function toggleRail(next?: boolean) {
    setRailOpen((open) => {
      const value = next ?? !open;
      window.localStorage.setItem(RAIL_KEY, value ? "1" : "0");
      return value;
    });
  }

  async function send(chatId: string, prompt: string, seen: string[] = []) {
    if (!state || seen.includes(chatId)) return;
    setBusyChatId(chatId);
    setBanner(null);
    try {
      const next = await request<HostState>("/api/agent", {
        method: "POST",
        body: JSON.stringify({ chatId, canvasId: state.canvas.id, prompt }),
      });
      setState(next);
      setPreviewNonce((value) => value + 1);
      if (next.settings.plugins.flows && seen.length < 2) {
        const from = next.canvas.nodes.find((node) => node.chatId === chatId);
        const edge = from && next.canvas.edges.find((item) => item.from === from.id);
        const target = edge && next.canvas.nodes.find((node) => node.id === edge.to && node.kind === "chat");
        const chat = next.chats.find((item) => item.id === chatId);
        const last = chat?.messages[chat.messages.length - 1];
        if (target?.chatId && last?.role === "assistant") {
          reveal({ id: `chat:${target.chatId}`, kind: "chat", chatId: target.chatId });
          await send(target.chatId, `From ${from?.title}:\n\n${last.text}`, [...seen, chatId]);
        }
      }
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "The agent stopped before editing anything.");
    } finally {
      setBusyChatId(null);
    }
  }

  async function addNode(kind: string, title?: string) {
    if (!state) return;
    try {
      await request("/api/nodes", {
        method: "POST",
        body: JSON.stringify({
          canvasId: state.canvas.id,
          kind,
          title,
          projectId: state.projects[0]?.id,
        }),
      });
      const fresh = await load(state.canvas.id);
      if (kind === "chat") {
        const created = [...fresh.canvas.nodes].reverse().find((node) => node.kind === "chat" && node.chatId);
        if (created?.chatId) reveal({ id: `chat:${created.chatId}`, kind: "chat", chatId: created.chatId });
      }
      if (kind === "note") {
        const created = [...fresh.canvas.nodes].reverse().find((node) => node.kind === "note" && node.notePath);
        if (created?.notePath) reveal({ id: `note:${created.notePath}`, kind: "note", notePath: created.notePath });
      }
      if (kind === "card" || kind === "terminal" || kind === "web") {
        const created = [...fresh.canvas.nodes].reverse().find((node) => node.kind === kind);
        if (created) reveal({ id: `node:${created.id}`, kind: "node", nodeId: created.id });
      }
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not add that.");
    }
  }

  async function passAlong(from: string, to: string) {
    if (!state) return;
    await request("/api/nodes", {
      method: "POST",
      body: JSON.stringify({ canvasId: state.canvas.id, kind: "edge", from, to }),
    });
    const target = state.canvas.nodes.find((node) => node.id === to);
    if (target?.chatId) reveal({ id: `chat:${target.chatId}`, kind: "chat", chatId: target.chatId });
    await load(state.canvas.id);
    setBanner("When the first agent finishes, its answer opens the next one beside it.");
  }

  async function runTerminal(projectId: string, command: string) {
    const result = await request<{ ok: boolean; output: string }>("/api/terminal", {
      method: "POST",
      body: JSON.stringify({ projectId, command }),
    });
    return result.output;
  }

  async function checkUpdates() {
    setChecking(true);
    try {
      const update = await request<UpdateStatus>("/api/updates");
      setState((current) => (current ? { ...current, update } : current));
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not check for updates.");
    } finally {
      setChecking(false);
    }
  }

  if (loading) {
    return (
      <main className="grid h-dvh place-items-center bg-background px-6">
        <p className="font-heading text-2xl">Opening the vault…</p>
      </main>
    );
  }

  if (!state) {
    return (
      <main className="grid h-dvh place-items-center bg-background px-6">
        <div className="max-w-md space-y-3 text-center">
          <h1 className="font-heading text-3xl">The vault did not open</h1>
          <p className="text-sm text-muted-foreground">{error || "Try again in a moment."}</p>
          <Button onClick={() => window.location.reload()}>Reload AgenticRoom</Button>
        </div>
      </main>
    );
  }

  const visible = panes.filter((pane) => paneExists(state, pane));

  const sidebar = (
    <div className="flex h-full flex-col bg-background">
      <div className="flex items-start justify-between gap-2 px-4 py-4">
        <div>
          <p className="font-heading text-2xl tracking-tight text-primary">AgenticRoom</p>
          <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
            Free. Files stay on this machine. Open as many conversations as you want.
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="hidden md:inline-flex"
          aria-label="Collapse the list"
          onClick={() => toggleRail(false)}
        >
          <PanelLeftClose />
        </Button>
      </div>
      <Separator />
      <ScrollArea className="min-h-0 flex-1">
        <nav className="space-y-4 px-3 py-3">
          <AccountsSection accounts={accounts} onChange={(next) => setAccounts(next)} />
          <section>
            <h2 className="px-1 text-[11px] tracking-widest text-primary/80 uppercase">Conversations</h2>
            <ul className="mt-1">
              {state.chats.map((chat) => {
                const open = visible.some((pane) => pane.kind === "chat" && pane.chatId === chat.id);
                return (
                  <li key={chat.id}>
                    <button
                      type="button"
                      className={`w-full border-l-2 px-2 py-1.5 text-left ${
                        open ? "border-primary bg-primary/10 text-primary" : "border-transparent hover:bg-muted"
                      }`}
                      onClick={() => {
                        const pane: Pane = { id: `chat:${chat.id}`, kind: "chat", chatId: chat.id };
                        if (open) {
                          document.getElementById(`pane-${pane.id}`)?.scrollIntoView({ inline: "nearest" });
                        } else {
                          reveal(pane);
                        }
                        setNavOpen(false);
                      }}
                    >
                      <span className="block text-sm">{chat.title}</span>
                      {chatHint(chat.id) && (
                        <span className="block truncate text-[11px] text-muted-foreground">{chatHint(chat.id)}</span>
                      )}
                    </button>
                  </li>
                );
              })}
              {state.chats.length === 0 && <li className="px-2 text-sm text-muted-foreground">No conversations yet.</li>}
            </ul>
          </section>
          <section>
            <h2 className="px-1 text-[11px] tracking-widest text-primary/80 uppercase">Projects</h2>
            <ul className="mt-1">
              {state.projects.map((project) => {
                const open = visible.some((pane) => pane.kind === "project" && pane.projectId === project.id);
                return (
                  <li key={project.id}>
                    <button
                      type="button"
                      className={`w-full border-l-2 px-2 py-1.5 text-left ${
                        open ? "border-primary bg-primary/10 text-primary" : "border-transparent hover:bg-muted"
                      }`}
                      onClick={() => {
                        reveal({ id: `project:${project.id}`, kind: "project", projectId: project.id });
                        setNavOpen(false);
                      }}
                    >
                      <span className="block text-sm">{project.name}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{project.summary}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
          <section>
            <h2 className="px-1 text-[11px] tracking-widest text-muted-foreground uppercase">Notes</h2>
            <ul className="mt-1">
              {state.notes.map((note) => (
                <li key={note.path}>
                  <button
                    type="button"
                    className="w-full px-2 py-1.5 text-left text-sm hover:bg-muted"
                    onClick={() => {
                      reveal({ id: `note:${note.path}`, kind: "note", notePath: note.path });
                      setNavOpen(false);
                    }}
                  >
                    {note.title}
                  </button>
                </li>
              ))}
              {state.notes.length === 0 && <li className="px-2 text-sm text-muted-foreground">No notes yet.</li>}
            </ul>
          </section>
          {state.canvases.length > 1 && (
            <section>
              <h2 className="px-1 text-[11px] tracking-widest text-muted-foreground uppercase">Canvases</h2>
              <ul className="mt-1">
                {state.canvases.map((canvas) => (
                  <li key={canvas.id}>
                    <button
                      type="button"
                      className={`w-full px-2 py-1.5 text-left text-sm ${
                        canvas.id === state.canvas.id ? "text-primary" : "hover:bg-muted"
                      }`}
                      onClick={() => {
                        void load(canvas.id);
                        setNavOpen(false);
                      }}
                    >
                      {canvas.name}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </nav>
      </ScrollArea>
      <Separator />
      <p className="px-4 py-3 text-[12px] text-muted-foreground">Free · AgenticRoom {state.version}</p>
    </div>
  );

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label={narrow || !railOpen ? "Open the list" : "Collapse the list"}
          onClick={() => {
            if (narrow) setNavOpen(true);
            else toggleRail();
          }}
        >
          <PanelLeft />
        </Button>
        <div className="min-w-0">
          <h1 className="font-heading text-xl leading-none text-primary">{state.canvas.name}</h1>
          <p className="hidden max-w-xl truncate text-[12px] text-muted-foreground sm:block">
            Conversations sit side by side. The list on the left folds away.
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                <Plus /> Add
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void addNode("chat", "Agent")}>Conversation</DropdownMenuItem>
              {state.settings.plugins.notes && (
                <DropdownMenuItem onSelect={() => void addNode("note", "Note")}>Note</DropdownMenuItem>
              )}
              {state.settings.plugins.cards && (
                <DropdownMenuItem onSelect={() => void addNode("card", "Project pulse")}>Card</DropdownMenuItem>
              )}
              {state.settings.plugins.terminal && (
                <DropdownMenuItem onSelect={() => void addNode("terminal")}>Terminal</DropdownMenuItem>
              )}
              {state.settings.plugins.web && (
                <DropdownMenuItem onSelect={() => void addNode("web")}>Web page</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" onClick={() => setUpdatesOpen(true)}>
            <RefreshCw />
            {state.update.state === "available" ? "Update" : state.version}
          </Button>
          <Button variant="outline" size="icon" aria-label="Settings" onClick={() => setSettingsOpen(true)}>
            <Settings />
          </Button>
        </div>
      </header>
      {banner && (
        <p className="border-b bg-muted px-4 py-2 text-[13px]" role="status">
          {banner}
        </p>
      )}
      {installHint && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-primary/10 px-4 py-2 text-[13px]">
          <p>Install AgenticRoom from the browser menu to open it full screen on this phone or computer.</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              window.localStorage.setItem("host-install-hint", "1");
              setInstallHint(false);
            }}
          >
            Dismiss
          </Button>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <aside className={`${railOpen ? "hidden md:flex" : "hidden"} w-72 shrink-0 flex-col border-r`}>{sidebar}</aside>
        <div className="stage-grid flex min-h-0 min-w-0 flex-1 snap-x snap-mandatory overflow-x-auto">
          {panesReady && visible.length === 0 && (
            <div className="grid flex-1 place-items-center px-6 text-center">
              <div className="max-w-sm space-y-2">
                <p className="font-heading text-2xl text-primary">No conversations open</p>
                <p className="text-sm text-muted-foreground">
                  Pick one from the list. Each one you open sits next to the others.
                </p>
              </div>
            </div>
          )}
          {visible.map((pane) => (
            <section
              key={pane.id}
              id={`pane-${pane.id}`}
              className="flex h-full min-w-[min(100%,360px)] flex-1 shrink-0 snap-start flex-col border-r border-border bg-card/90"
            >
              <header className="flex items-center gap-2 border-b px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-heading text-lg text-primary">{paneTitle(state, pane)}</p>
                  {pane.kind === "chat" ? (
                    <select
                      aria-label={`Account for ${paneTitle(state, pane)}`}
                      className="max-w-full bg-transparent text-[11px] text-muted-foreground"
                      value={state.chats.find((chat) => chat.id === pane.chatId)?.agent || ""}
                      onChange={(event) => {
                        void request<HostState>("/api/chats", {
                          method: "POST",
                          body: JSON.stringify({
                            chatId: pane.chatId,
                            canvasId: state.canvas.id,
                            agent: event.target.value,
                          }),
                        }).then(setState).catch((err: unknown) => {
                          setBanner(err instanceof Error ? err.message : "Could not change that account.");
                        });
                      }}
                    >
                      <option value="">Local worker</option>
                      {accounts.filter((account) => account.id !== "cursor").map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.name}{account.signedIn ? "" : " · sign in"}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-[10px] tracking-widest text-muted-foreground uppercase">{pane.kind}</p>
                  )}
                </div>
                <Button variant="ghost" size="icon-xs" aria-label={`Close ${paneTitle(state, pane)}`} onClick={() => closePane(pane.id)}>
                  <X />
                </Button>
              </header>
              <div className="min-h-0 flex-1">
                <PaneBody
                  pane={pane}
                  state={state}
                  previewNonce={previewNonce}
                  busyChatId={busyChatId}
                  onSend={(chatId, prompt) => void send(chatId, prompt)}
                  onTerminal={runTerminal}
                  onPass={(from, to) => void passAlong(from, to)}
                />
              </div>
            </section>
          ))}
        </div>
      </div>
      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent side="left" className="w-80 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>Vault</SheetTitle>
          </SheetHeader>
          {sidebar}
        </SheetContent>
      </Sheet>
      {settingsOpen && (
        <SettingsDialog
          open
          state={state}
          onOpenChange={setSettingsOpen}
          onSave={async (patch) => {
            const next = await request<HostState>("/api/settings", {
              method: "POST",
              body: JSON.stringify({ ...patch, canvasId: state.canvas.id }),
            });
            setState(next);
          }}
          onReset={async () => {
            const next = await request<HostState>("/api/vault/reset", { method: "POST" });
            setState(next);
            setPanes([]);
            setPanesReady(false);
          }}
        />
      )}
      <UpdateDialog
        open={updatesOpen}
        update={state.update}
        checking={checking}
        onOpenChange={setUpdatesOpen}
        onCheck={() => void checkUpdates()}
      />
      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Shortcuts</DialogTitle>
            <DialogDescription>Open a conversation from the list. It sits beside the ones already open.</DialogDescription>
          </DialogHeader>
          <ul className="space-y-1 text-sm">
            <li>[ folds the list.</li>
            <li>? opens this list.</li>
            <li>Closing a column keeps the conversation in the vault.</li>
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PaneBody({
  pane,
  state,
  previewNonce,
  busyChatId,
  onSend,
  onTerminal,
  onPass,
}: {
  pane: Pane;
  state: HostState;
  previewNonce: number;
  busyChatId: string | null;
  onSend: (chatId: string, prompt: string) => void;
  onTerminal: (projectId: string, command: string) => Promise<string>;
  onPass: (fromId: string, toId: string) => void;
}) {
  if (pane.kind === "chat") {
    const node = chatNode(state, pane.chatId);
    return (
      <NodeBody
        node={node}
        state={state}
        previewNonce={previewNonce}
        busy={busyChatId === pane.chatId}
        onSend={onSend}
        onTerminal={onTerminal}
        onPass={onPass}
      />
    );
  }
  if (pane.kind === "note") {
    const node = noteNode(state, pane.notePath);
    return (
      <NodeBody
        node={node}
        state={state}
        previewNonce={previewNonce}
        busy={false}
        onSend={onSend}
        onTerminal={onTerminal}
        onPass={onPass}
      />
    );
  }
  if (pane.kind === "node") {
    const node = state.canvas.nodes.find((item) => item.id === pane.nodeId);
    if (!node) return <p className="p-3 text-sm text-muted-foreground">That card is no longer on the canvas.</p>;
    return (
      <NodeBody
        node={node}
        state={state}
        previewNonce={previewNonce}
        busy={busyChatId === node.chatId}
        onSend={onSend}
        onTerminal={onTerminal}
        onPass={onPass}
      />
    );
  }
  const project = state.projects.find((item) => item.id === pane.projectId);
  const files = state.projectFiles.filter((file) => file.projectId === pane.projectId);
  const preview = files.find((file) => file.name === "site/index.html");
  if (!project) return <p className="p-3 text-sm text-muted-foreground">This project is not in the vault.</p>;
  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b p-3">
        <p className="text-[13px] leading-5 text-muted-foreground">{project.summary}</p>
        <ul className="space-y-1 font-mono text-[12px]">
          {files.map((file) => (
            <li key={file.path} className="truncate">
              {file.name}
            </li>
          ))}
          {files.length === 0 && <li className="text-muted-foreground">No files yet.</li>}
        </ul>
      </div>
      {preview && (
        <iframe
          title={`${project.name} preview`}
          src={`/api/preview?project=${project.id}&file=site/index.html&v=${previewNonce}`}
          sandbox="allow-scripts"
          className="min-h-0 w-full flex-1 bg-white"
        />
      )}
    </div>
  );
}

function chatNode(state: HostState, chatId: string): CanvasNode {
  const found = state.canvas.nodes.find((node) => node.kind === "chat" && node.chatId === chatId);
  if (found) return found;
  const chat = state.chats.find((item) => item.id === chatId);
  return {
    id: `loose-${chatId}`,
    kind: "chat",
    title: chat?.title || "Agent",
    x: 0,
    y: 0,
    w: 380,
    h: 420,
    z: 0,
    chatId,
    projectId: chat?.projectId || undefined,
  };
}

function noteNode(state: HostState, notePath: string): CanvasNode {
  const found = state.canvas.nodes.find((node) => node.kind === "note" && node.notePath === notePath);
  if (found) return found;
  const note = state.notes.find((item) => item.path === notePath);
  return {
    id: `loose-${notePath}`,
    kind: "note",
    title: note?.title || "Note",
    x: 0,
    y: 0,
    w: 340,
    h: 240,
    z: 0,
    notePath,
  };
}

function chatHint(id: string): string {
  if (id === "pricing") return "Sample column for Claude.";
  if (id === "changelog") return "Sample column for ChatGPT.";
  if (id === "desk") return "Sample column for Gemini.";
  return "";
}

function paneTitle(state: HostState, pane: Pane): string {
  if (pane.kind === "chat") return state.chats.find((chat) => chat.id === pane.chatId)?.title || "Conversation";
  if (pane.kind === "project") return state.projects.find((project) => project.id === pane.projectId)?.name || "Project";
  if (pane.kind === "node") return state.canvas.nodes.find((node) => node.id === pane.nodeId)?.title || "Card";
  return state.notes.find((note) => note.path === pane.notePath)?.title || "Note";
}

function paneExists(state: HostState, pane: Pane): boolean {
  if (pane.kind === "chat") return state.chats.some((chat) => chat.id === pane.chatId);
  if (pane.kind === "project") return state.projects.some((project) => project.id === pane.projectId);
  if (pane.kind === "node") return state.canvas.nodes.some((node) => node.id === pane.nodeId);
  return state.notes.some((note) => note.path === pane.notePath);
}

function readPanes(): Pane[] | null {
  try {
    const raw = window.localStorage.getItem(OPEN_KEY);
    if (raw == null) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(isPane);
  } catch {
    return null;
  }
}

function isPane(value: unknown): value is Pane {
  if (!value || typeof value !== "object") return false;
  const pane = value as Pane;
  if (typeof pane.id !== "string") return false;
  if (pane.kind === "chat") return typeof pane.chatId === "string";
  if (pane.kind === "project") return typeof pane.projectId === "string";
  if (pane.kind === "note") return typeof pane.notePath === "string";
  if (pane.kind === "node") return typeof pane.nodeId === "string";
  return false;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers || {}),
    },
  });
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(body.error || "Request failed.");
  return body;
}
