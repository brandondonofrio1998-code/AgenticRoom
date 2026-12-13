import type { ColorMode, ThemeId } from "@/lib/types";

/**
 * Light / Dark / System, layered on the themes. Pure functions (no DOM) so the rules are tested,
 * and a tiny inline script (below) that applies them before the first paint.
 */

/** Themes whose own palette is dark. The rest are light. */
export const DARK_THEMES: readonly ThemeId[] = ["phosphor", "amber", "signal", "tiling"];

export type ResolvedMode = "light" | "dark";

/**
 * The mode a theme is shown in. Light themes follow the computer in System mode. Dark themes
 * (including the default) stay dark in System mode, so updating never changes how the app looks
 * for someone on a light desktop; they turn light only when Light is chosen.
 */
export function resolveMode(theme: ThemeId, mode: ColorMode, systemDark: boolean): ResolvedMode {
  if (mode === "light" || mode === "dark") return mode;
  return DARK_THEMES.includes(theme) ? "dark" : systemDark ? "dark" : "light";
}

/** Window background colors the desktop shell uses before the page has painted. */
export const FALLBACK_BACKGROUND: Record<ResolvedMode, string> = { dark: "#17141c", light: "#f7f3fa" };

export const APPEARANCE_KEY = "agenticroom.appearance";

/**
 * Runs in <head> before the page paints: reads the last theme and mode this window used and sets
 * data-theme and data-mode, so there is no flash of the wrong colors on launch or reload.
 * Keep it plain ES5-ish: it is inlined as text. It must match resolveMode (a test checks).
 */
export const NO_FLASH_SCRIPT = `(function(){try{var d=document.documentElement;var a=JSON.parse(localStorage.getItem(${JSON.stringify(
  APPEARANCE_KEY,
)})||"{}");var t=a.theme||d.getAttribute("data-theme");var m=a.mode||"system";var dark=${JSON.stringify(
  DARK_THEMES,
)}.indexOf(t)>=0;var sys=window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches;var r=m==="light"||m==="dark"?m:dark?"dark":sys?"dark":"light";d.setAttribute("data-theme",t);d.setAttribute("data-mode",r);}catch(e){}})();`;
