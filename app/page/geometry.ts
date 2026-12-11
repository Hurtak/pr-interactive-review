/* Edge geometry shared by every layout: cubic Bézier segments ending where an arrowhead (tip, direction, length)
 * starts, made from ELK's orthogonal routes or as curves between boxes, and the sampling the edge labels and Lanes'
 * router use. Pure: no DOM, testable in Node. */
import type { CubicSeg, EdgeGeo, Point, Rect } from "./app-types.ts";
import type { AggregatedEdge } from "./core.ts";

const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));

/** ELK's orthogonal route as edge geometry: rounded corners, the line stopping where the arrowhead starts. */
export function polyGeometry(e: AggregatedEdge, pts: Point[]): EdgeGeo {
  const alen = e.remote ? 12.5 : 10;
  const n = pts.length;
  const tip = pts[n - 1];
  const prev = pts[n - 2];
  const sl = Math.hypot(tip.x - prev.x, tip.y - prev.y) || 1;
  const dir = { x: (tip.x - prev.x) / sl, y: (tip.y - prev.y) / sl };
  const trim = Math.min(alen, Math.max(0, sl - 1));
  const line = pts.slice(0, n - 1).concat([{ x: tip.x - dir.x * trim, y: tip.y - dir.y * trim }]);
  // Label spots: segment midpoints (and thirds of long runs), horizontal runs first, as Blueprint placed its tags.
  const cands: { x: number; y: number; score: number }[] = [];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 24) continue;
    const horiz = Math.abs(b.y - a.y) < 1;
    const fr = len > 130 ? [0.5, 0.28, 0.72] : [0.5];
    for (const f of fr) cands.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, score: len * (horiz ? 1.7 : 1) * (f === 0.5 ? 1 : 0.75) });
  }
  if (!cands.length) cands.push({ x: (line[0].x + tip.x) / 2, y: (line[0].y + tip.y) / 2, score: 0 });
  cands.sort((p, q) => q.score - p.score);
  return { segs: roundedSegs(line, 12), tip, dir, alen, cands: cands.slice(0, 9).map((c, i) => ({ x: c.x, y: c.y, base: i * 8 })) };
}
export const pt = (x: number, y: number): Point => ({ x, y });
export function lineSeg(a: Point, b: Point): CubicSeg {
  return { p0: a, c1: pt(a.x + (b.x - a.x) / 3, a.y + (b.y - a.y) / 3), c2: pt(a.x + (2 * (b.x - a.x)) / 3, a.y + (2 * (b.y - a.y)) / 3), p3: b };
}
export function quadSeg(a: Point, c: Point, b: Point): CubicSeg {
  return { p0: a, c1: pt(a.x + (2 * (c.x - a.x)) / 3, a.y + (2 * (c.y - a.y)) / 3), c2: pt(b.x + (2 * (c.x - b.x)) / 3, b.y + (2 * (c.y - b.y)) / 3), p3: b };
}
export function roundedSegs(pts: Point[], R: number): CubicSeg[] {
  const segs: CubicSeg[] = [];
  let cur = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const d2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const rr = Math.min(R, d1 / 2, d2 / 2);
    if (rr < 0.5) {
      segs.push(lineSeg(cur, p1));
      cur = p1;
      continue;
    }
    const a = pt(p1.x + ((p0.x - p1.x) / d1) * rr, p1.y + ((p0.y - p1.y) / d1) * rr);
    const b = pt(p1.x + ((p2.x - p1.x) / d2) * rr, p1.y + ((p2.y - p1.y) / d2) * rr);
    segs.push(lineSeg(cur, a), quadSeg(a, p1, b));
    cur = b;
  }
  segs.push(lineSeg(cur, pts[pts.length - 1]));
  return segs;
}

type BoxSide = "l" | "r" | "t" | "b";
const NORM: Record<BoxSide, Point> = { l: { x: -1, y: 0 }, r: { x: 1, y: 0 }, t: { x: 0, y: -1 }, b: { x: 0, y: 1 } };
/** Curves between boxes (Map's connections ELK could not route): side ports spread along each box side, one cubic
 *  curve per edge. */
