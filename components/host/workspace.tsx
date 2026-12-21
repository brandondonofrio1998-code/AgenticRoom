"use client";

import { sitePath } from "@/lib/site-path";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FolderPlus,
  LayoutGrid,
  MessageSquarePlus,
  PanelLeft,
  PanelLeftClose,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ShowInFolderButton } from "@/components/host/reveal";
import { decideApprovals } from "@/lib/rooms";
import { addDroppedFolders, dragHasFiles, ProjectFiles, REFRESH_EVENT } from "@/components/host/project-files";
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
  DropdownMenuSeparator,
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
import { AccountsSection, StatusDot } from "@/components/host/accounts";
import { ConnectorsDialog, useConnectors } from "@/components/host/connectors";
import { CommandPalette, type PaletteItem } from "@/components/host/palette";
import { AddProjectDialog } from "@/components/host/add-project";
import { RoomBody } from "@/components/host/room";
import { ConfirmDelete, Desk, WindowTitle, type DeskWindow, type WindowLayout } from "@/components/host/desk";
import { NodeBody, type AccountHooks } from "@/components/host/nodes";
import { ModeToggle, useAppearance } from "@/components/host/appearance";
import { SettingsDialog, UpdateDialog } from "@/components/host/settings-dialog";
import type { AccountPublic, CanvasNode, ChatDoc, HostState, ImageRef, RoomDoc, UpdateStatus } from "@/lib/types";
import { TILE_KINDS, tileRects, type Bounds, type TileKind } from "@/lib/windows";

type Pane =
  | { id: string; kind: "chat"; chatId: string }
  | { id: string; kind: "room"; roomId: string }
  | { id: string; kind: "project"; projectId: string }
  | { id: string; kind: "note"; notePath: string }
  | { id: string; kind: "node"; nodeId: string };

const OPEN_KEY = "host-open-panes";
const RAIL_KEY = "host-rail-open";
const LAYOUT_KEY = "host-window-layout";
const PROJECT_KEY = "host-active-project";

/** Replaces the items that came back by id and adds the new ones, keeping the order of the rest. */
function mergeById<T extends { id: string }>(current: T[], fresh: T[]): T[] {
  const incoming = new Map(fresh.map((item) => [item.id, item]));
  const merged = current.map((item) => incoming.get(item.id) ?? item);
  for (const item of fresh) if (!current.some((existing) => existing.id === item.id)) merged.push(item);
  return merged;
}

