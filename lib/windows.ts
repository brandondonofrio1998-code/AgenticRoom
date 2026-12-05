// Geometry for the floating windows in the workspace. Pure functions, so the snapping
// rules can be tested without a browser.

export type Rect = { x: number; y: number; w: number; h: number };
export type Bounds = { w: number; h: number };
/** A line to draw while a window is about to snap: x or y position, and the span it covers. */
export type Guide = { axis: "x" | "y"; pos: number; from: number; to: number };
/** Which edge or corner is being pulled. */
export type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const MIN_W = 280;
export const MIN_H = 200;
/** Space kept between tiled windows and between a window and the edge of the workspace. */
export const GAP = 6;
/** How close, in pixels, an edge has to come before it locks on. */
export const SNAP = 14;

type Candidate = { pos: number; from: number; to: number };
/** Where a window's leading edge (left or top) and trailing edge (right or bottom) may lock. */
type Candidates = { lead: Candidate[]; trail: Candidate[] };

function candidates(axis: "x" | "y", others: Rect[], bounds: Bounds): Candidates {
  const size = axis === "x" ? bounds.w : bounds.h;
  const cross = axis === "x" ? bounds.h : bounds.w;
  const lead: Candidate[] = [{ pos: GAP, from: 0, to: cross }];
  const trail: Candidate[] = [{ pos: size - GAP, from: 0, to: cross }];
  for (const o of others) {
    const start = axis === "x" ? o.x : o.y;
    const length = axis === "x" ? o.w : o.h;
    const span = axis === "x" ? { from: o.y, to: o.y + o.h } : { from: o.x, to: o.x + o.w };
    // Line up with the neighbour's edges, or sit just beside it.
    lead.push({ pos: start, ...span }, { pos: start + length + GAP, ...span });
    trail.push({ pos: start + length, ...span }, { pos: start - GAP, ...span });
  }
  return { lead, trail };
}

/** Edges of a window only snap to a neighbour that overlaps it along the other axis (or nearly). */
function near(span: { from: number; to: number }, start: number, end: number, threshold: number): boolean {
  return span.from <= end + threshold && span.to >= start - threshold;
}

function best(
  edges: { pos: number; list: Candidate[] }[],
  start: number,
  end: number,
  threshold: number,
): { delta: number; candidate: Candidate } | null {
  let found: { delta: number; candidate: Candidate } | null = null;
  for (const edge of edges) {
    for (const candidate of edge.list) {
      if (!near(candidate, start, end, threshold)) continue;
      const delta = candidate.pos - edge.pos;
      if (Math.abs(delta) > threshold) continue;
      if (!found || Math.abs(delta) < Math.abs(found.delta)) found = { delta, candidate };
    }
  }
  return found;
}

function guide(axis: "x" | "y", pos: number, a: { from: number; to: number }, start: number, end: number): Guide {
  return { axis, pos, from: Math.min(a.from, start), to: Math.max(a.to, end) };
}

export function clampRect(rect: Rect, bounds: Bounds): Rect {
  const w = Math.max(Math.min(rect.w, Math.max(bounds.w - GAP * 2, MIN_W)), Math.min(MIN_W, bounds.w));
  const h = Math.max(Math.min(rect.h, Math.max(bounds.h - GAP * 2, MIN_H)), Math.min(MIN_H, bounds.h));
  const x = Math.min(Math.max(rect.x, 0), Math.max(bounds.w - w, 0));
  const y = Math.min(Math.max(rect.y, 0), Math.max(bounds.h - h, 0));
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** Moves a window, locking its edges to the workspace edges and to the other windows. */
export function snapMove(rect: Rect, others: Rect[], bounds: Bounds, threshold = SNAP): { rect: Rect; guides: Guide[] } {
  const next = clampRect(rect, bounds);
  const guides: Guide[] = [];
  const cx = candidates("x", others, bounds);
  const cy = candidates("y", others, bounds);
  const bx = best([{ pos: next.x, list: cx.lead }, { pos: next.x + next.w, list: cx.trail }], next.y, next.y + next.h, threshold);
  if (bx) {
    next.x += bx.delta;
    guides.push(guide("x", bx.candidate.pos, bx.candidate, next.y, next.y + next.h));
  }
  const by = best([{ pos: next.y, list: cy.lead }, { pos: next.y + next.h, list: cy.trail }], next.x, next.x + next.w, threshold);
  if (by) {
    next.y += by.delta;
    guides.push(guide("y", by.candidate.pos, by.candidate, next.x, next.x + next.w));
  }
  return { rect: clampRect(next, bounds), guides };
}

export type Layout = Record<string, Rect>;
type Line = { pos: number; from: number; to: number };

const overlapsY = (a: Rect, b: Rect) => a.y < b.y + b.h && b.y < a.y + a.h;
/** True when two windows share any area. Touching edges do not count. */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
/** The first pair of windows that overlap, or null when every window has its own space. */
export function findOverlap(layout: Layout): [string, string] | null {
  const ids = Object.keys(layout);
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) if (overlaps(layout[ids[i]], layout[ids[j]])) return [ids[i], ids[j]];
  }
  return null;
}