export function curveEdgeGeometry(edges: AggregatedEdge[], rectOf: (id: string) => Rect | undefined): Map<string, EdgeGeo> {
  interface CurveWork {
    e: AggregatedEdge;
    sa: BoxSide;
    sb: BoxSide;
    p0: Point | null;
    p3: Point | null;
    segs?: CubicSeg[];
    tip?: Point;
    dir?: Point;
    alen?: number;
  }
  interface CurveEnd {
    g: CurveWork;
    end: 0 | 1;
    ox: number;
    oy: number;
  }
  const work = new Map<string, CurveWork>();
  const ends = new Map<string, Partial<Record<BoxSide, CurveEnd[]>>>();
  const addEnd = (id: string, side: BoxSide, item: CurveEnd): void => {
    let m = ends.get(id);
    if (!m) ends.set(id, (m = {}));
    (m[side] || (m[side] = [])).push(item);
  };
  for (const e of edges) {
    const A = rectOf(e.from);
    const B = rectOf(e.to);
    if (!A || !B) continue;
    const acx = A.x + A.w / 2, acy = A.y + A.h / 2, bcx = B.x + B.w / 2, bcy = B.y + B.h / 2;
    const gx = bcx >= acx ? B.x - (A.x + A.w) : A.x - (B.x + B.w);
    const gy = bcy >= acy ? B.y - (A.y + A.h) : A.y - (B.y + B.h);
    let sa: BoxSide, sb: BoxSide;
    if (gx >= gy) {
      sa = bcx >= acx ? "r" : "l";
      sb = sa === "r" ? "l" : "r";
    } else {
      sa = bcy >= acy ? "b" : "t";
      sb = sa === "b" ? "t" : "b";
    }
    const g: CurveWork = { e, sa, sb, p0: null, p3: null };
    work.set(e.id, g);
    addEnd(e.from, sa, { g, end: 0, ox: bcx, oy: bcy });
    addEnd(e.to, sb, { g, end: 1, ox: acx, oy: acy });
  }
  for (const [id, sides] of ends) {
    const R = rectOf(id)!;
    for (const side of Object.keys(sides) as BoxSide[]) {
      const list = sides[side]!;
      const horiz = side === "t" || side === "b";
      list.sort((u, w) => (horiz ? u.ox - w.ox : u.oy - w.oy));
      const len = horiz ? R.w : R.h;
      const inset = Math.min(len * 0.22, 26);
      list.forEach((it, i) => {
        const along = inset + ((len - 2 * inset) * (i + 1)) / (list.length + 1);
        const p =
          side === "l" ? { x: R.x, y: R.y + along } : side === "r" ? { x: R.x + R.w, y: R.y + along } : side === "t" ? { x: R.x + along, y: R.y } : { x: R.x + along, y: R.y + R.h };
        if (it.end === 0) it.g.p0 = p;
        else it.g.p3 = p;
      });
    }
  }
  const geo = new Map<string, EdgeGeo>();
  for (const [id, g] of work) {
    const p0 = g.p0!;
    const p3 = g.p3!;
    const alen = g.e.remote ? 12.5 : 10;
    const n0 = NORM[g.sa];
    const n3 = NORM[g.sb];
    const q3 = { x: p3.x + n3.x * alen, y: p3.y + n3.y * alen };
    const dist = Math.hypot(q3.x - p0.x, q3.y - p0.y);
    const m = clamp(dist * 0.42, 22, 260);
    geo.set(id, {
      segs: [{ p0, c1: { x: p0.x + n0.x * m, y: p0.y + n0.y * m }, c2: { x: q3.x + n3.x * m, y: q3.y + n3.y * m }, p3: q3 }],
      tip: p3,
      dir: { x: -n3.x, y: -n3.y },
      alen,
    });
  }
  return geo;
}
function segLen(s: CubicSeg): number {
  const ch = Math.hypot(s.p3.x - s.p0.x, s.p3.y - s.p0.y);
  const po = Math.hypot(s.c1.x - s.p0.x, s.c1.y - s.p0.y) + Math.hypot(s.c2.x - s.c1.x, s.c2.y - s.c1.y) + Math.hypot(s.p3.x - s.c2.x, s.p3.y - s.c2.y);
  return (ch + po) / 2;
}
/** Segment and local parameter at fraction t of the (approximate) length. */
function locate(g: EdgeGeo, t: number): [CubicSeg, number] {
  if (g.segs.length === 1) return [g.segs[0], t];
  if (!g.lens) {
    g.lens = g.segs.map(segLen);
    g.total = g.lens.reduce((a, b) => a + b, 0) || 1;
  }
  let d = clamp(t, 0, 1) * (g.total ?? 1);
  for (let i = 0; i < g.segs.length; i++) {
    const L = g.lens[i];
    if (d <= L || i === g.segs.length - 1) return [g.segs[i], L > 0 ? clamp(d / L, 0, 1) : 0];
    d -= L;
  }
  return [g.segs[g.segs.length - 1], 1];
}
export function bezAt(g: EdgeGeo, t: number): Point {
  const [s, u] = locate(g, t);
  const v = 1 - u;
  const a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, d = u * u * u;
  return { x: a * s.p0.x + b * s.c1.x + c * s.c2.x + d * s.p3.x, y: a * s.p0.y + b * s.c1.y + c * s.c2.y + d * s.p3.y };
}
export function bezTangent(g: EdgeGeo, t: number): Point {
  const [s, u] = locate(g, t);
  const v = 1 - u;
  const x = 3 * v * v * (s.c1.x - s.p0.x) + 6 * v * u * (s.c2.x - s.c1.x) + 3 * u * u * (s.p3.x - s.c2.x);
  const y = 3 * v * v * (s.c1.y - s.p0.y) + 6 * v * u * (s.c2.y - s.c1.y) + 3 * u * u * (s.p3.y - s.c2.y);
  const d = Math.hypot(x, y) || 1;
  return { x: x / d, y: y / d };
}
export function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}
