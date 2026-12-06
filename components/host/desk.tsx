"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Maximize2, Minimize2, Pencil, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  clampRect,
  findOverlap,
  placeWindow,
  resizeWindows,
  resolveDrop,
  snapMove,
  tileRects,
  type Bounds,
  type Guide,
  type Layout,
  type Rect,
  type ResizeEdge,
} from "@/lib/windows";

export type WindowLayout = Rect & { z: number; restore?: Rect };
export type DeskWindow = {
  id: string;
  title: string;
  /** Shown under the title: the account picker for a conversation, or the kind of window. */
  subtitle: ReactNode;
  body: ReactNode;
  /** Chats and cards can be renamed; notes and projects take their name from the file or folder. */
  renamable?: boolean;
  /** Chats and cards can be deleted for good; closing a window only hides it. */
  deletable?: boolean;
};

/** A trash button that asks once: the first press turns it into "Delete?", the second deletes. */
export function ConfirmDelete({ label, onConfirm, className }: { label: string; onConfirm: () => void; className?: string }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const timer = window.setTimeout(() => setAsking(false), 4000);
    return () => window.clearTimeout(timer);
  }, [asking]);
  if (asking) {
    return (
      <Button
        variant="destructive"
        size="xs"
        aria-label={`Confirm: ${label}`}
        className={className}
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
        onBlur={() => setAsking(false)}
        autoFocus
      >
        Delete?
      </Button>
    );
  }
  return (
    <Button variant="ghost" size="icon-xs" aria-label={label} title={label} className={className} onClick={() => setAsking(true)}>
      <Trash2 />
    </Button>
  );
}

