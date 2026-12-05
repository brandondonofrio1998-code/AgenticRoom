import fs from "node:fs";
import { inside } from "@/lib/paths";
import { ensureVault, listCanvases, readCanvas, readText, writeJson, writeText } from "@/lib/vault";

/** Notes are the Markdown files directly inside the vault's notes folder. */
function notePath(relative: string): string {
  if (!/^notes\/[^/\\]+\.md$/.test(relative) || relative.includes("\0")) throw new Error("That is not a note.");
  const absolute = inside(ensureVault(), relative);
  if (!fs.existsSync(absolute)) throw new Error("That note is no longer in the vault.");
  return relative;
}

/** A note's name is its first "# " heading, so renaming rewrites that line (or adds one). */
export function renameNote(relative: string, title: string): void {
  const file = notePath(relative);
  const name = title.replace(/\s+/g, " ").trim().slice(0, 48);
  if (!name) throw new Error("Give the note a name.");
  const body = readText(file);
  const next = /^#\s+.*$/m.test(body) ? body.replace(/^#\s+.*$/m, `# ${name}`) : `# ${name}\n\n${body}`;
  writeText(file, next);
  for (const { id } of listCanvases()) {
    const canvas = readCanvas(id);
    let changed = false;
    for (const node of canvas.nodes) {
      if (node.kind === "note" && node.notePath === file) {
        node.title = name;
        changed = true;
      }
    }
    if (changed) writeJson(`canvases/${canvas.id}.json`, canvas);
  }
}

/** Removes the note and every window that showed it, on every canvas. */
export function deleteNote(relative: string): void {
  const file = notePath(relative);
  fs.rmSync(inside(ensureVault(), file), { force: true });
  for (const { id } of listCanvases()) {
    const canvas = readCanvas(id);
    const gone = new Set(canvas.nodes.filter((node) => node.notePath === file).map((node) => node.id));
    if (gone.size === 0) continue;
    canvas.nodes = canvas.nodes.filter((node) => !gone.has(node.id));
    canvas.edges = canvas.edges.filter((edge) => !gone.has(edge.from) && !gone.has(edge.to));
    writeJson(`canvases/${canvas.id}.json`, canvas);
  }
}
