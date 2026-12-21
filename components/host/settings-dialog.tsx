"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { bridge, managerName } from "@/components/host/reveal";
import { applyAppearance, MODE_LABELS } from "@/components/host/appearance";
import { COLOR_MODES } from "@/lib/types";
import type { ColorMode, HostState, PluginFlags, ProviderId, ThemeId, UpdateStatus } from "@/lib/types";

const COLORS: { id: ThemeId; label: string; ink: string; glow: string }[] = [
  { id: "phosphor", label: "Phosphor", ink: "oklch(0.16 0.02 155)", glow: "oklch(0.8 0.16 152)" },
  { id: "amber", label: "Amber", ink: "oklch(0.15 0.02 70)", glow: "oklch(0.82 0.14 85)" },
  { id: "paper", label: "Paper", ink: "oklch(0.93 0.018 85)", glow: "oklch(0.42 0.08 155)" },
  { id: "signal", label: "Signal", ink: "oklch(0.15 0.03 250)", glow: "oklch(0.78 0.12 230)" },
];

/** Whole looks: colors plus shapes, glass, bevels and fonts. Inspired by, not copied from. */
const LOOKS: { id: ThemeId; label: string; hint: string; ink: string; glow: string }[] = [
  { id: "glass", label: "Liquid Glass", hint: "Frosted and rounded, like modern macOS and iOS", ink: "oklch(0.9 0.06 230)", glow: "oklch(0.62 0.19 256)" },
  { id: "material", label: "Material Expressive", hint: "Tonal surfaces and bold, soft shapes", ink: "oklch(0.93 0.04 310)", glow: "oklch(0.47 0.21 295)" },
  { id: "aero", label: "Aero", hint: "Glossy blue glass, like Windows 7", ink: "oklch(0.8 0.08 235)", glow: "oklch(0.5 0.14 245)" },
  { id: "handheld", label: "Handheld", hint: "Soft white shell and round buttons, handheld console style", ink: "oklch(0.96 0.005 230)", glow: "oklch(0.66 0.13 225)" },
  { id: "classic", label: "Classic 95", hint: "Gray bevels and navy title bars, like Windows 95", ink: "oklch(0.78 0 0)", glow: "oklch(0.26 0.15 265)" },
  { id: "tiling", label: "Tiling", hint: "Dark, gapped windows with a glowing border, Hyprland on Arch style", ink: "oklch(0.2 0.025 285)", glow: "#33ccff" },
  { id: "yosemite", label: "Yosemite", hint: "Flat and light with traffic-light buttons, like OS X 10.10", ink: "oklch(0.95 0.003 250)", glow: "oklch(0.62 0.19 252)" },
];

