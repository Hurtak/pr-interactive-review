/* Framing: what a story step lights in a drawn layout, and where the camera goes, for a step, for the Map's home and for
 * Lanes' scroll-like camera. Pure: the stage comes in as a Viewport value (and the Map's Overview minimap as a rectangle
 * on it), so every rule here runs in Node.
 *
 *   const E = mapStepSets(model, lay, step.nodeIds);
 *   const cam = mapStepTarget(vp, lay, E, () => minimapRect);   // null when the filters removed every box of the step
 *   const cam2 = lanesShowMost(vp, rects, cam.k, lay.bounds);
 */
import type { Camera, LanesStepSets, LayoutRect, MapStepSets, Rect, Viewport } from "./app-types.ts";
import type { AggregatedEdge, PrModel, ViewProjection } from "./core.ts";
import { overlapArea } from "./geometry.ts";
import type { Mode } from "./nav.ts";

const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));

/** Zoom limits per mode: Lanes reads like a scroll box, so it never zooms far out. */
export const K_RANGE: Record<Mode, [number, number]> = {
  map: [0.06, 3],
  lanes: [0.45, 1.4],
  pseudo: [0.06, 3],
  patterns: [0.06, 3],
  migration: [0.06, 3],
};
export const kClamp = (k: number, mode: Mode): number => clamp(k, K_RANGE[mode][0], K_RANGE[mode][1]);
// Map's readable floor: zoomed out, the cards switch to 19px labels (k < 0.72), which render at ≥ 11.4px from k = 0.6 —
// the size a 15px label has at 0.76 — and stay clear of the 0.47 zoom where name tags replace box text.
export const MAP_READ_K = 0.6;

