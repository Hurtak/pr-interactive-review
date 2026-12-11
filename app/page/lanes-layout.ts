/* Lanes layout: one swimlane per concept (then "Other"), columns by dependency rank, barycentre order within each
 * column. Under a concept lens the focused lane opens and gathers every box of its concept ("guests" keep a tag of their
 * home lane), the other lanes fold to strips of chips and pips (a run too dense for two rows folds into a "+N" marker),
 * and columns with nothing relevant narrow. Connections spread along box sides and, where a curve would cross boxes,
 * route along the channels between lanes. Pure: it reads a view and measures text through the adapter it is given, so
 * it runs in Node.
 *
 *   const lanes = createLanes(model, { width: (text, style) => ... });
 *   const base = lanes.base(model.view({ level }));                       // per level: ranks, columns, rows
 *   const lg = lanes.geometry(base, model.view({ level, concept }), lanes.focusOf(concept));
 */
import type {
  ChannelBand,
  EdgeGeo,
  LaneBand,
  LaneBase,
  LaneBaseLane,
  LaneDef,
  LaneEdge,
  LaneGeometry,
  LaneItem,
  LayoutRect,
  MoreMarker,
  Point,
  Rect,
} from "./app-types.ts";
import type { AggregatedEdge, MatchState, ModelNode, PrModel, StatusCounts, ViewProjection } from "./core.ts";
import { bezAt, lineSeg, pt } from "./geometry.ts";

export const LC = {
  BOX_W: 240, BOX_H: 64, PORT_H: 50, COL_GAP: 84, ROW_GAP: 12, PAD_X: 32, PAD_R: 64, LANE_PAD: 18, STRIP_H: 44, TOP_H: 48,
  EMPTY_H: 58, BOTTOM: 110, PIP: 11, CHIP_H: 24, STRIP_GAP: 5, FIT_COLS: 4, NARROW: 56, MORE_H: 16,
};
/** Lanes' "+N" markers have ids no node can have. */
export const MORE_PREFIX = "+more:";
export const isMore = (id: unknown): id is string => typeof id === "string" && id.startsWith(MORE_PREFIX);
export const COL_PITCH = LC.BOX_W + LC.COL_GAP;
export const ROW_PITCH = LC.BOX_H + LC.ROW_GAP;

const emptyCounts = (): StatusCounts => ({ added: 0, modified: 0, removed: 0, unchanged: 0 });

/** The text widths the layout needs: a chip's label and a "+N" marker. The page measures with its canvas and fonts. */
export interface LaneText {
  width(text: string, style: "chip" | "more"): number;
}

/** What a lanes layout carries for itemsFor. */
export interface LanesDrawn {
  base: LaneBase;
  lg: LaneGeometry;
  view: ViewProjection;
}

export interface Lanes {
  /** Every lane in board order: one per concept, then "Other". */
  defs: LaneDef[];
  /** The lane a concept lens opens, or null (all concepts, or a concept without a lane). */
  focusOf(concept: string): number | null;
  /** Ranks, shared columns and barycentre order (per level, independent of the focused concept). */
  base(view: ViewProjection): LaneBase;
  /** Box, chip and pip rectangles, lane bands, columns and routed connections for a focus. */
  geometry(base: LaneBase, view: ViewProjection, focus: number | null): LaneGeometry;
  /** The boxes that stand for a node: itself, its representative, or the visible parts of a container; a box folded
   *  into a "+N" marker is represented by the marker. */
  itemsFor(lay: LanesDrawn, id: string): string[];
}