export function SettingsDialog({
  open,
  state,
  onOpenChange,
  onSave,
  onReset,
}: {
  open: boolean;
  state: HostState;
  onOpenChange: (open: boolean) => void;
  onSave: (patch: {
    provider: ProviderId;
    compatibleBaseUrl: string;
    compatibleModel: string;
    compatibleKey: string;
    clearKey: boolean;
    plugins: PluginFlags;
    updateFeedUrl: string;
    theme: ThemeId;
    colorMode: ColorMode;
    worktrees: boolean;
    codexNetwork: boolean;
  }) => Promise<void>;
  onReset: () => Promise<void>;
}) {
  const [provider, setProvider] = useState<ProviderId>(state.settings.provider);
  const [baseUrl, setBaseUrl] = useState(state.settings.compatibleBaseUrl);
  const [model, setModel] = useState(state.settings.compatibleModel);
  const [key, setKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [plugins, setPlugins] = useState<PluginFlags>(state.settings.plugins);
  const [theme, setTheme] = useState<ThemeId>(state.settings.theme);
  const themeRef = useRef<ThemeId>(state.settings.theme);
  const [colorMode, setColorMode] = useState<ColorMode>(state.settings.colorMode);
  const modeRef = useRef<ColorMode>(state.settings.colorMode);
  const [worktrees, setWorktrees] = useState(state.settings.worktrees);
  const [codexNetwork, setCodexNetwork] = useState(state.settings.codexNetwork);
  const [confirmReset, setConfirmReset] = useState(false);
  const saved = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await onSave({
        provider,
        compatibleBaseUrl: baseUrl.trim(),
        compatibleModel: model.trim(),
        compatibleKey: key,
        clearKey: clearKey && key === "",
        plugins,
        updateFeedUrl: state.settings.updateFeedUrl,
        theme: themeRef.current,
        colorMode: modeRef.current,
        worktrees,
        codexNetwork,
      });
      saved.current = true;
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save settings.");
    } finally {
      setSaving(false);
    }
  }

  async function openVault() {
    setError(null);
    try {
      const desktop = bridge();
      if (desktop?.showInFolder) {
        if (!(await desktop.showInFolder(state.vaultPath))) throw new Error("Could not open the data folder.");
        return;
      }
      const response = await fetch("/api/vault/open", { method: "POST" });
      if (!response.ok) throw new Error(((await response.json()) as { error?: string }).error || "Could not open the data folder.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open the data folder.");
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !saved.current) applyAppearance(state.settings.theme, state.settings.colorMode);
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>
            AgenticRoom is free. There is no AgenticRoom account and no payment. Sign in to Claude, ChatGPT, and Grok from Accounts in the left list, and connect Gemini, Deepseek, or Kimi with an API key. A remaining percent shows only when that service reports one. Files stay on this machine.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <label className="block space-y-1">
            <span>Agent</span>
            <select
              className="w-full rounded-lg border bg-card px-2 py-1.5"
              value={provider}
              onChange={(event) => setProvider(event.target.value as ProviderId)}
            >
              <option value="local">Local worker, no account</option>
              <option value="compatible">OpenAI-compatible model</option>
              <option value="claude">Claude CLI {state.clis.claude ? "(found)" : "(not on PATH)"}</option>
              <option value="codex">Codex CLI {state.clis.codex ? "(found)" : "(not on PATH)"}</option>
            </select>
          </label>
          {provider === "compatible" && (
            <div className="space-y-2">
              <label className="block space-y-1">
                Base URL
                <Input
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  placeholder="http://127.0.0.1:11434/v1"
                />
              </label>
              <label className="block space-y-1">
                Model
                <Input value={model} onChange={(event) => setModel(event.target.value)} placeholder="qwen2.5-coder" />
              </label>
              <label className="block space-y-1">
                API key
                <Input
                  type="password"
                  value={key}
                  onChange={(event) => setKey(event.target.value)}
                  placeholder={clearKey ? "The saved key will be removed when you save." : state.settings.hasKey ? "Saved. Type a new key to replace it." : "Optional for a local model"}
                />
                {state.settings.hasKey && (
                  <button type="button" className="text-xs underline" onClick={() => setClearKey((on) => !on)}>
                    {clearKey ? "Keep the saved key" : "Remove the saved key"}
                  </button>
                )}
              </label>
            </div>
          )}
          <fieldset className="space-y-2">
            <legend>Appearance</legend>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Color mode">
              {COLOR_MODES.map((id) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={colorMode === id}
                  data-testid={`mode-${id}`}
                  className={`border px-2 py-1.5 text-center ${colorMode === id ? "border-primary text-primary" : "border-border"}`}
                  onClick={() => {
                    modeRef.current = id;
                    setColorMode(id);
                    applyAppearance(themeRef.current, id);
                  }}
                >
                  {MODE_LABELS[id]}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">System follows your computer. Light themes switch with it; dark themes (like Phosphor) stay dark unless you pick Light.</p>
          </fieldset>
          {([
            ["Colors", COLORS],
            ["Looks", LOOKS],
          ] as const).map(([legend, items]) => (
            <fieldset key={legend} className="space-y-2">
              <legend>{legend}</legend>
              <div className="grid grid-cols-2 gap-2">
                {items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={theme === item.id}
                    title={"hint" in item ? item.hint : undefined}
                    className={`flex items-center gap-2 border px-2 py-1.5 text-left ${
                      theme === item.id ? "border-primary text-primary" : "border-border"
                    }`}
                    onClick={() => {
                      themeRef.current = item.id;
                      setTheme(item.id);
                      applyAppearance(item.id, modeRef.current);
                    }}
                  >
                    <span className="inline-flex h-4 w-6 shrink-0 border border-white/20" aria-hidden>
                      <span className="h-full w-1/2" style={{ background: item.ink }} />
                      <span className="h-full w-1/2" style={{ background: item.glow }} />
                    </span>
                    {item.label}
                  </button>
                ))}
              </div>
            </fieldset>
          ))}
          <fieldset className="space-y-1">
            <legend className="mb-1">Built-in parts</legend>
            {(
              [
                ["notes", "Notes"],
                ["cards", "Cards"],
                ["terminal", "Terminal"],
                ["web", "Web pages"],
                ["flows", "Flows"],
              ] as const
            ).map(([id, label]) => (
              <label key={id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={plugins[id]}
                  onChange={(event) => setPlugins({ ...plugins, [id]: event.target.checked })}
                />
                {label}
              </label>
            ))}
          </fieldset>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={worktrees} onChange={(event) => setWorktrees(event.target.checked)} />
            <span>
              Give each Claude Code and Codex window its own git worktree
              <span className="block text-[12px] leading-5 text-muted-foreground">
                In a project that is a git repository, each window works on its own branch in a separate folder next to the repository, so agents never edit the same files. Merge their branches yourself.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={codexNetwork} onChange={(event) => setCodexNetwork(event.target.checked)} />
            <span>
              Let Codex use the internet
              <span className="block text-[12px] leading-5 text-muted-foreground">
                Commands Codex runs in a project can reach the network, so git push, gh, and package installs work. Turn it off to keep Codex offline.
              </span>
            </span>
          </label>
          <div className="space-y-1.5">
            <p className="text-[12px] leading-5 break-all text-muted-foreground">
              Everything AgenticRoom keeps (notes, conversations, projects made inside it) lives in one data folder, called the vault: {state.vaultPath}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => void openVault()}>
              Open data folder in {managerName()}
            </Button>
          </div>
          <p className="text-[12px] leading-5 text-muted-foreground">
            Updates compare this copy with the latest GitHub release.
          </p>
          {confirmReset && (
            <p role="alert" className="text-[13px] leading-5 text-destructive">
              Start over clears every conversation, note, card, and project in the list. Sign-ins are kept, and
              project folders elsewhere on this computer are not touched.
            </p>
          )}
          {error && <p className="text-[13px] text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          {confirmReset ? (
            <>
              <Button variant="outline" onClick={() => setConfirmReset(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  void onReset();
                  onOpenChange(false);
                }}
              >
                Clear and start over
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setConfirmReset(true)}>
                Start over
              </Button>
              <Button onClick={() => void save()} disabled={saving}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function UpdateDialog({
  open,
  update,
  checking,
  onOpenChange,
  onCheck,
}: {
  open: boolean;
  update: UpdateStatus;
  checking: boolean;
  onOpenChange: (open: boolean) => void;
  onCheck: () => void;
}) {
  const headline =
    update.state === "available"
      ? `Version ${update.latest} is ready`
      : update.state === "unreachable"
        ? "Could not reach GitHub Releases"
        : `You're on ${update.current}`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] grid-rows-none flex-col overflow-hidden sm:max-w-2xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>{checking ? "Checking…" : headline}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
          <DialogDescription className="whitespace-pre-line">
            {update.notes || "AgenticRoom compares this copy with the latest GitHub release."}
          </DialogDescription>
        </div>
        <p className="shrink-0 text-[13px] text-muted-foreground">
          Installed {update.current}
          {update.latest ? ` · Latest release ${update.latest}` : ""}
        </p>
        {update.state === "available" ? (
          <p className="shrink-0 text-[13px] text-muted-foreground">
            The Windows app downloads it in the background and asks to restart. On a Mac, the app offers the disk image.
          </p>
        ) : null}
        <DialogFooter className="shrink-0">
          {update.state === "available" && update.url ? (
            <Button variant="outline" asChild>
              <a href={update.url} target="_blank" rel="noreferrer">
                Open the release
              </a>
            </Button>
          ) : null}
          <Button onClick={onCheck} disabled={checking}>
            {checking ? "Checking…" : "Check again"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