export function Workspace() {
  const [state, setState] = useState<HostState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyChats, setBusyChats] = useState<string[]>([]);
  const [previewNonce, setPreviewNonce] = useState(0);
  const [navOpen, setNavOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(true);
  const [narrow, setNarrow] = useState(false);
  const [panes, setPanes] = useState<Pane[]>([]);
  const [panesReady, setPanesReady] = useState(false);
  const [speaking, setSpeaking] = useState<Record<string, { chatId: string | null }>>({});
  const roomStop = useRef<Record<string, boolean>>({});
  const roomRunning = useRef<Record<string, boolean>>({});
  const [layout, setLayout] = useState<Record<string, WindowLayout>>({});
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [arranging, setArranging] = useState(false);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const connectors = useConnectors();
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<AccountPublic[]>([]);
  const [accountsReady, setAccountsReady] = useState(false);
  const [installHint, setInstallHint] = useState(false);
  const bounds = useRef<Bounds | null>(null);

  const loadAccounts = useCallback(async (refresh = false) => {
    const payload = await request<{ accounts: AccountPublic[] }>(`/api/accounts${refresh ? "?refresh=1" : ""}`);
    setAccounts(payload.accounts);
    setAccountsReady(true);
  }, []);

  const load = useCallback(async (canvasId?: string, poll = false) => {
    const params = new URLSearchParams();
    if (canvasId) params.set("canvas", canvasId);
    if (poll) params.set("poll", "1");
    const query = params.size ? `?${params}` : "";
    const next = await request<HostState>(`/api/state${query}`);
    setState(next);
    setError(null);
    return next;
  }, []);

  useEffect(() => {
    load()
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "AgenticRoom could not open the vault."))
      .finally(() => setLoading(false));
    loadAccounts().catch(() => setAccountsReady(true));
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    const dismissed = readStore("host-install-hint");
    const installed = window.matchMedia("(display-mode: standalone)").matches;
    const desktop = Boolean((window as { agenticroom?: unknown }).agenticroom);
    const small = window.matchMedia("(max-width: 800px)").matches;
    if (!dismissed && !installed && !desktop && small) setInstallHint(true);
    if (readStore(RAIL_KEY) === "0") setRailOpen(false);
    setLayout(readLayout());
    setActiveProjectId(readStore(PROJECT_KEY));
  }, [load, loadAccounts]);

  useEffect(() => {
    if (!accounts.some((account) => account.waiting)) return;
    const timer = window.setInterval(() => {
      loadAccounts().catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [accounts, loadAccounts]);

  // While Claude Code or Codex is working in a window, its steps arrive in the vault as it goes.
  const anyWorking = Boolean(state?.chats.some((chat) => chat.status === "working")) || busyChats.length > 0;
  useEffect(() => {
    if (!anyWorking) return;
    const canvasId = state?.canvas.id;
    // Most ticks ask only for the windows and conversations that changed; every few seconds the whole
    // state is refreshed too (new files, new cards). A slow reply must not be followed by more requests.
    let inFlight = false;
    let since: number | undefined;
    let ticks = 0;
    const tick = async () => {
      if (ticks++ % 6 === 0) {
        await load(canvasId, true);
        since = undefined;
      }
      const url = since === undefined ? "/api/live" : `/api/live?since=${since}`;
      const live = await request<{ now: number; chats: ChatDoc[]; rooms: RoomDoc[] }>(url);
      since = live.now;
      if (live.chats.length || live.rooms.length) {
        setState((current) => (current ? { ...current, chats: mergeById(current.chats, live.chats), rooms: mergeById(current.rooms, live.rooms) } : current));
      }
    };
    const timer = window.setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      tick()
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    }, 900);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyWorking, load]);

  // Project panels ask for a reload after they make or add a file.
  const canvasIdRef = useRef<string | undefined>(undefined);
  canvasIdRef.current = state?.canvas.id;
  useEffect(() => {
    const onRefresh = () => void load(canvasIdRef.current).catch(() => undefined);
    // A file dropped anywhere else must not make the window navigate to it; a dropped folder becomes a project.
    const onDragOver = (event: DragEvent) => {
      if (dragHasFiles(event)) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      if (event.defaultPrevented || !dragHasFiles(event)) return;
      event.preventDefault();
      const items = Array.from(event.dataTransfer?.items || []);
      const folders = Array.from(event.dataTransfer?.files || []).filter((_, index) => items[index]?.webkitGetAsEntry?.()?.isDirectory);
      if (folders.length === 0) {
        setBanner("Open a project, then drop files onto its file list to add them.");
        return;
      }
      addDroppedFolders(folders).then(setBanner, (err: unknown) => setBanner(err instanceof Error ? err.message : "Could not add that folder."));
    };
    window.addEventListener(REFRESH_EVENT, onRefresh);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener(REFRESH_EVENT, onRefresh);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [load]);

  useAppearance(state?.settings.theme || "phosphor", state?.settings.colorMode || "system");

  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const apply = () => setNarrow(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (!state || panesReady) return;
    setPanes(readPanes() || []);
    setPanesReady(true);
  }, [state, panesReady]);

  useEffect(() => {
    if (!panesReady) return;
    writeStore(OPEN_KEY, JSON.stringify(panes));
  }, [panes, panesReady]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (event.key === "?" && !typing) setHelpOpen(true);
      if (event.key === "Escape") setHelpOpen(false);
      if ((event.key === "[" || event.key === "\\") && !typing) {
        setRailOpen((open) => {
          const next = !open;
          writeStore(RAIL_KEY, next ? "1" : "0");
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const saveLayout = useCallback((next: Record<string, WindowLayout>) => {
    setLayout(next);
    writeStore(LAYOUT_KEY, JSON.stringify(next));
  }, []);

  const focus = useCallback((id: string) => {
    setFocusedId(id);
    setLayout((current) => {
      const saved = current[id];
      if (!saved) return current;
      const top = Object.values(current).reduce((max, item) => Math.max(max, item.z), 0);
      if (saved.z === top && Object.values(current).filter((item) => item.z === top).length === 1) return current;
      const next = { ...current, [id]: { ...saved, z: top + 1 } };
      writeStore(LAYOUT_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const visible = useMemo(() => (state ? panes.filter((pane) => paneExists(state, pane)) : []), [state, panes]);

  function reveal(pane: Pane) {
    setPanes((current) => (current.some((item) => item.id === pane.id) ? current : [...current, pane]));
    focus(pane.id);
    window.setTimeout(() => focus(pane.id), 30);
  }

  function closePane(id: string) {
    setPanes((current) => current.filter((pane) => pane.id !== id));
    if (focusedId === id) setFocusedId(null);
  }

  function tile(kind: TileKind = "grid") {
    const area = bounds.current;
    if (!area || visible.length === 0) return;
    // The focused window leads, so it becomes the big one in the "big window" layouts.
    const ordered = [...visible].sort((p, q) => Number(q.id === focusedId) - Number(p.id === focusedId));
    const keepOrder = kind === "main-left" || kind === "main-top" ? ordered : visible;
    const rects = tileRects(keepOrder.length, area, kind);
    const next = { ...layout };
    keepOrder.forEach((pane, index) => {
      next[pane.id] = { ...rects[index], z: layout[pane.id]?.z || index + 1, restore: undefined };
    });
    saveLayout(next);
    setArranging(true);
    window.setTimeout(() => setArranging(false), 900);
  }

  function toggleRail(next?: boolean) {
    setRailOpen((open) => {
      const value = next ?? !open;
      writeStore(RAIL_KEY, value ? "1" : "0");
      return value;
    });
  }

  function chooseProject(id: string | null) {
    setActiveProjectId(id);
    if (id) writeStore(PROJECT_KEY, id);
  }

  async function send(chatId: string, prompt: string, images: ImageRef[] = []) {
    if (!state) return;
    setBusyChats((list) => [...list, chatId]);
    setBanner(null);
    try {
      const next = await request<HostState>("/api/agent", {
        method: "POST",
        body: JSON.stringify({ chatId, canvasId: state.canvas.id, prompt, images: images.map((image) => image.id) }),
      });
      setState(next);
      setPreviewNonce((value) => value + 1);
    } catch (err) {
      if (err instanceof RequestError && err.code === "not_signed_in") {
        await loadAccounts(true).catch(() => undefined);
      }
      setBanner(err instanceof Error ? err.message : "The agent stopped before editing anything.");
    } finally {
      setBusyChats((list) => list.filter((id) => id !== chatId));
    }
  }

  async function deletePane(id: string) {
    if (!state) return;
    const pane = panes.find((item) => item.id === id);
    if (!pane) return;
    if (pane.kind === "chat") return deleteChat(pane.chatId);
    if (pane.kind === "room") return deleteRoom(pane.roomId);
    if (pane.kind !== "node") return;
    try {
      await request("/api/nodes", { method: "DELETE", body: JSON.stringify({ canvasId: state.canvas.id, nodeId: pane.nodeId }) });
      closePane(id);
      await load(state.canvas.id);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not delete that window.");
    }
  }

  async function deleteRoom(roomId: string) {
    if (!state) return;
    try {
      const next = await request<HostState>("/api/rooms", {
        method: "DELETE",
        body: JSON.stringify({ roomId, canvasId: state.canvas.id }),
      });
      closePane(`room:${roomId}`);
      setState(next);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not delete that conversation.");
    }
  }

  async function roomCall(body: Record<string, unknown>): Promise<HostState & { createdRoom?: string }> {
    if (!state) throw new Error("The vault is not open.");
    const next = await request<HostState & { createdRoom?: string }>("/api/rooms", {
      method: "POST",
      body: JSON.stringify({ ...body, canvasId: state.canvas.id }),
    });
    setState(next);
    return next;
  }

  async function addRoom() {
    try {
      const members = state?.chats.filter((chat) => chat.agent).map((chat) => chat.id) || [];
      const next = await roomCall({ action: "create", projectId: activeProjectId, members });
      if (next.createdRoom) reveal({ id: `room:${next.createdRoom}`, kind: "room", roomId: next.createdRoom });
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not start a conversation.");
    }
  }

  async function setRoomMembers(roomId: string, members: string[]) {
    try {
      await roomCall({ action: "members", roomId, members });
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not change who is in the conversation.");
    }
  }

  async function setRoomProject(roomId: string, projectId: string | null) {
    try {
      await roomCall({ action: "project", roomId, projectId });
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not change the conversation's project.");
    }
  }

  /** Each member answers in turn. Stop ends the round after the agent that is speaking. */
  async function runRound(roomId: string, only?: string[], again = false) {
    const room = state?.rooms.find((item) => item.id === roomId);
    if (!room) return;
    roomStop.current[roomId] = false;
    setBanner(null);
    try {
      for (const chatId of room.members) {
        if (roomStop.current[roomId]) break;
        if (only && !only.includes(chatId)) continue;
        setSpeaking((current) => ({ ...current, [roomId]: { chatId } }));
        try {
          // An agent the person is talking to in its own window finishes that first; then it joins in.
          for (let wait = 0; ; wait += 1) {
            if (roomStop.current[roomId]) break;
            try {
              roomRunning.current[roomId] = true;
              await roomCall({ action: "turn", roomId, chatId, ...(again ? { again: true } : {}) });
              break;
            } catch (err) {
              const busy = err instanceof RequestError && err.code === "busy";
              if (busy && roomStop.current[roomId]) break;
              if (!busy || wait >= 90) throw err;
              await new Promise((resolve) => window.setTimeout(resolve, 2000));
            } finally {
              roomRunning.current[roomId] = false;
            }
          }
          setPreviewNonce((value) => value + 1);
        } catch (err) {
          if (err instanceof RequestError && err.code === "not_signed_in") await loadAccounts(true).catch(() => undefined);
          const who = state?.chats.find((chat) => chat.id === chatId)?.title || "An agent";
          setBanner(`${who} could not answer: ${err instanceof Error ? err.message : "something went wrong."}`);
        }
      }
    } finally {
      setSpeaking((current) => {
        const next = { ...current };
        delete next[roomId];
        return next;
      });
      await load(state?.canvas.id).catch(() => undefined);
    }
  }

  async function sayInRoom(roomId: string, text: string, images: ImageRef[] = []) {
    try {
      await roomCall({ action: "say", roomId, text, images: images.map((image) => image.id) });
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not post that message.");
      return;
    }
    // "@Codex ..." speaks to that agent alone; with no @name, everyone in the room answers.
    const lower = text.toLowerCase();
    const named = (state?.rooms.find((item) => item.id === roomId)?.members || []).filter((id) => {
      const title = state?.chats.find((chat) => chat.id === id)?.title.toLowerCase();
      return Boolean(title && lower.includes(`@${title}`));
    });
    await runRound(roomId, named.length ? named : undefined);
  }

  /** Approving lets the agent carry on, so it runs as a turn; denying only records the answer. */
  async function decideApproval(roomId: string, messageId: string, approve: boolean, itemId?: string) {
    const message = state?.rooms.find((item) => item.id === roomId)?.messages.find((item) => item.id === messageId);
    const chatId = message?.chatId ?? null;
    // The agent only carries on once every request has an answer and at least one was approved.
    let carries = approve;
    try {
      carries = Boolean(message?.approvals && decideApprovals(message.approvals, approve, itemId).run);
    } catch {
      carries = false;
    }
    roomStop.current[roomId] = false;
    setBanner(null);
    if (carries) setSpeaking((current) => ({ ...current, [roomId]: { chatId } }));
    try {
      roomRunning.current[roomId] = carries;
      await roomCall({ action: "approve", roomId, messageId, decision: approve ? "approve" : "deny", ...(itemId ? { itemId } : {}) });
      setPreviewNonce((value) => value + 1);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not answer that request.");
    } finally {
      roomRunning.current[roomId] = false;
      setSpeaking((current) => {
        const next = { ...current };
        delete next[roomId];
        return next;
      });
      await load(state?.canvas.id).catch(() => undefined);
    }
  }

  async function stopRoom(roomId: string) {
    roomStop.current[roomId] = true;
    // While the room is only waiting for the agent's own chat to finish, there is no room run to stop;
    // stopping then would end the person's direct conversation with that agent.
    const chatId = speaking[roomId]?.chatId;
    if (chatId && roomRunning.current[roomId]) await stopChat(chatId);
  }

  async function deleteChat(chatId: string) {
    if (!state) return;
    try {
      const next = await request<HostState>("/api/chats", {
        method: "DELETE",
        body: JSON.stringify({ chatId, canvasId: state.canvas.id }),
      });
      closePane(`chat:${chatId}`);
      setState(next);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not delete that conversation.");
    }
  }

  async function renamePane(id: string, title: string) {
    if (!state) return;
    const pane = panes.find((item) => item.id === id);
    if (!pane) return;
    try {
      if (pane.kind === "chat") {
        const next = await request<HostState>("/api/chats", {
          method: "POST",
          body: JSON.stringify({ chatId: pane.chatId, canvasId: state.canvas.id, title }),
        });
        setState(next);
      } else if (pane.kind === "room") {
        await roomCall({ action: "rename", roomId: pane.roomId, title });
      } else if (pane.kind === "node") {
        await request("/api/nodes", {
          method: "PATCH",
          body: JSON.stringify({ canvasId: state.canvas.id, nodeId: pane.nodeId, title }),
        });
        await load(state.canvas.id);
      }
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not rename that window.");
    }
  }

  async function addNode(kind: string, title?: string) {
    if (!state) return;
    const projectId = state.projects.some((project) => project.id === activeProjectId)
      ? activeProjectId
      : state.projects[0]?.id;
    try {
      await request("/api/nodes", {
        method: "POST",
        body: JSON.stringify({ canvasId: state.canvas.id, kind, title, projectId }),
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

  async function addProject(input: { path?: string; name?: string }) {
    if (!state) return;
    const result = await request<{ project: { id: string }; state: HostState }>("/api/projects", {
      method: "POST",
      body: JSON.stringify({ ...input, canvasId: state.canvas.id }),
    });
    setState(result.state);
    chooseProject(result.project.id);
    reveal({ id: `project:${result.project.id}`, kind: "project", projectId: result.project.id });
  }

  async function removeProject(projectId: string) {
    if (!state) return;
    try {
      const next = await request<HostState>("/api/projects", {
        method: "DELETE",
        body: JSON.stringify({ projectId, canvasId: state.canvas.id }),
      });
      setState(next);
      closePane(`project:${projectId}`);
      if (activeProjectId === projectId) chooseProject(null);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not remove that project.");
    }
  }

  async function setChatAccount(chatId: string, agent: string) {
    if (!state) return;
    try {
      const next = await request<HostState>("/api/chats", {
        method: "POST",
        body: JSON.stringify({ chatId, canvasId: state.canvas.id, agent }),
      });
      setState(next);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not change that account.");
    }
  }

  async function stopChat(chatId: string) {
    try {
      await request("/api/agent", { method: "DELETE", body: JSON.stringify({ chatId }) });
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Could not stop that run.");
    }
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

  const accountHooks: AccountHooks | undefined = accountsReady
    ? { accounts, onAccounts: setAccounts, onUseLocal: (chatId) => void setChatAccount(chatId, ""), onStop: (chatId) => void stopChat(chatId) }
    : undefined;
  const activeProject = state.projects.find((project) => project.id === activeProjectId) || state.projects[0] || null;

  const windows: DeskWindow[] = visible.map((pane) => ({
    id: pane.id,
    title: paneTitle(state, pane),
    renamable: pane.kind === "chat" || pane.kind === "node" || pane.kind === "room",
    deletable: pane.kind === "chat" || pane.kind === "node" || pane.kind === "room",
    subtitle:
      pane.kind === "chat" ? (
        <AccountPicker
          state={state}
          chatId={pane.chatId}
          accounts={accounts}
          ready={accountsReady}
          onChange={(agent) => void setChatAccount(pane.chatId, agent)}
          onOpenRoom={(roomId) => reveal({ id: `room:${roomId}`, kind: "room", roomId })}
          onJoinRoom={(roomId) => {
            const room = state.rooms.find((item) => item.id === roomId);
            if (room) void setRoomMembers(roomId, [...room.members, pane.chatId]);
          }}
        />
      ) : (
        <p className="text-[10px] tracking-widest text-muted-foreground uppercase">{paneKind(state, pane)}</p>
      ),
    body: (
      <PaneBody
        pane={pane}
        state={state}
        previewNonce={previewNonce}
        busyChats={busyChats}
        onSend={(chatId, prompt, images) => void send(chatId, prompt, images)}
        onTerminal={runTerminal}
        accountHooks={accountHooks}
        roomHooks={{
          accounts,
          speaking,
          onSay: (roomId, text, images) => void sayInRoom(roomId, text, images),
          onRound: (roomId) => void runRound(roomId, undefined, true),
          onMembers: (roomId, members) => void setRoomMembers(roomId, members),
          onProject: (roomId, projectId) => void setRoomProject(roomId, projectId),
          onStop: (roomId) => void stopRoom(roomId),
          onApprove: (roomId, messageId, approve, itemId) => void decideApproval(roomId, messageId, approve, itemId),
          onOpenAgent: (chatId) => reveal({ id: `chat:${chatId}`, kind: "chat", chatId }),
        }}
      />
    ),
  }));

  const mobileId = visible.some((pane) => pane.id === focusedId) ? focusedId : visible[visible.length - 1]?.id || null;
  const paletteItems: PaletteItem[] = [
    { id: "new-chat", group: "Create", label: "New agent", run: () => void addNode("chat") },
    { id: "new-room", group: "Create", label: "New conversation (agents meet)", run: () => void addRoom() },
    { id: "add-project", group: "Create", label: "Add a project…", run: () => setAddProjectOpen(true) },
    ...(state.settings.plugins.notes ? [{ id: "new-note", group: "Create", label: "New note", run: () => void addNode("note", "Note") }] : []),
    { id: "connectors", group: "Go to", label: "Connectors", run: () => setConnectorsOpen(true) },
    { id: "settings", group: "Go to", label: "Settings", run: () => setSettingsOpen(true) },
    { id: "updates", group: "Go to", label: "Check for updates", run: () => setUpdatesOpen(true) },
    { id: "tile", group: "Windows", label: "Tile windows", run: () => tile() },
    { id: "rail", group: "Windows", label: "Show or hide the list", hint: "[", run: () => toggleRail() },
    { id: "help", group: "Help", label: "Shortcuts", hint: "?", run: () => setHelpOpen(true) },
    ...state.rooms.map((room) => ({ id: `room:${room.id}`, group: "Conversation", label: room.title, run: () => reveal({ id: `room:${room.id}`, kind: "room" as const, roomId: room.id }) })),
    ...state.chats.map((chat) => ({ id: `chat:${chat.id}`, group: "Agent", label: chat.title, run: () => reveal({ id: `chat:${chat.id}`, kind: "chat" as const, chatId: chat.id }) })),
    ...state.projects.map((project) => ({ id: `project:${project.id}`, group: "Project", label: project.name, run: () => reveal({ id: `project:${project.id}`, kind: "project" as const, projectId: project.id }) })),
    ...state.notes.map((note) => ({ id: `note:${note.path}`, group: "Note", label: note.title, run: () => reveal({ id: `note:${note.path}`, kind: "note" as const, notePath: note.path }) })),
  ];
  const mobileWindow = windows.find((win) => win.id === mobileId) || null;

  const sidebar = (
    <div className="flex h-full flex-col bg-background">
      <div className="flex items-start justify-between gap-2 px-4 py-4">
        <div>
          <p className="font-heading text-2xl tracking-tight text-primary">AgenticRoom</p>
          <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
            Free. Files stay on this machine. Open as many windows as you want.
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
          <section>
            <div className="flex items-center justify-between px-1">
              <h2 className="text-[11px] tracking-widest text-primary/80 uppercase">Projects</h2>
              <Button variant="ghost" size="icon-xs" aria-label="Add a project" onClick={() => {
                setNavOpen(false);
                setAddProjectOpen(true);
              }}>
                <FolderPlus />
              </Button>
            </div>
            <ul className="mt-1">
              {state.projects.map((project) => {
                const open = visible.some((pane) => pane.kind === "project" && pane.projectId === project.id);
                const active = activeProject?.id === project.id;
                return (
                  <li key={project.id} className="group flex items-stretch">
                    <button
                      type="button"
                      className={`min-w-0 flex-1 border-l-2 px-2 py-1.5 text-left ${
                        open || active ? "border-primary bg-primary/10 text-primary" : "border-transparent hover:bg-muted"
                      }`}
                      onClick={() => {
                        chooseProject(project.id);
                        reveal({ id: `project:${project.id}`, kind: "project", projectId: project.id });
                        setNavOpen(false);
                      }}
                    >
                      <span className="block truncate text-sm">{project.name}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{project.path || "Inside the vault"}</span>
                    </button>
                    <ShowInFolderButton
                      projectId={project.id}
                      className="self-center opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
                    />
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="self-center opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
                      aria-label={`Remove ${project.name} from the list`}
                      title={project.path ? "Remove from the list. The folder stays on your computer." : "Remove this project and its vault folder."}
                      onClick={() => void removeProject(project.id)}
                    >
                      <X />
                    </Button>
                  </li>
                );
              })}
              {state.projects.length === 0 && (
                <li>
                  <button
                    type="button"
                    className="w-full px-2 py-1.5 text-left text-sm text-muted-foreground hover:text-primary"
                    onClick={() => {
                      setNavOpen(false);
                      setAddProjectOpen(true);
                    }}
                  >
                    + Add a project folder
                  </button>
                </li>
              )}
            </ul>
          </section>
          <section>
            <div className="flex items-center justify-between px-1">
              <h2 className="text-[11px] tracking-widest text-primary/80 uppercase">Agents</h2>
              <Button variant="ghost" size="icon-xs" aria-label="New agent" onClick={() => {
                setNavOpen(false);
                void addNode("chat");
              }}>
                <MessageSquarePlus />
              </Button>
            </div>
            <ul className="mt-1">
              {state.chats.map((chat) => {
                const open = visible.some((pane) => pane.kind === "chat" && pane.chatId === chat.id);
                const account = chat.agent ? accounts.find((item) => item.id === chat.agent) : null;
                return (
                  <li key={chat.id} className="group flex items-center">
                    <button
                      type="button"
                      className={`min-w-0 flex-1 border-l-2 px-2 py-1.5 text-left ${
                        open ? "border-primary bg-primary/10 text-primary" : "border-transparent hover:bg-muted"
                      }`}
                      onClick={() => {
                        reveal({ id: `chat:${chat.id}`, kind: "chat", chatId: chat.id });
                        setNavOpen(false);
                      }}
                    >
                      <span className="block truncate text-sm">{chat.title}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {account
                          ? `${account.name}${account.signedIn ? "" : !account.available ? " · desktop app only" : account.installed === false ? " · not installed" : " · not signed in"}`
                          : "Local worker"}
                      </span>
                    </button>
                    <ConfirmDelete label={`Delete ${chat.title}`} onConfirm={() => void deleteChat(chat.id)} className="shrink-0" />
                  </li>
                );
              })}
              {state.chats.length === 0 && <li className="px-2 text-sm text-muted-foreground">No agents yet.</li>}
            </ul>
          </section>
          <section>
            <div className="flex items-center justify-between px-1">
              <h2 className="text-[11px] tracking-widest text-primary/80 uppercase">Conversations</h2>
              <Button variant="ghost" size="icon-xs" aria-label="New conversation" onClick={() => {
                setNavOpen(false);
                void addRoom();
              }}>
                <MessageSquarePlus />
              </Button>
            </div>
            <ul className="mt-1">
              {state.rooms.map((room) => {
                const open = visible.some((pane) => pane.kind === "room" && pane.roomId === room.id);
                return (
                  <li key={room.id} className="flex items-center">
                    <button
                      type="button"
                      className={`min-w-0 flex-1 border-l-2 px-2 py-1.5 text-left ${
                        open ? "border-primary bg-primary/10 text-primary" : "border-transparent hover:bg-muted"
                      }`}
                      onClick={() => {
                        reveal({ id: `room:${room.id}`, kind: "room", roomId: room.id });
                        setNavOpen(false);
                      }}
                    >
                      <span className="block truncate text-sm">{room.title}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {room.members.length === 0 ? "No agents yet" : `${room.members.length} agent${room.members.length === 1 ? "" : "s"}`}
                      </span>
                    </button>
                    <ConfirmDelete label={`Delete ${room.title}`} onConfirm={() => void deleteRoom(room.id)} className="shrink-0" />
                  </li>
                );
              })}
              {state.rooms.length === 0 && <li className="px-2 text-sm text-muted-foreground">Where agents meet and talk.</li>}
            </ul>
          </section>
          <AccountsSection accounts={accounts} onChange={(next) => setAccounts(next)} />
          {state.notes.length > 0 && (
            <section>
              <h2 className="px-1 text-[11px] tracking-widest text-muted-foreground uppercase">Notes</h2>
              <ul className="mt-1">
                {state.notes.map((note) => (
                  <NoteRow
                    key={note.path}
                    note={note}
                    onOpen={() => {
                      reveal({ id: `note:${note.path}`, kind: "note", notePath: note.path });
                      setNavOpen(false);
                    }}
                    onChanged={() => void load(state.canvas.id).catch(() => undefined)}
                    onError={setBanner}
                  />
                ))}
              </ul>
            </section>
          )}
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

  const emptyStart = (
    <div className="grid h-full place-items-center px-6 py-10 text-center">
      <div className="w-full max-w-md space-y-5 border border-border bg-card/80 p-6 shadow-[0_12px_32px_rgb(0_0_0/0.35)]">
        <div className="space-y-2">
          <p className="font-heading text-3xl text-primary">
            {state.projects.length === 0 ? "Start with a project" : "Open a window"}
          </p>
          <p className="text-[13px] leading-5 text-muted-foreground">
            {state.projects.length === 0
              ? "Point AgenticRoom at a folder you code in, then open an agent. Agents can meet in a conversation."
              : `Agents work in ${activeProject?.name || "your project"}. Open one, or pick one from the list.`}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button size="lg" variant={state.projects.length === 0 ? "default" : "outline"} onClick={() => setAddProjectOpen(true)}>
            <FolderPlus /> Add a project
          </Button>
          <Button size="lg" variant={state.projects.length === 0 ? "outline" : "default"} onClick={() => void addNode("chat")}>
            <MessageSquarePlus /> New agent
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header data-role="topbar" className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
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
          <h1 className="font-heading text-xl leading-none text-primary">{activeProject?.name || state.canvas.name}</h1>
          <p className="hidden max-w-xl truncate text-[12px] text-muted-foreground sm:block">
            {narrow
              ? "One window at a time. Switch from the tabs or the list."
              : "Drag a title bar to move a window, drop it on another to swap, pull any edge to resize."}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {!narrow && visible.length > 1 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  aria-label="Tile windows"
                  title="Arrange every window"
                  className={arranging ? "tile-pop" : ""}
                >
                  <LayoutGrid /> <span className="hidden lg:inline">Tile</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                {TILE_KINDS.map((item) => (
                  <DropdownMenuItem key={item.kind} onSelect={() => tile(item.kind)} className="items-center gap-3">
                    <TileGlyph kind={item.kind} />
                    <span className="flex min-w-0 flex-col">
                      <span>{item.label}</span>
                      <span className="text-[11px] text-muted-foreground">{item.hint}</span>
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                <Plus /> Add
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void addNode("chat")}>Agent</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void addRoom()}>Conversation</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setAddProjectOpen(true)}>Project…</DropdownMenuItem>
              <DropdownMenuSeparator />
              {state.settings.plugins.notes && (
                <DropdownMenuItem onSelect={() => void addNode("note", "Note")}>Note</DropdownMenuItem>
              )}
              {state.settings.plugins.cards && (
                <DropdownMenuItem onSelect={() => void addNode("card", "Project pulse")}>Card</DropdownMenuItem>
              )}
              {state.settings.plugins.terminal && state.projects.length > 0 && (
                <DropdownMenuItem onSelect={() => void addNode("terminal")}>Terminal</DropdownMenuItem>
              )}
              {state.settings.plugins.web && state.projects.length > 0 && (
                <DropdownMenuItem onSelect={() => void addNode("web")}>Web page</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" onClick={() => setPaletteOpen(true)} aria-label="Open the command palette" title="Find a command or window">
            <Search /> <span className="hidden lg:inline text-muted-foreground">Ctrl K</span>
          </Button>
          <Button variant="outline" onClick={() => setConnectorsOpen(true)} aria-label="Connectors" title="Connect GitHub, Obsidian, and more">
            <Plug /> <span className="hidden lg:inline">Connectors</span>
            {connectors.on > 0 && <span className="min-w-4 bg-primary px-1 text-center text-[10px] leading-4 text-primary-foreground">{connectors.on}</span>}
          </Button>
          <Button variant="outline" onClick={() => setUpdatesOpen(true)}>
            <RefreshCw />
            {state.update.state === "available" ? "Update" : state.version}
          </Button>
          <ModeToggle
            mode={state.settings.colorMode}
            onChange={(colorMode) => {
              // Show it at once, then save; a failed save puts the old mode back.
              const before = state.settings.colorMode;
              setState({ ...state, settings: { ...state.settings, colorMode } });
              request<HostState>("/api/settings", { method: "POST", body: JSON.stringify({ colorMode, canvasId: state.canvas.id }) }).catch(() =>
                setState((current) => (current ? { ...current, settings: { ...current.settings, colorMode: before } } : current)),
              );
            }}
          />
          <Button variant="outline" size="icon" aria-label="Settings" onClick={() => setSettingsOpen(true)}>
            <Settings />
          </Button>
        </div>
      </header>
      {banner && (
        <div className="flex items-center gap-2 border-b bg-muted px-4 py-2 text-[13px]" role="status">
          <p className="min-w-0 flex-1">{banner}</p>
          <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={() => setBanner(null)}>
            <X />
          </Button>
        </div>
      )}
      {installHint && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-primary/10 px-4 py-2 text-[13px]">
          <p>Install AgenticRoom from the browser menu to open it full screen on this phone or computer.</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              writeStore("host-install-hint", "1");
              setInstallHint(false);
            }}
          >
            Dismiss
          </Button>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <aside data-role="sidebar" className={`${railOpen ? "hidden md:flex" : "hidden"} w-72 shrink-0 flex-col border-r`}>{sidebar}</aside>
        {narrow ? (
          <div className="stage-grid flex min-h-0 min-w-0 flex-1 flex-col">
            {visible.length > 0 && (
              <div role="tablist" aria-label="Open windows" className="flex shrink-0 gap-1 overflow-x-auto border-b bg-background px-2 py-1">
                {windows.map((win) => (
                  <button
                    key={win.id}
                    type="button"
                    role="tab"
                    aria-selected={win.id === mobileId}
                    className={`shrink-0 border px-2 py-1 text-[12px] ${
                      win.id === mobileId ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"
                    }`}
                    onClick={() => setFocusedId(win.id)}
                  >
                    {win.title}
                  </button>
                ))}
              </div>
            )}
            {mobileWindow ? (
              <section id={`pane-${mobileWindow.id}`} aria-label={mobileWindow.title} className="flex min-h-0 flex-1 flex-col bg-card">
                <header className="flex items-center gap-2 border-b bg-primary/10 px-3 py-1.5">
                  <WindowTitle win={mobileWindow} onRename={(id, title) => void renamePane(id, title)} onDelete={(id) => void deletePane(id)} />
                  <Button variant="ghost" size="icon-xs" aria-label={`Close ${mobileWindow.title}`} onClick={() => closePane(mobileWindow.id)}>
                    <X />
                  </Button>
                </header>
                <div className="min-h-0 flex-1">{mobileWindow.body}</div>
              </section>
            ) : (
              panesReady && emptyStart
            )}
          </div>
        ) : visible.length === 0 ? (
          <div className="stage-grid min-h-0 min-w-0 flex-1">{panesReady && emptyStart}</div>
        ) : (
          <Desk
            windows={windows}
            layout={layout}
            focusedId={focusedId}
            onLayout={saveLayout}
            onFocus={focus}
            onClose={closePane}
            onRename={(id, title) => void renamePane(id, title)}
            onDelete={(id) => void deletePane(id)}
            arranging={arranging}
            onBounds={(next) => {
              bounds.current = next;
            }}
          />
        )}
      </div>
      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent side="left" className="w-80 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>Vault</SheetTitle>
          </SheetHeader>
          {sidebar}
        </SheetContent>
      </Sheet>
      <ConnectorsDialog open={connectorsOpen} onOpenChange={setConnectorsOpen} data={connectors.data} onData={connectors.setData} />
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} items={paletteItems} />
      <AddProjectDialog open={addProjectOpen} onOpenChange={setAddProjectOpen} onAdd={addProject} />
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
            saveLayout({});
            chooseProject(null);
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
            <DialogDescription>Every conversation, project, note, and card opens as its own window.</DialogDescription>
          </DialogHeader>
          <ul className="space-y-1 text-sm">
            <li>Drag a title bar to move a window. Edges snap to the workspace and to other windows.</li>
            <li>Hold Alt while dragging to place a window freely.</li>
            <li>Pull the corner grip, or the right or bottom edge, to resize.</li>
            <li>Double-click a title bar to fill the workspace, and again to restore.</li>
            <li>Tile opens a menu of layouts. Windows never overlap: drop one on another to swap places, and pull any edge to resize, neighbours make room.</li>
            <li>Ctrl or Cmd K opens the command palette. [ folds the list. ? opens this list.</li>
            <li>Closing a window keeps the conversation in the vault.</li>
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AccountPicker({
  state,
  chatId,
  accounts,
  ready,
  onChange,
  onOpenRoom,
  onJoinRoom,
}: {
  state: HostState;
  chatId: string;
  accounts: AccountPublic[];
  ready: boolean;
  onChange: (agent: string) => void;
  onOpenRoom: (roomId: string) => void;
  onJoinRoom: (roomId: string) => void;
}) {
  const rooms = state.rooms.filter((room) => room.members.includes(chatId));
  const chat = state.chats.find((item) => item.id === chatId);
  const current = chat?.agent ? accounts.find((account) => account.id === chat.agent) : null;
  const signedIn = chat?.agent ? Boolean(current?.signedIn) : true;
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-1">
    <label className="inline-flex max-w-full items-center gap-1.5 border border-border bg-background/60 px-1.5 py-0.5 text-[11px]">
      <StatusDot on={signedIn && ready} />
      <span className="shrink-0 text-muted-foreground">Sends to</span>
      <select
        aria-label={`Account for ${chat?.title || "this agent"}`}
        className={`min-w-0 max-w-full bg-transparent ${signedIn ? "text-foreground" : "text-destructive"}`}
        value={chat?.agent || ""}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Local worker</option>
        {accounts
          .filter((account) => account.id !== "cursor" && (account.available || account.id === chat?.agent))
          .map((account) => (
            <option key={account.id} value={account.id}>
              {account.name}
              {account.available ? (account.signedIn ? "" : account.installed === false ? " (not installed)" : " (not signed in)") : " (desktop app only)"}
            </option>
          ))}
        {chat?.agent && !accounts.some((account) => account.id === chat.agent) && (
          <option value={chat.agent}>{chat.agent}</option>
        )}
      </select>
    </label>
    {rooms.map((room) => (
      <button
        key={room.id}
        type="button"
        title="This window is the same agent that answers in that conversation"
        className="inline-flex max-w-full items-center border border-border bg-background/60 px-1.5 py-0.5 text-[11px] text-primary hover:bg-primary/10"
        onClick={() => onOpenRoom(room.id)}
      >
        <span className="truncate">In {room.title}</span>
      </button>
    ))}
    {chat?.agent && state.rooms.some((room) => !room.members.includes(chatId)) && (
      <select
        aria-label={`Add ${chat.title} to a conversation`}
        className="border border-dashed border-border bg-transparent px-1.5 py-0.5 text-[11px] text-muted-foreground"
        value=""
        onChange={(event) => event.target.value && onJoinRoom(event.target.value)}
      >
        <option value="">+ Add to a conversation</option>
        {state.rooms
          .filter((room) => !room.members.includes(chatId))
          .map((room) => (
            <option key={room.id} value={room.id}>
              {room.title}
            </option>
          ))}
      </select>
    )}
    </div>
  );
}

function PaneBody({
  pane,
  state,
  previewNonce,
  busyChats,
  onSend,
  onTerminal,
  accountHooks,
  roomHooks,
}: {
  pane: Pane;
  state: HostState;
  previewNonce: number;
  busyChats: string[];
  onSend: (chatId: string, prompt: string, images?: ImageRef[]) => void;
  onTerminal: (projectId: string, command: string) => Promise<string>;
  accountHooks?: AccountHooks;
  roomHooks: {
    accounts: AccountPublic[];
    speaking: Record<string, { chatId: string | null }>;
    onSay: (roomId: string, text: string, images?: ImageRef[]) => void;
    onRound: (roomId: string) => void;
    onMembers: (roomId: string, members: string[]) => void;
    onProject: (roomId: string, projectId: string | null) => void;
    onStop: (roomId: string) => void;
    onApprove: (roomId: string, messageId: string, approve: boolean, itemId?: string) => void;
    onOpenAgent: (chatId: string) => void;
  };
}) {
  if (pane.kind === "room") {
    return (
      <RoomBody
        roomId={pane.roomId}
        state={state}
        accounts={roomHooks.accounts}
        speaking={roomHooks.speaking[pane.roomId] || null}
        onSay={roomHooks.onSay}
        onRound={roomHooks.onRound}
        onMembers={roomHooks.onMembers}
        onProject={roomHooks.onProject}
        onStop={roomHooks.onStop}
        onApprove={roomHooks.onApprove}
        onOpenAgent={roomHooks.onOpenAgent}
      />
    );
  }
  if (pane.kind === "chat") {
    const node = chatNode(state, pane.chatId);
    return (
      <NodeBody
        node={node}
        state={state}
        previewNonce={previewNonce}
        busy={busyChats.includes(pane.chatId)}
        onSend={onSend}
        onTerminal={onTerminal}
        accountHooks={accountHooks}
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
        busy={Boolean(node.chatId && busyChats.includes(node.chatId))}
        onSend={onSend}
        onTerminal={onTerminal}
      />
    );
  }
  const project = state.projects.find((item) => item.id === pane.projectId);
  const files = state.projectFiles.filter((file) => file.projectId === pane.projectId);
  const preview = files.find((file) => file.name === "site/index.html");
  if (!project) return <p className="p-3 text-sm text-muted-foreground">This project is not in the vault.</p>;
  return (
    <div className="flex h-full flex-col">
      <div className={`space-y-2 overflow-auto p-3 ${preview ? "max-h-[45%] border-b" : "min-h-0 flex-1"}`}>
        <p className="font-mono text-[12px] leading-5 break-all text-muted-foreground">
          {project.path || "Inside the vault"}
        </p>
        <ProjectFiles projectId={project.id} files={files} truncated={files.length >= 400} allowGit={project.allowGit === true} />
      </div>
      {preview && (
        <iframe
          title={`${project.name} preview`}
          src={`${sitePath(project.id, "site/index.html")}?v=${previewNonce}`}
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

function paneTitle(state: HostState, pane: Pane): string {
  if (pane.kind === "chat") return state.chats.find((chat) => chat.id === pane.chatId)?.title || "Agent";
  if (pane.kind === "room") return state.rooms.find((room) => room.id === pane.roomId)?.title || "Conversation";
  if (pane.kind === "project") return state.projects.find((project) => project.id === pane.projectId)?.name || "Project";
  if (pane.kind === "node") return state.canvas.nodes.find((node) => node.id === pane.nodeId)?.title || "Card";
  return state.notes.find((note) => note.path === pane.notePath)?.title || "Note";
}

function paneKind(state: HostState, pane: Pane): string {
  if (pane.kind === "project") return "Project";
  if (pane.kind === "note") return "Note";
  if (pane.kind === "node") return state.canvas.nodes.find((node) => node.id === pane.nodeId)?.kind || "Card";
  if (pane.kind === "room") return "Conversation";
  return "Agent";
}

function paneExists(state: HostState, pane: Pane): boolean {
  if (pane.kind === "chat") return state.chats.some((chat) => chat.id === pane.chatId);
  if (pane.kind === "room") return state.rooms.some((room) => room.id === pane.roomId);
  if (pane.kind === "project") return state.projects.some((project) => project.id === pane.projectId);
  if (pane.kind === "node") return state.canvas.nodes.some((node) => node.id === pane.nodeId);
  return state.notes.some((note) => note.path === pane.notePath);
}

function readStore(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStore(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private windows can refuse storage; the layout simply is not remembered.
  }
}

function readLayout(): Record<string, WindowLayout> {
  try {
    const parsed = JSON.parse(readStore(LAYOUT_KEY) || "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, WindowLayout> = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const item = value as Partial<WindowLayout>;
      if ([item.x, item.y, item.w, item.h, item.z].every((n) => typeof n === "number" && Number.isFinite(n))) {
        out[id] = { x: item.x!, y: item.y!, w: item.w!, h: item.h!, z: item.z!, restore: item.restore };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function readPanes(): Pane[] | null {
  try {
    const raw = readStore(OPEN_KEY);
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
  if (pane.kind === "room") return typeof pane.roomId === "string";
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
  const body = (await response.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!response.ok) throw new RequestError(body.error || "Request failed.", body.code);
  return body;
}

class RequestError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

/** One note in the sidebar, with rename and delete. Delete asks once more before it removes the file. */
function NoteRow({
  note,
  onOpen,
  onChanged,
  onError,
}: {
  note: { path: string; title: string };
  onOpen: () => void;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const [mode, setMode] = useState<"view" | "rename" | "delete">("view");
  const [title, setTitle] = useState(note.title);

  async function send(method: "PATCH" | "DELETE", body: object) {
    try {
      await request("/api/notes", { method, body: JSON.stringify({ path: note.path, ...body }) });
      setMode("view");
      onChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not change that note.");
    }
  }

  if (mode === "rename") {
    return (
      <li>
        <form
          className="flex items-center gap-1 px-1 py-1"
          onSubmit={(event) => {
            event.preventDefault();
            void send("PATCH", { title });
          }}
        >
          <Input
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && setMode("view")}
            aria-label="Note name"
            className="h-7 text-sm"
          />
          <Button type="submit" size="xs" disabled={!title.trim()}>
            Save
          </Button>
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Cancel" onClick={() => setMode("view")}>
            <X />
          </Button>
        </form>
      </li>
    );
  }
  if (mode === "delete") {
    return (
      <li className="flex items-center gap-1 px-2 py-1 text-sm">
        <span className="min-w-0 flex-1 truncate">Delete “{note.title}”?</span>
        <Button type="button" size="xs" variant="destructive" onClick={() => void send("DELETE", {})}>
          Delete
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={() => setMode("view")}>
          Keep
        </Button>
      </li>
    );
  }
  return (
    <li className="group flex items-stretch">
      <button type="button" className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-sm hover:bg-muted" onClick={onOpen}>
        {note.title}
      </button>
      <Button
        variant="ghost"
        size="icon-xs"
        className="self-center opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
        aria-label={`Rename ${note.title}`}
        title="Rename this note"
        onClick={() => {
          setTitle(note.title);
          setMode("rename");
        }}
      >
        <Pencil />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        className="self-center opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
        aria-label={`Delete ${note.title}`}
        title="Delete this note"
        onClick={() => setMode("delete")}
      >
        <Trash2 />
      </Button>
    </li>
  );
}

/** A tiny picture of a tile layout, for the Tile menu. */
function TileGlyph({ kind }: { kind: TileKind }) {
  const boxes: Record<TileKind, [number, number, number, number][]> = {
    grid: [[1, 1, 9, 6], [12, 1, 9, 6], [1, 9, 9, 6], [12, 9, 9, 6]],
    columns: [[1, 1, 6, 14], [8, 1, 6, 14], [15, 1, 6, 14]],
    rows: [[1, 1, 20, 4], [1, 6, 20, 4], [1, 11, 20, 4]],
    "main-left": [[1, 1, 12, 14], [14, 1, 7, 6], [14, 9, 7, 6]],
    "main-top": [[1, 1, 20, 8], [1, 10, 9, 5], [12, 10, 9, 5]],
  };
  return (
    <svg viewBox="0 0 22 16" className="h-4 w-6 shrink-0 text-primary" aria-hidden>
      {boxes[kind].map(([x, y, w, h], index) => (
        <rect key={index} x={x} y={y} width={w} height={h} fill="none" stroke="currentColor" strokeWidth="1.2" />
      ))}
    </svg>
  );
}