export function createLanes(model: Pick<PrModel, "concepts" | "nodes" | "node" | "isDescendantOrSelf">, text: LaneText): Lanes {
  const laneDefs: LaneDef[] = model.concepts
    .filter((c) => c.id !== "all")
    .map((c, i) => ({ key: c.id, label: c.label, description: c.description, idx: i, concept: true }));
  const OTHER_LANE: LaneDef = { key: "__other", label: "Other", description: "Boxes with no concept tag.", idx: laneDefs.length, concept: false };
  const allLaneDefs: LaneDef[] = [...laneDefs, OTHER_LANE];
  const laneIdxOf = new Map<string, number>(laneDefs.map((l) => [l.key, l.idx]));
  const laneOf = (n: ModelNode): number => (n.primaryConcept && laneIdxOf.has(n.primaryConcept) ? laneIdxOf.get(n.primaryConcept)! : OTHER_LANE.idx);
  const ordIndex = new Map<string, number>([...model.nodes.keys()].map((id, i) => [id, i]));
  const chipWCache = new Map<string, number>();
  function chipW(n: ModelNode): number {
    if (!chipWCache.has(n.id)) chipWCache.set(n.id, Math.max(48, Math.min(170, Math.ceil(text.width(n.label, "chip") + 36))));
    return chipWCache.get(n.id)!;
  }
  /** Ranks, shared columns and barycentre order (per level, independent of the focused concept). */
  function computeLaneBase(view: ViewProjection): LaneBase {
    const items = new Map<string, LaneItem>();
    const add = (n: ModelNode, port: boolean): void => {
      items.set(n.id, { id: n.id, node: n, port, lane: laneOf(n), ord: ordIndex.get(n.id) ?? 0 });
    };
    view.leaves.forEach((n) => add(n, false));
    for (const e of view.edges) for (const id of [e.from, e.to]) {
      const nd = model.node(id);
      if (!items.has(id) && nd) add(nd, true);
    }
    const list = [...items.values()].sort((a, b) => a.ord - b.ord);
    for (const it of list) if (it.port) it.inside = view.leaves.filter((l) => l.ancestors.includes(it.id)).length;
    const edges = view.edges.filter((e) => items.has(e.from) && items.has(e.to));
    const out = new Map<string, AggregatedEdge[]>(list.map((it) => [it.id, []]));
    const nbrs = new Map<string, string[]>(list.map((it) => [it.id, []]));
    for (const e of edges) {
      out.get(e.from)!.push(e);
      nbrs.get(e.from)!.push(e.to);
      nbrs.get(e.to)!.push(e.from);
    }
    // break cycles (DFS back edges)
    const mark = new Map<string, number>();
    const back = new Set<string>();
    const dfs = (v: string): void => {
      mark.set(v, 1);
      for (const e of out.get(v)!) {
        const m = mark.get(e.to);
        if (m === 1) back.add(e.id);
        else if (!m) dfs(e.to);
      }
      mark.set(v, 2);
    };
    list.forEach((it) => {
      if (!mark.get(it.id)) dfs(it.id);
    });
    const succ = new Map<string, string[]>(list.map((it) => [it.id, []]));
    const pred = new Map<string, string[]>(list.map((it) => [it.id, []]));
    for (const e of edges)
      if (!back.has(e.id)) {
        succ.get(e.from)!.push(e.to);
        pred.get(e.to)!.push(e.from);
      }
    // longest path ranks
    const indeg = new Map<string, number>(list.map((it) => [it.id, pred.get(it.id)!.length]));
    const topo = list.filter((it) => !indeg.get(it.id)).map((it) => it.id);
    for (let i = 0; i < topo.length; i++)
      for (const w of succ.get(topo[i])!) {
        const nextDeg = indeg.get(w)! - 1;
        indeg.set(w, nextDeg);
        if (!nextDeg) topo.push(w);
      }
    const rank = new Map<string, number>(list.map((it) => [it.id, 0]));
    for (const v of topo) for (const w of succ.get(v)!) rank.set(w, Math.max(rank.get(w)!, rank.get(v)! + 1));
    // pull pure sources right next to their first consumer
    for (let i = topo.length - 1; i >= 0; i--) {
      const v = topo[i];
      const s = succ.get(v)!;
      if (!pred.get(v)!.length && s.length) rank.set(v, Math.max(0, Math.min(...s.map((w) => rank.get(w)!)) - 1));
    }
    const connected = (it: LaneItem): boolean => nbrs.get(it.id)!.length > 0;
    let maxRank = -1;
    for (const it of list) if (connected(it)) maxRank = Math.max(maxRank, rank.get(it.id)!);
    let cols = maxRank + 1;
    const laneItems: LaneItem[][] = allLaneDefs.map(() => []);
    list.forEach((it) => laneItems[it.lane].push(it));
    laneItems.forEach((arr) => {
      const iso = arr.filter((it) => !connected(it)).length;
      if (iso) cols = Math.max(cols, Math.min(LC.FIT_COLS, Math.ceil(Math.sqrt(iso * 1.6))));
    });
    cols = Math.max(cols, 1);
    const lanes: LaneBaseLane[] = allLaneDefs.map((def, li) => ({ def, li, cells: new Map<number, string[]>(), rows: 0, counts: emptyCounts(), n: 0, related: 0 }));
    const push = (L: LaneBaseLane, r: number, id: string): void => {
      let cell = L.cells.get(r);
      if (!cell) L.cells.set(r, (cell = []));
      cell.push(id);
    };
    for (const it of list) if (connected(it)) push(lanes[it.lane], rank.get(it.id)!, it.id);
    for (const it of list)
      if (!connected(it)) {
        const L = lanes[it.lane];
        let best = 0;
        let bestN = Infinity;
        for (let r = 0; r < cols; r++) {
          const n = (L.cells.get(r) || []).length;
          if (n < bestN) (best = r), (bestN = n);
        }
        rank.set(it.id, best);
        push(L, best, it.id);
      }
    for (const it of list)
      if (!it.port) {
        lanes[it.lane].counts[it.node.status]++;
        lanes[it.lane].n++;
      }
    lanes.forEach((L) => (L.rows = Math.max(0, ...[...L.cells.values()].map((c) => c.length))));
    for (const L of lanes) L.related = L.def.concept ? list.filter((it) => !it.port && it.lane !== L.def.idx && it.node.conceptsDeep.has(L.def.key)).length : 0;
    // global slot positions -> barycentre ordering within (lane, column) + vertical offset of each cell stack
    const laneStart: number[] = [];
    let acc = 0;
    lanes.forEach((L, i) => {
      laneStart[i] = acc;
      acc += Math.max(L.rows, 1) + 1;
    });
    const off = new Map<string, number>();
    const pos = new Map<string, number>();
    lanes.forEach((L, li) => L.cells.forEach((cell) => cell.forEach((id, i) => pos.set(id, laneStart[li] + i))));
    const mean = (ids: string[]): number => ids.reduce((s, id) => s + pos.get(id)!, 0) / ids.length;
    const colsIdx = [...Array(cols).keys()];
    for (let iter = 0; iter < 8; iter++) {
      const rs = iter % 2 ? colsIdx.slice().reverse() : colsIdx;
      for (const r of rs)
        lanes.forEach((L, li) => {
          const cell = L.cells.get(r);
          if (!cell) return;
          if (cell.length > 1) {
            const bc = new Map(cell.map((id) => [id, nbrs.get(id)!.length ? mean(nbrs.get(id)!) : pos.get(id)!]));
            cell.sort((a, b) => bc.get(a)! - bc.get(b)! || pos.get(a)! - pos.get(b)!);
          }
          const key = li + ":" + r;
          if (L.rows > cell.length) {
            const all = cell.flatMap((id) => nbrs.get(id)!);
            if (all.length) {
              const want = Math.round(mean(all) - laneStart[li] - (cell.length - 1) / 2);
              off.set(key, Math.max(0, Math.min(L.rows - cell.length, want)));
            }
          }
          const o = off.get(key) || 0;
          cell.forEach((id, i) => pos.set(id, laneStart[li] + o + i));
        });
    }
    const row = new Map<string, number>();
    lanes.forEach((L, li) => L.cells.forEach((cell, r) => cell.forEach((id, i) => row.set(id, (off.get(li + ":" + r) || 0) + i))));
    const shown = lanes.filter((L) => L.def.concept || L.n > 0 || L.cells.size > 0);
    return { items, list, edges, back, rank, row, pos, cols, lanes: shown };
  }
  /** Geometry for a focus: the focused lane opens and gathers every box of its concept ("guests" keep a tag of their home
   *  lane); other lanes collapse to strips of chips and pips; columns with nothing relevant fold to a narrow strip. */
  function computeLaneGeometry(base: LaneBase, view: ViewProjection, focus: number | null): LaneGeometry {
    const isRel = (st: MatchState | undefined): boolean => st === "match" || st === "context";
    const rects = new Map<string, LayoutRect>();
    const guests = new Map<string, number>();
    const more = new Map<string, MoreMarker>(); // "+N" markers: id -> { ids, lane, col }
    const alias = new Map<string, string>(); // item folded into a marker -> marker id
    const at = (id: string): string => alias.get(id) || id;
    if (focus !== null) {
      const matchedEnds = new Set<string>();
      for (const e of view.edges) if (e.matched) matchedEnds.add(e.from).add(e.to);
      for (const it of base.list) if (it.lane !== focus && view.state.get(it.id) === "match" && (!it.port || matchedEnds.has(it.id))) guests.set(it.id, it.lane);
    }
    let y = LC.TOP_H;
    const lanes: LaneBand[] = base.lanes.map((L) => {
      const collapsed = focus !== null && L.def.idx !== focus;
      const focused = focus !== null && L.def.idx === focus;
      const cells = new Map<number, string[]>();
      for (const [r, cell] of L.cells) {
        const ids = cell.filter((id) => !guests.has(id));
        if (ids.length) cells.set(r, ids);
      }
      let packed = false;
      if (focused && guests.size) {
        for (const id of guests.keys()) {
          const r = base.rank.get(id)!;
          let list = cells.get(r);
          if (!list) cells.set(r, (list = []));
          list.push(id);
        }
        for (const cell of cells.values()) cell.sort((a, b) => base.pos.get(a)! - base.pos.get(b)!);
        packed = true;
      }
      const rows = packed ? Math.max(0, ...[...cells.values()].map((c) => c.length)) : L.rows;
      const h = collapsed ? LC.STRIP_H : rows ? LC.LANE_PAD * 2 + rows * LC.BOX_H + (rows - 1) * LC.ROW_GAP : LC.EMPTY_H;
      const g: LaneBand = { key: L.def.key, def: L.def, L, cells, rows, packed, collapsed, focused, y, h, rel: 0, ctx: 0, guests: 0 };
      y += h;
      return g;
    });
    for (const lane of guests.values()) {
      const g = lanes.find((x) => x.def.idx === lane);
      if (g) g.rel++;
    }
    const focusLane = lanes.find((g) => g.focused);
    if (focusLane) focusLane.guests = guests.size;
    const active: boolean[] = new Array<boolean>(base.cols).fill(focus === null);
    if (focus !== null)
      for (const g of lanes) for (const [r, cell] of g.cells) if (g.focused || cell.some((id) => isRel(view.state.get(id)))) active[r] = true;
    const colX: number[] = [];
    let cx = LC.PAD_X;
    for (let r = 0; r < base.cols; r++) {
      colX[r] = cx;
      cx += active[r] ? COL_PITCH : LC.NARROW;
    }
    const width = Math.max(cx - (active[base.cols - 1] ? LC.COL_GAP : 0) + LC.PAD_R, 480);

    for (const g of lanes) {
      for (const [r, cell] of g.cells) {
        const x0 = colX[r];
        if (!g.collapsed) {
          cell.forEach((id, i) => {
            const it = base.items.get(id)!;
            const top = g.y + LC.LANE_PAD + (g.packed ? i : base.row.get(id)!) * ROW_PITCH;
            const h = it.port ? LC.PORT_H : LC.BOX_H;
            rects.set(id, { x: x0, y: top + (LC.BOX_H - h) / 2, w: LC.BOX_W, h, mode: it.port ? "port" : "box", col: r, guest: guests.has(id) });
          });
          continue;
        }
        const ids = cell.slice().sort((a, b) => base.row.get(a)! - base.row.get(b)!);
        const ent = ids.map((id) => {
          const rel = isRel(view.state.get(id));
          if (rel && !base.items.get(id)!.port) g.ctx++;
          return { id, chip: rel && active[r], w: rel && active[r] ? chipW(base.items.get(id)!.node) : LC.PIP };
        });
        const maxW = active[r] ? LC.BOX_W + LC.COL_GAP - 24 : LC.NARROW - 14;
        const gap0 = LC.STRIP_GAP;
        const total = (gap: number): number => ent.reduce((s, e) => s + e.w, 0) + gap * (ent.length - 1);
        for (let i = ent.length - 1; i >= 0 && total(gap0) > maxW; i--)
          if (ent[i].chip) {
            ent[i].chip = false;
            ent[i].w = LC.PIP;
          }
        if (ent.some((e) => e.chip)) {
          let gap = gap0;
          if (total(gap) > maxW && ent.length > 1) gap = Math.max(1, gap - (total(gap) - maxW) / (ent.length - 1));
          let x = x0;
          for (const e of ent) {
            const h = e.chip ? LC.CHIP_H : LC.PIP;
            rects.set(e.id, { x, y: g.y + (LC.STRIP_H - h) / 2, w: e.w, h, mode: e.chip ? "chip" : "pip", col: r });
            x += e.w + gap;
          }
        } else {
          // pips only: up to two rows at full pitch, never squeezed onto each other
          const n = ent.length;
          const pitch = LC.PIP + gap0;
          const per0 = Math.max(1, Math.floor((maxW + gap0) / pitch));
          if (n <= per0 * 2) {
            const rowsN = Math.min(2, Math.ceil(n / per0));
            const per = Math.ceil(n / rowsN);
            const yTop = g.y + (LC.STRIP_H - (rowsN * LC.PIP + (rowsN - 1) * 4)) / 2;
            ent.forEach((e, i) => rects.set(e.id, { x: x0 + (i % per) * pitch, y: yTop + Math.floor(i / per) * (LC.PIP + 4), w: LC.PIP, h: LC.PIP, mode: "pip", col: r }));
          } else {
            // A run too dense for two rows: the first pips stay (boxes the focus touches first), the rest fold into one "+N"
            // marker that edges attach to; clicking it opens the lane.
            const mw = Math.min(maxW, Math.ceil(text.width(`+${n}`, "more") + 14));
            const cap1 = Math.max(0, Math.floor((maxW - mw) / pitch));
            const keepN = Math.min(n - 1, per0 + cap1);
            const order = ent.map((e, i) => ({ e, i, rel: isRel(view.state.get(e.id)) ? 0 : 1 })).sort((p, q) => p.rel - q.rel || p.i - q.i);
            const keep = new Set(order.slice(0, keepN).map((o) => o.e.id));
            const shown = ent.filter((e) => keep.has(e.id));
            const hidden = ent.filter((e) => !keep.has(e.id)).map((e) => e.id);
            const yTop = g.y + (LC.STRIP_H - (LC.PIP + 4 + LC.MORE_H)) / 2;
            const y1 = yTop + LC.PIP + 4;
            shown.forEach((e, i) => {
              const row = i < per0 ? 0 : 1;
              const col = row ? i - per0 : i;
              rects.set(e.id, { x: x0 + col * pitch, y: row ? y1 + (LC.MORE_H - LC.PIP) / 2 : yTop, w: LC.PIP, h: LC.PIP, mode: "pip", col: r });
            });
            const moreId = `${MORE_PREFIX}${r}:${g.key}`;
            const inRow1 = Math.max(0, shown.length - per0);
            rects.set(moreId, { x: x0 + inRow1 * pitch, y: y1, w: mw, h: LC.MORE_H, mode: "more", col: r });
            more.set(moreId, { id: moreId, ids: hidden, lane: g.def, col: r });
            for (const id of hidden) alias.set(id, moreId);
          }
        }
      }
    }

    const edges: LaneEdge[] = [];
    const edgeById = new Map<string, LaneEdge>();
    for (const e of view.edges) {
      const a = base.items.get(e.from);
      const b = base.items.get(e.to);
      if (!a || !b) continue;
      let vis = true;
      let muted = false;
      if (focus !== null) {
        vis = a.lane === focus || b.lane === focus || guests.has(a.id) || guests.has(b.id) || e.matched;
        muted = !e.matched;
      }
      const g: LaneEdge = { e, a, b, vis, muted, fa: 0.5, fb: 0.5, route: null };
      edges.push(g);
      edgeById.set(e.id, g);
    }

    // obstacles per column (boxes, ports, chips) for routing
    const byCol = new Map<number, LayoutRect[]>();
    for (const r of rects.values()) {
      if (r.mode === "pip" || r.col === undefined) continue;
      let arr = byCol.get(r.col);
      if (!arr) byCol.set(r.col, (arr = []));
      arr.push(r);
    }
    const hits = (p: Point, r: Rect, pad: number): boolean => p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;

    // distribute edge ends along box sides, ordered by the other end's height
    interface SideSlot {
      g: LaneEdge;
      end: "fa" | "fb";
      oy: number;
    }
    const sides = new Map<string, SideSlot[]>();
    const pushSide = (k: string, v: SideSlot): void => {
      const list = sides.get(k);
      if (list) list.push(v);
      else sides.set(k, [v]);
    };
    for (const g of edges) {
      if (!g.vis) continue;
      const ra = rects.get(at(g.a.id));
      const rb = rects.get(at(g.b.id));
      if (!ra || !rb || ra === rb) continue;
      const [sa, sb] = rb.x >= ra.x + ra.w + 6 ? ["R", "L"] : rb.x + rb.w + 6 <= ra.x ? ["L", "R"] : ["R", "R"];
      pushSide(at(g.a.id) + "\u0000" + sa, { g, end: "fa", oy: rb.y + rb.h / 2 });
      pushSide(at(g.b.id) + "\u0000" + sb, { g, end: "fb", oy: ra.y + ra.h / 2 });
    }
    for (const [key, arr] of sides) {
      const r = rects.get(key.split("\u0000")[0]);
      if (!r || (r.mode !== "box" && r.mode !== "port")) continue;
      arr.sort((p, q) => p.oy - q.oy);
      const n = arr.length;
      const span = Math.min(0.66, 0.15 * (n - 1));
      arr.forEach((x, i) => (x.g[x.end] = n === 1 ? 0.5 : 0.5 - span / 2 + (span * i) / (n - 1)));
    }

    // horizontal channels that never cross a box: lane borders and row gaps of open lanes
    const bands: ChannelBand[] = [];
    lanes.forEach((g) => {
      bands.push({ lane: g.key, type: "border", i: 0, y: g.y, half: g.collapsed ? 8 : 14 });
      if (!g.collapsed) for (let i = 1; i < g.rows; i++) bands.push({ lane: g.key, type: "gap", i, y: g.y + LC.LANE_PAD + i * ROW_PITCH - LC.ROW_GAP / 2, half: 3.5 });
    });
    if (lanes.length) {
      const last = lanes[lanes.length - 1];
      bands.push({ lane: last.key, type: "bottom", i: 0, y: last.y + last.h, half: 10 });
    }
    const bandUse = new Map<string, LaneEdge[]>();
    for (const g of edges) {
      if (!g.vis) continue;
      const ra = rects.get(at(g.a.id));
      const rb = rects.get(at(g.b.id));
      if (!ra || !rb || ra === rb || ra.col === undefined || rb.col === undefined) continue;
      if (!(rb.x >= ra.x + ra.w + 6) || rb.col - ra.col < 2) continue;
      const p = laneGeo(g, ra, rb, null);
      let blocked = false;
      for (let s = 1; s < 24 && !blocked; s++) {
        const q = bezAt(p, s / 24);
        for (let c = ra.col + 1; c < rb.col && !blocked; c++) for (const r of byCol.get(c) || []) if (hits(q, r, 3)) blocked = true;
      }
      if (!blocked) continue;
      const y1 = ra.y + ra.h * g.fa;
      const y2 = rb.y + rb.h * g.fb;
      let best: ChannelBand | null = null;
      let bestCost = Infinity;
      for (const b of bands) {
        const cost = Math.abs(b.y - y1) + Math.abs(b.y - y2) + 0.15 * Math.abs(b.y - y2);
        if (cost < bestCost) (best = b), (bestCost = cost);
      }
      if (!best) continue;
      g.route = { band: best, off: 0, y1 };
      const k = best.lane + best.type + best.i;
      let arr = bandUse.get(k);
      if (!arr) bandUse.set(k, (arr = []));
      arr.push(g);
    }
    for (const arr of bandUse.values()) {
      arr.sort((p, q) => p.route!.y1 - q.route!.y1);
      const half = arr[0].route!.band.half;
      const step = arr.length > 1 ? Math.min(3.5, (2 * half) / (arr.length - 1)) : 0;
      arr.forEach((g, i) => (g.route!.off = (i - (arr.length - 1) / 2) * step));
    }
    return { lanes, rects, edges, edgeById, width, height: y + LC.BOTTOM, colX, active, more, alias, at };
  }
  function itemsFor(lay: LanesDrawn, id: string): string[] {
    if (lay.lg.more.has(id)) return [id];
    const items = lay.base.items;
    let out: string[];
    const inside = (c: string): string[] => [...items.keys()].filter((k) => model.isDescendantOrSelf(k, c));
    if (items.has(id)) {
      // A container drawn as a group box (an edge ends on it) also stands for its own boxes, which stay lit with it.
      out = items.get(id)!.port ? inside(id) : [id];
    } else {
      const rep = lay.view.rep(id);
      if (rep && items.has(rep)) out = [rep];
      else if (rep && lay.view.isContainer.has(rep)) out = inside(rep);
      else out = [];
    }
    return [...new Set(out.map(lay.lg.at))];
  }

  return {
    defs: allLaneDefs,
    focusOf: (concept) => (concept !== "all" && laneIdxOf.has(concept) ? laneIdxOf.get(concept)! : null),
    base: computeLaneBase,
    geometry: computeLaneGeometry,
    itemsFor,
  };
}

