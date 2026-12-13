"use client";

import { useEffect } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { APPEARANCE_KEY, DARK_THEMES, FALLBACK_BACKGROUND, resolveMode, type ResolvedMode } from "@/lib/appearance";
import { COLOR_MODES, type ColorMode, type ThemeId } from "@/lib/types";
import { bridge } from "@/components/host/reveal";

const systemQuery = () => window.matchMedia("(prefers-color-scheme: dark)");

/** The page's real background as #rrggbb, whatever color syntax the theme uses. */
function pageBackground(fallback: string): string {
  try {
    const context = document.createElement("canvas").getContext("2d");
    if (!context) return fallback;
    context.fillStyle = "#000";
    context.fillStyle = getComputedStyle(document.body).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    // A see-through body (glass themes) shows the page behind it; use the fallback then.
    if (a < 250) return fallback;
    return `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    return fallback;
  }
}

/** Sets data-theme and data-mode on <html>. Returns the mode that ended up showing. */
export function applyAppearance(theme: ThemeId, mode: ColorMode, options: { remember?: boolean } = {}): ResolvedMode {
  const resolved = resolveMode(theme, mode, systemQuery().matches);
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.mode = resolved;
  if (options.remember) {
    try {
      localStorage.setItem(APPEARANCE_KEY, JSON.stringify({ theme, mode }));
    } catch {
      // Private mode or full storage: the setting still lives in the vault.
    }
    // Let the new colors paint, then tell the desktop shell what the background became.
    requestAnimationFrame(() => {
      // Dark themes ignore the computer's switch in System mode, so the window frame must too.
      const shell = mode === "system" && DARK_THEMES.includes(theme) ? "dark" : mode;
      void bridge()?.setAppearance?.({ mode: shell, background: pageBackground(FALLBACK_BACKGROUND[resolved]) })?.catch(() => undefined);
    });
  }
  return resolved;
}

/** Keeps the page in step with the saved theme and mode, and with the computer's light/dark switch. */
export function useAppearance(theme: ThemeId, mode: ColorMode) {
  useEffect(() => {
    applyAppearance(theme, mode, { remember: true });
    if (mode !== "system") return;
    const query = systemQuery();
    const onChange = () => applyAppearance(theme, mode, { remember: true });
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [theme, mode]);
}

export const MODE_LABELS: Record<ColorMode, string> = { system: "System", light: "Light", dark: "Dark" };
const ICONS = { system: Monitor, light: Sun, dark: Moon } as const;

/** The quick toggle in the top bar: System, then Light, then Dark. */
export function ModeToggle({ mode, onChange }: { mode: ColorMode; onChange: (mode: ColorMode) => void }) {
  const next = COLOR_MODES[(COLOR_MODES.indexOf(mode) + 1) % COLOR_MODES.length];
  const Icon = ICONS[mode];
  return (
    <Button
      variant="outline"
      size="icon"
      aria-label={`Color mode: ${MODE_LABELS[mode]}. Switch to ${MODE_LABELS[next]}`}
      title={`Color mode: ${MODE_LABELS[mode]} (click for ${MODE_LABELS[next]})`}
      data-testid="mode-toggle"
      onClick={() => onChange(next)}
    >
      <Icon />
    </Button>
  );
}
