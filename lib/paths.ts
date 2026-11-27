import path from "path";

/** Resolve target against root and reject anything that leaves root. */
export function inside(root: string, target: string): string {
  const base = path.resolve(root);
  const resolved = path.resolve(base, target);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new Error("That path leaves the vault.");
  }
  return resolved;
}

export function safeId(value: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(value)) {
    throw new Error("Use a short lowercase id.");
  }
  return value;
}
