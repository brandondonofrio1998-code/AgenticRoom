"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { Copy, ExternalLink, FilePlus, FolderOpen, FolderPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MiniMarkdown } from "@/components/host/markdown";
import { bridge, copyPath, managerName, openInDefaultApp, ShowInFolderButton, showInFolder } from "@/components/host/reveal";
import { sitePath } from "@/lib/site-path";
import type { ProjectFile } from "@/lib/types";

export const REFRESH_EVENT = "agenticroom:refresh";

/** Tells the workspace to reload the vault, so a new file shows up right away. */
export function refreshVault(): void {
  window.dispatchEvent(new Event(REFRESH_EVENT));
}

type Preview =
  | { kind: "text"; text: string; truncated: boolean; markdown: boolean }
  | { kind: "image" | "page" }
  | { kind: "none"; reason: string };

async function json<T>(response: Response): Promise<T> {
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "That did not work.");
  return data;
}

type Dropped = { files: File[]; folders: File[] };

/** Sorts what was dropped into plain files and folders. Must run during the drop event itself. */
function readDrop(event: DragEvent): Dropped {
  const dropped: Dropped = { files: [], folders: [] };
  const items = Array.from(event.dataTransfer.items || []);
  const files = Array.from(event.dataTransfer.files || []);
  files.forEach((file, index) => {
    const entry = items[index]?.kind === "file" ? items[index].webkitGetAsEntry?.() : null;
    (entry?.isDirectory ? dropped.folders : dropped.files).push(file);
  });
  return dropped;
}

