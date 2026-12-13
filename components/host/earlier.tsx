"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * A window or conversation sends only its newest messages. This keeps the older ones the person asked
 * for, and puts them in front of what the server sent.
 */
export function useEarlier<T extends { id: string }>(kind: "chat" | "room", id: string | undefined, shown: T[], hidden: number | undefined) {
  const [older, setOlder] = useState<T[]>([]);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setOlder([]);
    setRemaining(null);
    setFailed(false);
  }, [id]);

  const present = new Set(shown.map((message) => message.id));
  const all = [...older.filter((message) => !present.has(message.id)), ...shown];
  const more = remaining ?? hidden ?? 0;

  const loadMore = async () => {
    const first = older[0] ?? shown[0];
    if (!id || !first || loading) return;
    setLoading(true);
    setFailed(false);
    try {
      const response = await fetch(`/api/history?kind=${kind}&id=${encodeURIComponent(id)}&before=${encodeURIComponent(first.id)}`, { cache: "no-store" });
      if (!response.ok) throw new Error("history");
      const page = (await response.json()) as { messages: T[]; remaining: number };
      setOlder((current) => [...page.messages, ...current]);
      setRemaining(page.remaining);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  return { all, more, loading, failed, loadMore };
}

export function EarlierButton({ more, loading, failed, onClick }: { more: number; loading: boolean; failed: boolean; onClick: () => void }) {
  if (more <= 0) return null;
  return (
    <div className="flex justify-center">
      <Button type="button" variant="outline" size="sm" disabled={loading} onClick={onClick}>
        {loading ? "Loading…" : failed ? "Could not load. Try again" : `Show ${Math.min(more, 60)} earlier of ${more} messages`}
      </Button>
    </div>
  );
}
