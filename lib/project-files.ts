import fs from "node:fs";
import path from "node:path";
import { inside, safeId } from "@/lib/paths";
import { listProjects, projectRoot } from "@/lib/vault";
import type { ProjectDoc } from "@/lib/types";

/** Files that run as programs when opened. "Open" never launches these; show them in the folder instead. */
const PROGRAM_TYPES = new Set([
  ".exe", ".msi", ".bat", ".cmd", ".com", ".scr", ".ps1", ".psm1", ".vbs", ".vbe", ".wsf", ".lnk", ".reg", ".cpl", ".hta",
  ".app", ".command", ".sh", ".bash", ".zsh", ".pkg", ".dmg", ".jar", ".desktop", ".appimage", ".run", ".workflow", ".terminal",
]);

export function isProgramFile(file: string): boolean {
  return PROGRAM_TYPES.has(path.extname(file).toLowerCase());
}

export const MAX_PREVIEW_BYTES = 200 * 1024;
export const MAX_IMPORT_FILES = 200;
export const MAX_IMPORT_BYTES = 100 * 1024 * 1024;

export function findProject(id: unknown): ProjectDoc {
  const project = listProjects().find((item) => item.id === safeId(String(id || "")));
  if (!project) throw new Error("That project is not in the vault.");
  return project;
}

/** Absolute path of a file or folder inside a project; an empty `file` means the project folder itself. */
export function projectTarget(project: ProjectDoc, file: string): string {
  if (file.includes("\0")) throw new Error("That file is not in the project.");
  const root = projectRoot(project);
  return file ? inside(root, file) : root;
}

const BAD_NAME = /[<>:"|?*\u0000-\u001f]/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** A name or relative path (like docs/plan.md) the person typed, checked so it works on every system. */
export function cleanRelative(value: unknown): string {
  const parts = String(value ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new Error("Give it a name.");
  if (parts.length > 8) throw new Error("That path is too deep.");
  for (const part of parts) {
    if (part === "." || part === ".." || BAD_NAME.test(part) || RESERVED.test(part) || /[. ]$/.test(part) || part.length > 120) {
      throw new Error(`"${part}" cannot be used as a file or folder name.`);
    }
  }
  return parts.join("/");
}

/** A project's own bookkeeping file stays out of the way inside the vault. */
function reserved(project: ProjectDoc, relative: string): boolean {
  return !project.path && relative.toLowerCase() === "project.json";
}

export function createEntry(project: ProjectDoc, kind: "file" | "folder", name: unknown, dir: unknown = ""): string {
  const relative = cleanRelative([String(dir || ""), String(name ?? "")].filter(Boolean).join("/"));
  if (reserved(project, relative)) throw new Error("That name is used by AgenticRoom. Pick another.");
  const target = projectTarget(project, relative);
  if (fs.existsSync(target)) throw new Error(`${relative} already exists.`);
  if (kind === "folder") {
    fs.mkdirSync(target, { recursive: true });
  } else {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, "", { flag: "wx" });
  }
  // A symbolic link in the middle of the path must not carry the new entry out of the project.
  projectTarget(project, relative);
  return relative;
}

/** Picks "name (2).ext" style names so an import never overwrites what is already there. */
export function freeName(folder: string, name: string): string {
  if (!fs.existsSync(path.join(folder, name))) return name;
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${stem} (${n})${ext}`;
    if (!fs.existsSync(path.join(folder, candidate))) return candidate;
  }
  throw new Error(`Too many copies of ${name}.`);
}

export async function importFiles(project: ProjectDoc, dir: string, files: File[]): Promise<string[]> {
  if (files.length === 0) throw new Error("Nothing to add.");
  if (files.length > MAX_IMPORT_FILES) throw new Error(`Add up to ${MAX_IMPORT_FILES} files at a time.`);
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_IMPORT_BYTES) throw new Error("That is more than 100 MB. Add the folder as a project instead.");
  const folder = dir ? projectTarget(project, cleanRelative(dir)) : projectTarget(project, "");
  fs.mkdirSync(folder, { recursive: true });
  // Check every name first, so one bad file cannot leave the others behind.
  const planned: { file: File; target: string }[] = [];
  const taken = new Set<string>();
  for (const file of files) {
    const leaf = cleanRelative(path.basename(file.name.replace(/\\/g, "/")));
    let name = freeName(folder, reserved(project, leaf) ? "project (2).json" : leaf);
    // Two files with the same name in one batch must not pick the same free name.
    for (let n = 2; taken.has(name) && n < 1000; n += 1) {
      const ext = path.extname(leaf);
      name = freeName(folder, `${leaf.slice(0, leaf.length - ext.length)} (${n})${ext}`);
    }
    taken.add(name);
    planned.push({ file, target: path.join(folder, name) });
  }
  const written: string[] = [];
  try {
    for (const { file, target } of planned) {
      fs.writeFileSync(target, Buffer.from(await file.arrayBuffer()), { flag: "wx" });
      written.push(target);
    }
  } catch (error) {
    // Undo what this batch wrote, so a failed import leaves nothing behind.
    for (const target of written) fs.rmSync(target, { force: true });
    throw error;
  }
  const root = projectTarget(project, "");
  return planned.map(({ target }) => path.relative(root, target).replace(/\\/g, "/"));
}

export type FilePreview =
  | { kind: "text"; text: string; truncated: boolean; markdown: boolean }
  | { kind: "image" | "page" }
  | { kind: "none"; reason: string };

const IMAGE_TYPES = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"]);

export function previewFile(target: string): FilePreview {
  const stat = fs.statSync(target);
  if (!stat.isFile()) return { kind: "none", reason: "That is a folder." };
  const ext = path.extname(target).toLowerCase();
  if (IMAGE_TYPES.has(ext)) return { kind: "image" };
  if (ext === ".html" || ext === ".htm") return { kind: "page" };
  const fd = fs.openSync(target, "r");
  try {
    const buffer = Buffer.alloc(Math.min(stat.size, MAX_PREVIEW_BYTES));
    fs.readSync(fd, buffer, 0, buffer.length, 0);
    if (buffer.includes(0)) return { kind: "none", reason: "This file is not text, so it cannot be previewed here. Use Open to see it in its own app." };
    return { kind: "text", text: buffer.toString("utf8"), truncated: stat.size > MAX_PREVIEW_BYTES, markdown: ext === ".md" || ext === ".markdown" };
  } finally {
    fs.closeSync(fd);
  }
}