/** Adds dropped folders as projects. Only the installed app knows a folder's real path. */
export async function addDroppedFolders(folders: File[]): Promise<string> {
  const desktop = bridge();
  if (!desktop?.pathForFile) throw new Error("Dropping a folder to add it as a project works in the installed app. Use Add a project instead.");
  let added = 0;
  for (const folder of folders) {
    const path = desktop.pathForFile(folder);
    if (!path) continue;
    await json(
      await fetch("/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) }),
    );
    added += 1;
  }
  if (added) refreshVault();
  return added === 1 ? "Added the folder as a project." : `Added ${added} folders as projects.`;
}

/** True for drags that carry files from outside the window (not text or links). */
export function dragHasFiles(event: { dataTransfer: DataTransfer | null }): boolean {
  return Array.from(event.dataTransfer?.types || []).includes("Files");
}

export function ProjectFiles({ projectId, files, truncated, allowGit = false }: { projectId: string; files: ProjectFile[]; truncated: boolean; allowGit?: boolean }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [creating, setCreating] = useState<"file" | "folder" | null>(null);
  const [name, setName] = useState("");
  const [status, setStatus] = useState<{ text: string; bad: boolean } | null>(null);
  const [over, setOver] = useState(false);
  const timer = useRef<number | null>(null);

  const say = (text: string, bad = false) => {
    setStatus({ text, bad });
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setStatus(null), bad ? 8000 : 3000);
  };
  useEffect(() => () => void (timer.current && window.clearTimeout(timer.current)), []);

  const failure = (err: unknown) => say(err instanceof Error ? err.message : "That did not work.", true);

  // The file being previewed may be gone after a refresh; fall back to no preview.
  const stillThere = selected !== null && files.some((file) => file.path === selected);
  useEffect(() => {
    if (!selected || !stillThere) {
      setPreview(null);
      return;
    }
    let live = true;
    setPreview(null);
    setPreviewError(null);
    fetch(`/api/projects/files?project=${encodeURIComponent(projectId)}&file=${encodeURIComponent(selected)}`)
      .then((response) => json<Preview>(response))
      .then((next) => live && setPreview(next))
      .catch((err: unknown) => live && setPreviewError(err instanceof Error ? err.message : "Could not read that file."));
    return () => {
      live = false;
    };
  }, [projectId, selected, stillThere]);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!creating) return;
    try {
      await json(
        await fetch("/api/projects/files", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ project: projectId, kind: creating, name }),
        }),
      );
      say(`Made ${name.trim()}.`);
      setCreating(null);
      setName("");
      refreshVault();
    } catch (err) {
      failure(err);
    }
  }

  async function drop(event: DragEvent) {
    setOver(false);
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const dropped = readDrop(event);
    try {
      if (dropped.files.length) {
        const form = new FormData();
        form.set("project", projectId);
        for (const file of dropped.files) form.append("files", file);
        const { added } = await json<{ added: string[] }>(await fetch("/api/projects/import", { method: "POST", body: form }));
        say(added.length === 1 ? `Added ${added[0]}.` : `Added ${added.length} files.`);
        refreshVault();
      }
      if (dropped.folders.length) say(await addDroppedFolders(dropped.folders));
    } catch (err) {
      failure(err);
    }
  }

  return (
    <div
      className={`space-y-2 ${over ? "rounded-md outline-2 -outline-offset-2 outline-primary/60 outline-dashed" : ""}`}
      onDragOver={(event) => {
        if (!dragHasFiles(event)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => void drop(event)}
    >
      <div className="flex flex-wrap items-center gap-1">
        <ShowInFolderButton projectId={projectId} label="Show folder" />
        <Button type="button" variant="ghost" size="xs" onClick={() => { setCreating("file"); setName(""); }}>
          <FilePlus />
          New file
        </Button>
        <Button type="button" variant="ghost" size="xs" onClick={() => { setCreating("folder"); setName(""); }}>
          <FolderPlus />
          New folder
        </Button>
      </div>
      <label className="flex items-start gap-2 text-[12px] leading-5">
        <input
          type="checkbox"
          className="mt-1"
          checked={allowGit}
          onChange={(event) =>
            void fetch("/api/projects", {
              method: "PATCH",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ projectId, allowGit: event.target.checked }),
            })
              .then((response) => json(response))
              .then(refreshVault, failure)
          }
        />
        <span>
          Allow git and gh
          <span className="block text-[11px] leading-4 text-muted-foreground">
            Claude Code can run any git or gh command in this project without asking, including push and opening pull requests. Codex needs no switch. Leave it off unless you trust the agents here.
          </span>
        </span>
      </label>
      {creating && (
        <form className="flex items-center gap-1" onSubmit={(event) => void create(event)}>
          <Input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && setCreating(null)}
            placeholder={creating === "file" ? "notes.md or docs/plan.md" : "folder name"}
            aria-label={creating === "file" ? "New file name" : "New folder name"}
            className="h-7 text-xs"
          />
          <Button type="submit" size="xs" disabled={!name.trim()}>
            Create
          </Button>
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Cancel" onClick={() => setCreating(null)}>
            <X />
          </Button>
        </form>
      )}
      {status && (
        <p role={status.bad ? "alert" : "status"} className={`text-[11px] ${status.bad ? "text-destructive" : "text-muted-foreground"}`}>
          {status.text}
        </p>
      )}
      <ul className="space-y-0.5 font-mono text-[12px]">
        {files.map((file) => {
          const isFolder = file.path.endsWith("/");
          const active = file.path === selected;
          return (
            <li key={file.path} className={`group flex items-center gap-0.5 ${active ? "bg-primary/10" : ""}`}>
              {isFolder ? (
                <span className="min-w-0 flex-1 truncate px-1 text-muted-foreground">{file.name}</span>
              ) : (
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate px-1 text-left hover:text-primary"
                  title="Preview this file"
                  onClick={() => setSelected(active ? null : file.path)}
                >
                  {file.name}
                </button>
              )}
              <span className="flex shrink-0 items-center opacity-50 group-hover:opacity-100 focus-within:opacity-100">
                {!isFolder && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    title="Open in its default app"
                    aria-label={`Open ${file.name} in its default app`}
                    onClick={() => void openInDefaultApp(projectId, file.path).catch(failure)}
                  >
                    <ExternalLink />
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  title="Copy the full path"
                  aria-label={`Copy the path of ${file.name}`}
                  onClick={() => void copyPath(projectId, file.path).then(() => say("Path copied."), failure)}
                >
                  <Copy />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  title={`Show in ${managerName()}`}
                  aria-label={`Show ${file.name} in ${managerName()}`}
                  onClick={() => void showInFolder(projectId, file.path).catch(failure)}
                >
                  <FolderOpen />
                </Button>
              </span>
            </li>
          );
        })}
        {files.length === 0 && <li className="text-muted-foreground">No files yet. Drop some here, or make a new one.</li>}
        {truncated && <li className="text-muted-foreground">Showing the first 400 files.</li>}
      </ul>
      {selected && stillThere && (
        <div className="rounded-md border bg-background/50">
          <div className="flex items-center justify-between gap-2 border-b px-2 py-1">
            <span className="truncate font-mono text-[11px] text-muted-foreground">{selected}</span>
            <Button type="button" variant="ghost" size="icon-xs" aria-label="Close preview" onClick={() => setSelected(null)}>
              <X />
            </Button>
          </div>
          <div className="max-h-80 overflow-auto p-2">
            {previewError && <p className="text-[12px] text-destructive">{previewError}</p>}
            {!preview && !previewError && <p className="text-[12px] text-muted-foreground">Loading…</p>}
            {preview?.kind === "none" && <p className="text-[12px] text-muted-foreground">{preview.reason}</p>}
            {preview?.kind === "image" && (
              // eslint-disable-next-line @next/next/no-img-element -- a project file served by this app, not a site asset.
              <img alt={selected} src={sitePath(projectId, selected)} className="max-w-full" />
            )}
            {preview?.kind === "page" && (
              <iframe
                title={selected}
                src={sitePath(projectId, selected)}
                sandbox="allow-scripts"
                className="h-72 w-full bg-white"
              />
            )}
            {preview?.kind === "text" && (
              <>
                {preview.markdown ? (
                  <MiniMarkdown text={preview.text} />
                ) : (
                  <pre className="font-mono text-[12px] leading-5 break-words whitespace-pre-wrap">{preview.text || "This file is empty."}</pre>
                )}
                {preview.truncated && <p className="mt-2 text-[11px] text-muted-foreground">Showing the first 200 KB. Use Open for the rest.</p>}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
