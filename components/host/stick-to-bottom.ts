"use client";

import { useCallback, useEffect, useRef } from "react";

const NEAR_BOTTOM = 48;

/**
 * Follows new words down a scrolling box while an agent writes. Scrolling up stops the following so
 * the person can read; scrolling back to the bottom (or sending a message) starts it again.
 * `progress` changes whenever there is new content; `jump` forces a return to the bottom.
 */
export function useStickToBottom(progress: unknown, jump?: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  const onScroll = useCallback(() => {
    const box = ref.current;
    if (box) following.current = box.scrollHeight - box.scrollTop - box.clientHeight <= NEAR_BOTTOM;
  }, []);

  useEffect(() => {
    following.current = true;
    const box = ref.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [jump]);

  useEffect(() => {
    const box = ref.current;
    if (box && following.current) box.scrollTop = box.scrollHeight;
  }, [progress]);

  return { ref, onScroll };
}
