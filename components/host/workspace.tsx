"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Minus, PanelLeft, Plus, RefreshCw, Settings } from "lucide-react";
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
import { CanvasView } from "@/components/host/canvas-view";
import { NodeBody } from "@/components/host/nodes";
import { SettingsDialog, UpdateDialog } from "@/components/host/settings-dialog";
import type { CanvasDoc, HostState, UpdateStatus } from "@/lib/types";

export function Workspace() {
  const [state, setState] = useState<HostState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyChatId, setBusyChatId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [previewNonce, setPreviewNonce] = useState(0);
  const [navOpen, setNavOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [installHint, setInstallHint] = useState(false);
  const saveTimer = useRef<number | null>(null);

  const load = useCallback(async (canvasId?: string) => {
    const query = canvasId ? `?canvas=${encodeURIComponent(canvasId)}` : "";
    const next = await request<HostState>(`/api/state${query}`);
    setState(next);
    setError(null);
    return next;
  }, []);

  useEffect(() => {
    load()
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Host could not open the vault."))
      .finally(() => setLoading(false));
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    const dismissed = window.localStorage.getItem("host-install-hint");
    const installed = window.matchMedia("(display-mode: standalone)").matches;
    const narrow = window.matchMedia("(max-width: 800px)").matches;
    if (!dismissed && !installed && narrow) setInstallHint(true);
  }, [load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (event.key === "?" && !typing) setHelpOpen(true);
      if (event.key === "Escape") {
        setFocusedId(null);
        setSelectedId(null);
      }
      if ((event.key === "Delete" || event.key === "Backspace") && !typing && selectedId && state) {
        event.preventDefault();
        void removeNode(selectedId);
      }
      if ((event.key === "f" || event.key === "F") && !typing && selectedId) setFocusedId(selectedId);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const changeCanvas = useCallback((canvas: CanvasDoc) => {
    setState((current) => (current ? { ...current, canvas } : current));
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void fetch("/api/canvas", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: canvas.id,
          pan: canvas.pan,
          zoom: canvas.zoom,
          nodes: canvas.nodes.map((node) => ({
            id: node.id,
            x: node.x,
            y: node.y,
            w: node.w,
            h: node.h,
            z: node.z,
          })),
        }),
      });
    }, 180);
  }, []);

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
          await send(target.chatId, `From ${from?.title}:\n\n${last.text}`, [...seen, chatId]);
        }
      }
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "The agent stopped before editing anything.");
    } finally {
      setBusyChatId(null);
    }
  }

  async function removeNode(nodeId: string) {
    if (!state) return;
    const next = await request<{ canvas: CanvasDoc }>("/api/nodes", {
      method: "DELETE",
      body: JSON.stringify({ canvasId: state.canvas.id, nodeId }),
    });
    setState({ ...state, canvas: next.canvas });
    setSelectedId(null);
    setFocusedId(null);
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
      await load(state.canvas.id);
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
    await load(state.canvas.id);
    setBanner("When the first agent finishes, its answer opens the next one.");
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
          <Button onClick={() => window.location.reload()}>Reload Host</Button>
        </div>
      </main>
    );
  }

  const focused = state.canvas.nodes.find((node) => node.id === focusedId) || null;
  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="px-4 py-4">
        <p className="font-heading text-2xl tracking-tight">Host</p>
        <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
          Free. You run it, and a friend can run their own copy. Files stay in a folder on that machine.
        </p>
      </div>
      <Separator />
      <ScrollArea className="min-h-0 flex-1">
        <nav className="space-y-4 px-3 py-3">
          <section>
            <h2 className="px-1 text-[11px] tracking-wide text-muted-foreground uppercase">Canvases</h2>
            <ul className="mt-1">
              {state.canvases.map((canvas) => (
                <li key={canvas.id}>
                  <button
                    type="button"
                    className={`w-full rounded-md px-2 py-1.5 text-left text-sm ${
                      canvas.id === state.canvas.id ? "bg-primary/10 text-primary" : "hover:bg-muted"
                    }`}
                    onClick={() => {
                      void load(canvas.id);
                      setNavOpen(false);
                      setFocusedId(null);
                    }}
                  >
                    {canvas.name}
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h2 className="px-1 text-[11px] tracking-wide text-muted-foreground uppercase">Projects</h2>
            <ul className="mt-1 space-y-2 px-2">
              {state.projects.map((project) => (
                <li key={project.id}>
                  <p className="text-sm">{project.name}</p>
                  <p className="text-[12px] leading-4 text-muted-foreground">{project.summary}</p>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h2 className="px-1 text-[11px] tracking-wide text-muted-foreground uppercase">Notes</h2>
            <ul className="mt-1">
              {state.notes.map((note) => (
                <li key={note.path} className="px-2 py-1 text-sm">
                  {note.title}
                </li>
              ))}
              {state.notes.length === 0 && <li className="px-2 text-sm text-muted-foreground">No notes yet.</li>}
            </ul>
          </section>
        </nav>
      </ScrollArea>
      <Separator />
      <p className="px-4 py-3 text-[12px] text-muted-foreground">Free · Host {state.version}</p>
    </div>
  );

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <Button variant="ghost" size="icon" className="md:hidden" aria-label="Open the vault" onClick={() => setNavOpen(true)}>
          <PanelLeft />
        </Button>
        <div className="min-w-0">
          <h1 className="font-heading text-xl leading-none">{state.canvas.name}</h1>
          <p className="hidden max-w-xl truncate text-[12px] text-muted-foreground sm:block">
            Free, on this machine. Pricing edits the sample page, then the arrow carries the answer to Changelog.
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
            <DropdownMenuItem onSelect={() => void addNode("chat", "Agent")}>Agent</DropdownMenuItem>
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
        <Button variant="outline" size="icon" aria-label="Zoom out" onClick={() => changeCanvas({ ...state.canvas, zoom: clamp(state.canvas.zoom - 0.1, 0.4, 1.6) })}>
          <Minus />
        </Button>
        <span className="hidden w-10 text-center text-[12px] tabular-nums sm:inline">{Math.round(state.canvas.zoom * 100)}%</span>
        <Button variant="outline" size="icon" aria-label="Zoom in" onClick={() => changeCanvas({ ...state.canvas, zoom: clamp(state.canvas.zoom + 0.1, 0.4, 1.6) })}>
          <Plus />
        </Button>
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
          <p>Install Host from the browser menu to open it full screen on this phone or computer. It checks for updates when you come back.</p>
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
        <aside className="hidden w-72 shrink-0 border-r md:block">{sidebar}</aside>
        <CanvasView
          state={state}
          previewNonce={previewNonce}
          busyChatId={busyChatId}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onFocus={setFocusedId}
          onChange={changeCanvas}
          onSend={(chatId, prompt) => void send(chatId, prompt)}
          onTerminal={runTerminal}
          onPass={(from, to) => void passAlong(from, to)}
          onRemove={(id) => void removeNode(id)}
        />
      </div>
      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent side="left" className="w-80 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>Vault</SheetTitle>
          </SheetHeader>
          {sidebar}
        </SheetContent>
      </Sheet>
      {focused && (
        <div className="fixed inset-3 z-40 flex flex-col overflow-hidden rounded-xl bg-card shadow-2xl ring-1 ring-border">
          <header className="flex items-center justify-between border-b px-3 py-2">
            <div>
              <p className="font-heading text-lg">{focused.title}</p>
              <p className="text-[11px] tracking-wide text-muted-foreground uppercase">{focused.kind}</p>
            </div>
            <Button variant="outline" onClick={() => setFocusedId(null)}>
              Back to canvas
            </Button>
          </header>
          <div className="min-h-0 flex-1">
            <NodeBody
              node={focused}
              state={state}
              previewNonce={previewNonce}
              busy={busyChatId === focused.chatId}
              onSend={(chatId, prompt) => void send(chatId, prompt)}
              onTerminal={runTerminal}
              onPass={(from, to) => void passAlong(from, to)}
            />
          </div>
        </div>
      )}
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
            setFocusedId(null);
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
            <DialogDescription>Drag the paper to pan. Pinch or hold Ctrl and scroll to zoom.</DialogDescription>
          </DialogHeader>
          <ul className="space-y-1 text-sm">
            <li>F focuses the selected card.</li>
            <li>Esc leaves focus.</li>
            <li>Delete takes the selected card off the canvas. The file stays in the vault.</li>
            <li>? opens this list.</li>
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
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

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