/**
 * Drags the right edge of window `id` by `dx`, treating the edge like a divider. Windows
 * lined up on the same edge move with it, and the windows just beyond it shrink or grow to
 * keep their gap. With nothing beyond, the window simply grows into free space. The edge
 * stops at minimum sizes and at windows that are in the way, so nothing ever overlaps.
 */
function dragEast(
  rects: Layout,
  id: string,
  dx: number,
  size: number,
  min: number,
  threshold: number,
): { rects: Layout; line: Line | null } {
  const a = rects[id];
  const right = a.x + a.w;
  const others = Object.keys(rects).filter((key) => key !== id);
  const beyond = others.filter((key) => {
    const gap = rects[key].x - right;
    return gap >= -1 && gap <= GAP + 4 && overlapsY(a, rects[key]);
  });
  const left = new Set<string>([id]);
  const far = new Set<string>(beyond);
  if (beyond.length > 0) {
    const edge = Math.min(...beyond.map((key) => rects[key].x));
    for (let grew = true; grew; ) {
      grew = false;
      for (const key of others) {
        if (left.has(key) || far.has(key)) continue;
        const r = rects[key];
        const touchesLeft = [...left].some((m) => overlapsY(rects[m], r));
        const touchesFar = [...far].some((m) => overlapsY(rects[m], r));
        if ((touchesLeft || touchesFar) && Math.abs(r.x + r.w - right) <= 3) {
          left.add(key);
          grew = true;
        } else if ((touchesLeft || touchesFar) && Math.abs(r.x - edge) <= 3) {
          far.add(key);
          grew = true;
        }
      }
    }
  }
  const gap = far.size > 0 ? Math.min(...[...far].map((key) => rects[key].x)) - right : 0;
  const rest = others.filter((key) => !left.has(key) && !far.has(key));
  let lo = Math.max(...[...left].map((key) => rects[key].x + min));
  let hi = far.size > 0 ? Math.min(...[...far].map((key) => rects[key].x + rects[key].w - min - gap)) : Math.max(size - GAP, right);
  for (const key of rest) {
    const o = rects[key];
    // In the way of a window on this side of the divider as it grows.
    for (const m of left) {
      if (overlapsY(rects[m], o) && o.x >= rects[m].x + rects[m].w - 1) hi = Math.min(hi, o.x - GAP);
    }
    // In the way of a window beyond the divider as it grows back towards this side.
    for (const m of far) {
      if (overlapsY(rects[m], o) && o.x + o.w <= rects[m].x + 1) lo = Math.max(lo, o.x + o.w + GAP - gap);
    }
  }
  let target = right + dx;
  let line: Line | null = null;
  if (far.size === 0 && threshold > 0) {
    const marks = [size - GAP];
    for (const key of rest) if (overlapsY(a, rects[key])) marks.push(rects[key].x - GAP, rects[key].x + rects[key].w);
    let nearest: number | null = null;
    for (const mark of marks) if (Math.abs(mark - target) <= threshold && (nearest === null || Math.abs(mark - target) < Math.abs(nearest - target))) nearest = mark;
    if (nearest !== null) {
      target = nearest;
      line = { pos: nearest, from: a.y, to: a.y + a.h };
    }
  }
  if (lo > hi) return { rects, line: null };
  const clamped = Math.min(Math.max(target, lo), hi);
  if (clamped !== target) line = null;
  const next: Layout = { ...rects };
  for (const key of left) next[key] = { ...rects[key], w: Math.round(clamped - rects[key].x) };
  for (const key of far) {
    const r = rects[key];
    const x = Math.round(clamped + gap);
    next[key] = { ...r, x, w: r.x + r.w - x };
  }
  return { rects: next, line };
}

const flipX = (r: Rect, size: number): Rect => ({ ...r, x: size - r.x - r.w });
const swapAxes = (r: Rect): Rect => ({ x: r.y, y: r.x, w: r.h, h: r.w });
const mapLayout = (layout: Layout, fn: (r: Rect) => Rect): Layout =>
  Object.fromEntries(Object.entries(layout).map(([key, r]) => [key, fn(r)]));

/**
 * Resizes a window from any edge or corner. Neighbours that share the dragged edge follow it
 * (they shrink or grow so the gap stays), and windows that are in the way stop it, so
 * windows never overlap. Returns the whole new layout and the guide lines to draw.
 */
