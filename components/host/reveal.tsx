"use client";

import { useState } from "react";
import { FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";

type RevealBridge = { platform?: string; showInFolder?: (fullPath: string) => Promise<boolean> };

/** "Finder" on a Mac, "File Explorer" on Windows, "your file manager" elsewhere. */
function managerName(): string {
  const platform = typeof window === "undefined" ? "" : (window as { agenticroom?: RevealBridge }).agenticroom?.platform;
  if (platform === "darwin") return "Finder";
  if (platform === "win32") return "File Explorer";
  return "your file manager";
}

/**
 * Shows a project's folder, or one file in it, in the system file manager. The server resolves the
 * real path (the vault lives in a hidden folder the person cannot easily browse to). The installed
 * app shows it itself; in a browser the server opens it, since it runs on the same computer.
 */
export async function showInFolder(projectId: string, file?: string): Promise<void> {
  const bridge = typeof window === "undefined" ? undefined : (window as { agenticroom?: RevealBridge }).agenticroom;
  const useBridge = typeof bridge?.showInFolder === "function";
  const response = await fetch("/api/projects/reveal", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ project: projectId, file: file || "", open: !useBridge }),
  });
  const data = (await response.json()) as { path?: string; error?: string };
  if (!response.ok || !data.path) throw new Error(data.error || "Could not find that on this computer.");
  if (useBridge && !(await bridge.showInFolder!(data.path))) throw new Error(`${managerName()} could not open that.`);
}

export function ShowInFolderButton({
  projectId,
  file,
  label,
  className,
}: {
  projectId: string;
  file?: string;
  /** Text next to the icon; omit for an icon-only button. */
  label?: string;
  className?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const title = file ? `Show this file in ${managerName()}` : `Show this folder in ${managerName()}`;
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size={label ? "xs" : "icon-xs"}
        className={className}
        aria-label={label ? undefined : title}
        title={error || title}
        onClick={(event) => {
          event.stopPropagation();
          setError(null);
          showInFolder(projectId, file).catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not open that."));
        }}
      >
        <FolderOpen />
        {label}
      </Button>
      {error && (
        <span role="alert" className="text-[11px] text-destructive">
          {error}
        </span>
      )}
    </>
  );
}
