/* Framing: where the Map's camera goes when it opens, fits the map, or tells whether the whole map is in view. Pure:
 * the stage comes in as a Viewport value, so every rule here runs in Node.
 *
 *   const cam = mapHomeTarget(vp, lay, (id) => changed(id));
 */
import type { Camera, LayoutRect, Rect, Viewport } from "./app-types.ts";

const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));

/** The Map's zoom limits. */
export const kClamp = (k: number): number => clamp(k, 0.06, 3);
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

/** What the Map framing reads from a Map layout. */
export interface MapFrame {
  rects: ReadonlyMap<string, LayoutRect>;
  bounds: Rect;
  cardIds: readonly string[];
}

/** Does a Map camera take in the whole map (so the Overview minimap stays hidden)? */
export function camShowsAll(vp: Viewport, c: Camera, B: Rect): boolean {
  const hw = vp.uw / 2 / c.k;
  const hh = vp.uh / 2 / c.k;
  const tol = 24;
  return c.cx - hw <= tol && c.cy - hh <= tol && c.cx + hw >= B.w - tol && c.cy + hh >= B.h - tol;
}
/** Where the Map opens (and re-opens after a relayout): the whole map when it fits at a readable zoom; otherwise the
 *  readable floor, over the stretch holding the most changed boxes, clamped to the map. */
export function mapHomeTarget(vp: Viewport, lay: MapFrame, changed: (id: string) => boolean): Camera {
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
