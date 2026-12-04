// Geometry for the floating windows in the workspace. Pure functions, so the snapping
// rules can be tested without a browser.

export type Rect = { x: number; y: number; w: number; h: number };
export type Bounds = { w: number; h: number };
/** A line to draw while a window is about to snap: x or y position, and the span it covers. */
export type Guide = { axis: "x" | "y"; pos: number; from: number; to: number };
export type ResizeEdge = "e" | "s" | "se";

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

/** Resizes from the right edge, the bottom edge, or the corner, snapping the moving edge. */
export function snapResize(
  rect: Rect,
  edge: ResizeEdge,
  others: Rect[],
  bounds: Bounds,
  threshold = SNAP,
): { rect: Rect; guides: Guide[] } {
  const next = { ...rect };
  next.w = Math.max(MIN_W, Math.min(next.w, bounds.w - next.x));
  next.h = Math.max(MIN_H, Math.min(next.h, bounds.h - next.y));
  const guides: Guide[] = [];
  if (edge === "e" || edge === "se") {
    const right = next.x + next.w;
    const bx = best([{ pos: right, list: candidates("x", others, bounds).trail }], next.y, next.y + next.h, threshold);
    if (bx && right + bx.delta - next.x >= MIN_W) {
      next.w += bx.delta;
      guides.push(guide("x", bx.candidate.pos, bx.candidate, next.y, next.y + next.h));
    }
  }
  if (edge === "s" || edge === "se") {
    const bottom = next.y + next.h;
    const by = best([{ pos: bottom, list: candidates("y", others, bounds).trail }], next.x, next.x + next.w, threshold);
    if (by && bottom + by.delta - next.y >= MIN_H) {
      next.h += by.delta;
      guides.push(guide("y", by.candidate.pos, by.candidate, next.x, next.x + next.w));
    }
  }
  return { rect: clampRect(next, bounds), guides };
}

/** Lays every window out in an even grid that fills the workspace. */
export function tileRects(count: number, bounds: Bounds): Rect[] {
  if (count <= 0) return [];
  let cols = count <= 3 ? count : Math.ceil(Math.sqrt(count));
  while (cols > 1 && (bounds.w - GAP * (cols + 1)) / cols < MIN_W) cols -= 1;
  const rows = Math.ceil(count / cols);
  const cellH = Math.max(MIN_H, Math.floor((bounds.h - GAP * (rows + 1)) / rows));
  const rects: Rect[] = [];
  for (let i = 0; i < count; i += 1) {
    const row = Math.floor(i / cols);
    const inRow = row === rows - 1 ? count - row * cols : cols;
    const col = i - row * cols;
    const cellW = Math.floor((bounds.w - GAP * (inRow + 1)) / inRow);
    rects.push({ x: GAP + col * (cellW + GAP), y: GAP + row * (cellH + GAP), w: Math.max(MIN_W, cellW), h: cellH });
  }
  return rects;
}

/** Finds a spot for a new window: the first gap to the right of the others, or a cascade. */
export function placeRect(existing: Rect[], bounds: Bounds, size = { w: 440, h: 560 }): Rect {
  const w = Math.min(size.w, Math.max(MIN_W, bounds.w - GAP * 2));
  const h = Math.min(size.h, Math.max(MIN_H, bounds.h - GAP * 2));
  if (existing.length === 0) return { x: GAP, y: GAP, w, h };
  const right = Math.max(...existing.map((r) => r.x + r.w));
  if (right + GAP + w <= bounds.w - GAP) return { x: right + GAP, y: GAP, w, h };
  const step = 28;
  const n = existing.length % 8;
  return clampRect({ x: GAP + step * (n + 1), y: GAP + step * (n + 1), w, h }, bounds);
}
