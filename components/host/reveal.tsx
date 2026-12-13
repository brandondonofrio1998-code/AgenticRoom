"use client";

import { useState } from "react";
import { FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";

type Bridge = {
  platform?: string;
  showInFolder?: (fullPath: string) => Promise<boolean>;
  openFile?: (fullPath: string) => Promise<boolean>;
  pathForFile?: (file: File) => string;
  /** Tells the desktop shell the mode and background color so its frame matches the page. */
  setAppearance?: (appearance: { mode: string; background: string }) => Promise<boolean>;
};

export function bridge(): Bridge | undefined {
  return typeof window === "undefined" ? undefined : (window as { agenticroom?: Bridge }).agenticroom;
}

/** "Finder" on a Mac, "File Explorer" on Windows, "your file manager" elsewhere. */
export function managerName(): string {
  const platform = bridge()?.platform;
  if (platform === "darwin") return "Finder";
  if (platform === "win32") return "File Explorer";
  return "your file manager";
}

type Resolved = { path?: string; isFolder?: boolean; program?: boolean; error?: string };

async function resolve(projectId: string, file: string | undefined, open: "" | "reveal" | "app"): Promise<{ path: string; isFolder: boolean; program: boolean }> {
  const response = await fetch("/api/projects/reveal", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ project: projectId, file: file || "", open }),
  });
  const data = (await response.json()) as Resolved;
  if (!response.ok || !data.path) throw new Error(data.error || "Could not find that on this computer.");
  return { path: data.path, isFolder: Boolean(data.isFolder), program: Boolean(data.program) };
}

/**
 * Shows a project's folder, or one file in it, in the system file manager. The server resolves the
 * real path (the vault lives in a hidden folder the person cannot easily browse to). The installed
 * app shows it itself; in a browser the server opens it, since it runs on the same computer.
 */
export async function showInFolder(projectId: string, file?: string): Promise<void> {
  const desktop = bridge();
  const useBridge = typeof desktop?.showInFolder === "function";
  const { path } = await resolve(projectId, file, useBridge ? "" : "reveal");
  if (useBridge && !(await desktop!.showInFolder!(path))) throw new Error(`${managerName()} could not open that.`);
}

/** Opens a file in the app the system uses for it. Programs are refused, and shown in their folder instead. */
export async function openInDefaultApp(projectId: string, file: string): Promise<void> {
  const desktop = bridge();
  const useBridge = typeof desktop?.openFile === "function";
  const { path, program } = await resolve(projectId, file, useBridge ? "" : "app");
  if (program) throw new Error("AgenticRoom does not launch programs. Use Show in folder to find it.");
  if (useBridge && !(await desktop!.openFile!(path))) throw new Error("Could not open that file.");
}

export async function copyPath(projectId: string, file?: string): Promise<string> {
  const { path } = await resolve(projectId, file, "");
  await navigator.clipboard.writeText(path);
  return path;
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
