import fs from "fs";
import path from "path";

/** The real location of a path, following links. A path that does not exist yet resolves through its nearest existing parent. */
function realPath(target: string): string {
  const missing: string[] = [];
  let current = target;
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(current), ...missing.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return target;
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

function within(base: string, target: string): boolean {
  return target === base || target.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
}

/** Resolve target against root and reject anything that leaves root, by name or through a symbolic link. */
export function inside(root: string, target: string): string {
  const base = path.resolve(root);
  const resolved = path.resolve(base, target);
  if (!within(base, resolved)) throw new Error("That path leaves the vault.");
  if (!within(realPath(base), realPath(resolved))) throw new Error("That path leaves the vault.");
  return resolved;
}

export function safeId(value: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(value)) {
    throw new Error("Use a short lowercase id.");
  }
  return value;
}
