"use client";

import { useState } from "react";
import { FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

type DesktopBridge = { desktop: true; platform: string; chooseFolder: () => Promise<string | null> };

export function desktopBridge(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as { agenticroom?: DesktopBridge }).agenticroom;
  return bridge && typeof bridge.chooseFolder === "function" ? bridge : null;
}

/**
 * Adds a project. The installed app opens the system folder dialog; in a browser the person
 * types the folder's path, or makes a new empty project inside the vault.
 */
export function AddProjectDialog({
  open,
  onOpenChange,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (input: { path?: string; name?: string }) => Promise<void>;
}) {
  const bridge = desktopBridge();
  const [typed, setTyped] = useState("");
  const [name, setName] = useState("");
  const [showTyped, setShowTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(input: { path?: string; name?: string }) {
    setBusy(true);
    setError(null);
    try {
      await onAdd(input);
      setTyped("");
      setName("");
      setShowTyped(false);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add that project.");
    } finally {
      setBusy(false);
    }
  }

  async function choose() {
    if (!bridge) return;
    setError(null);
    const picked = await bridge.chooseFolder().catch(() => null);
    if (picked) await submit({ path: picked });
  }

  const example = bridge?.platform === "win32" ? "C:\\Users\\you\\code\\my-app" : "/Users/you/code/my-app";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a project</DialogTitle>
          <DialogDescription>
            A project is a folder on this computer. Agents work inside it, and the terminal runs there. AgenticRoom
            never moves or deletes the folder.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {bridge && (
            <Button className="w-full" size="lg" disabled={busy} onClick={() => void choose()}>
              <FolderOpen /> Choose folder…
            </Button>
          )}
          {bridge && !showTyped ? (
            <button
              type="button"
              className="text-[12px] text-muted-foreground underline-offset-2 hover:text-primary hover:underline"
              onClick={() => setShowTyped(true)}
            >
              Or type a path
            </button>
          ) : (
            <form
              className="space-y-1"
              onSubmit={(event) => {
                event.preventDefault();
                if (typed.trim()) void submit({ path: typed.trim() });
              }}
            >
              <label className="block text-[12px] text-muted-foreground" htmlFor="project-path">
                Folder path
              </label>
              <div className="flex gap-2">
                <Input
                  id="project-path"
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                  placeholder={example}
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono text-[12px]"
                />
                <Button type="submit" disabled={busy || !typed.trim()}>
                  Add
                </Button>
              </div>
            </form>
          )}
          <form
            className="space-y-1 border-t pt-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submit({ name: name.trim() || "New project" });
            }}
          >
            <label className="block text-[12px] text-muted-foreground" htmlFor="project-name">
              Or start an empty project inside the vault
            </label>
            <div className="flex gap-2">
              <Input
                id="project-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Project name"
                autoComplete="off"
              />
              <Button type="submit" variant="outline" disabled={busy}>
                Create
              </Button>
            </div>
          </form>
          {error && (
            <p role="alert" className="text-[13px] text-destructive">
              {error}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