export function resizeWindows(
  layout: Layout,
  id: string,
  edge: ResizeEdge,
  dx: number,
  dy: number,
  bounds: Bounds,
  threshold = SNAP,
): { layout: Layout; guides: Guide[] } {
  let current = layout;
  const guides: Guide[] = [];
  const keepFrom = (line: Line | null, axis: "x" | "y", flip: number | null) => {
    if (line) guides.push({ axis, pos: flip === null ? line.pos : flip - line.pos, from: line.from, to: line.to });
  };
  if (edge.includes("e")) {
    const out = dragEast(current, id, dx, bounds.w, MIN_W, threshold);
    current = out.rects;
    keepFrom(out.line, "x", null);
  }
  if (edge.includes("w")) {
    const out = dragEast(mapLayout(current, (r) => flipX(r, bounds.w)), id, -dx, bounds.w, MIN_W, threshold);
    current = mapLayout(out.rects, (r) => flipX(r, bounds.w));
    keepFrom(out.line, "x", bounds.w);
  }
  if (edge.includes("s")) {
    const out = dragEast(mapLayout(current, swapAxes), id, dy, bounds.h, MIN_H, threshold);
    current = mapLayout(out.rects, swapAxes);
    keepFrom(out.line, "y", null);
  }
  if (edge.includes("n")) {
    const out = dragEast(mapLayout(current, (r) => flipX(swapAxes(r), bounds.h)), id, -dy, bounds.h, MIN_H, threshold);
    current = mapLayout(out.rects, (r) => swapAxes(flipX(r, bounds.h)));
    keepFrom(out.line, "y", bounds.h);
  }
  return { layout: current, guides };
}

