"use client";

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { Maximize2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NodeBody } from "@/components/host/nodes";
import type { CanvasDoc, CanvasNode, HostState } from "@/lib/types";

export function CanvasView({
  state,
  previewNonce,
  busyChatId,
  selectedId,
  onSelect,
  onFocus,
  onChange,
  onSend,
  onTerminal,
  onPass,
  onRemove,
}: {
  state: HostState;
  previewNonce: number;
  busyChatId: string | null;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onFocus: (id: string) => void;
  onChange: (canvas: CanvasDoc) => void;
  onSend: (chatId: string, prompt: string) => void;
  onTerminal: (projectId: string, command: string) => Promise<string>;
  onPass: (fromId: string, toId: string) => void;
  onRemove: (id: string) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const canvasRef = useRef(state.canvas);
  canvasRef.current = state.canvas;

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const current = canvasRef.current;
      if (event.ctrlKey || event.metaKey) {
        const next = clamp(current.zoom * (event.deltaY > 0 ? 0.94 : 1.06), 0.4, 1.6);
        onChange({ ...current, zoom: next });
        return;
      }
      onChange({
        ...current,
        pan: { x: current.pan.x - event.deltaX, y: current.pan.y - event.deltaY },
      });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [onChange]);

  const canvas = state.canvas;
  const bounds = canvas.nodes.reduce(
    (box, node) => ({
      w: Math.max(box.w, node.x + node.w + 240),
      h: Math.max(box.h, node.y + node.h + 240),
    }),
    { w: 1600, h: 1000 },
  );

  return (
    <div
      ref={viewport}
      className="canvas-paper relative min-h-0 flex-1 overflow-hidden"
      onPointerDown={(event) => {
        if (event.target !== event.currentTarget) return;
        onSelect(null);
        dragPan(event, canvas, onChange);
      }}
    >
      <div
        data-canvas="true"
        className="absolute top-0 left-0"
        style={{
          width: bounds.w,
          height: bounds.h,
          transform: `translate(${canvas.pan.x}px, ${canvas.pan.y}px) scale(${canvas.zoom})`,
          transformOrigin: "0 0",
        }}
        onPointerDown={(event) => {
          if (event.target !== event.currentTarget) return;
          event.stopPropagation();
          onSelect(null);
          dragPan(event, canvas, onChange);
        }}
      >
        <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
          <defs>
            <marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
              <path d="M0,0 L6,3 L0,6" fill="#1d6b4a" />
            </marker>
          </defs>
          {state.settings.plugins.flows &&
            canvas.edges.map((edge) => {
              const from = canvas.nodes.find((node) => node.id === edge.from);
              const to = canvas.nodes.find((node) => node.id === edge.to);
              if (!from || !to) return null;
              const x1 = from.x + from.w;
              const y1 = from.y + 28;
              const x2 = to.x;
              const y2 = to.y + 28;
              const bend = Math.max(48, (x2 - x1) / 2);
              return (
                <path
                  key={edge.id}
                  d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke="#1d6b4a"
                  strokeWidth="1.5"
                  markerEnd="url(#arrow)"
                />
              );
            })}
        </svg>
        {canvas.nodes
          .slice()
          .sort((a, b) => a.z - b.z)
          .map((node) => (
            <article
              key={node.id}
              className={`absolute flex flex-col overflow-hidden rounded-xl bg-card shadow-md ring-1 ${
                selectedId === node.id ? "ring-primary" : "ring-border"
              }`}
              style={{ left: node.x, top: node.y, width: node.w, height: node.h, zIndex: node.z }}
              onPointerDown={() => onSelect(node.id)}
            >
              <header
                className="flex cursor-grab items-center gap-2 border-b bg-card px-2 py-1.5 active:cursor-grabbing"
                onPointerDown={(event) => {
                  if ((event.target as HTMLElement).closest("button")) return;
                  event.stopPropagation();
                  onSelect(node.id);
                  dragNode(event, canvas, node, onChange);
                }}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{node.title}</p>
                  <p className="text-[10px] tracking-wide text-muted-foreground uppercase">{labelFor(node)}</p>
                </div>
                <Button type="button" size="icon-xs" variant="ghost" aria-label={`Focus ${node.title}`} onClick={() => onFocus(node.id)}>
                  <Maximize2 />
                </Button>
                <Button type="button" size="icon-xs" variant="ghost" aria-label={`Remove ${node.title} from the canvas`} onClick={() => onRemove(node.id)}>
                  <X />
                </Button>
              </header>
              <div className="min-h-0 flex-1">
                <NodeBody
                  node={node}
                  state={state}
                  previewNonce={previewNonce}
                  busy={busyChatId === node.chatId}
                  onSend={onSend}
                  onTerminal={onTerminal}
                  onPass={onPass}
                />
              </div>
            </article>
          ))}
      </div>
    </div>
  );
}

function labelFor(node: CanvasNode): string {
  if (node.kind === "chat") return "Agent";
  if (node.kind === "web") return "Web";
  return node.kind;
}

function dragPan(
  event: ReactPointerEvent<HTMLElement>,
  canvas: CanvasDoc,
  onChange: (canvas: CanvasDoc) => void,
) {
  const startX = event.clientX;
  const startY = event.clientY;
  const pan = { ...canvas.pan };
  const target = event.currentTarget as HTMLElement;
  target.setPointerCapture(event.pointerId);
  const move = (next: PointerEvent) => {
    onChange({
      ...canvasRefFrom(canvas),
      pan: { x: pan.x + next.clientX - startX, y: pan.y + next.clientY - startY },
    });
  };
  const up = () => {
    target.removeEventListener("pointermove", move);
    target.removeEventListener("pointerup", up);
  };
  target.addEventListener("pointermove", move);
  target.addEventListener("pointerup", up);
}

function canvasRefFrom(canvas: CanvasDoc): CanvasDoc {
  return canvas;
}

function dragNode(
  event: ReactPointerEvent<HTMLElement>,
  canvas: CanvasDoc,
  node: CanvasNode,
  onChange: (canvas: CanvasDoc) => void,
) {
  event.preventDefault();
  const startX = event.clientX;
  const startY = event.clientY;
  const origin = { x: node.x, y: node.y };
  const zoom = canvas.zoom;
  const target = event.currentTarget as HTMLElement;
  target.setPointerCapture(event.pointerId);
  const move = (next: PointerEvent) => {
    const dx = (next.clientX - startX) / zoom;
    const dy = (next.clientY - startY) / zoom;
    onChange({
      ...canvas,
      nodes: canvas.nodes.map((item) =>
        item.id === node.id ? { ...item, x: origin.x + dx, y: origin.y + dy } : item,
      ),
    });
  };
  const up = () => {
    target.removeEventListener("pointermove", move);
    target.removeEventListener("pointerup", up);
  };
  target.addEventListener("pointermove", move);
  target.addEventListener("pointerup", up);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