/** The bounding box of these drawn boxes, or null when none is drawn. */
export function boxOf(ids: Iterable<string>, rects: ReadonlyMap<string, Rect>): Rect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const id of ids) {
    const r = rects.get(id);
    if (!r) continue;
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
/** The camera that fits a box in the framing area with `pad` around it, at most `maxK`. */
export function fitTarget(vp: Viewport, box: Rect, maxK: number, pad: number): Camera {
  const k = clamp(Math.min((vp.uw - pad * 2) / Math.max(box.w, 1), (vp.uh - pad * 2) / Math.max(box.h, 1)), 0.06, maxK);
  return { cx: box.x + box.w / 2, cy: box.y + box.h / 2, k };
}
/** Slide the camera toward the diagram (bounds B) so it shows less empty canvas, while keeping `focus` in view. */
export function keepInBounds(vp: Viewport, t: Camera, focus: Rect, B: Rect): Camera {
  const hw = vp.uw / 2 / t.k;
  const hh = vp.uh / 2 / t.k;
  const axis = (c: number, half: number, b0: number, bl: number, f0: number, fl: number): number => {
    let x = c;
    if (half * 2 < bl) x = clamp(x, b0 + half - 20, b0 + bl - half + 20);
    else x = b0 + bl / 2;
    return clamp(x, f0 + fl - half + 16, f0 + half - 16);
  };
  const cx = axis(t.cx, hw, B.x, B.w, focus.x, focus.w);
  const cy = axis(t.cy, hh, B.y, B.h, focus.y, focus.h);
  return { cx: Number.isFinite(cx) ? cx : t.cx, cy: Number.isFinite(cy) ? cy : t.cy, k: t.k };
}
/** Where a world rectangle lands on the stage under a camera. */
export function onStage(vp: Viewport, r: Rect, c: Camera): Rect {
  return { x: vp.ox + (r.x - c.cx) * c.k, y: vp.oy + (r.y - c.cy) * c.k, w: r.w * c.k, h: r.h * c.k };
}

// ---------- Map ----------

/** What the Map framing reads from a Map layout. */
export interface MapFrame {
  rects: ReadonlyMap<string, LayoutRect>;
  frameSet: ReadonlySet<string>;
  edges: readonly AggregatedEdge[];
  bounds: Rect;
  cardIds: readonly string[];
  view: Pick<ViewProjection, "rep">;
}

/** Map: `top` is the drawn box of each of the step's nodes (what the camera frames and the name tags name): the node's
 *  own box, its stack, or the box it is folded into. `focus` adds what a frame among them holds when the step names
 *  that frame's node; a frame drawn only because a filter removed the node inside it lights alone. `near` is one
 *  connection away (with what a near frame holds). Also the connections among the focus and to its neighbours, and
 *  the frames around each set. Empty when the Map's filters removed every box of the step. */
export function mapStepSets(model: Pick<PrModel, "isDescendantOrSelf" | "node">, lay: MapFrame, nodeIds: readonly string[]): MapStepSets {
  const drawn = [...lay.rects.keys()];
  const add = (set: Set<string>, id: string): void => {
    set.add(id);
    if (lay.frameSet.has(id)) for (const k of drawn) if (model.isDescendantOrSelf(k, id)) set.add(k);
  };
  const focus = new Set<string>();
  const top: string[] = [];
  for (const id of nodeIds) {
    const rep = lay.view.rep(id);
    if (!rep) continue;
    if (!top.includes(rep)) top.push(rep);
    // The frame of an ancestor stands in for a node the filters removed: its other boxes are not the step's.
    if (rep === id || !lay.frameSet.has(rep)) add(focus, rep);
    else focus.add(rep);
  }
  const near = new Set<string>();
  const focusEdges = new Set<string>();
  const nearEdges = new Set<string>();
  for (const e of lay.edges) {
    const a = focus.has(e.from);
    const b = focus.has(e.to);
    if (a && b) focusEdges.add(e.id);
    else if (a || b) {
      nearEdges.add(e.id);
      add(near, a ? e.to : e.from);
    }
  }
  const around = (ids: Set<string>): Set<string> => new Set([...ids].flatMap((id) => model.node(id)!.ancestors));
  return { top, focus, near, focusEdges, nearEdges, frameFocus: around(focus), frameNear: around(near) };
}

/** Does a Map camera take in the whole map (so the Overview minimap stays hidden)? As the minimap decides it. */
export function camShowsAll(vp: Viewport, c: Camera, B: Rect): boolean {
  const hw = vp.uw / 2 / c.k;
  const hh = vp.uh / 2 / c.k;
  const tol = 24;
  return c.cx - hw <= tol && c.cy - hh <= tol && c.cx + hw >= B.w - tol && c.cy + hh >= B.h - tol;
}
/** Map: keep a step's boxes (`ids`, within `fb`) clear of the Overview minimap in the stage's bottom-left corner, which
 *  shows whenever the camera leaves part of the map out. Slide the view the least that clears them while every box
 *  stays in the framing area; failing that, frame them again in the room above or right of the minimap. `minimap` is
 *  where it sits on the stage (null while the stage is too narrow for it); it is asked only when it would show. */
export function clearOfMinimap(vp: Viewport, t: Camera, ids: readonly string[], fb: Rect, lay: Pick<MapFrame, "rects" | "bounds">, minimap: () => Rect | null): Camera {
  if (camShowsAll(vp, t, lay.bounds)) return t;
  const kr = minimap();
  if (!kr) return t;
  const m = 12;
  const ob = { x: kr.x - m, y: kr.y - m, w: kr.w + 2 * m, h: kr.h + 2 * m };
  const rects = ids.map((id) => lay.rects.get(id)).filter((r): r is LayoutRect => Boolean(r));
  const hit = rects.map((r) => onStage(vp, r, t)).filter((b) => overlapArea(b, ob) > 0);
  if (!hit.length) return t;
  const L = vp.ins.l, T = vp.ins.t, R = vp.ins.l + vp.uw, Bm = vp.ins.t + vp.uh;
  const f = onStage(vp, fb, t);
  const moves: { d: number; c: Camera }[] = [];
  const dx = Math.max(...hit.map((b) => ob.x + ob.w - b.x)); // the boxes move right, past the minimap
  if (f.x + f.w + dx <= R) moves.push({ d: dx, c: { cx: t.cx - dx / t.k, cy: t.cy, k: t.k } });
  const dy = Math.max(...hit.map((b) => b.y + b.h - ob.y)); // the boxes move up, above it
  if (f.y - dy >= T) moves.push({ d: dy, c: { cx: t.cx, cy: t.cy + dy / t.k, k: t.k } });
  if (moves.length) return moves.sort((a, b) => a.d - b.d)[0].c;
  // No slide keeps them all in view: zoom out into the larger free room (above the minimap, or right of it).
  const pad = 24;
  const rooms = [
    { x: L, y: T, w: R - L, h: ob.y - T },
    { x: ob.x + ob.w, y: T, w: R - ob.x - ob.w, h: Bm - T },
  ].filter((a) => a.w > 2 * pad && a.h > 2 * pad);
  let best: { k: number; sx: number; sy: number } | null = null;
  for (const a of rooms) {
    const k = clamp(Math.min((a.w - 2 * pad) / Math.max(fb.w, 1), (a.h - 2 * pad) / Math.max(fb.h, 1)), 0.06, 1.05);
    if (!best || k > best.k) best = { k, sx: a.x + a.w / 2, sy: a.y + a.h / 2 };
  }
  if (!best) return t;
  return { cx: fb.x + fb.w / 2 - (best.sx - vp.ox) / best.k, cy: fb.y + fb.h / 2 - (best.sy - vp.oy) / best.k, k: best.k };
}
/** Map: the camera for a highlight step: its boxes, with their neighbours when that keeps a readable zoom, slid toward
 *  the map and clear of the Overview minimap; null when none of its boxes is drawn. */
export function mapStepTarget(vp: Viewport, lay: MapFrame, E: MapStepSets, minimap: () => Rect | null): Camera | null {
  const fb = boxOf(E.top, lay.rects);
  if (!fb) return null;
  const t1 = fitTarget(vp, fb, 1.05, 30);
  const big = (id: string): boolean => lay.frameSet.has(id) && lay.rects.get(id)!.w * lay.rects.get(id)!.h >= fb.w * fb.h * 2;
  const ub = boxOf([...E.top, ...[...E.near].filter((id) => !big(id))], lay.rects);
  const t2 = ub ? fitTarget(vp, ub, 1.05, 24) : t1;
  return clearOfMinimap(vp, keepInBounds(vp, t2.k >= Math.min(t1.k, 0.95) * 0.9 ? t2 : t1, fb, lay.bounds), E.top, fb, lay, minimap);
}
/** Where the Map opens (and re-opens after a relayout): the whole map when it fits at a readable zoom; otherwise the
 *  readable floor, over the stretch holding the most changed boxes, clamped to the map. */
export function mapHomeTarget(vp: Viewport, lay: Pick<MapFrame, "rects" | "bounds" | "cardIds">, changed: (id: string) => boolean): Camera {
  const fit = fitTarget(vp, lay.bounds, 1.35, 0);
  if (fit.k >= MAP_READ_K) return fit;
  const k = MAP_READ_K;
  const vw = vp.uw / k;
  const vh = vp.uh / k;
  const B = lay.bounds;
  const clampAxis = (c: number, half: number, b0: number, bl: number): number => (half * 2 >= bl ? b0 + bl / 2 : clamp(c, b0 + half, b0 + bl - half));
  const changedIds = lay.cardIds.filter(changed);
  const ids = changedIds.length ? changedIds : lay.cardIds;
  const boxes = ids.map((id) => lay.rects.get(id)!);
  const bb = boxOf(ids, lay.rects) || B;
  const mid = { x: bb.x + bb.w / 2, y: bb.y + bb.h / 2 };
  let best: { n: number; d: number; cx: number; cy: number } | null = null;
  for (const c of [mid, ...boxes.map((r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 }))]) {
    const cx = clampAxis(c.x, vw / 2, B.x, B.w);
    const cy = clampAxis(c.y, vh / 2, B.y, B.h);
    const x0 = cx - vw / 2;
    const y0 = cy - vh / 2;
    let n = 0;
    for (const r of boxes) if (r.x >= x0 && r.y >= y0 && r.x + r.w <= x0 + vw && r.y + r.h <= y0 + vh) n++;
    const d = Math.hypot(cx - mid.x, cy - mid.y);
    if (!best || n > best.n || (n === best.n && d < best.d)) best = { n, d, cx, cy };
  }
  return { cx: best!.cx, cy: best!.cy, k };
}

