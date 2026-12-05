// Pure helpers for the Mac update flow (no Electron imports, so they can be tested with node:test).

export function newer(latest, current) {
  const a = String(latest).split(".").map(Number);
  const b = String(current).split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

// Picks the disk image that matches this Mac's chip.
export function pickDmg(release, arch) {
  const flavor = arch === "arm64" ? "mac-apple-silicon" : "mac-intel";
  return (release.assets || []).find((item) => item.name.includes(flavor) && item.name.endsWith(".dmg")) || null;
}

// Finds a file name in the folder that does not exist yet, so an older download is never overwritten.
export function freeName(base, exists) {
  if (!exists(base)) return base;
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : "";
  for (let i = 2; i < 1000; i += 1) {
    const name = `${stem} (${i})${ext}`;
    if (!exists(name)) return name;
  }
  return base;
}