function area(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Where a dragged window lands when let go. In free space it stays put. A small overlap is
 * nudged clear. Otherwise it takes the place of the window it covers most, and that window
 * moves to where the dragged one started, so nothing ever overlaps.
 */
export function resolveDrop(
  layout: Layout,
  id: string,
  rect: Rect,
  bounds: Bounds,
): { layout: Layout; slot: Rect; swapWith: string | null } {
  const start = layout[id];
  const others = Object.keys(layout).filter((key) => key !== id);
  const hit = others.filter((key) => overlaps(rect, layout[key]));
  if (hit.length === 0) return { layout: { ...layout, [id]: rect }, slot: rect, swapWith: null };
  const total = hit.reduce((sum, key) => sum + area(rect, layout[key]), 0);
  if (hit.length === 1 && total < rect.w * rect.h * 0.2) {
    const o = layout[hit[0]];
    const options: Rect[] = [
      { ...rect, x: o.x - GAP - rect.w },
      { ...rect, x: o.x + o.w + GAP },
      { ...rect, y: o.y - GAP - rect.h },
      { ...rect, y: o.y + o.h + GAP },
    ]
      .filter((r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= bounds.w && r.y + r.h <= bounds.h)
      .filter((r) => others.every((key) => !overlaps(r, layout[key])))
      .sort((p, q) => Math.abs(p.x - rect.x) + Math.abs(p.y - rect.y) - (Math.abs(q.x - rect.x) + Math.abs(q.y - rect.y)));
    if (options[0]) return { layout: { ...layout, [id]: options[0] }, slot: options[0], swapWith: null };
  }
  const target = hit.reduce((best, key) => (area(rect, layout[key]) > area(rect, layout[best]) ? key : best), hit[0]);
  const slot = layout[target];
  return { layout: { ...layout, [id]: slot, [target]: start }, slot, swapWith: target };
}

export type TileKind = "grid" | "columns" | "rows" | "main-left" | "main-top";
export const TILE_KINDS: { kind: TileKind; label: string; hint: string }[] = [
  { kind: "grid", label: "Grid", hint: "Every window the same size" },
  { kind: "columns", label: "Columns", hint: "Side by side, full height" },
  { kind: "rows", label: "Rows", hint: "Stacked, full width" },
  { kind: "main-left", label: "Big left, stack right", hint: "The focused window gets the left side" },
  { kind: "main-top", label: "Big top, row below", hint: "The focused window gets the top" },
];

function cells(count: number, cols: number, box: Rect): Rect[] {
  const rows = Math.ceil(count / cols);
  const cellH = Math.floor((box.h - GAP * (rows - 1)) / rows);
  const rects: Rect[] = [];
  for (let i = 0; i < count; i += 1) {
    const row = Math.floor(i / cols);
    const inRow = row === rows - 1 ? count - row * cols : cols;
    const col = i - row * cols;
    const cellW = Math.floor((box.w - GAP * (inRow - 1)) / inRow);
    rects.push({ x: box.x + col * (cellW + GAP), y: box.y + row * (cellH + GAP), w: cellW, h: cellH });
  }
  return rects;
}

function fits(rects: Rect[], bounds: Bounds): boolean {
  return rects.every((r) => r.w >= MIN_W && r.h >= MIN_H && r.x >= 0 && r.y >= 0 && r.x + r.w <= bounds.w && r.y + r.h <= bounds.h);
}

/** Even grid with as few rows as fit; also the fallback for layouts that would be too small. */
function gridRects(count: number, bounds: Bounds): Rect[] {
  const box = { x: GAP, y: GAP, w: bounds.w - GAP * 2, h: bounds.h - GAP * 2 };
  let cols = count <= 3 ? count : Math.ceil(Math.sqrt(count));
  while (cols > 1 && (box.w - GAP * (cols - 1)) / cols < MIN_W) cols -= 1;
  return cells(count, cols, box);
}

/**
 * Lays `count` windows out in the chosen arrangement, filling the workspace with a gap
 * between them. For the "main" layouts, the first window is the big one. Falls back to the
 * grid when the chosen arrangement would make windows smaller than their minimum.
 */
export function tileRects(count: number, bounds: Bounds, kind: TileKind = "grid"): Rect[] {
  if (count <= 0) return [];
  const box = { x: GAP, y: GAP, w: bounds.w - GAP * 2, h: bounds.h - GAP * 2 };
  let rects: Rect[] | null = null;
  if (count === 1) rects = [box];
  else if (kind === "columns") rects = cells(count, count, box);
  else if (kind === "rows") rects = cells(count, 1, box);
  else if (kind === "main-left") {
    const mainW = Math.floor((box.w - GAP) * 0.62);
    const side = { x: box.x + mainW + GAP, y: box.y, w: box.w - mainW - GAP, h: box.h };
    rects = [{ x: box.x, y: box.y, w: mainW, h: box.h }, ...cells(count - 1, 1, side)];
  } else if (kind === "main-top") {
    const mainH = Math.floor((box.h - GAP) * 0.62);
    const below = { x: box.x, y: box.y + mainH + GAP, w: box.w, h: box.h - mainH - GAP };
    rects = [{ x: box.x, y: box.y, w: box.w, h: mainH }, ...cells(count - 1, count - 1, below)];
  }
  if (rects && fits(rects, bounds)) return rects;
  return gridRects(count, bounds);
}

/**
 * Finds room for a new window without overlapping any other: the first free spot that fits.
 * When the workspace is full it splits the biggest window in half, or re-tiles everything.
 * `changes` holds any existing windows that were resized to make room.
 */
export function placeWindow(
  existing: Layout,
  bounds: Bounds,
  size = { w: 440, h: 560 },
): { rect: Rect; changes: Layout } {
  const ids = Object.keys(existing);
  const rects = ids.map((key) => existing[key]);
  if (rects.length === 0) {
    return { rect: { x: GAP, y: GAP, w: Math.min(size.w, bounds.w - GAP * 2), h: Math.min(size.h, bounds.h - GAP * 2) }, changes: {} };
  }
  const xs = [GAP, ...rects.map((r) => r.x + r.w + GAP)].sort((p, q) => p - q);
  const ys = [GAP, ...rects.map((r) => r.y + r.h + GAP)].sort((p, q) => p - q);
  const sizes = [size, { w: 380, h: 440 }];
  for (const s of sizes) {
    const w = Math.min(s.w, bounds.w - GAP * 2);
    const h = Math.min(s.h, bounds.h - GAP * 2);
    for (const y of ys) {
      for (const x of xs) {
        if (x + w > bounds.w - GAP || y + h > bounds.h - GAP) continue;
        const spot = { x, y, w, h };
        if (rects.every((r) => !overlaps({ x: x - GAP, y: y - GAP, w: w + GAP * 2, h: h + GAP * 2 }, r))) return { rect: spot, changes: {} };
      }
    }
  }
  const biggest = [...ids].sort((p, q) => existing[q].w * existing[q].h - existing[p].w * existing[p].h);
  for (const key of biggest) {
    const r = existing[key];
    if (r.w >= r.h && r.w >= MIN_W * 2 + GAP) {
      const half = Math.floor((r.w - GAP) / 2);
      return { rect: { x: r.x + half + GAP, y: r.y, w: r.w - half - GAP, h: r.h }, changes: { [key]: { ...r, w: half } } };
    }
    if (r.h >= MIN_H * 2 + GAP) {
      const half = Math.floor((r.h - GAP) / 2);
      return { rect: { x: r.x, y: r.y + half + GAP, w: r.w, h: r.h - half - GAP }, changes: { [key]: { ...r, h: half } } };
    }
  }
  const all = tileRects(ids.length + 1, bounds);
  return {
    rect: all[ids.length],
    changes: Object.fromEntries(ids.map((key, index) => [key, all[index]])),
  };
}