// ---------- Lanes: the camera behaves like a scroll box, from the board's top-left, never past its edges ----------

/** Lanes: the boxes standing for a step's nodes (see Lanes.itemsFor). */
export function lanesStepSets(items: (id: string) => string[], nodeIds: readonly string[]): LanesStepSets {
  const focus = new Set(nodeIds.flatMap(items));
  return { top: [...focus], focus };
}
export function lanesClamp(vp: Viewport, t: Camera, B: Rect): Camera {
  const hw = vp.uw / 2 / t.k;
  const hh = vp.uh / 2 / t.k;
  const x0 = clamp(t.cx - hw, 0, Math.max(0, B.w - 2 * hw));
  const y0 = clamp(t.cy - hh, 0, Math.max(0, B.h - 2 * hh));
  return { cx: x0 + hw, cy: y0 + hh, k: t.k };
}
/** The camera whose window starts at (x0, y0). */
export function lanesAt(vp: Viewport, x0: number, y0: number, k: number, B: Rect): Camera {
  return lanesClamp(vp, { cx: x0 + vp.uw / 2 / k, cy: y0 + vp.uh / 2 / k, k }, B);
}
/** The camera that shows a world box with a margin: centred on it at 100% (or closer, when the viewer zoomed in to
 *  `curK`), zoomed out only as far as it needs, down to Lanes' floor; along an axis that still does not fit, from its
 *  start. */