export function lanesEdgeGeometry(
  lg: LaneGeometry,
  rectOf: (id: string) => Rect | null | undefined,
  bandFn: ((b: ChannelBand) => number) | null,
): Map<string, EdgeGeo> {
  const geo = new Map<string, EdgeGeo>();
  const at = lg.at;
  for (const g of lg.edges) {
    // An end folded into a "+N" marker attaches to the marker; an edge between two boxes of one marker is not drawn.
    const ia = at(g.a.id);
    const ib = at(g.b.id);
    if (ia === ib && isMore(ia)) continue;
    const ra = rectOf(ia);
    const rb = rectOf(ib);
    if (ra && rb) geo.set(g.e.id, laneGeo(g, ra, rb, bandFn));
  }
  return geo;
}
/** Lanes' edge shapes (horizontal S-curves, channel routes along lane borders, loops back) with the shared arrowheads. */
export function laneGeo(g: LaneEdge, ra: Rect, rb: Rect, bandFn: ((b: ChannelBand) => number) | null): EdgeGeo {
  const alen = g.e.remote ? 12.5 : 10;
  const y1 = ra.y + ra.h * g.fa;
  const y2 = rb.y + rb.h * g.fb;
  const fwd = rb.x >= ra.x + ra.w + 6;
  if (g.route && fwd) {
    const cy = (bandFn ? bandFn(g.route.band) : g.route.band.y) + g.route.off;
    const x1 = ra.x + ra.w;
    const x2 = rb.x;
    const g1 = Math.min(LC.COL_GAP * 0.78, (x2 - x1) / 3);
    const xa = x1 + g1;
    const xb = x2 - g1;
    const k = g1 * 0.62;
    const xe = x2 - alen;
    return {
      segs: [
        { p0: pt(x1, y1), c1: pt(x1 + k, y1), c2: pt(xa - k, cy), p3: pt(xa, cy) },
        lineSeg(pt(xa, cy), pt(xb, cy)),
        { p0: pt(xb, cy), c1: pt(Math.min(xb + k, xe), cy), c2: pt(Math.min(x2 - k, xe), y2), p3: pt(xe, y2) },
      ],
      tip: pt(x2, y2),
      dir: pt(1, 0),
      alen,
    };
  }
  if (fwd) {
    const x1 = ra.x + ra.w;
    const x2 = rb.x;
    const d = Math.max(26, (x2 - x1) * 0.5);
    return { segs: [{ p0: pt(x1, y1), c1: pt(x1 + d, y1), c2: pt(x2 - d, y2), p3: pt(x2 - alen, y2) }], tip: pt(x2, y2), dir: pt(1, 0), alen };
  }
  if (rb.x + rb.w + 6 <= ra.x) {
    const x1 = ra.x;
    const x2 = rb.x + rb.w;
    const d = Math.max(26, (x1 - x2) * 0.5);
    return { segs: [{ p0: pt(x1, y1), c1: pt(x1 - d, y1), c2: pt(x2 + d, y2), p3: pt(x2 + alen, y2) }], tip: pt(x2, y2), dir: pt(-1, 0), alen };
  }
  const x1 = ra.x + ra.w;
  const x2 = rb.x + rb.w;
  const c = Math.max(x1, x2) + 30 + Math.min(70, Math.abs(y2 - y1) * 0.12);
  return { segs: [{ p0: pt(x1, y1), c1: pt(c, y1), c2: pt(c, y2), p3: pt(x2 + alen, y2) }], tip: pt(x2, y2), dir: pt(-1, 0), alen };
}

/** A channel's y with its lane band at `lane` (a band that is moving), or where the layout put it. */
export function bandY(b: ChannelBand, lane: Rect | null): number {
  if (!lane) return b.y;
  if (b.type === "border") return lane.y;
  if (b.type === "bottom") return lane.y + lane.h;
  return Math.min(lane.y + lane.h, lane.y + LC.LANE_PAD + b.i * ROW_PITCH - LC.ROW_GAP / 2);
}
