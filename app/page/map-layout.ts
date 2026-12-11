/* Map layout: one nested ELK graph (service ⊃ module ⊃ file ⊃ symbol) with ELK-routed orthogonal edges. Several root
 * option sets are tried and the one that fits the stage at the largest zoom is kept (left-to-right unless another is 5%
 * better); a big graph tries fewer. Pure apart from its two adapters: the ELK engine (elkjs, on the page or in Node)
 * and the box sizes (the page measures text with its canvas).
 *
 *   const placed = await placeMap(model.view({ level, includeContext, stacked, hideOthers }), { elk, stage, sizes, node });
 */
import type { CardDims, ElkInstance, ElkNode, LayoutRect, Point, Rect } from "./app-types.ts";
import { fmtLines, type AggregatedEdge, type ModelNode, type ViewProjection } from "./core.ts";

/** What the page measures: a card's size, and text widths for a frame's title row. */
export interface MapSizes {
  card(n: ModelNode): CardDims;
  text(text: string, style: "title0" | "title" | "lines"): number;
}

export interface MapPlaceOptions {
  elk: ElkInstance;
  /** The stage the layout is fitted to (world units at zoom 1). */
  stage: { uw: number; uh: number };
  sizes: MapSizes;
  node: (id: string) => ModelNode | undefined;
  /** Called when no option set could route the edges and the boxes were laid out alone. */
  onFallback?: () => void;
}

export interface MapPlacement {
  rects: Map<string, LayoutRect>;
  cardIds: string[];
  frameIds: string[];
  dims: Map<string, CardDims>;
  /** ELK's route (start, bends, end) for each routed connection, by edge id. */
  routes: Map<string, Point[]>;
  /** The connections between placed boxes, cross-service ones last (they draw on top). */
  edges: AggregatedEdge[];
  /** Connections ELK did not route (all of them after the last resort): drawn as curves between their boxes. */
  unrouted: AggregatedEdge[];
  bounds: Rect;
  /** The option set kept (an index into mapVariants), or -1 after the last resort. */
  variant: number;
  /** The fitted zoom of each option set tried, in mapVariants order, and each one's ELK time in ms. */
  fitK: number[];
  vms: number[];
  /** The share of the bounds the cards cover. */
  fill: number;
}

/** Rough cost of one ELK run on a Map view (boxes, frames and connections; ELK's time grows with all three). */
export function mapCost(view: Pick<ViewProjection, "visible" | "edges">): number {
  return view.visible.size + 2 * view.edges.length;
}
// One ELK run costs about 0.7 ms per cost unit on a big graph (424 boxes at Modules: cost 426, ~280 ms a run). Real PR
// graphs stay under 300 and keep every option set. Above that a Map layout tries the first two (above 900, the first
// only), and warm() leaves the level for when it is asked for.
export const MAP_VARIANT_BUDGET = 300;
export const MAP_ONE_VARIANT = 900;
export const WARM_MAP_BUDGET = 300;

/** How many option sets a layout of this cost tries (each one is a full ELK run on the main thread). */
export function variantsFor(cost: number, available: number): number {
  return cost > MAP_ONE_VARIANT ? 1 : cost > MAP_VARIANT_BUDGET ? Math.min(2, available) : available;
}
/** The zoom at which a laid-out graph fits the stage. */
export function fitZoom(stage: { uw: number; uh: number }, r: Pick<ElkNode, "width" | "height">): number {
  return Math.min(stage.uw / (r.width || 1), stage.uh / (r.height || 1));
}
/** An option set's score: the zoom it fits at, with the left-to-right flow (the first) 5% ahead. */
export function variantScore(k: number, index: number): number {
  return k * (index === 0 ? 1.05 : 1);
}

// Spacing must be set on every compound node: ELK does not inherit it from the root. Wider than Blueprint's so the
// cards and cross-service pipes fit.
const MAP_SPACING: Record<string, string> = {
  "elk.spacing.nodeNode": "14",
  "elk.layered.spacing.nodeNodeBetweenLayers": "26",
  "elk.spacing.edgeNode": "11",
  "elk.spacing.edgeEdge": "9",
  "elk.layered.spacing.edgeNodeBetweenLayers": "11",
  "elk.layered.spacing.edgeEdgeBetweenLayers": "9",
};
function mapOptions(extra: Record<string, string>): Record<string, string> {
  return Object.assign(
    {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.json.shapeCoords": "ROOT",
      "elk.json.edgeCoords": "ROOT",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
      // Root only: on compound nodes this option crashes elkjs 0.12.1.
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.spacing.componentComponent": "30",
      "elk.padding": "[top=16,left=16,bottom=16,right=16]",
    },
    MAP_SPACING,
    extra,
  );
}
/** Root option sets tried for the Map, Blueprint's left-to-right flow first. Wrapping folds long layer chains into rows
 *  shaped like the stage; top-down suits tall graphs. None depends on the concept, so the lens never moves a box. */
export function mapVariants(aspect: number): Record<string, string>[] {
  const asp = aspect.toFixed(2);
  return [
    {},
    { "elk.layered.wrapping.strategy": "SINGLE_EDGE", "elk.layered.wrapping.cutting.strategy": "ARD", "elk.aspectRatio": asp },
    { "elk.layered.wrapping.strategy": "MULTI_EDGE", "elk.aspectRatio": asp },
    { "elk.direction": "DOWN" },
    { "elk.direction": "DOWN", "elk.layered.wrapping.strategy": "MULTI_EDGE", "elk.aspectRatio": asp },
  ];
}