export function lanesShow(vp: Viewport, b: Rect, curK: number, B: Rect): Camera {
  const m = 40;
  const k = kClamp(Math.min(Math.max(curK, 1), (vp.uw - 2 * m) / Math.max(b.w, 1), (vp.uh - 2 * m) / Math.max(b.h, 1)), "lanes");
  const axis = (p: number, len: number, room: number): number => (len * k <= room - 2 * m + 0.5 ? p + len / 2 : p - m / k + room / 2 / k);
  return lanesClamp(vp, { cx: axis(b.x, b.w, vp.uw), cy: axis(b.y, b.h, vp.uh), k }, B);
}
/** The camera for a set of boxes (a story step's): lanesShow on all of them when they fit at Lanes' zoom floor;
 *  otherwise, at that zoom, the window starting just before one of them that holds the most of them whole (the
 *  earliest such window on a tie). */
export function lanesShowMost(vp: Viewport, rects: readonly Rect[], curK: number, B: Rect): Camera | null {
  if (!rects.length) return null;
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const fb = { x: x0, y: y0, w: Math.max(...rects.map((r) => r.x + r.w)) - x0, h: Math.max(...rects.map((r) => r.y + r.h)) - y0 };
  const t = lanesShow(vp, fb, curK, B);
  const m = 40;
  const fitsX = fb.w * t.k <= vp.uw - 2 * m + 0.5;
  const fitsY = fb.h * t.k <= vp.uh - 2 * m + 0.5;
  if (fitsX && fitsY) return t;
  const vw = vp.uw / t.k;
  const vh = vp.uh / t.k;
  let best: { n: number; at: number; c: Camera } | null = null;
  for (const r of rects) {
    const c = lanesClamp(vp, { cx: fitsX ? t.cx : r.x - m / t.k + vw / 2, cy: fitsY ? t.cy : r.y - m / t.k + vh / 2, k: t.k }, B);
    const wx = c.cx - vw / 2;
    const wy = c.cy - vh / 2;
    let n = 0;
    for (const q of rects) if (q.x >= wx - 0.5 && q.y >= wy - 0.5 && q.x + q.w <= wx + vw + 0.5 && q.y + q.h <= wy + vh + 0.5) n++;
    if (!best || n > best.n || (n === best.n && wx + wy < best.at)) best = { n, at: wx + wy, c };
  }
  return best!.c;
}