/** The window title. Double-click it, or press the pencil, to rename; Enter saves and Escape cancels. */
export function WindowTitle({
  win,
  onRename,
  onDelete,
}: {
  win: DeskWindow;
  onRename?: (id: string, title: string) => void;
  onDelete?: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(win.title);
  const can = Boolean(onRename && win.renamable);

  function start() {
    setDraft(win.title);
    setEditing(true);
  }
  function finish(save: boolean) {
    setEditing(false);
    const next = draft.replace(/\s+/g, " ").trim();
    if (save && next && next !== win.title) onRename?.(win.id, next);
  }

  return (
    <>
      <div className="min-w-0 flex-1">
        {editing ? (
          <input
            autoFocus
            aria-label={`Rename ${win.title}`}
            value={draft}
            maxLength={48}
            className="w-full border-b border-primary bg-transparent font-heading text-lg leading-tight text-primary outline-none"
            onChange={(event) => setDraft(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            onBlur={() => finish(true)}
            onKeyDown={(event) => {
              if (event.key === "Enter") finish(true);
              if (event.key === "Escape") finish(false);
            }}
          />
        ) : (
          <p
            className="truncate font-heading text-lg leading-tight text-primary"
            title={can ? "Double-click to rename" : undefined}
            onDoubleClick={
              can
                ? (event) => {
                    event.stopPropagation();
                    start();
                  }
                : undefined
            }
          >
            {win.title}
          </p>
        )}
        <div className="min-w-0">{win.subtitle}</div>
      </div>
      {can && !editing && (
        <Button variant="ghost" size="icon-xs" aria-label={`Rename ${win.title}`} onClick={start}>
          <Pencil />
        </Button>
      )}
      {onDelete && win.deletable && !editing && <ConfirmDelete label={`Delete ${win.title}`} onConfirm={() => onDelete(win.id)} />}
    </>
  );
}

type Gesture = {
  id: string;
  mode: "move" | ResizeEdge;
  startX: number;
  startY: number;
  start: Rect;
  /** Every window's rectangle when the gesture began. */
  all: Layout;
};

/** What the dragged window is doing right now: a free move, or a resize that pushes neighbours. */
type Live = { id: string; rect: Rect; layout?: Layout; slot?: Rect | null };

const EDGES: { edge: ResizeEdge; className: string; cursor: string }[] = [
  { edge: "e", className: "top-3 right-0 bottom-6 w-1.5", cursor: "cursor-ew-resize" },
  { edge: "w", className: "top-3 bottom-3 left-0 w-1.5", cursor: "cursor-ew-resize" },
  { edge: "s", className: "right-6 bottom-0 left-3 h-1.5", cursor: "cursor-ns-resize" },
  { edge: "n", className: "top-0 right-3 left-3 h-1.5", cursor: "cursor-ns-resize" },
  { edge: "ne", className: "top-0 right-0 size-3", cursor: "cursor-nesw-resize" },
  { edge: "nw", className: "top-0 left-0 size-3", cursor: "cursor-nwse-resize" },
  { edge: "sw", className: "bottom-0 left-0 size-3", cursor: "cursor-nesw-resize" },
];

/**
 * Windows inside the workspace, all on one layer so none can cover another. Drag a title bar
 * to move: drop on a window to swap places with it, or into free space to put it there.
 * Pull any edge or corner to resize: neighbours that share the edge shrink or grow with it.
 * Edges lock onto the workspace and onto other windows, and an accent line shows the lock.
 * Layout changes glide into place instead of jumping.
 */
export function Desk({
  windows,
  layout,
  focusedId,
  onLayout,
  onFocus,
  onClose,
  onRename,
  onDelete,
  onBounds,
  arranging = false,
}: {
  windows: DeskWindow[];
  layout: Record<string, WindowLayout>;
  focusedId: string | null;
  onLayout: (next: Record<string, WindowLayout>) => void;
  onFocus: (id: string) => void;
  onClose: (id: string) => void;
  onRename?: (id: string, title: string) => void;
  onDelete?: (id: string) => void;
  onBounds: (bounds: Bounds) => void;
  /** True for a moment after Tile, so the windows glide in one after another. */
  arranging?: boolean;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState<Bounds | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const gesture = useRef<Gesture | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const onBoundsRef = useRef(onBounds);
  onBoundsRef.current = onBounds;

  useEffect(() => {
    const element = area.current;
    if (!element) return;
    const measure = () => {
      const next = { w: element.clientWidth, h: element.clientHeight };
      if (next.w <= 0 || next.h <= 0) return;
      setBounds(next);
      onBoundsRef.current(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Give every open window a place, and pull windows back inside when the workspace shrinks.
  useEffect(() => {
    if (!bounds) return;
    const current = layoutRef.current;
    const next: Record<string, WindowLayout> = { ...current };
    let changed = false;
    let top = Object.values(current).reduce((max, item) => Math.max(max, item.z), 0);
    for (const win of windows) {
      const saved = next[win.id];
      if (!saved) {
        const rects: Layout = {};
        for (const other of windows) if (other.id !== win.id && next[other.id]) rects[other.id] = next[other.id];
        const placed = placeWindow(rects, bounds);
        for (const [key, rect] of Object.entries(placed.changes)) next[key] = { ...next[key], ...rect };
        top += 1;
        next[win.id] = { ...placed.rect, z: top };
        changed = true;
        continue;
      }
      const fitted = clampRect(saved, bounds);
      if (fitted.x !== saved.x || fitted.y !== saved.y || fitted.w !== saved.w || fitted.h !== saved.h) {
        next[win.id] = { ...saved, ...fitted };
        changed = true;
      }
    }
    // Layouts saved by older versions, or a workspace that shrank, can leave windows on top of
    // each other. Give each one its own space again, unless one is maximized on purpose.
    const shown: Layout = {};
    for (const win of windows) if (next[win.id]) shown[win.id] = next[win.id];
    if (!windows.some((win) => next[win.id]?.restore) && findOverlap(shown)) {
      const rects = tileRects(windows.length, bounds);
      windows.forEach((win, index) => {
        if (next[win.id]) next[win.id] = { ...next[win.id], ...rects[index] };
      });
      changed = true;
    }
    if (changed) onLayout(next);
  }, [bounds, windows, onLayout]);

  function begin(event: ReactPointerEvent, id: string, mode: Gesture["mode"]) {
    if (event.button !== 0 || !bounds) return;
    const target = event.target as HTMLElement;
    if (mode === "move" && target.closest("button, select, input, textarea, a")) return;
    const rect = layout[id];
    // A maximized window covers the workspace; restore it first (double-click its title).
    if (!rect || rect.restore) return;
    event.preventDefault();
    onFocus(id);
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    gesture.current = {
      id,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      start: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
      all: Object.fromEntries(
        windows.filter((win) => layout[win.id] && !layout[win.id].restore).map((win) => [win.id, { x: layout[win.id].x, y: layout[win.id].y, w: layout[win.id].w, h: layout[win.id].h }]),
      ),
    };
    setLive({ id, rect: gesture.current.start });
  }

  function move(event: ReactPointerEvent) {
    const g = gesture.current;
    if (!g || !bounds) return;
    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;
    // Holding Alt moves freely, without snapping.
    const threshold = event.altKey ? 0 : undefined;
    if (g.mode === "move") {
      const others = Object.entries(g.all).filter(([key]) => key !== g.id).map(([, rect]) => rect);
      const result = snapMove({ ...g.start, x: g.start.x + dx, y: g.start.y + dy }, others, bounds, threshold);
      const drop = resolveDrop(g.all, g.id, result.rect, bounds);
      setLive({ id: g.id, rect: result.rect, slot: drop.swapWith || drop.slot !== result.rect ? drop.slot : null });
      setGuides(result.guides);
      return;
    }
    const result = resizeWindows(g.all, g.id, g.mode, dx, dy, bounds, threshold);
    setLive({ id: g.id, rect: result.layout[g.id], layout: result.layout });
    setGuides(result.guides);
  }

  function end() {
    const g = gesture.current;
    gesture.current = null;
    setGuides([]);
    if (!g || !live || live.id !== g.id) {
      setLive(null);
      return;
    }
    const next = { ...layout };
    if (g.mode === "move") {
      const drop = resolveDrop(g.all, g.id, live.rect, bounds as Bounds);
      for (const [key, rect] of Object.entries(drop.layout)) {
        if (layout[key]) next[key] = { ...layout[key], ...rect, restore: key === g.id || key === drop.swapWith ? undefined : layout[key].restore };
      }
    } else if (live.layout) {
      for (const [key, rect] of Object.entries(live.layout)) if (layout[key]) next[key] = { ...layout[key], ...rect, restore: undefined };
    }
    onLayout(next);
    setLive(null);
  }

  function toggleMax(id: string) {
    if (!bounds) return;
    const saved = layout[id];
    if (!saved) return;
    if (saved.restore) {
      onLayout({ ...layout, [id]: { ...saved, ...clampRect(saved.restore, bounds), restore: undefined } });
    } else {
      const full = clampRect({ x: 0, y: 0, w: bounds.w, h: bounds.h }, bounds);
      onLayout({
        ...layout,
        [id]: { ...saved, ...full, restore: { x: saved.x, y: saved.y, w: saved.w, h: saved.h } },
      });
    }
    onFocus(id);
  }

  const dragging = live !== null;

  return (
    <div ref={area} className={`stage-grid isolate relative min-h-0 min-w-0 flex-1 overflow-hidden ${dragging ? "select-none" : ""} ${arranging ? "arranging" : ""}`}>
      {windows.map((win, index) => {
        const saved = layout[win.id];
        if (!saved || !bounds) return null;
        const rect = live?.layout?.[win.id] ?? (live?.id === win.id ? live.rect : saved);
        const focused = focusedId === win.id;
        const active = live?.id === win.id;
        return (
          <section
            key={win.id}
            id={`pane-${win.id}`}
            aria-label={win.title}
            data-focused={focused ? "true" : "false"}
            className={`desk-window ${dragging ? "" : "glide"} absolute flex flex-col border bg-card ${
              focused ? "border-primary/70 shadow-[0_0_0_1px_var(--primary),0_12px_32px_rgb(0_0_0/0.45)]" : "border-border shadow-[0_8px_24px_rgb(0_0_0/0.35)]"
            } ${active ? "ring-1 ring-primary/40" : ""}`}
            style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: saved.z, ["--i" as string]: index }}
            onPointerDownCapture={() => {
              if (!focused) onFocus(win.id);
            }}
          >
            <header
              className={`flex cursor-grab touch-none items-center gap-2 border-b px-3 py-1.5 active:cursor-grabbing ${
                focused ? "bg-primary/10" : "bg-muted/40"
              }`}
              onPointerDown={(event) => begin(event, win.id, "move")}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
              onDoubleClick={(event) => {
                if ((event.target as HTMLElement).closest("button, select, input, textarea, a")) return;
                toggleMax(win.id);
              }}
            >
              <WindowTitle win={win} onRename={onRename} onDelete={onDelete} />
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={saved.restore ? `Restore ${win.title}` : `Maximize ${win.title}`}
                onClick={() => toggleMax(win.id)}
              >
                {saved.restore ? <Minimize2 /> : <Maximize2 />}
              </Button>
              <Button variant="ghost" size="icon-xs" aria-label={`Close ${win.title}`} onClick={() => onClose(win.id)}>
                <X />
              </Button>
            </header>
            <div className={`min-h-0 flex-1 ${dragging ? "pointer-events-none" : ""}`}>{win.body}</div>
            {EDGES.map(({ edge, className, cursor }) => (
              <div
                key={edge}
                aria-hidden
                data-resize-edge={edge}
                className={`absolute touch-none ${className} ${cursor}`}
                onPointerDown={(event) => begin(event, win.id, edge)}
                onPointerMove={move}
                onPointerUp={end}
                onPointerCancel={end}
              />
            ))}
            <div
              role="separator"
              aria-label={`Resize ${win.title}`}
              title="Drag to resize"
              className="resize-grip absolute right-0 bottom-0 grid size-6 cursor-nwse-resize touch-none place-items-end text-muted-foreground hover:text-primary"
              onPointerDown={(event) => begin(event, win.id, "se")}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
            >
              <svg viewBox="0 0 16 16" className="size-4" aria-hidden>
                <path d="M15 5 5 15M15 9.5 9.5 15M15 14 14 15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" />
              </svg>
            </div>
          </section>
        );
      })}
      {live?.slot && (
        <div
          aria-hidden
          data-drop-slot
          className="drop-slot pointer-events-none absolute border border-dashed border-primary bg-primary/10"
          style={{ left: live.slot.x, top: live.slot.y, width: live.slot.w, height: live.slot.h, zIndex: 9998 }}
        />
      )}
      {guides.map((line, index) => (
        <div
          key={`${line.axis}-${line.pos}-${index}`}
          aria-hidden
          data-snap-guide={line.axis}
          className="snap-guide pointer-events-none absolute bg-primary"
          style={
            line.axis === "x"
              ? { left: line.pos - 1, top: line.from, width: 2, height: Math.max(0, line.to - line.from), zIndex: 9999 }
              : { top: line.pos - 1, left: line.from, height: 2, width: Math.max(0, line.to - line.from), zIndex: 9999 }
          }
        />
      ))}
    </div>
  );
}
