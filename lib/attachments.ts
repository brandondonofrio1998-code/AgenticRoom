import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { vaultRoot } from "@/lib/vault";
import type { ImageRef } from "@/lib/types";

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGES_PER_MESSAGE = 4;

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

/** Looks at the first bytes, not the file name, so only real PNG, JPEG, GIF and WebP pictures get in. */
export function sniffImage(bytes: Uint8Array): { ext: string; mime: string } | null {
  const at = (i: number) => bytes[i];
  const ascii = (from: number, to: number) => String.fromCharCode(...Array.from(bytes.slice(from, to)));
  if (bytes.length > 12) {
    if (at(0) === 0x89 && ascii(1, 4) === "PNG") return { ext: "png", mime: TYPES.png };
    if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return { ext: "jpg", mime: TYPES.jpg };
    if (ascii(0, 4) === "GIF8") return { ext: "gif", mime: TYPES.gif };
    if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { ext: "webp", mime: TYPES.webp };
  }
  return null;
}

function folder(): string {
  const dir = path.join(vaultRoot(), "attachments");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function cleanName(name: string, ext: string): string {
  const stem = name.replace(/\.[^.]*$/, "").replace(/[^A-Za-z0-9 _-]+/g, "").trim().slice(0, 40) || "photo";
  return `${stem}.${ext}`;
}

/** Saves one picture in the vault. Throws a sentence the person can read when it is not a usable picture. */
export function saveImage(name: string, bytes: Uint8Array): ImageRef {
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error(`${name || "That picture"} is over 8 MB. Pick a smaller one.`);
  const kind = sniffImage(bytes);
  if (!kind) throw new Error(`${name || "That file"} is not a PNG, JPEG, GIF or WebP picture.`);
  const id = randomUUID().replace(/-/g, "").slice(0, 16);
  fs.writeFileSync(path.join(folder(), `${id}.${kind.ext}`), bytes, { flag: "wx" });
  return { id, name: cleanName(name, kind.ext), mime: kind.mime };
}

function fileFor(id: string): string | null {
  if (!/^[a-f0-9]{16}$/.test(id)) return null;
  for (const ext of Object.keys(TYPES)) {
    const file = path.join(folder(), `${id}.${ext}`);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

export function readImage(id: string): { bytes: Buffer; mime: string } | null {
  const file = fileFor(id);
  if (!file) return null;
  return { bytes: fs.readFileSync(file), mime: TYPES[path.extname(file).slice(1)] };
}

/** A picture the model can be sent: its type and base64 data. */
export type LoadedImage = ImageRef & { base64: string; file: string };

/** Looks up the ids the browser sent. Unknown ids are an error, so a picture is never silently dropped. */
export function loadImages(ids: unknown): LoadedImage[] {
  if (ids === undefined || ids === null) return [];
  if (!Array.isArray(ids)) throw new Error("Those pictures were not understood.");
  if (ids.length > MAX_IMAGES_PER_MESSAGE) throw new Error(`Attach at most ${MAX_IMAGES_PER_MESSAGE} pictures at a time.`);
  return ids.map((raw) => {
    const id = String(raw);
    const file = fileFor(id);
    if (!file) throw new Error("A picture you attached is no longer in the vault. Attach it again.");
    const ext = path.extname(file).slice(1);
    return { id, name: `photo.${ext}`, mime: TYPES[ext], base64: fs.readFileSync(file).toString("base64"), file };
  });
}

/**
 * Claude Code and Codex read pictures from disk. Copy them into the project's hidden
 * `.agenticroom/attachments` folder, where both are allowed to look, and return the paths.
 */
export function copyIntoProject(images: ImageRef[], projectFolder: string): string[] {
  const dir = path.join(projectFolder, ".agenticroom", "attachments");
  fs.mkdirSync(dir, { recursive: true });
  // Keep pictures out of the person's git history.
  const ignore = path.join(projectFolder, ".agenticroom", ".gitignore");
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, "*\n");
  return images.map((image) => {
    const source = fileFor(image.id);
    if (!source) throw new Error("A picture you attached is no longer in the vault. Attach it again.");
    const target = path.join(dir, `${image.id}-${cleanName(image.name, path.extname(source).slice(1))}`.replace(/ /g, "_"));
    if (!fs.existsSync(target)) fs.copyFileSync(source, target);
    return target;
  });
}

export function toRefs(images: LoadedImage[]): ImageRef[] {
  return images.map(({ id, name, mime }) => ({ id, name, mime }));
}