interface Built {
  graph: ElkNode;
  dims: Map<string, CardDims>;
  depthOf: Map<string, number>;
}
function mapGraph(view: ViewProjection, o: MapPlaceOptions, opts: Record<string, string>): Built {
  const dims = new Map<string, CardDims>();
  const depthOf = new Map<string, number>();
  const mk = (id: string, depth: number): ElkNode => {
    depthOf.set(id, depth);
    const n = o.node(id)!;
    if (view.isContainer.has(id)) {
      const lines = fmtLines(n.linesTotal);
      const minW = Math.round(Math.min(460, o.sizes.text(n.label, depth === 0 ? "title0" : "title") + 96 + (lines ? o.sizes.text(lines, "lines") + 24 : 0)));
      return {
        id,
        layoutOptions: {
          ...MAP_SPACING,
          "elk.padding": `[top=${depth === 0 ? 54 : 46},left=12,bottom=12,right=12]`,
          "elk.nodeSize.constraints": "MINIMUM_SIZE",
          "elk.nodeSize.minimum": `(${minW},80)`,
        },
        children: (view.kids.get(id) ?? []).map((c) => mk(c, depth + 1)),
      };
    }
    const d = o.sizes.card(n);
    dims.set(id, d);
    return { id, width: d.w, height: d.h };
  };
  const graph: ElkNode = {
    id: "__root",
    layoutOptions: opts,
    children: view.roots.map((r) => mk(r, 0)),
    edges: view.edges.map((e) => ({ id: e.id, sources: [e.from], targets: [e.to] })),
  };
  return { graph, dims, depthOf };
}
async function runElk(view: ViewProjection, o: MapPlaceOptions, extra: Record<string, string>): Promise<{ built: Built; res: ElkNode } | null> {
  for (const fallback of [{}, { "elk.layered.considerModelOrder.strategy": "NONE" }] as Record<string, string>[]) {
    const built = mapGraph(view, o, mapOptions({ ...extra, ...fallback }));
    try {
      return { built, res: await o.elk.layout(built.graph) };
    } catch {
      /* try the next option set */
    }
  }
  return null;
}

/** Lay a Map view out: try the option sets its cost allows, keep the best fit, and fall back to boxes without routes. */
export async function placeMap(view: ViewProjection, o: MapPlaceOptions): Promise<MapPlacement> {
  let best: { built: Built; res: ElkNode; score: number; variant: number } | null = null;
  const fitK: number[] = [];
  const vms: number[] = [];
  const variants = mapVariants(o.stage.uw / o.stage.uh);
  for (const [i, extra] of variants.slice(0, variantsFor(mapCost(view), variants.length)).entries()) {
    const tv = performance.now();
    const out = await runElk(view, o, extra);
    vms.push(Math.round(performance.now() - tv));
    if (!out) continue;
    const k = fitZoom(o.stage, out.res);
    fitK.push(+k.toFixed(3));
    const score = variantScore(k, i);
    if (!best || score > best.score) best = { ...out, score, variant: i };
  }
  let res = best ? best.res : null;
  let built = best ? best.built : null;
  if (!res || !built) {
    // Last resort: lay the boxes out without edges; the connections are then drawn as curves, without routes.
    o.onFallback?.();
    built = mapGraph(view, o, mapOptions({}));
    built.graph.edges = [];
    res = await o.elk.layout(built.graph);
  }
  const depthOf = built.depthOf;
  const rects = new Map<string, LayoutRect>();
  const frameIds: string[] = [];
  const cardIds: string[] = [];
  (function walk(k: ElkNode): void {
    for (const c of k.children || []) {
      rects.set(c.id, { x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0, depth: depthOf.get(c.id) || 0 });
      (view.isContainer.has(c.id) ? frameIds : cardIds).push(c.id);
      walk(c);
    }
  })(res);
  const routes = new Map<string, Point[]>();
  for (const e of res.edges || []) {
    const pts: Point[] = [];
    for (const s of e.sections || []) pts.push(s.startPoint, ...(s.bendPoints || []), s.endPoint);
    if (pts.length >= 2) routes.set(e.id, pts.map((p) => ({ x: p.x, y: p.y })));
  }
  // Cross-service edges on top of in-process ones. An edge ELK did not route (every edge, after the last resort) keeps
  // its place as a curve between its boxes.
  const edges = view.edges.filter((e) => rects.has(e.from) && rects.has(e.to)).sort((a, b) => (a.remote === b.remote ? 0 : a.remote ? 1 : -1));
  const bounds = { x: 0, y: 0, w: res.width || 100, h: res.height || 100 };
  let cardArea = 0;
  for (const id of cardIds) {
    const r = rects.get(id)!;
    cardArea += r.w * r.h;
  }
  return {
    rects,
    cardIds,
    frameIds,
    dims: built.dims,
    routes,
    edges,
    unrouted: edges.filter((e) => !routes.has(e.id)),
    bounds,
    variant: best ? best.variant : -1,
    fitK,
    vms,
    fill: cardArea / Math.max(1, bounds.w * bounds.h),
  };
}
