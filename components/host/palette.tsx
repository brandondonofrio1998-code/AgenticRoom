"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

export type PaletteItem = { id: string; label: string; group: string; hint?: string; run: () => void };

/** Ctrl or Cmd + K: type to run any command or jump to any window. */
export function CommandPalette({ open, onOpenChange, items }: { open: boolean; onOpenChange: (open: boolean) => void; items: PaletteItem[] }) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((item) => words.every((word) => `${item.label} ${item.group}`.toLowerCase().includes(word)));
  }, [items, query]);

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-at="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const choose = (item: PaletteItem | undefined) => {
    if (!item) return;
    onOpenChange(false);
    setTimeout(item.run, 0);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setQuery("");
          setAt(0);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent showCloseButton={false} className="top-[22%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">Type to find a command or window, then press Enter.</DialogDescription>
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="size-4 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setAt(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setAt((now) => Math.min(now + 1, found.length - 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setAt((now) => Math.max(now - 1, 0));
              } else if (event.key === "Enter") {
                event.preventDefault();
                choose(found[at]);
              }
            }}
            placeholder="Type a command or the name of a window"
            aria-label="Command"
            className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <kbd className="border px-1.5 py-0.5 text-[10px] text-muted-foreground">esc</kbd>
        </div>
        <ul ref={list} role="listbox" className="max-h-80 overflow-auto py-1">
          {found.map((item, index) => (
            <li key={item.id} role="option" aria-selected={index === at} data-at={index}>
              <button
                type="button"
                onMouseMove={() => setAt(index)}
                onClick={() => choose(item)}
                className={`flex w-full items-center gap-3 px-3 py-2 text-left text-sm ${index === at ? "bg-primary/10 text-primary" : ""}`}
              >
                <span className="w-20 shrink-0 text-[10px] tracking-widest text-muted-foreground uppercase">{item.group}</span>
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.hint && <kbd className="border px-1.5 py-0.5 text-[10px] text-muted-foreground">{item.hint}</kbd>}
                {index === at && <CornerDownLeft className="size-3.5" />}
              </button>
            </li>
          ))}
          {found.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing matches that.</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
