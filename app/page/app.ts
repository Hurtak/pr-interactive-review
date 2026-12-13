/* UI of the interactive PR review: one side panel on the left (the views, the detail slider, the concept dial, the
 * Map's connection legend and the inspector) beside the Map (a nested architecture diagram); with pseudocode in the
 * graph the Pseudocode view, with each block's code beside it on request (app/page/guided-scroll.ts); with a change
 * analysis also the Patterns and Migration views, the Map's Concepts level and stacked boxes, and the diff drawer.
 * Bundled with core.ts by Vite and inlined by app/build.ts. The DOM-free parts live beside it: what each view shows
 * (core.ts), the Map layout (map-layout.ts, geometry.ts), the camera framing (framing.ts), links (nav.ts), Pseudocode
 * blocks (pseudocode.ts) and runtime scope (scope.ts). */
import { lineClass } from "../lib/change-rules.ts";
import type { AnalyzedFile, AutoRepeat, ConfigPair, MigrationSwap } from "../lib/change-types.ts";
import { FILE_KINDS as PR_FILE_KINDS, type Status, type Verdict } from "../pr-graph.ts";
import type {
  AnimBoxState,
  AnimCardState,
  AppState,
  CachedView,
  Camera,
  CardDims,
  ColoredPattern,
  DrawerEl,
  EdgeGeo,
  EdgeLabelInfo,
  Insets,
  KpColors,
  LabelState,
  LayoutQuery,
  LayoutRect,
  MapLabelItem,
  MapLayout,
  ModeInfo,
  Point,
  Rect,
  Scene,
  SceneCardEl,
  SceneEdgeEl,
  SceneFrameEl,
  SceneLabelEl,
  Viewport,
} from "./app-types.ts";
import {
  PRG,
  type AggregatedEdge,
  type CleanEvidence,
  type LevelInfo,
  type ModelEdge,
  type ModelNode,
  type StatusCounts,
} from "./core.ts";
import { altModes, diffNav, levelRange as detailRange, readHash, writeHash as writeNavHash, type AltMode, type Mode, type NavContext, type NavState } from "./nav.ts";
import { createGuidedScroll } from "./guided-scroll.ts";
import { diffRows } from "../lib/diff-hunks.ts";
import { camShowsAll, fitTarget, kClamp, MAP_READ_K, mapHomeTarget } from "./framing.ts";
import { bezAt, bezTangent, curveEdgeGeometry, overlapArea, polyGeometry } from "./geometry.ts";
import { mapCost, placeMap, WARM_MAP_BUDGET, type MapSizes } from "./map-layout.ts";
import { createPseudocode, type PsBlock } from "./pseudocode.ts";
import { conceptTag, describePr, rolesText, scopeTag, UNWIRED_TAG, usageDetail, usageTag } from "./scope.ts";

window.PRG = PRG;
const P = PRG;
const esc = P.esc;
const CH = P.loadChanges(); // change analysis (app/lib/changes.ts), or null
const CHF = new Map<string, AnalyzedFile>((CH ? CH.files : []).map((f) => [f.path, f]));
const model = P.createModel(P.loadData(), CH);
const pr = model.pr;
const NS = "http://www.w3.org/2000/svg";
const reduceMotion = typeof window.matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const UI = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const F = {
  lbl: `600 15px ${UI}`,
  lblBig: `600 16.5px ${UI}`,
  sub: `500 12px ${UI}`,
  f0: `700 14.5px ${UI}`,
  fn: `600 12.5px ${UI}`,
  fl: `600 11.5px ${UI}`,
  el: `600 12px ${UI}`,
  elq: `800 12px ${UI}`,
  elk: `800 10.5px ${UI}`,
  dial: `600 12px ${UI}`,
  dialSel: `800 12px ${UI}`,
  dialC: `750 14px ${UI}`,
  far: `650 19px ${UI}`,
  farF0: `750 23px ${UI}`,
  farFn: `650 19px ${UI}`,
};
const $ = <T extends Element = HTMLElement>(s: string): T => document.querySelector(s) as T;
const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const r1 = (x: number): number => Math.round(x * 10) / 10;
const ST = P.STATUS;
/** Own properties only: graph strings such as "constructor" must not reach Object.prototype. */
const own = <V>(o: Record<string, V>, k: string | null | undefined): V | undefined =>
  typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined;
const glyph = (s: string): string => own(ST, s)?.glyph ?? "·";
const KIND_LABEL: Record<string, string> = { "component-group": "component group", "test-file": "test file", stack: "repeated change", "stack-group": "repeated changes", concept: "concept" };
const kindLabel = (k: string): string => own(KIND_LABEL, k) || k;
/** A node's label by id, for the scope wording (app/page/scope.ts). */
const labelOf = (id: string): string => model.node(id)?.label ?? id;
const edgeKindLabel = (k: string): string => own(P.EDGE_KIND_LABEL, k) || k;
const FILE_KINDS = new Set<string>(PR_FILE_KINDS);
const STRUCT_KINDS = new Set<string>(["imports", "tests", "deploys", "configures"]);
/** Views drawn over the stage instead of the Map, as far as the data supports them (app/page/nav.ts). */
const ALT_MODES: AltMode[] = altModes(model.data, CH);
const MODES: Mode[] = ["map", ...ALT_MODES];
const MODE_INFO: Record<Mode, ModeInfo> = {
  map: { label: "Map", key: "M", hint: "nested architecture map", short: "architecture" },
  pseudo: { label: "Pseudocode", key: "D", hint: "the change as pseudocode, read level by level from the whole PR down to each file", short: "logic by level" },
  patterns: { label: "Patterns", key: "R", hint: "repeated changes, each reviewed once", short: "repeated edits" },
  migration: { label: "Migration", key: "G", hint: "the old tool each package leaves and what replaces it", short: "old → new tools" },
};
const MODE_BY_KEY: Record<string, Mode> = Object.fromEntries(MODES.map((m) => [MODE_INFO[m].key.toLowerCase(), m]));

  // ---------- icons (24×24 stroke) ----------
  const ICON: Record<string, string> = {
    service: '<rect x="3.5" y="4" width="17" height="6.5" rx="2"/><rect x="3.5" y="13.5" width="17" height="6.5" rx="2"/><path d="M7 7.25h.01M7 16.75h.01M10.5 7.25h3M10.5 16.75h3"/>',
    library: '<path d="M5 4.5h3.2v15H5zM10.4 4.5h3.2v15h-3.2z"/><path d="m15.6 5.6 3-.8 2.9 14.2-3 .7z"/>',
    database: '<ellipse cx="12" cy="5.8" rx="7.5" ry="2.8"/><path d="M4.5 5.8v12.4c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8V5.8"/><path d="M4.5 12c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8"/>',
    queue: '<rect x="3" y="7" width="4" height="10" rx="1.3"/><rect x="9" y="7" width="4" height="10" rx="1.3"/><path d="M15.5 12h5.5M18.5 9.2 21.2 12l-2.7 2.8"/>',
    storage: '<ellipse cx="12" cy="6.2" rx="8" ry="2.6"/><path d="M4 6.2 5.8 18.4c.2 1.5 2.9 2.6 6.2 2.6s6-1.1 6.2-2.6L20 6.2"/>',
    external: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.6 2.6 14.4 0 17M12 3.5c-2.6 2.6-2.6 14.4 0 17"/>',
    infra: '<path d="M12 3.5 20.5 8 12 12.5 3.5 8z"/><path d="m3.5 12 8.5 4.5 8.5-4.5"/><path d="m3.5 16 8.5 4.5 8.5-4.5"/>',
    client: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 9h18M6.3 6.8h.01M8.8 6.8h.01"/>',
    module: '<path d="M3.5 7.5a2 2 0 0 1 2-2h3.8l2.1 2.2h7.1a2 2 0 0 1 2 2v8.3a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
    "component-group": '<rect x="4" y="4" width="7" height="7" rx="1.8"/><rect x="13" y="4" width="7" height="7" rx="1.8"/><rect x="4" y="13" width="7" height="7" rx="1.8"/><rect x="13" y="13" width="7" height="7" rx="1.8"/>',
    file: '<path d="M7 3.5h6.8L18.5 8v11.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M13.5 3.5V8.3h5"/>',
    "test-file": '<path d="M9.5 3.5h5M10.5 3.5v6L5.2 18.6A1.6 1.6 0 0 0 6.6 21h10.8a1.6 1.6 0 0 0 1.4-2.4L13.5 9.5v-6"/><path d="M7.6 15h8.8"/>',
    doc: '<path d="M12 6.5C10.5 5 8 4.5 4 4.5v14c4 0 6.5.5 8 2 1.5-1.5 4-2 8-2v-14c-4 0-6.5.5-8 2z"/><path d="M12 6.5v14"/>',
    config: '<path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9"/><circle cx="15" cy="7.5" r="2"/><circle cx="9" cy="16.5" r="2"/>',
    function: '<path d="M16 4.6c-2.6-.9-4.4.2-4.9 2.7L9 17c-.5 2.5-2.2 3.4-4.3 2.6"/><path d="M7.5 10.5h8"/>',
    class: '<path d="M12 3.5 19.5 7.8v8.4L12 20.5l-7.5-4.3V7.8z"/><path d="M14.6 9.6a3.4 3.4 0 1 0 0 4.8"/>',
    component: '<path d="M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5M13.4 5.5l-2.8 13"/>',
    hook: '<circle cx="14" cy="4.8" r="1.6"/><path d="M14 6.4v8.1a4.5 4.5 0 0 1-9 0v-1.8l2.6 2"/>',
    type: '<rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M8.5 9h7M12 9v7.5"/>',
    route: '<path d="M3.5 12h10M10 8.4l3.6 3.6-3.6 3.6"/><path d="M15.5 4.5h2.8a2.2 2.2 0 0 1 2.2 2.2v10.6a2.2 2.2 0 0 1-2.2 2.2h-2.8"/>',
    table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.2"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10"/>',
    query: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
    resource: '<path d="M12 3.5 19.5 7.8v8.4L12 20.5l-7.5-4.3V7.8z"/><path d="m4.5 7.8 7.5 4.3 7.5-4.3M12 12.1v8.4"/>',
    constant: '<path d="M5 7.5h14M9.2 7.5v11M15 7.5v8.3c0 1.6.8 2.7 2.6 2.7"/>',
    test: '<circle cx="12" cy="12" r="8.5"/><path d="m8.2 12.3 2.6 2.6 5-5.3"/>',
    concept: '<circle cx="8" cy="8" r="3.6"/><circle cx="16.5" cy="8" r="3.6"/><circle cx="12.2" cy="16.3" r="3.6"/>',
    stack: '<rect x="4" y="9" width="13" height="11" rx="2.2"/><path d="M7 6h11.5a1.5 1.5 0 0 1 1.5 1.5V16"/><path d="M10 3h9.5"/>',
    "stack-group": '<rect x="3.5" y="9.5" width="11" height="10" rx="2"/><rect x="9.5" y="4.5" width="11" height="10" rx="2"/>',
  };
  const icon = (kind: string): string => own(ICON, kind) || ICON.file;
  const UIICON: Record<string, string> = {
    plus: '<svg viewBox="0 0 24 24" class="icon"><path d="M12 5v14M5 12h14"/></svg>',
    sun: '<svg viewBox="0 0 24 24" class="icon"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>',
    moon: '<svg viewBox="0 0 24 24" class="icon"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>',
    minus: '<svg viewBox="0 0 24 24" class="icon"><path d="M5 12h14"/></svg>',
    fit: '<svg viewBox="0 0 24 24" class="icon"><path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/><circle cx="12" cy="12" r="2.5"/></svg>',
    info: '<svg viewBox="0 0 24 24" class="icon"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6h.01"/></svg>',
    x: '<svg viewBox="0 0 24 24" class="icon"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    ext: '<svg viewBox="0 0 24 24" class="icon ext"><path d="M14 4.5h5.5V10M19.5 4.5 11 13M17 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 4 18.5v-10A1.5 1.5 0 0 1 5.5 7H10"/></svg>',
    out: '<svg viewBox="0 0 24 24" class="icon" width="18" height="18"><path d="M5 12h12M13 7l5 5-5 5"/></svg>',
    in: '<svg viewBox="0 0 24 24" class="icon" width="18" height="18"><path d="M19 12H7M11 7l-5 5 5 5"/></svg>',
    map: '<svg viewBox="0 0 24 24" class="icon"><rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M3.5 8.5h17"/><rect x="6.5" y="11.2" width="5" height="5.6" rx="1.2"/><rect x="13.8" y="11.2" width="3.7" height="5.6" rx="1.2"/></svg>',
    edge: '<svg viewBox="0 0 24 24" class="icon"><circle cx="5.5" cy="12" r="2.5"/><path d="M8 12h10M15 8.5l3.5 3.5-3.5 3.5"/></svg>',
    pseudo: '<svg viewBox="0 0 24 24" class="icon"><path d="M4 7.5h4M6 5.5v4M4 15.5h4M11 7.5h9M11 11.5h6M11 15.5h8M11 19.5h5"/></svg>',
    patterns: '<svg viewBox="0 0 24 24" class="icon"><rect x="4" y="9" width="12" height="10.5" rx="2"/><path d="M7.5 5.5h10a2 2 0 0 1 2 2V16"/></svg>',
    migration: '<svg viewBox="0 0 24 24" class="icon"><path d="M4 7h6c4 0 4 10 8 10h2M4 17h6c1.6 0 2.5-1.6 3.2-3.5M14 7h6"/><path d="m17.5 4.5 2.5 2.5-2.5 2.5M17.5 14.5l2.5 2.5-2.5 2.5"/></svg>',
  };

  // ---------- text measuring ----------
  const mcache = new Map<string, number>();
  function measure(text: string, font: string): number {
    const key = font + "\u0001" + text;
    let w = mcache.get(key);
    if (w === undefined) {
      w = P.measureText(text, font) * 1.02;
      mcache.set(key, w);
    }
    return w;
  }
  function fitText(text: string | null | undefined, font: string, max: number): string {
    const s = String(text ?? "");
    if (measure(s, font) <= max) return s;
    let lo = 0;
    let hi = s.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (measure(s.slice(0, mid) + "…", font) <= max) lo = mid;
      else hi = mid - 1;
    }
    return s.slice(0, Math.max(1, lo)).trimEnd() + "…";
  }

  /** Split a label into at most two lines that fit `max`, preferring natural breaks (space, / . _ - :, camelCase). */
  function wrap2(text: string | null | undefined, font: string, max: number): string[] {
    const s = String(text ?? "");
    if (measure(s, font) <= max) return [s];
    const breaks: number[] = [];
    for (let i = 1; i < s.length; i++) {
      const a = s[i - 1];
      const b = s[i];
      if (a === " ") breaks.push(i);
      else if ("/._-:,(".includes(b) || ")/,".includes(a)) breaks.push(i);
      else if (a >= "a" && a <= "z" && b >= "A" && b <= "Z") breaks.push(i);
    }
    let best: number | null = null;
    for (const i of breaks) {
      const l1 = s.slice(0, i).trimEnd();
      if (measure(l1, font) > max) break;
      best = i;
    }
    if (best === null) return [fitText(s, font, max)];
    return [s.slice(0, best).trimEnd(), fitText(s.slice(best).trimStart(), font, max)];
  }

  // ---------- views ----------
  const viewCache = new Map<string, CachedView>();
  function getView(level: number, concept: string, includeContext = true, stacked = false, hideOthers = false): CachedView {
    const hide = hideOthers && concept !== "all";
    const k = level + "|" + concept + "|" + (includeContext ? 1 : 0) + "|" + (stacked ? 1 : 0) + "|" + (hide ? 1 : 0);
    let v = viewCache.get(k);
    if (!v) {
      const base = model.view({ level, concept, includeContext, stacked, hideOthers: hide });
      v = { ...base, emap: new Map(base.edges.map((e) => [e.id, e])) };
      viewCache.set(k, v);
    }
    return v;
  }
  // ---------- detail levels per mode ----------
  // Pseudocode zooms one step further out (the whole PR, d=-2) and stops at Files (d=2), whatever the graph's deepest
  // level; every other view runs from the Concepts level to the graph's deepest level.
  const PS_LEVELS: LevelInfo[] = [
    { level: -2, label: "PR", hint: "The whole pull request" },
    { level: -1, label: "Concepts", hint: "One block per concept" },
    { level: 0, label: "Services", hint: "One block per service or system" },
    { level: 1, label: "Modules", hint: "One block per module" },
    { level: 2, label: "Files", hint: "Each changed file: its pseudocode, or its code" },
  ];
  const levelRange = (mode: Mode = S.mode): { min: number; max: number; stops: LevelInfo[] } => ({ ...detailRange(mode, model), stops: mode === "pseudo" ? PS_LEVELS : model.levels });
  const levelLabel = (L: number, mode: Mode = S.mode): LevelInfo => (mode === "pseudo" ? PS_LEVELS.find((l) => l.level === L) || PS_LEVELS[0] : P.levelInfo(L));

  // ---------- state, and the link that carries it (app/page/nav.ts: v, d, at, beside, c, s, changed, hide, stack) ----------
  // The connection selected on the Map and hover stay out of the link. A page built with --start <view> opens that view
  // when its link names none (body[data-start]).
  const NAV: NavContext = {
    modes: MODES,
    startView: document.body.dataset.start,
    minLevel: model.minLevel,
    maxLevel: model.maxLevel,
    hasConcept: (id) => model.conceptById.has(id),
    hasNode: (id) => model.nodes.has(id),
    hasStacks: model.stacks.length > 0,
  };
  const initialNav = readHash(location.hash, NAV);
  const S: AppState = { ...initialNav, edgeSel: null, hover: null, hoverEdge: null };
  const navState = (): NavState => ({
    mode: S.mode,
    at: S.at,
    beside: S.beside,
    level: S.level,
    concept: S.concept,
    selected: S.selected,
    changedOnly: S.changedOnly,
    hideOthers: S.hideOthers,
    stacked: S.stacked,
  });
  /** While a link is being applied (onHashChange), the steps it takes do not write the link; it is written once after. */
  let hashHeld = 0;
  function writeHash(): void {
    if (hashHeld) return;
    const next = writeNavHash(navState(), location.hash);
    history.replaceState(null, "", next ? `#${next}` : location.pathname + location.search);
  }

  // ---------- the Map's layouts, cached per level and Map filters (one nested ELK graph each) ----------
  const elk = typeof ELK !== "undefined" ? new ELK() : null;
  const layoutCache = new Map<string, Promise<MapLayout>>();
  function layoutKey(st: LayoutQuery): string {
    return `map|${st.level}|${st.changedOnly ? 1 : 0}|${st.hideOthers && st.concept !== "all" ? st.concept : "*"}|${st.stacked ? 1 : 0}`;
  }
  function layoutFor(st0: LayoutQuery | AppState): Promise<MapLayout> {
    const st: LayoutQuery = { level: st0.level ?? model.maxLevel, concept: st0.concept, changedOnly: st0.changedOnly, hideOthers: st0.hideOthers, stacked: st0.stacked };
    const key = layoutKey(st);
    let p = layoutCache.get(key);
    if (!p) {
      p = !elk ? Promise.reject(new Error(NO_ENGINE)) : computeMapLayout(mapView(st), key);
      p = p.then((lay) => {
        lay.key = key;
        lay.stacked = !!st.stacked;
        // Diagnostics: how long each layout took, by cache key.
        window.__layoutMs = Object.assign(window.__layoutMs || {}, { [key]: Math.round(lay.ms || 0) });
        return lay;
      });
      layoutCache.set(key, p);
    }
    return p;
  }
  const currentLayout = (): Promise<MapLayout> => layoutFor(S);
  /** Shared bookkeeping every layout carries: frames, edges by id and edge label metrics. */
  function finishLayout<T extends MapLayout>(lay: Omit<T, "key" | "stacked" | "frameSet" | "edgeMap" | "labelInfo" | "geo" | "liveGeo" | "ms"> & Partial<Pick<T, "key" | "stacked" | "geo" | "liveGeo" | "ms">>): T {
    const full = lay as unknown as T;
    full.frameSet = new Set(full.frameIds);
    full.edgeMap = new Map(full.edges.map((e) => [e.id, e]));
    full.labelInfo = new Map(full.edges.map((e) => [e.id, edgeLabelInfo(e)]));
    return full;
  }
  function subtitle(n: ModelNode): string {
    const parts = [kindLabel(n.kind)];
    if (n.children.length) {
      const fc = n.fileCounts;
      const changed = fc.added + fc.modified + fc.removed;
      if (changed && n.level < 2) parts.push(`${changed} file${changed === 1 ? "" : "s"}`);
      else if (!changed && n.children.length) parts.push(`${n.descendantCount} items`);
    }
    const lines = P.fmtLines(n.linesTotal);
    if (lines) parts.push(lines);
    return parts.join(" · ");
  }
  function cardDims(n: ModelNode): CardDims {
    const big = n.level === 0;
    const h = big ? 66 : 56;
    const lw = measure(n.label, big ? F.lblBig : F.lbl);
    const sw = measure(subtitle(n), F.sub);
    const w = Math.round(clamp(Math.max(lw, sw) + 58 + 34, big ? 184 : 156, 272));
    return { variant: "std", w, h, big, sig: `std|${w}|${h}` };
  }

  // ---------- Map layout: one nested ELK graph (service ⊃ module ⊃ file ⊃ symbol), ELK-routed orthogonal edges ----------
  /** What is on the map: the view at this level, minus unchanged context ("Changed only") and, under a lens, minus the
   *  boxes outside it ("Hide others"). Without Hide others the lens only fades boxes, so the map is the "all" view and
   *  one layout serves every lens. */
  function mapView(st: LayoutQuery | AppState): CachedView {
    const hide = st.hideOthers && st.concept !== "all";
    return getView(st.level ?? model.maxLevel, hide ? st.concept : "all", !st.changedOnly, st.stacked, hide);
  }
  /** The Map's box sizes, measured with the page's fonts. */
  const MAP_SIZES: MapSizes = {
    card: cardDims,
    text: (text, style) => measure(text, style === "title0" ? F.f0 : style === "title" ? F.fn : F.fl),
  };
  async function computeMapLayout(view: CachedView, key: string): Promise<MapLayout> {
    const t0 = performance.now();
    const vp = viewport();
    const placed = await placeMap(view, {
      elk: elk!,
      stage: vp,
      sizes: MAP_SIZES,
      node: (id) => model.node(id),
      onFallback: () => console.warn(`Map: ELK could not lay out ${key} with edges; boxes were laid out alone and connections drawn as curves.`),
    });
    const { rects, edges, routes, unrouted } = placed;
    const lay = finishLayout<MapLayout>({
      mode: "map",
      level: view.level,
      view,
      rects,
      dims: placed.dims,
      cardIds: placed.cardIds,
      frameIds: placed.frameIds,
      edges,
      bounds: placed.bounds,
      variant: placed.variant,
      fill: placed.fill,
    });
    const curves = unrouted.length ? curveEdgeGeometry(unrouted, (id) => rects.get(id)) : new Map<string, EdgeGeo>();
    lay.geo = new Map<string, EdgeGeo>();
    for (const e of edges) {
      const ge = routes.has(e.id) ? polyGeometry(e, routes.get(e.id)!) : curves.get(e.id);
      if (ge) lay.geo.set(e.id, ge);
    }
    lay.liveGeo = null; // ELK routes do not follow a morph: edges fade out and come back when the boxes land
    lay.ms = performance.now() - t0;
    // Diagnostics (as Blueprint's window.__blueprint): fitted zoom of each option set, in mapVariants order, and timings.
    window.__mapLayouts = Object.assign(window.__mapLayouts || {}, {
      [key]: { variant: lay.variant, fitK: placed.fitK, ms: Math.round(lay.ms), vms: placed.vms, cost: mapCost(view), fill: +placed.fill.toFixed(3), unrouted: unrouted.length },
    });
    return lay;
  }

  function geoPath(g: EdgeGeo): string {
    const s0 = g.segs[0];
    let d = `M${r1(s0.p0.x)},${r1(s0.p0.y)}`;
    for (const s of g.segs) d += ` C${r1(s.c1.x)},${r1(s.c1.y)} ${r1(s.c2.x)},${r1(s.c2.y)} ${r1(s.p3.x)},${r1(s.p3.y)}`;
    return d;
  }
  function geoArrow(g: EdgeGeo): string {
    const u = g.dir;
    const hw = g.alen * 0.58;
    const t = g.tip;
    const bl = g.alen + 1.5;
    const b = { x: t.x - u.x * bl, y: t.y - u.y * bl };
    return `M${r1(t.x)},${r1(t.y)} L${r1(b.x - u.y * hw)},${r1(b.y + u.x * hw)} L${r1(b.x + u.y * hw)},${r1(b.y - u.x * hw)} Z`;
  }
  function edgeGroup(e: AggregatedEdge): "remote" | "struct" | "inproc" {
    if (e.remote) return "remote";
    if (e.kinds.every((k) => STRUCT_KINDS.has(k))) return "struct";
    return "inproc";
  }
  function edgeLabelInfo(e: AggregatedEdge): EdgeLabelInfo {
    const kinds = e.kinds.map((k) => edgeKindLabel(k));
    const tag = e.labels.length ? kinds.join(" + ").toUpperCase() : "";
    const text = e.labels.length ? e.labels.join(", ") : kinds.join(" + ");
    const gl = glyph(e.status);
    const t = fitText(text, F.el, 190);
    const ct = e.count > 1 ? `×${e.count}` : "";
    const glW = measure(gl, F.el) + 5;
    const tagW = tag ? measure(tag, F.elk) + tag.length * 0.42 + 6 : 0;
    const tW = measure(t, F.el);
    const ctW = ct ? measure(ct, F.el) + 5 : 0;
    // Compact variant for crowded spots: glyph + kind (+ count); the full text stays on hover and in the inspector.
    const mt = kinds.join(" + ");
    const mtW = measure(mt, F.el);
    // Inferred connections end their pill (full and compact) with a "?" and get a dashed outline.
    const inf = e.inferredCount > 0;
    const infW = inf ? measure("?", F.elq) + 5 : 0;
    return { gl, tag, t, ct, glW, tagW, tW, ctW, inf, infW, w: Math.ceil(10 + glW + tagW + tW + ctW + infW + 10), h: 22, mt, mtW, mw: Math.ceil(9 + glW + mtW + ctW + infW + 9) };
  }

  // ---------- edge labels: placed against what is visible now, at their on-screen size ----------
  // States: "prio"/"on" = full label (falls back to the compact one when it would sit on boxes), "amb" = ambient compact
  // tag (cross-service kinds and merged counts), shown only where it collides with nothing.
  let labelScale = 1;
  const LABEL_CANDS: { t: number; off: number }[] = [
    ...[0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74].map((t) => ({ t, off: 0 })),
    ...[0.5, 0.36, 0.64].flatMap((t) => [{ t, off: -1 }, { t, off: 1 }]),
  ];
  function labelScaleFor(k: number): number {
    return clamp(0.8 / k, 1, 2.2);
  }
  function placeShownLabels(): void {
    const lay = scene.layout;
    if (!lay) return;
    const s = labelScaleFor(cam.k);
    labelScale = s;
    const shown: string[] = [];
    for (const [id, l] of scene.labels) if (l._state) shown.push(id);
    if (!shown.length) return;
    const obstacles: Rect[] = [];
    for (const [id, g] of scene.cards) {
      const o = g._em.style.opacity;
      const r = lay.rects.get(id);
      if (r && (o === "" || Number(o) > 0.5)) obstacles.push(r);
    }
    // Frame titles too, so a tag never covers a service or module name.
    for (const [id, g] of scene.frames) {
      const o = g._em.style.opacity;
      const r = lay.rects.get(id);
      if (r && (o === "" || Number(o) > 0.5)) obstacles.push({ x: r.x, y: r.y, w: r.w, h: (r.depth || 0) === 0 ? 46 : 40 });
    }
    const rank: Record<LabelState, number> = { "": 3, prio: 0, on: 1, amb: 2 };
    const prio = (id: string): number => {
      const e = lay.edgeMap.get(id);
      return rank[scene.labels.get(id)!._state] * 4 + (e && e.remote ? 0 : 2) - Math.min(1, ((e && e.count) || 1) / 10);
    };
    shown.sort((a, b) => prio(a) - prio(b));
    const placed: Rect[] = [];
    const ambSeen: { t: string; ends: Set<string>; x: number; y: number }[] = [];
    interface LabelPick {
      box: Rect;
      p: Point;
      score: number;
      cards: number;
      others: number;
    }
    const best = (g: EdgeGeo, w: number, h: number, penalty: number): LabelPick => {
      let pick: LabelPick | null = null;
      const tryCand = (p: Point, base: number): boolean => {
        const box = { x: p.x - w / 2, y: p.y - h / 2, w, h };
        let cards = 0;
        for (const r of obstacles) cards += overlapArea(box, r);
        let others = 0;
        for (const b of placed) others += overlapArea(box, b);
        const score = base + cards * 0.8 + others * 1.4;
        if (!pick || score < pick.score) pick = { box, p, score, cards, others };
        return cards + others === 0;
      };
      if (g.cands) {
        for (const c of g.cands) {
          if (tryCand(c, c.base * s + penalty)) break;
        }
      } else {
        for (const c of LABEL_CANDS) {
          let p = bezAt(g, c.t);
          if (c.off) {
            const tg = bezTangent(g, c.t);
            const nx = -tg.y;
            const ny = tg.x;
            const dist = Math.abs(ny) * (h / 2 + 4) + Math.abs(nx) * (w / 2 + 4);
            p = { x: p.x + nx * dist * c.off, y: p.y + ny * dist * c.off };
          }
          const base = (Math.abs(c.t - 0.5) * 40 + (c.off ? 30 : 0)) * s + penalty;
          if (tryCand(p, base)) break;
        }
      }
      return pick!;
    };
    for (const id of shown) {
      const g = lay.geo.get(id);
      const L = lay.labelInfo.get(id);
      const elx = scene.labels.get(id)!;
      if (!g || !L) continue;
      const h = L.h * s;
      let pick: LabelPick;
      let compact = false;
      if (elx._state === "amb") {
        const e = lay.edgeMap.get(id)!;
        pick = best(g, L.mw * s, h, 0);
        // one tag per kind is enough in a bundle or a fan from one box (the tooltip and inspector have every edge)
        const dup = ambSeen.some((o) => o.t === L.mt && (o.ends.has(e.from) || o.ends.has(e.to) || Math.hypot(o.x - pick.p.x, o.y - pick.p.y) < 90 * s));
        if (pick.cards + pick.others > 0 || dup) {
          elx.classList.add("nofit");
          continue;
        }
        ambSeen.push({ t: L.mt, ends: new Set([e.from, e.to]), x: pick.p.x, y: pick.p.y });
        compact = true;
      } else {
        pick = best(g, L.w * s, h, 0);
        if (pick.cards > pick.box.w * pick.box.h * 0.1) {
          const alt = best(g, L.mw * s, h, 12 * s);
          if (alt.score < pick.score) {
            pick = alt;
            compact = true;
          }
        }
      }
      elx.classList.remove("nofit");
      placed.push(pick.box);
      const w0 = compact ? L.mw : L.w;
      elx.classList.toggle("compact", compact);
      elx.style.setProperty("--cx", `${r1(pick.p.x)}px`);
      elx.style.setProperty("--cy", `${r1(pick.p.y)}px`);
      elx.style.setProperty("--hw", `${r1(-w0 / 2)}px`);
    }
  }

  // ---------- scene ----------
  const svgRoot = $<SVGSVGElement>("#canvas");
  const camG = $<SVGGElement>("#cam");
  const gFrames = $<SVGGElement>("#L-frames");
  const gFHeads = $<SVGGElement>("#L-fheads");
  const gEdges = $<SVGGElement>("#L-edges");
  const gCards = $<SVGGElement>("#L-cards");
  const gLabels = $<SVGGElement>("#L-labels");
  const scene: Scene = { layout: null, cards: new Map(), frames: new Map(), edges: new Map(), labels: new Map() };

  function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs?: Record<string, string>, html?: string | null): SVGElementTagNameMap[K] {
    const e = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (html != null) e.innerHTML = html;
    return e;
  }
  function farLabel(n: ModelNode, w: number, h: number, x0: number): string {
    const lines = wrap2(n.label, F.far, w - x0 - 26);
    return lines.length === 1
      ? `<tspan x="${x0}" y="${h / 2}">${esc(lines[0])}</tspan>`
      : `<tspan x="${x0}" y="${h / 2 - 10.5}">${esc(lines[0])}</tspan><tspan x="${x0}" y="${h / 2 + 10.5}">${esc(lines[1])}</tspan>`;
  }
  const badgeSvg = (n: ModelNode, x: number, y: number, r: number): string => `<g class="badge" transform="translate(${x},${y})"><circle r="${r}"/><text>${glyph(n.status)}</text></g>`;
  /** Map's card: icon, label, kind · files · lines, status badge; a bigger label when zoomed out. */
  function stdCardInner(n: ModelNode, d: CardDims): string {
    const { w, h, big } = d;
    const lbl = fitText(n.label, big ? F.lblBig : F.lbl, w - 58 - 32);
    const sub = fitText(subtitle(n), F.sub, w - 58 - 16);
    const iy = (h - 32) / 2;
    return `<g class="em">
      <rect class="halo" x="-6" y="-6" width="${w + 12}" height="${h + 12}" rx="20"/>
      <rect class="shadow" x="1.5" y="4" width="${w - 3}" height="${h}" rx="14"/>
      ${n.kind === "stack" ? `<rect class="stackback" x="10" y="-10" width="${w - 20}" height="${h}" rx="14"/><rect class="stackback" x="5" y="-5" width="${w - 10}" height="${h}" rx="14"/>` : ""}
      <rect class="body" width="${w}" height="${h}" rx="14"/>
      <g class="near-only">
        <rect class="ibox" x="12" y="${iy}" width="32" height="32" rx="10"/>
        <g class="icon" transform="translate(16,${iy + 4})">${icon(n.kind)}</g>
        <text class="lbl" x="58" y="${h / 2 - (big ? 3 : 2)}">${esc(lbl)}</text>
        <text class="sub" x="58" y="${h / 2 + (big ? 16 : 14)}">${esc(sub)}</text>
      </g>
      <g class="far-only">
        <g class="icon" transform="translate(11,${h / 2 - 12.5}) scale(1.05)">${icon(n.kind)}</g>
        <text class="lbl2">${farLabel(n, w, h, 42)}</text>
      </g>
      ${badgeSvg(n, w - 16, 16, 9)}
    </g>`;
  }
  function createCard(n: ModelNode, d: CardDims): SceneCardEl {
    const g = el("g", {
      class: `card v-${d.variant} st-${n.status}${d.big ? " big" : ""}`,
      "data-id": n.id,
      role: "button",
      tabindex: "0",
      "aria-label": `${n.label}, ${kindLabel(n.kind)}, ${ST[n.status].label}`,
    }) as SceneCardEl;
    g.innerHTML = stdCardInner(n, d);
    g._em = g.firstElementChild as SVGElement;
    g._w = d.w;
    g._h = d.h;
    g._sig = d.sig;
    return g;
  }
  function frameContent(n: ModelNode, r: LayoutRect, split: true): { body: string; head: string };
  function frameContent(n: ModelNode, r: LayoutRect, split: false): string;
  function frameContent(n: ModelNode, r: LayoutRect, split: boolean): string | { body: string; head: string } {
    const depth = r.depth || 0;
    const tf = depth === 0 ? F.f0 : F.fn;
    const lines = P.fmtLines(n.linesTotal);
    const linesW = lines ? measure(lines, F.fl) + 12 : 0;
    const title = fitText(n.label, tf, Math.max(40, r.w - 40 - 30 - linesW - 12));
    const tw = measure(title, tf);
    const hy = depth === 0 ? 25 : 21;
    const ic = depth === 0 ? 0.8 : 0.7;
    const tf2 = depth === 0 ? F.farF0 : F.farFn;
    const title2 = fitText(n.label, tf2, Math.max(40, r.w - 20 - 34));
    const tw2 = measure(title2, tf2);
    const hy2 = depth === 0 ? 26 : 22;
    const br = depth === 0 ? 8.5 : 7.5;
    const br2 = depth === 0 ? 11 : 9.5;
    const bx = 16 + 24 * ic + 8 + tw + 14;
    const bx2 = 16 + tw2 + 16;
    const body = `<rect class="fbody" rx="${depth === 0 ? 20 : 15}" width="${r.w}" height="${r.h}"/>`;
    const hit = `<rect class="fhit" x="0" y="0" width="${r.w}" height="${hy * 2 - 4}" rx="14"/>`;
    // Map draws the titles above the edges (as Blueprint's frame chips): an opaque tab keeps routes from striking through.
    const tab = split ? `<rect class="ftab" x="8" y="${hy - 13}" width="${r1(bx + br + 6 - 8)}" height="26" rx="10"/>` : "";
    const tab2 = split ? `<rect class="ftab" x="8" y="${hy2 - 16}" width="${r1(bx2 + br2 + 6 - 8)}" height="32" rx="12"/>` : "";
    const head = `<g class="near-only">${tab}
          <g class="ficon icon" transform="translate(${16},${hy - 12 * ic}) scale(${ic})">${icon(n.kind)}</g>
          <text class="ftitle" x="${16 + 24 * ic + 8}" y="${hy}">${esc(title)}</text>
          <g class="badge" transform="translate(${bx},${hy})"><circle r="${br}"/><text>${glyph(n.status)}</text></g>
          ${lines ? `<text class="flines" x="${r.w - 16}" y="${hy}">${esc(lines)}</text>` : ""}
        </g>
        <g class="far-only fhead2">${tab2}
          <text class="ftitle2" x="16" y="${hy2}">${esc(title2)}</text>
          <g class="badge" transform="translate(${bx2},${hy2})"><circle r="${br2}"/><text>${glyph(n.status)}</text></g>
        </g>`;
    if (split) return { body: `<g class="em">${body}<g class="fhead">${hit}</g></g>`, head: `<g class="em"><g class="fhead">${head}</g></g>` };
    return `<g class="em">${body}<g class="fhead">${hit}${head}</g></g>`;
  }
  /** A frame; with `split` (Map) its title goes to a second element in the layer above the edges (g._top). */
  function createFrame(n: ModelNode, r: LayoutRect, split: boolean): SceneFrameEl {
    const cls = `frame st-${n.status} d${Math.min(r.depth || 0, 2)}`;
    const g = el("g", { class: cls, "data-id": n.id, role: "button", tabindex: "0", "aria-label": `${n.label}, ${kindLabel(n.kind)}, ${ST[n.status].label}` }) as SceneFrameEl;
    if (split) {
      const c = frameContent(n, r, true);
      g.innerHTML = c.body;
      g._top = el("g", { class: `${cls} ftop`, "data-id": n.id, "aria-hidden": "true" });
      g._top.innerHTML = c.head;
      g._topEm = g._top.firstElementChild as SVGElement;
    } else g.innerHTML = frameContent(n, r, false);
    g._em = g.firstElementChild as SVGElement;
    return g;
  }
  function refreshFrame(g: SceneFrameEl, n: ModelNode, r: LayoutRect): void {
    const cls = `frame st-${n.status} d${Math.min(r.depth || 0, 2)}`;
    g.setAttribute("class", cls);
    if (g._top) {
      const c = frameContent(n, r, true);
      g.innerHTML = c.body;
      g._top.setAttribute("class", `${cls} ftop`);
      g._top.innerHTML = c.head;
      g._topEm = g._top.firstElementChild as SVGElement;
    } else g.innerHTML = frameContent(n, r, false);
    g._em = g.firstElementChild as SVGElement;
  }
  function setFrameGeom(g: SceneFrameEl, s: AnimBoxState): void {
    const tr = `translate(${r1(s.x)},${r1(s.y)})`;
    g.setAttribute("transform", tr);
    if (g._top) g._top.setAttribute("transform", tr);
    const body = g.querySelector(".fbody")!;
    body.setAttribute("width", String(Math.max(1, r1(s.w))));
    body.setAttribute("height", String(Math.max(1, r1(s.h))));
    const hit = g.querySelector(".fhit");
    if (hit) hit.setAttribute("width", String(Math.max(1, r1(s.w))));
    const fl = (g._top || g).querySelector(".flines");
    if (fl) fl.setAttribute("x", String(r1(s.w - 16)));
  }
  /** Remove a scene element and, for a split frame, its title. */
  function removeEl(e: SceneCardEl | SceneFrameEl): void {
    e.remove();
    if ("_topEm" in e && e._top) e._top.remove();
  }

  type SceneAnimItem =
    | { el: SceneCardEl; type: "card"; from: AnimCardState; to: AnimCardState; remove?: boolean }
    | { el: SceneFrameEl; type: "frame"; from: AnimBoxState; to: AnimBoxState; remove?: boolean };

  function applyItem(it: SceneAnimItem, t: number): void {
    if (it.type === "card") {
      const s: AnimCardState = {
        x: lerp(it.from.x, it.to.x, t),
        y: lerp(it.from.y, it.to.y, t),
        s: lerp(it.from.s, it.to.s, t),
        o: lerp(it.from.o, it.to.o, t),
      };
      it.el._s = s;
      it.el.setAttribute("transform", `translate(${r1(s.x)},${r1(s.y)})${Math.abs(s.s - 1) > 0.001 ? ` scale(${s.s.toFixed(3)})` : ""}`);
      it.el.style.opacity = s.o >= 0.999 ? "" : s.o.toFixed(3);
    } else {
      const s: AnimBoxState = {
        x: lerp(it.from.x, it.to.x, t),
        y: lerp(it.from.y, it.to.y, t),
        w: lerp(it.from.w, it.to.w, t),
        h: lerp(it.from.h, it.to.h, t),
        o: lerp(it.from.o, it.to.o, t),
      };
      it.el._s = s;
      setFrameGeom(it.el, s);
      it.el.style.opacity = s.o >= 0.999 ? "" : s.o.toFixed(3);
      if (it.el._top) it.el._top.style.opacity = it.el.style.opacity;
    }
  }
  function clearEdges(): void {
    gEdges.textContent = "";
    gLabels.textContent = "";
    scene.edges.clear();
    scene.labels.clear();
  }
  function buildEdges(lay: MapLayout, fade: boolean): void {
    clearEdges();
    for (const e of lay.edges) {
      const k = edgeGroup(e);
      const g = el("g", { class: `edge k-${k} st-${e.status}${fade ? " enter" : ""}`, "data-id": e.id }) as SceneEdgeEl;
      g.innerHTML = `<g class="eem"><path class="hit"/>${k === "remote" ? `<path class="pipe"/>` : ""}<path class="ln"/><path class="arr"/></g>`;
      g._em = g.firstElementChild as SVGElement;
      if (fade) g.addEventListener("animationend", () => g.classList.remove("enter"), { once: true });
      g._paths = [...g.querySelectorAll<SVGPathElement>("path:not(.arr)")];
      g._arr = g.querySelector<SVGPathElement>(".arr")!;
      gEdges.appendChild(g);
      scene.edges.set(e.id, g);
      const i = lay.labelInfo.get(e.id);
      const ge = lay.geo.get(e.id);
      if (i && ge) {
        const p0 = ge.cands ? ge.cands[0] : bezAt(ge, 0.5);
        const lg = el("g", { class: `elabel st-${e.status}${i.inf ? " inf" : ""}`, style: `--cx:${r1(p0.x)}px;--cy:${r1(p0.y)}px;--hw:${r1(-i.w / 2)}px;--hh:${r1(-i.h / 2)}px` }) as SceneLabelEl;
        let x = 10;
        let inner = `<g class="full"><rect width="${i.w}" height="${i.h}" rx="${i.h / 2}"/><text y="${i.h / 2}"><tspan class="gl" x="${x}">${esc(i.gl)}</tspan>`;
        x += i.glW;
        if (i.tag) {
          inner += `<tspan class="kt" x="${r1(x)}">${esc(i.tag)}</tspan>`;
          x += i.tagW;
        }
        inner += `<tspan class="tx" x="${r1(x)}">${esc(i.t)}</tspan>`;
        x += i.tW;
        if (i.ct) {
          inner += `<tspan class="ct" x="${r1(x + 5)}">${esc(i.ct)}</tspan>`;
          x += i.ctW;
        }
        if (i.inf) inner += `<tspan class="inq" x="${r1(x + 5)}">?</tspan>`;
        inner += "</text></g>";
        let mx = 9;
        inner += `<g class="mini"><rect width="${i.mw}" height="${i.h}" rx="${i.h / 2}"/><text y="${i.h / 2}"><tspan class="gl" x="${mx}">${esc(i.gl)}</tspan>`;
        mx += i.glW;
        inner += `<tspan class="tx" x="${r1(mx)}">${esc(i.mt)}</tspan>`;
        mx += i.mtW;
        if (i.ct) {
          inner += `<tspan class="ct" x="${r1(mx + 5)}">${esc(i.ct)}</tspan>`;
          mx += i.ctW;
        }
        if (i.inf) inner += `<tspan class="inq" x="${r1(mx + 5)}">?</tspan>`;
        lg.innerHTML = inner + "</text></g>";
        if (i.inf) lg.setAttribute("aria-label", "inferred connection");
        lg._state = "";
        gLabels.appendChild(lg);
        scene.labels.set(e.id, lg);
      }
    }
    setEdgeGeometry(lay.geo);
  }
  function setEdgeGeometry(geo: Map<string, EdgeGeo>): void {
    for (const [id, g] of scene.edges) {
      const ge = geo.get(id);
      if (!ge) {
        g.style.display = "none";
        continue;
      }
      g.style.display = "";
      const d = geoPath(ge);
      for (const p of g._paths) p.setAttribute("d", d);
      g._arr.setAttribute("d", geoArrow(ge));
    }
  }
  function liveRect(id: string): Rect | null | undefined {
    const c = scene.cards.get(id);
    if (c && c._s) return { x: c._s.x, y: c._s.y, w: c._w * c._s.s, h: c._h * c._s.s };
    const f = scene.frames.get(id);
    if (f && f._s) return { x: f._s.x, y: f._s.y, w: f._s.w, h: f._s.h };
    return scene.layout ? scene.layout.rects.get(id) : null;
  }

  // ---------- stage failures (.empty-stage) and filters that leave nothing to show (.empty-filter) ----------
  const NO_ENGINE = "The layout engine is missing, so the Map cannot be drawn.";
  /** Show a real failure on the stage. The first render failing marks the page data-ready="error". */
  function failStage(msg: string): void {
    clearScene();
    document.querySelectorAll("#stage .empty-stage").forEach((e) => e.remove());
    const d = document.createElement("div");
    d.className = "empty-stage";
    d.setAttribute("role", "alert");
    // Without the engine, offer a view that does not need it.
    const other = !elk ? ALT_MODES[0] : undefined;
    const btn = other ? `<button class="btn" type="button" data-mode="${other}">${UIICON[other] || ""}<span class="t">Open ${esc(MODE_INFO[other].label)}</span></button>` : "";
    d.innerHTML = `<div class="es-box"><p>${esc(msg)}</p>${btn}</div>`;
    $("#stage").appendChild(d);
    document.body.dataset.boxes = "0";
    updateEmptyFilter();
    if (document.body.dataset.ready !== "1") document.body.dataset.ready = "error";
  }
  /** A render failed after the first one: say so on the stage (an expected missing engine is not logged). */
  function stageError(err: unknown): void {
    const msg = err && (err as Error).message ? (err as Error).message : String(err);
    if (msg !== NO_ENGINE) console.error(err);
    failStage(msg === NO_ENGINE ? NO_ENGINE : `This view could not be drawn: ${msg}`);
  }
  const hasLensMatch = (v: CachedView, ids: Iterable<string> = v.visible): boolean => {
    for (const id of ids) if (v.state.get(id) !== "none") return true;
    return false;
  };
  /** What emptied the stage, if anything: the concept lens (no box belongs to it at this level) or Map's "Changed only"
   *  (everything left is unchanged context). */
  function emptyFilterInfo(): { title: string; body: string; clear: string; button: string } | null {
    const lay = scene.layout;
    if (!lay) return null;
    const lvl = P.levelInfo(lay.level).label.toLowerCase();
    const c = S.concept !== "all" ? model.conceptById.get(S.concept) : null;
    const lens = c ? `<b>${esc(c.label)}</b>` : "";
    // The lens's own view says which drawn boxes belong to it (the layout's view is the lens's only under Hide others).
    if (lay.view.visible.size && (!c || hasLensMatch(getView(lay.level, S.concept, !S.changedOnly, !!lay.stacked), lay.view.visible))) return null;
    if (!c)
      return { title: "Nothing changed here", body: `Every box at ${esc(lvl)} detail is unchanged context, which <b>Changed only</b> hides.`, clear: "changed", button: "Turn off Changed only" };
    if (S.changedOnly && hasLensMatch(getView(lay.level, S.concept, true, !!lay.stacked)))
      return { title: `Nothing in ${esc(c.label)} changed`, body: `Every box in the ${lens} lens at ${esc(lvl)} detail is unchanged context, which <b>Changed only</b> hides.`, clear: "changed", button: "Turn off Changed only" };
    return { title: `Nothing in ${esc(c.label)}`, body: `No box at ${esc(lvl)} detail belongs to the ${lens} lens${S.hideOthers ? ", and <b>Hide others</b> removes the rest" : ""}.`, clear: "concept", button: "Show all concepts" };
  }
  let emptyKey = "";
  function updateEmptyFilter(): void {
    const lay = scene.layout;
    const key = lay ? `${lay.key}|${S.mode}|${S.concept}|${S.changedOnly}|${S.hideOthers}` : "";
    if (key === emptyKey) return;
    emptyKey = key;
    const box = $("#empty-filter");
    const info = lay && S.mode === "map" ? emptyFilterInfo() : null;
    box.hidden = !info;
    box.innerHTML = info
      ? `<div class="ef-box" role="status"><h3>${info.title}</h3><p>${info.body}</p><button class="btn primary" type="button" data-clear="${info.clear}"><span class="t">${esc(info.button)}</span></button></div>`
      : "";
  }
  function clearFilter(what: string): void {
    if (what === "concept") setConcept("all");
    else if (what === "changed") {
      S.changedOnly = false;
      afterMapFilter();
    } else if (what === "hide") {
      S.hideOthers = false;
      afterMapFilter();
    }
  }

  let trans: { finish: () => void } | null = null;
  const MAP_DUR = 440; // a relayout's morph
  /** Empty the stage (a fresh scene: the cards fade in where the new layout puts them). */
  function clearScene(): void {
    if (trans) trans.finish();
    gFrames.textContent = "";
    gFHeads.textContent = "";
    gCards.textContent = "";
    scene.cards = new Map();
    scene.frames = new Map();
    clearEdges();
    scene.layout = null;
  }
  function buildScene(lay: MapLayout, animate: boolean, opts: { fresh?: boolean } = {}): Promise<void> {
    if (trans) trans.finish();
    if (opts.fresh) clearScene();
    animate = animate && !reduceMotion && !!scene.layout;
    const prev = scene.layout;
    const items: SceneAnimItem[] = [];
    const oldCards = scene.cards;
    const oldFrames = scene.frames;
    const cards = new Map<string, SceneCardEl>();
    const frames = new Map<string, SceneFrameEl>();
    const nearestRect = (layout: MapLayout | null, id: string): LayoutRect | null => {
      if (!layout) return null;
      if (layout.rects.has(id)) return layout.rects.get(id)!;
      const n = model.node(id);
      if (!n) return null;
      for (let i = n.ancestors.length - 1; i >= 0; i--) if (layout.rects.has(n.ancestors[i])) return layout.rects.get(n.ancestors[i])!;
      for (const [k, r] of layout.rects) if (model.isDescendantOrSelf(k, id)) return r;
      return null;
    };
    for (const id of lay.frameIds) {
      const n = model.node(id)!;
      const r = lay.rects.get(id);
      if (!r) continue;
      let g = oldFrames.get(id);
      let from: AnimBoxState;
      if (g) {
        oldFrames.delete(id);
        refreshFrame(g, n, r);
        from = { ...g._s! };
      } else {
        g = createFrame(n, r, true);
        const p0 = animate ? nearestRect(prev, id) : null;
        from = p0 ? { x: p0.x, y: p0.y, w: p0.w, h: p0.h, o: 0 } : { x: r.x, y: r.y, w: r.w, h: r.h, o: animate ? 0 : 1 };
      }
      gFrames.appendChild(g);
      if (g._top) gFHeads.appendChild(g._top);
      frames.set(id, g);
      items.push({ el: g, type: "frame", from, to: { x: r.x, y: r.y, w: r.w, h: r.h, o: 1 } });
    }
    for (const id of lay.cardIds) {
      const n = model.node(id);
      const r = lay.rects.get(id);
      const d = lay.dims.get(id);
      if (!n || !r || !d) continue;
      let g = oldCards.get(id);
      let from: AnimCardState;
      if (g && g._sig === d.sig) {
        oldCards.delete(id);
        from = { ...g._s! };
      } else {
        const old = g;
        if (old) oldCards.delete(id);
        g = createCard(n, d);
        if (!animate && !prev) {
          g.classList.add("enter");
          g.addEventListener("animationend", () => g!.classList.remove("enter"), { once: true });
        }
        if (old && animate) {
          // Same box, new shape (a bigger or smaller card): cross-fade from where it was.
          const os = old._s!;
          from = { x: os.x, y: os.y, s: 1, o: 0 };
          items.push({ el: old, type: "card", from: { ...os }, to: { x: r.x, y: r.y, s: os.s, o: 0 }, remove: true });
        } else {
          if (old) old.remove();
          const p0 = animate ? nearestRect(prev, id) : null;
          if (p0) {
            const s = 0.6;
            from = { x: p0.x + p0.w / 2 - (r.w * s) / 2, y: p0.y + Math.min(p0.h / 2, 60) - (r.h * s) / 2, s, o: 0 };
          } else from = { x: r.x, y: r.y, s: 1, o: animate ? 0 : 1 };
        }
      }
      gCards.appendChild(g);
      cards.set(id, g);
      items.push({ el: g, type: "card", from, to: { x: r.x, y: r.y, s: 1, o: 1 } });
    }
    for (const [id, g] of oldCards) {
      const r = animate ? nearestRect(lay, id) : null;
      if (!r) {
        g.remove();
        continue;
      }
      const s = lay.rects.has(id) ? 1 : 0.5;
      const to: AnimCardState = lay.rects.has(id)
        ? { x: r.x, y: r.y, s: 1, o: 0 }
        : { x: r.x + r.w / 2 - (g._w * s) / 2, y: r.y + Math.min(r.h / 2, 40) - (g._h * s) / 2, s, o: 0 };
      items.push({ el: g, type: "card", from: { ...g._s! }, to, remove: true });
    }
    for (const [id, g] of oldFrames) {
      const r = animate ? nearestRect(lay, id) : null;
      if (!r) {
        removeEl(g);
        continue;
      }
      items.push({ el: g, type: "frame", from: { ...g._s! }, to: { x: r.x, y: r.y, w: r.w, h: r.h, o: 0 }, remove: true });
    }
    scene.cards = cards;
    scene.frames = frames;
    scene.layout = lay;
    document.querySelectorAll("#stage .empty-stage").forEach((e) => e.remove());
    if (!altKind) document.body.dataset.boxes = String(scene.cards.size); // an overlay view reports its own
    if (document.body.dataset.ready === "error") document.body.dataset.ready = "1"; // a later view rendered after all
    buildMapLabels(lay);
    if (!animate) {
      for (const it of items) {
        applyItem(it, 1);
        if (it.remove) removeEl(it.el);
      }
      buildEdges(lay, !prev);
      return Promise.resolve();
    }
    for (const it of items) applyItem(it, 0);
    const live = lay.liveGeo ? () => setEdgeGeometry(lay.liveGeo!(liveRect)) : null;
    if (live) {
      buildEdges(lay, true);
      live();
    } else clearEdges(); // Map: routes come back once the boxes have landed
    gLabels.style.display = "none";
    mapBox.style.visibility = "hidden";
    const D = MAP_DUR;
    const t0 = performance.now();
    return new Promise<void>((resolve) => {
      let raf = 0;
      const done = (): void => {
        cancelAnimationFrame(raf);
        for (const it of items) {
          applyItem(it, 1);
          if (it.remove) removeEl(it.el);
        }
        trans = null;
        if (live) setEdgeGeometry(lay.geo);
        else buildEdges(lay, true);
        gLabels.style.display = "";
        mapBox.style.visibility = "";
        restyle();
        resolve();
      };
      trans = { finish: done };
      const tick = (now: number): void => {
        const t = clamp((now - t0) / D, 0, 1);
        const e = ease(t);
        for (const it of items) applyItem(it, e);
        if (live) live();
        if (t < 1) raf = requestAnimationFrame(tick);
        else done();
      };
      raf = requestAnimationFrame(tick);
    });
  }

  // ---------- emphasis: the concept lens, hover and the selection fade the rest of the Map ----------
  function setOp(g: SceneCardEl | SceneFrameEl | SceneEdgeEl, op: number): void {
    g._em.style.opacity = op >= 0.999 ? "" : op.toFixed(3);
    if (g._topEm) g._topEm.style.opacity = g._em.style.opacity;
  }
  function setLabelState(id: string, state: LabelState): void {
    const L = scene.labels.get(id);
    if (!L) return;
    L._state = state;
    L.classList.toggle("on", state === "on" || state === "prio");
    L.classList.toggle("prio", state === "prio");
    L.classList.toggle("amb", state === "amb");
    if (!state) L.classList.remove("nofit");
  }
  /** The drawn Map box (card or frame) that stands for a node: itself, its stack or its nearest drawn ancestor. */
  function drawnRep(id: string | null | undefined): string | null {
    const lay = scene.layout;
    return id && lay ? lay.view.rep(id) : null;
  }
  function syncMapLabelOpacity(): void {
    for (const it of mapItems) {
      const g = scene.frames.get(it.id) || scene.cards.get(it.id);
      const o = g && g._em.style.opacity ? Number(g._em.style.opacity) : 1;
      it.el.style.opacity = String(Math.max(0.25, o));
    }
  }
  function restyle(): void {
    const lay = scene.layout;
    if (!lay || isAlt()) return;
    restyleMap(lay);
    placeShownLabels();
    queueMinimap();
    updateEmptyFilter();
  }

  // Map (Blueprint): the concept lens fades boxes while the layout stays put; hovering a box or connection isolates it and
  // its neighbours (ancestors half-lit); a selection keeps them lit and dims the rest more gently.
  function restyleMap(lay: MapLayout): void {
    const v = getView(lay.level, S.concept, !S.changedOnly, !!lay.stacked);
    const hoverId = S.hover && (scene.cards.has(S.hover) || scene.frames.has(S.hover)) ? S.hover : null;
    const hoverEdge = S.hoverEdge && scene.edges.has(S.hoverEdge) ? S.hoverEdge : null;
    const sel = drawnRep(S.selected);
    const selEdge = S.edgeSel && scene.edges.has(S.edgeSel) ? S.edgeSel : null;
    const mode = hoverId || hoverEdge ? "hover" : sel || selEdge ? "sel" : "";
    const hlN = new Set<string>();
    const hlE = new Set<string>();
    const anc = new Set<string>();
    const focusNode = hoverId || (mode === "sel" ? sel : null);
    const focusEdge = hoverEdge || (mode === "sel" && !sel ? selEdge : null);
    if (focusNode) {
      const inside = (id: string): boolean => model.isDescendantOrSelf(id, focusNode);
      hlN.add(focusNode);
      for (const e of lay.edges)
        if (inside(e.from) || inside(e.to)) {
          hlE.add(e.id);
          hlN.add(e.from);
          hlN.add(e.to);
        }
      for (const id of scene.cards.keys()) if (inside(id)) hlN.add(id);
      for (const id of scene.frames.keys()) if (inside(id)) hlN.add(id);
    } else if (focusEdge) {
      const e = lay.edgeMap.get(focusEdge)!;
      hlE.add(focusEdge);
      hlN.add(e.from);
      hlN.add(e.to);
    }
    for (const id of hlN) for (const a of model.node(id)!.ancestors) if (!hlN.has(a)) anc.add(a);
    const nodeOp = (id: string): number => {
      const st = v.state.get(id) || "match";
      const base = st === "match" ? 1 : st === "context" ? 0.5 : 0.12;
      if (mode === "hover") return hlN.has(id) ? 1 : anc.has(id) ? 0.6 : 0.14;
      if (mode === "sel") return hlN.has(id) ? 1 : anc.has(id) ? base : st === "none" ? 0.1 : 0.5;
      return base;
    };
    for (const [id, g] of scene.cards) {
      setOp(g, nodeOp(id));
      g.classList.toggle("is-sel", id === sel);
      g.classList.toggle("is-hot", mode === "hover" && hlN.has(id) && (hoverId === id || !!hoverEdge));
    }
    for (const [id, g] of scene.frames) {
      setOp(g, nodeOp(id));
      g.classList.toggle("is-sel", id === sel);
      g.classList.toggle("is-hot", hoverId === id);
      if (g._top) g._top.classList.toggle("is-hot", hoverId === id);
    }
    syncMapLabelOpacity();
    for (const [id, g] of scene.edges) {
      const e = v.emap.get(id) || lay.edgeMap.get(id)!;
      const on = hlE.has(id);
      let op = e.matched ? 1 : 0.07;
      if (mode === "hover") op = on ? 1 : 0.12;
      else if (mode === "sel") op = on ? 1 : e.matched ? 0.3 : 0.07;
      setOp(g, op);
      g.classList.toggle("is-hot", on && mode === "hover");
      g.classList.toggle("is-sel", id === selEdge);
      // Full labels while hovering and for a selected connection; otherwise short tags for cross-service and merged edges.
      let lab: LabelState = "";
      if (on && ((mode === "hover" && hlE.size <= 14) || id === focusEdge)) lab = "prio";
      else if ((e.remote || e.count > 1) && (mode ? on : e.matched)) lab = "amb";
      setLabelState(id, lab);
    }
  }

  // ---------- the Map's pan/zoom camera ----------
  const cam: Camera = { cx: 0, cy: 0, k: 1 };
  // The user moved the camera, so a stage resize keeps it instead of refitting the map.
  let userCam = false;
  const dotPattern = document.getElementById("dots")!;
  // The stage area the Map frames into, clear of its filter bar and zoom buttons.
  const MAP_INSET: Insets = { t: 70, b: 28, l: 24, r: 64 };
  /** The stage's geometry. */
  function viewport(): Viewport {
    const r = svgRoot.getBoundingClientRect();
    const w = r.width || 800;
    const h = r.height || 600;
    const ins = MAP_INSET;
    const uw = Math.max(120, w - ins.l - ins.r);
    const uh = Math.max(120, h - ins.t - ins.b);
    return { w, h, uw, uh, ox: ins.l + uw / 2, oy: ins.t + uh / 2, left: r.left, top: r.top, ins };
  }
  function applyCam(): void {
    const vp = viewport();
    camG.setAttribute("transform", `translate(${r1(vp.ox)},${r1(vp.oy)}) scale(${cam.k.toFixed(4)}) translate(${r1(-cam.cx)},${r1(-cam.cy)})`);
    const far = cam.k < 0.72;
    if (far !== camG.classList.contains("far")) camG.classList.toggle("far", far);
    const map = cam.k < 0.44;
    if (map !== camG.classList.contains("map")) camG.classList.toggle("map", map);
    const ls = labelScaleFor(cam.k);
    camG.style.setProperty("--ls", ls.toFixed(3));
    camG.style.setProperty("--hs", clamp(0.7 / cam.k, 1, 3.2).toFixed(3));
    if (Math.abs(Math.log(ls / labelScale)) > 0.14) placeShownLabels();
    const tx = (((vp.ox - cam.cx * cam.k) % 22) + 22) % 22;
    const ty = (((vp.oy - cam.cy * cam.k) % 22) + 22) % 22;
    dotPattern.setAttribute("patternTransform", `translate(${r1(tx)},${r1(ty)})`);
    updateMapLabels(vp);
    queueMinimap();
  }
  /** Is a world rectangle fully inside the framing area, at a readable zoom? */
  function rectInView(r: Rect): boolean {
    const vp = viewport();
    const sx = vp.ox + (r.x - cam.cx) * cam.k;
    const sy = vp.oy + (r.y - cam.cy) * cam.k;
    return sx >= vp.ins.l && sy >= vp.ins.t && sx + r.w * cam.k <= vp.ins.l + vp.uw && sy + r.h * cam.k <= vp.ins.t + vp.uh && cam.k >= 0.45;
  }

  // ---------- map labels: root names at a constant screen size when zoomed out ----------
  const mapBox = $("#maplabels");
  let mapItems: MapLabelItem[] = [];
  function buildMapLabels(lay: MapLayout): void {
    mapBox.textContent = "";
    mapItems = [];
    const add = (n: ModelNode, depth: number): void => {
      const rect = lay.rects.get(n.id);
      if (!rect) return;
      const d = document.createElement("div");
      d.className = `ml st-${n.status}${depth ? " sub" : ""}`;
      d.innerHTML = `<span class="g">${glyph(n.status)}</span><span class="t">${esc(n.label)}</span>`;
      mapBox.appendChild(d);
      mapItems.push({ id: n.id, el: d, rect, frame: lay.frameSet.has(n.id), depth, w: 0, h: 0 });
    };
    for (const r of lay.level < 0 ? model.conceptNodes : lay.stacked && model.stackGroup ? [...model.roots, model.stackGroup] : model.roots) {
      add(r, 0);
      if (lay.frameSet.has(r.id)) for (const c of r.children) if (lay.frameSet.has(c.id)) add(c, 1);
    }
    for (const it of mapItems) {
      it.w = it.el.offsetWidth;
      it.h = it.el.offsetHeight;
    }
    mapItems.sort((a, b) => a.depth - b.depth || b.rect.w * b.rect.h - a.rect.w * a.rect.h);
  }
  function updateMapLabels(vp?: Viewport): void {
    const opMap = clamp((0.47 - cam.k) / 0.07, 0, 1);
    mapBox.style.opacity = opMap.toFixed(2);
    if (opMap <= 0 || !scene.layout) return;
    placeMapNameTags(vp || viewport(), opMap);
  }
  /** Map: zoomed-out name tags never cover another box or another tag (as Blueprint's overlays). A frame's tag sits in the
   *  frame's header strip, shrunk to fit it (down to 0.7×), or else straddles the frame's top edge; a box's tag sits on that
   *  box. Outer frames are placed first; a tag with no free spot is skipped. */
  function placeMapNameTags(vp: Viewport, opMap: number): void {
    if (opMap <= 0) {
      for (const it of mapItems) it.el.classList.add("hide");
      return;
    }
    const k = cam.k;
    const lay = scene.layout!;
    const toScreen = (r: Rect): Rect => ({ x: vp.ox + (r.x - cam.cx) * k, y: vp.oy + (r.y - cam.cy) * k, w: r.w * k, h: r.h * k });
    const boxes: (Rect & { id: string })[] = [];
    for (const [id, g] of scene.cards) {
      const o = g._em.style.opacity;
      if (o === "" || Number(o) >= 0.3) boxes.push({ id, ...toScreen(lay.rects.get(id)!) });
    }
    const placed: Rect[] = [];
    const free = (b: Rect, selfId: string): boolean => !boxes.some((c) => c.id !== selfId && overlapArea(b, c) > 0) && !placed.some((p) => overlapArea(b, p) > 0);
    for (const it of mapItems) {
      const s = toScreen(it.rect);
      let pick: (Rect & { scale: number }) | null = null;
      if (it.frame && !(it.depth && (s.w < 70 || s.h < 34))) {
        const strip = ((it.rect.depth || 0) === 0 ? 54 : 46) * k;
        const scale = clamp((strip - 4) / it.h, 0.7, 1);
        const vw = Math.min(it.w * scale, s.w - 12);
        const th = it.h * scale;
        for (const y of [s.y + Math.max(1, (strip - th) / 2), s.y - th / 2]) {
          const b = { x: s.x + 6, y, w: vw, h: th };
          if (vw >= 44 && free({ x: b.x + 1, y: b.y + 1, w: b.w - 2, h: b.h - 2 }, it.id)) {
            pick = { ...b, scale };
            break;
          }
        }
      } else if (!it.frame) {
        // On its own box: as wide as the name needs where that is free, else no wider than the box.
        const scale = clamp((s.h - 2) / it.h, 0.7, 1);
        const th = it.h * scale;
        for (const maxW of [Math.max(150, s.w + 30), Math.max(s.w, 60)]) {
          const vw = Math.min(it.w * scale, maxW);
          const b = { x: s.x + s.w / 2 - vw / 2, y: s.y + s.h / 2 - th / 2, w: vw, h: th };
          if (free({ x: b.x + 1, y: b.y + 1, w: b.w - 2, h: b.h - 2 }, it.id)) {
            pick = { ...b, scale };
            break;
          }
        }
      }
      it.el.classList.toggle("hide", !pick);
      if (!pick) continue;
      placed.push(pick);
      const whole = pick.w >= it.w * pick.scale - 0.5;
      it.el.style.maxWidth = `${whole ? Math.ceil(it.w) + 2 : Math.floor(pick.w / pick.scale)}px`;
      it.el.style.transform = `translate(${Math.round(pick.x)}px,${Math.round(pick.y)}px)${pick.scale < 0.999 ? ` scale(${pick.scale.toFixed(3)})` : ""}`;
    }
  }
  type ZoomInterpolator = ((t: number) => [number, number, number]) & { duration: number };
  // van Wijk & Nuij smooth zoom (as in d3-interpolate's interpolateZoom), p = [cx, cy, width-in-world-units]
  function interpolateZoom(p0: [number, number, number], p1: [number, number, number]): ZoomInterpolator {
    const rho = 1.3, rho2 = rho * rho, rho4 = rho2 * rho2;
    const [ux0, uy0, w0] = p0;
    const [ux1, uy1, w1] = p1;
    const dx = ux1 - ux0, dy = uy1 - uy0, d2 = dx * dx + dy * dy;
    let i: ZoomInterpolator;
    let Sd: number;
    if (d2 < 1e-12) {
      Sd = Math.log(w1 / w0) / rho;
      i = Object.assign((t: number): [number, number, number] => [ux0 + t * dx, uy0 + t * dy, w0 * Math.exp(rho * t * Sd)], { duration: 0 });
    } else {
      const d1 = Math.sqrt(d2);
      const b0 = (w1 * w1 - w0 * w0 + rho4 * d2) / (2 * w0 * rho2 * d1);
      const b1 = (w1 * w1 - w0 * w0 - rho4 * d2) / (2 * w1 * rho2 * d1);
      const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
      const rr1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
      Sd = (rr1 - r0) / rho;
      i = Object.assign(
        (t: number): [number, number, number] => {
          const s = t * Sd;
          const coshr0 = Math.cosh(r0);
          const u = (w0 / (rho2 * d1)) * (coshr0 * Math.tanh(rho * s + r0) - Math.sinh(r0));
          return [ux0 + u * dx, uy0 + u * dy, (w0 * coshr0) / Math.cosh(rho * s + r0)];
        },
        { duration: 0 },
      );
    }
    i.duration = Math.abs(Sd) * 1000 * (rho / Math.SQRT2);
    return i;
  }
  let camRaf = 0;
  function stopCam(): void {
    cancelAnimationFrame(camRaf);
    camRaf = 0;
  }
  interface FlyOpts {
    instant?: boolean;
    mode?: "ease";
    duration?: number;
    from?: Camera;
  }
  function flyTo(target: Camera, opts: FlyOpts = {}): void {
    stopCam();
    if (reduceMotion || opts.instant) {
      Object.assign(cam, target);
      applyCam();
      return;
    }
    const vp = viewport();
    const from = { ...cam };
    let fn: (t: number) => [number, number, number];
    let dur: number;
    if (opts.mode === "ease") {
      dur = opts.duration || 720;
      fn = (t: number): [number, number, number] => {
        const k = Math.exp(lerp(Math.log(from.k), Math.log(target.k), t));
        return [lerp(from.cx, target.cx, t), lerp(from.cy, target.cy, t), vp.uw / k];
      };
    } else {
      const iz = interpolateZoom([from.cx, from.cy, vp.uw / from.k], [target.cx, target.cy, vp.uw / target.k]);
      fn = iz;
      dur = clamp(iz.duration * 0.9, 520, 1250);
    }
    const t0 = performance.now();
    const tick = (now: number): void => {
      const t = clamp((now - t0) / dur, 0, 1);
      const [cx, cy, w] = fn(ease(t));
      cam.cx = cx;
      cam.cy = cy;
      cam.k = vp.uw / w;
      applyCam();
      if (t < 1) camRaf = requestAnimationFrame(tick);
      else camRaf = 0;
    };
    camRaf = requestAnimationFrame(tick);
  }
  /** = and −: Pseudocode steps one detail level; the Map zooms its camera. */
  function zoomBy(f: number): void {
    if (S.mode === "pseudo") return void setLevel((S.level ?? -2) + (f > 1 ? 1 : -1));
    if (isAlt()) return;
    stopCam();
    const t: Camera = { cx: cam.cx, cy: cam.cy, k: kClamp(cam.k * f) };
    userCam = true;
    flyTo(t, { mode: "ease", duration: 260 });
  }
  // Map (Blueprint): fit the whole map; reveal a box only when it is off screen or too small to read (MAP_READ_K).
  function fitMap(opts: FlyOpts = {}): void {
    if (!scene.layout) return;
    userCam = false;
    flyTo(fitTarget(viewport(), scene.layout.bounds, 1.35, 0), opts.instant ? { instant: true } : { mode: "ease", duration: 440 });
  }
  function mapHome(opts: FlyOpts = {}): void {
    if (!scene.layout) return;
    userCam = false;
    // Where the Map opens (and re-opens after a relayout); the Overview shows the rest and F fits everything.
    flyTo(mapHomeTarget(viewport(), scene.layout, (id) => model.node(id)!.status !== "unchanged"), opts.instant ? { instant: true } : { mode: "ease", duration: 440 });
  }
  function revealMap(id: string | null | undefined, opts: FlyOpts = {}): void {
    const lay = scene.layout;
    const r = lay && id ? lay.rects.get(id) : null;
    if (!r || rectInView(r)) return;
    const vp = viewport();
    const k = clamp(Math.max(cam.k, 0.75), 0.08, Math.min(1.6, (vp.uw * 0.9) / r.w, (vp.uh * 0.9) / r.h));
    userCam = true;
    flyTo({ cx: r.x + r.w / 2, cy: r.y + r.h / 2, k }, opts.instant ? { instant: true } : { mode: "ease", duration: 320 });
  }
  /** Bring a node into view: Pseudocode scrolls to its block; the Map's camera moves only when the box is out of
   *  view or too small to read. */
  function bringIntoView(id: string | null | undefined, opts: FlyOpts = {}): void {
    if (id && S.mode === "pseudo") return reader.reveal(id);
    if (!id || !scene.layout || isAlt()) return;
    revealMap(drawnRep(id), opts);
  }
  /** F, the zoom panel's fit button and a double-click on the empty stage: fit the whole Map. */
  function fitAction(): void {
    if (!isAlt()) fitMap();
  }

  // ---------- Map: overview of the whole map, shown while part of it is off screen ----------
  const kp = $("#kp");
  const kpc = $<HTMLCanvasElement>("#kpc");
  const KP_W = 200, KP_H = 112;
  const KP_MIN_STAGE = 700; // no minimap on a stage this narrow or narrower
  let kpGeo: { s: number; w: number; h: number } | null = null;
  let kpColors: KpColors | null = null;
  let kpQueued = false;
  function queueMinimap(): void {
    if (kpQueued) return;
    kpQueued = true;
    requestAnimationFrame(() => {
      kpQueued = false;
      drawKeyPlan();
    });
  }
  function readKpColors(): void {
    const cs = getComputedStyle(document.documentElement);
    const v = (n: string): string => cs.getPropertyValue(n).trim();
    kpColors = { added: v("--add"), modified: v("--mod"), removed: v("--rem"), unchanged: v("--ctx"), frame: v("--frame-0-line"), accent: v("--accent") };
  }
  function drawKeyPlan(): void {
    const lay = scene.layout;
    if (S.mode !== "map" || !lay) {
      kp.classList.remove("on");
      return;
    }
    const vp = viewport();
    const vx0 = cam.cx - vp.uw / 2 / cam.k, vx1 = cam.cx + vp.uw / 2 / cam.k;
    const vy0 = cam.cy - vp.uh / 2 / cam.k, vy1 = cam.cy + vp.uh / 2 / cam.k;
    const B = lay.bounds;
    const fits = camShowsAll(vp, cam, B);
    kp.classList.toggle("on", !fits && vp.w > KP_MIN_STAGE);
    if (fits) return;
    if (!kpColors) readKpColors();
    const colors = kpColors!;
    const s = Math.min(KP_W / B.w, KP_H / B.h);
    const w = Math.max(40, Math.round(B.w * s));
    const h = Math.max(24, Math.round(B.h * s));
    const dpr = window.devicePixelRatio || 1;
    if (kpc.width !== w * dpr || kpc.height !== h * dpr) {
      kpc.width = w * dpr;
      kpc.height = h * dpr;
      kpc.style.width = `${w}px`;
      kpc.style.height = `${h}px`;
    }
    kpGeo = { s, w, h };
    const ctx = kpc.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const v = getView(lay.level, S.concept, !S.changedOnly, !!lay.stacked);
    for (const id of lay.frameIds) {
      const rr = lay.rects.get(id)!;
      if ((rr.depth ?? 0) > 1) continue;
      ctx.strokeStyle = colors.frame;
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(rr.x * s) + 0.5, Math.round(rr.y * s) + 0.5, Math.max(1, Math.round(rr.w * s) - 1), Math.max(1, Math.round(rr.h * s) - 1));
    }
    for (const id of lay.cardIds) {
      const rr = lay.rects.get(id)!;
      const st = v.state.get(id);
      ctx.globalAlpha = st === "none" ? 0.2 : st === "context" ? 0.55 : 0.9;
      ctx.fillStyle = colors[model.node(id)!.status];
      ctx.fillRect(rr.x * s, rr.y * s, Math.max(1.5, rr.w * s), Math.max(1.5, rr.h * s));
      ctx.globalAlpha = 1;
    }
    const x0 = clamp(vx0 * s, 0, w), y0 = clamp(vy0 * s, 0, h), x1 = clamp(vx1 * s, 0, w), y1 = clamp(vy1 * s, 0, h);
    ctx.fillStyle = colors.accent;
    ctx.globalAlpha = 0.1;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x0 + 0.75, y0 + 0.75, Math.max(2, x1 - x0 - 1.5), Math.max(2, y1 - y0 - 1.5));
    $("#kp-pct").textContent = `${Math.round(((x1 - x0) * (y1 - y0) * 100) / (w * h))}% in view`;
  }
  function wireMinimap(): void {
    const jump = (e: PointerEvent): void => {
      if (!kpGeo) return;
      const b = kpc.getBoundingClientRect();
      stopCam();
      cam.cx = (e.clientX - b.left) / kpGeo.s;
      cam.cy = (e.clientY - b.top) / kpGeo.s;
      userCam = true;
      applyCam();
    };
    kpc.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      try {
        kpc.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic events have no active pointer */
      }
      jump(e);
      const move = (ev: PointerEvent) => jump(ev);
      const up = () => {
        kpc.removeEventListener("pointermove", move);
        kpc.removeEventListener("pointerup", up);
        kpc.removeEventListener("pointercancel", up);
      };
      kpc.addEventListener("pointermove", move);
      kpc.addEventListener("pointerup", up);
      kpc.addEventListener("pointercancel", up);
    });
    // The theme changed (the system's, or the header's button): the overview's canvas colours.
    new MutationObserver(() => {
      readKpColors();
      queueMinimap();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }

  // ---------- theme ----------
  // Light or dark: the system's, unless the reader picks the other with the header's button. The choice is kept in
  // localStorage (read again before the first paint by the script in template.html's head); picking the system's
  // own theme forgets it, so the page follows the system again.
  const THEME_KEY = "pr-review-theme";
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
  const isDark = (): boolean => document.documentElement.dataset.theme === "dark";
  function savedTheme(): string | null {
    try {
      return localStorage.getItem(THEME_KEY);
    } catch {
      return null;
    }
  }
  function setTheme(dark: boolean, save: boolean): void {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    if (save)
      try {
        if (dark === systemDark.matches) localStorage.removeItem(THEME_KEY);
        else localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
      } catch {
        // no storage (a locked-down browser): the choice lasts for this visit
      }
    updateThemeButton();
  }
  function updateThemeButton(): void {
    const b = document.querySelector<HTMLButtonElement>("#theme-btn");
    if (!b) return;
    const dark = isDark();
    b.setAttribute("aria-pressed", String(dark));
    b.title = dark ? "Switch to the light theme" : "Switch to the dark theme";
    b.innerHTML = dark ? UIICON.sun : UIICON.moon;
  }
  systemDark.addEventListener("change", () => {
    if (savedTheme() !== "light" && savedTheme() !== "dark") setTheme(systemDark.matches, false);
  });

  // ---------- header ----------
  /** A box's or connection's status as a chip (the inspector's). */
  function statusChip(s: Status): string {
    return `<span class="sc st-${s}"><span class="g">${glyph(s)}</span>${esc(ST[s].label)}</span>`;
  }
  function fmtDate(iso: string | null | undefined): string | null {
    const d = iso ? new Date(iso) : null;
    return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null;
  }
  /** Open, Draft, Merged <date> or Closed; graphs without `state` fall back to "merged <date>" when mergedAt is set. */
  function prStateHtml(): string {
    const date = fmtDate(pr.mergedAt);
    let cls: string | null = null;
    let text: string | null = null;
    if (pr.state === "MERGED") (cls = "merged"), (text = date ? `Merged ${date}` : "Merged");
    else if (pr.state === "CLOSED") (cls = "closed"), (text = "Closed");
    else if (pr.state === "OPEN") (cls = pr.isDraft ? "draft" : "open"), (text = pr.isDraft ? "Draft" : "Open");
    else if (date) return `<span class="dotsep">·</span><span>merged ${esc(date)}</span>`;
    return text ? `<span class="dotsep">·</span><span class="prstate ps-${cls}">${esc(text)}</span>` : "";
  }
  function renderHeader(): void {
    // Links only to github.com URLs built from a pull-request URL of the expected shape (P.prUrl) and hex SHAs.
    const url = P.prUrl(pr);
    const sha = P.shortSha(pr.headSha);
    const commit = P.commitUrl(pr, pr.headSha);
    const shaHtml = sha
      ? `<span class="dotsep">·</span><span class="commit">at ${commit ? `<a class="sha" href="${esc(commit)}" target="_blank" rel="noopener" title="The commit this review reflects">${esc(sha)}</a>` : `<code class="sha">${esc(sha)}</code>`}</span>`
      : "";
    const title = url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(pr.title)}${UIICON.ext}</a>` : esc(pr.title);
    $("#hdr").innerHTML = `
      <div>
        <div class="eyebrow">
          <span class="prnum">#${esc(pr.number)}</span>
          <span class="author"><span class="avatar" aria-hidden="true">${esc(String(pr.author || "?").slice(0, 1))}</span>${esc(pr.author)}</span>
          ${prStateHtml()}
          <span class="dotsep">·</span><span>into <b>${esc(pr.baseRef)}</b></span>
          ${shaHtml}
        </div>
        <h1>${title}</h1>
        <p class="sum" id="sum" title="Click to expand">${esc(pr.summary)}</p>
      </div>
      <div class="side">
        <div class="side-top">
          <div class="totals"><span class="plus">+${P.count(pr.additions).toLocaleString("en-US")}</span><span class="minus">−${P.count(pr.deletions).toLocaleString("en-US")}</span><span class="files">${P.count(pr.changedFiles)} files changed</span></div>
          <button type="button" class="theme-btn" id="theme-btn" aria-label="Dark theme" aria-pressed="false"></button>
        </div>
      </div>`;
    $("#sum").addEventListener("click", (e) => (e.currentTarget as Element).classList.toggle("open"));
    $("#theme-btn").addEventListener("click", () => setTheme(!isDark(), true));
    updateThemeButton();
  }
  /** The view menu on the left: one row per view (its name over a short description, then its key), with a selection
   *  that slides between them. */
  function renderModeSwitch(): void {
    $("#modesw").innerHTML =
      `<span class="mind" aria-hidden="true"></span>` +
      MODES.map((m) => {
        const info = MODE_INFO[m];
        return `<button type="button" role="radio" data-mode="${m}" aria-checked="${S.mode === m}" aria-label="${esc(info.label)}" title="${esc(info.label)}: ${esc(info.hint)} (${info.key})">${UIICON[m] || ""}<span class="mrow-l"><span class="mrow-t">${esc(info.label)}</span><span class="mrow-h">${esc(info.short)}</span></span><kbd aria-hidden="true">${info.key}</kbd></button>`;
      }).join("");
  }
  function placeModeMarker(animate = true): void {
    const b = document.querySelector<HTMLElement>('#modesw button[aria-checked="true"]');
    const m = document.querySelector<HTMLElement>("#modesw .mind");
    if (!b || !m) return;
    m.classList.toggle("still", !animate);
    m.style.transform = `translateY(${b.offsetTop}px)`;
    m.style.height = `${b.offsetHeight}px`;
  }

  // ---------- the resizable side panel (left) ----------
  const STAGE_MIN = 420; // stage width the side panel leaves
  interface PanelResizerConfig {
    grip: string;
    panel: string;
    key: string;
    prop: string;
    min: number;
    max: () => number;
  }
  function panelResizer({ grip: gripSel, panel, key, prop, min, max }: PanelResizerConfig) {
    const grip = $(gripSel);
    const width = (): number => $(panel).getBoundingClientRect().width;
    let chosen: number | null = null; // px chosen by the viewer; null = the stylesheet default
    const r = {
      get chosen() {
        return chosen;
      },
      set(w: number | null, opts: { save?: boolean; quiet?: boolean } = {}): void {
        const main = $("#app");
        if (w === null) {
          chosen = null;
          main.style.removeProperty(prop);
        } else {
          chosen = Math.round(clamp(w, min, max()));
          main.style.setProperty(prop, `${chosen}px`);
        }
        grip.setAttribute("aria-valuemin", String(min));
        grip.setAttribute("aria-valuemax", String(Math.round(max())));
        grip.setAttribute("aria-valuenow", String(Math.round(width())));
        if (opts.save) {
          try {
            if (chosen === null) localStorage.removeItem(key);
            else localStorage.setItem(key, String(chosen));
          } catch {}
        }
        if (!opts.quiet) onStageResize();
      },
      restore(): void {
        let saved: number | null = null;
        try {
          saved = Number(localStorage.getItem(key)) || null;
        } catch {}
        r.set(saved, { quiet: true });
      },
      /** Re-clamp after the room around the panel changed (window resize, mode switch). */
      fit(): void {
        if (chosen !== null && chosen > max()) r.set(chosen, { quiet: true });
        else grip.setAttribute("aria-valuemax", String(Math.round(max())));
      },
      wire(): void {
        grip.addEventListener("pointerdown", (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          const startX = e.clientX;
          const startW = width();
          let want = startW;
          let raf = 0;
          grip.setPointerCapture(e.pointerId);
          grip.classList.add("drag");
          document.body.classList.add("resizing");
          const move = (ev: PointerEvent) => {
            want = startW + ev.clientX - startX;
            if (!raf) raf = requestAnimationFrame(() => {
              raf = 0;
              r.set(want);
            });
          };
          const end = () => {
            grip.removeEventListener("pointermove", move);
            grip.removeEventListener("pointerup", end);
            grip.removeEventListener("pointercancel", end);
            cancelAnimationFrame(raf);
            grip.classList.remove("drag");
            document.body.classList.remove("resizing");
            r.set(want, { save: true });
          };
          grip.addEventListener("pointermove", move);
          grip.addEventListener("pointerup", end);
          grip.addEventListener("pointercancel", end);
        });
        grip.addEventListener("dblclick", () => r.set(null, { save: true }));
        // Keyboard: the right arrow widens the panel, the left narrows it; Home/End jump to the limits.
        grip.addEventListener("keydown", (e) => {
          const step = e.shiftKey ? 80 : 24;
          let w: number | null = null;
          if (e.key === "ArrowLeft") w = width() - step;
          else if (e.key === "ArrowRight") w = width() + step;
          else if (e.key === "Home") w = min;
          else if (e.key === "End") w = max();
          else return;
          e.preventDefault();
          e.stopPropagation(); // keep the arrows to the grip
          r.set(w, { save: true });
        });
      },
    };
    return r;
  }
  const DOCK_MIN = 280;
  const dock = panelResizer({
    grip: "#dock-grip",
    panel: "#dock",
    key: "pr-change-diagram.dock-width",
    prop: "--dock-w",
    min: DOCK_MIN,
    max: () => Math.max(DOCK_MIN, Math.min(760, window.innerWidth - STAGE_MIN)),
  });

  /** A node as a chip that selects it (the inspector's endpoints and contents). */
  function nodeChip(id: string): string {
    const n = model.node(id)!;
    return `<button class="chip st-${n.status}${S.selected === id ? " sel" : ""}" type="button" data-node="${esc(id)}" title="${esc(n.label)} · ${esc(kindLabel(n.kind))} · ${esc(ST[n.status].label)}"><span class="g">${glyph(n.status)}</span><span class="t">${esc(n.label)}</span></button>`;
  }
  /** The Map's zoom buttons over the stage (hidden in the views drawn over it). */
  function renderZoomButtons(): void {
    const set = (sel: string, svg: string, label: string, key: string): void => {
      $(sel).innerHTML = svg;
      $(sel).title = `${label} (${key})`;
      $(sel).setAttribute("aria-label", label);
    };
    set("#z-in", UIICON.plus, "Zoom in", "=");
    set("#z-out", UIICON.minus, "Zoom out", "−");
    set("#z-fit", UIICON.fit, "Fit the map", "F");
  }

  // ---------- detail slider ----------
  function renderDetail(): void {
    $("#lvl").addEventListener("input", (e) => setLevel(Number((e.target as HTMLInputElement).value)));
    renderDetailStops();
  }
  function renderDetailStops(): void {
    const { min, max, stops } = levelRange();
    const span = Math.max(1, max - min);
    const input = $<HTMLInputElement>("#lvl");
    input.min = String(min);
    input.max = String(Math.max(min + 1, max));
    input.disabled = max === min;
    $("#ticks").innerHTML = stops.map((l) => `<i style="left:${((l.level - min) / span) * 100}%" data-l="${l.level}"></i>`).join("");
    $("#stops").innerHTML = stops
      .map((l) => `<button type="button" data-l="${l.level}" style="left:calc(11px + (100% - 22px) * ${(l.level - min) / span})">${esc(l.label)}</button>`)
      .join("");
    $("#stops").classList.toggle("five", stops.length >= 5);
  }
  function updateDetail(): void {
    if (S.level === null) return; // before the first layout picks a level
    const { min, max } = levelRange();
    const at = S.level;
    const input = $<HTMLInputElement>("#lvl");
    input.value = String(at);
    input.style.setProperty("--pct", `${((at - min) / Math.max(1, max - min)) * 100}%`);
    const info = levelLabel(at);
    input.setAttribute("aria-valuetext", info.label);
    document.querySelectorAll<HTMLElement>("#ticks i").forEach((t) => t.classList.toggle("on", Number(t.dataset.l) <= at));
    document.querySelectorAll<HTMLButtonElement>("#stops button").forEach((b) => b.classList.toggle("on", Number(b.dataset.l) === at));
    if (S.mode === "pseudo") {
      const n = psBlocks(at, at === -2 ? "all" : S.concept).length;
      $("#lvl-hint").textContent = `${info.hint} · ${n} block${n === 1 ? "" : "s"}`;
    } else $("#lvl-hint").textContent = `${info.hint} · ${getView(S.level, "all", true, S.mode === "map" && S.stacked).leaves.length} boxes`;
  }
  let renderSeq = 0;
  async function setLevel(L: number, opts: { focusId?: string } = {}): Promise<void> {
    const R = levelRange();
    L = clamp(L, R.min, R.max);
    // Pseudocode scrolls to the level; its scroll position then reports the level back (position()).
    if (S.mode === "pseudo") return reader.jump(L);
    if (isAlt()) {
      // Patterns and Migration have no levels; the level is kept for the views that do.
      S.level = L;
      writeHash();
      updateDetail();
      return;
    }
    if (L === S.level && scene.layout && scene.layout.level === L) return;
    S.level = L;
    S.edgeSel = null;
    writeHash();
    updateDetail();
    const seq = ++renderSeq;
    let lay: MapLayout;
    try {
      lay = await currentLayout();
    } catch (err) {
      if (seq === renderSeq) stageError(err);
      return;
    }
    if (seq !== renderSeq) return;
    hideTip();
    S.hover = null;
    S.hoverEdge = null;
    const p = buildScene(lay, true);
    restyle();
    updateDial();
    renderInspector();
    // Blueprint refits on every relayout (here at a readable zoom, see mapHome); a double-click deeper reveals the box it
    // opened.
    mapHome();
    if (opts.focusId) {
      const fid = opts.focusId;
      p.then(() => {
        const rep = drawnRep(fid);
        if (rep) revealMap(rep);
      });
    }
    return p;
  }
  /** Lay out the current state again (cached) and restyle; animate when the layout changed. */
  async function relayout(opts: { animate?: boolean; after?: (lay: MapLayout) => void } = {}): Promise<void> {
    if (isAlt()) return;
    const seq = ++renderSeq;
    let lay: MapLayout;
    try {
      lay = await currentLayout();
    } catch (err) {
      if (seq === renderSeq) stageError(err);
      return;
    }
    if (seq !== renderSeq) return;
    if (lay !== scene.layout) {
      hideTip();
      buildScene(lay, opts.animate !== false);
    }
    if (S.edgeSel && !scene.edges.has(S.edgeSel)) S.edgeSel = null;
    restyle();
    if (opts.after) opts.after(lay);
  }

  // ---------- concept dial ----------
  const DIAL = { W: 288, H: 224, r0: 41, r1: 55, rl: 66 };
  let dialAngle = 0;
  let dialPreview: number | null = null;
  function conceptCounts(): number[] {
    if (S.mode === "pseudo") return model.concepts.map((c) => psBlocks(S.level ?? -2, c.id).length); // blocks, not boxes
    return model.concepts.map((c) => {
      const v = getView(S.level ?? model.maxLevel, c.id);
      return v.leaves.filter((n) => v.state.get(n.id) === "match").length;
    });
  }
  function arcPath(cx: number, cy: number, ra: number, rb: number, a0: number, a1: number): string {
    const p = (r: number, a: number): string => `${r1(cx + r * Math.sin(a))},${r1(cy - r * Math.cos(a))}`;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    return `M${p(rb, a0)} A${rb},${rb} 0 ${large} 1 ${p(rb, a1)} L${p(ra, a1)} A${ra},${ra} 0 ${large} 0 ${p(ra, a0)} Z`;
  }
  function renderDial(): void {
    const C = model.concepts;
    const N = C.length;
    const { W, H, r0, r1: rr1, rl } = DIAL;
    const cx = W / 2, cy = H / 2;
    const seg = (2 * Math.PI) / N;
    const gap = Math.min(0.06, seg * 0.14);
    let segs = "";
    let labs = "";
    C.forEach((c, i) => {
      const a = i * seg;
      segs += `<path class="dseg" data-i="${i}" d="${arcPath(cx, cy, r0, rr1, a - seg / 2 + gap / 2, a + seg / 2 - gap / 2)}"><title>${esc(c.label)}</title></path>`;
      const sx = Math.sin(a), cyy = -Math.cos(a);
      let x = cx + rl * sx;
      let y = cy + rl * cyy;
      let anchor = "middle";
      if (sx > 0.28) anchor = "start";
      else if (sx < -0.28) anchor = "end";
      if (anchor === "middle") y += cyy < 0 ? -5 : 5;
      const cw = i === 0 ? 0 : 18;
      const avail = (anchor === "start" ? W - x + 2 : anchor === "end" ? x + 2 : 130) - cw;
      const text = fitText(c.label, F.dial, avail);
      labs += `<text class="dlab" data-i="${i}" x="${r1(x)}" y="${r1(y)}" text-anchor="${anchor}">${esc(text)}<tspan class="dcount" dx="4"></tspan><title>${esc(c.label)}</title></text>`;
    });
    const dial = $<SVGSVGElement>("#dial");
    dial.setAttribute("viewBox", `0 0 ${W} ${H}`);
    dial.setAttribute("width", String(W));
    dial.setAttribute("height", String(H));
    dial.setAttribute("aria-valuemin", "0");
    dial.setAttribute("aria-valuemax", String(N - 1));
    const kr = r0 - 5;
    let grip = "";
    for (let j = 0; j < 24; j++) {
      const a = (j / 24) * Math.PI * 2;
      grip += `<path class="kgrip" d="M${r1((kr - 4) * Math.sin(a))},${r1(-(kr - 4) * Math.cos(a))} L${r1((kr - 1) * Math.sin(a))},${r1(-(kr - 1) * Math.cos(a))}"/>`;
    }
    dial.innerHTML = `<defs><radialGradient id="kgrad" cx="42%" cy="36%" r="70%"><stop offset="0" class="kstop0"/><stop offset="0.75" class="kstop1"/><stop offset="1" class="kstop2"/></radialGradient></defs>
      <g class="segs">${segs}</g><g class="labs">${labs}</g>
      <g transform="translate(${cx},${cy})">
        <g class="knob" id="knob">
          <circle class="kface" r="${kr}"/>${grip}
          <path class="needle" d="M0,${-(kr - 3)} L0,${-(kr - 9)}"/>
          <circle class="handle" cx="0" cy="${-(r0 + rr1) / 2}" r="7.5"/>
        </g>
        <g id="dial-center"><title id="dial-title"></title><circle r="${kr - 6}" fill="transparent"/>
        <text class="cl" id="dial-cl" y="-3"></text>
        <text class="cs" id="dial-cs" y="14"></text></g>
      </g>`;
  }
  function conceptIndex(id: string): number {
    return Math.max(0, model.concepts.findIndex((c) => c.id === id));
  }
  function setKnobAngle(deg: number, animate = true): void {
    const knob = document.getElementById("knob");
    if (!knob) return;
    if (!animate) knob.style.transition = "none";
    knob.style.transform = `rotate(${deg}deg)`;
    if (!animate) {
      void knob.getBoundingClientRect();
      knob.style.transition = "";
    }
  }
  function rotateToIndex(i: number, animate = true): void {
    const N = model.concepts.length;
    const base = (i * 360) / N;
    const delta = ((((base - dialAngle) % 360) + 540) % 360) - 180;
    dialAngle += delta;
    setKnobAngle(dialAngle, animate);
  }
  function updateDial(): void {
    const C = model.concepts;
    const sel = conceptIndex(S.concept);
    const showI = dialPreview ?? sel;
    const counts = conceptCounts();
    document.querySelectorAll<SVGPathElement>("#dial .dseg").forEach((p) => {
      const i = Number(p.dataset.i);
      p.classList.toggle("sel", i === sel);
      p.classList.toggle("hov", dialPreview === i && i !== sel);
      p.classList.toggle("empty", counts[i] === 0);
    });
    document.querySelectorAll<SVGTextElement>("#dial .dlab").forEach((t) => {
      const i = Number(t.dataset.i);
      t.classList.toggle("sel", i === sel);
      t.classList.toggle("hov", dialPreview === i);
      const cnt = t.querySelector(".dcount");
      if (cnt) cnt.textContent = i === 0 ? "" : String(counts[i]);
    });
    const c = C[showI];
    $("#dial-cl").textContent = fitText(c.label, F.dialC, 64);
    const unit = S.mode === "pseudo" ? ["block", "blocks"] : ["box", "boxes"];
    $("#dial-cs").textContent = `${counts[showI]} ${unit[counts[showI] === 1 ? 0 : 1]}`;
    $("#dial-title").textContent = `${c.label}: ${c.description}`;
    const dial = $<SVGSVGElement>("#dial");
    dial.classList.toggle("preview", dialPreview !== null && dialPreview !== sel);
    dial.setAttribute("aria-valuenow", String(sel));
    dial.setAttribute("aria-valuetext", `${C[sel].label}: ${C[sel].description}`);
    const desc = $("#cdesc");
    const total = S.mode === "pseudo" ? psBlocks(S.level ?? -2, "all").length : getView(S.level ?? model.maxLevel, "all").leaves.length;
    desc.classList.toggle("preview", dialPreview !== null && dialPreview !== sel);
    desc.innerHTML = `<b>${esc(c.label)}</b> — ${esc(c.description)} <span class="m">${counts[showI]} of ${total} ${unit[total === 1 ? 0 : 1]}</span>`;
  }
  function setConcept(id: string, opts: { animateKnob?: boolean } = {}): void {
    if (!model.conceptById.has(id)) id = "all";
    const changed = id !== S.concept;
    S.concept = id;
    writeHash();
    rotateToIndex(conceptIndex(id), opts.animateKnob !== false);
    updateDial();
    if (!changed) return;
    if (isAlt()) {
      if (S.mode === "pseudo") {
        updateDetail();
        // The whole-PR pass is the same under every lens, so a lens opens at Concepts at least.
        if (!hashHeld) reader.show(id, Math.max(-1, S.level ?? -2), S.beside);
      }
      return;
    }
    // The lens only fades boxes; with "Hide others" on, the map is laid out again without them.
    updateMapTools();
    if (S.hideOthers) relayout({ after: () => (mapHome(), renderInspector()) });
    else {
      restyle();
      renderInspector();
    }
  }
  function stepConcept(d: number): void {
    const i = conceptIndex(S.concept);
    setConcept(model.concepts[clamp(i + d, 0, model.concepts.length - 1)].id);
  }
  function wireDial(): void {
    const dial = $<SVGSVGElement>("#dial");
    const N = model.concepts.length;
    const segA = 360 / N;
    let drag: { id: number; x: number; y: number; moved: boolean; ti: number | null; onRing: boolean } | null = null;
    const local = (e: PointerEvent): Point => {
      const r = dial.getBoundingClientRect();
      const sx = DIAL.W / r.width;
      return { x: (e.clientX - r.left) * sx - DIAL.W / 2, y: (e.clientY - r.top) * sx - DIAL.H / 2 };
    };
    const angleOf = (p: Point): number => ((Math.atan2(p.x, -p.y) * 180) / Math.PI + 360) % 360;
    const idxAt = (deg: number): number => Math.round(deg / segA) % N;
    const targetIdx = (t: EventTarget | null): number | null => {
      const x = t instanceof Element ? t.closest<HTMLElement | SVGElement>("[data-i]") : null;
      return x ? Number(x.dataset.i) : null;
    };
    dial.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const p = local(e);
      const dist = Math.hypot(p.x, p.y);
      const ti = targetIdx(e.target);
      if (dist > DIAL.r1 + 6 && ti === null) return;
      e.preventDefault();
      dial.focus({ preventScroll: true });
      try {
        dial.setPointerCapture(e.pointerId);
      } catch (_err) {
        /* ignore */
      }
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, ti, onRing: dist <= DIAL.r1 + 6 };
    });
    dial.addEventListener("pointermove", (e) => {
      if (drag && e.pointerId === drag.id) {
        if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 3 && drag.onRing) {
          drag.moved = true;
          dial.classList.add("dragging");
        }
        if (drag.moved) {
          const deg = angleOf(local(e));
          const delta = ((((deg - dialAngle) % 360) + 540) % 360) - 180;
          dialAngle += delta;
          setKnobAngle(dialAngle, false);
          const i = idxAt(deg);
          if (dialPreview !== i) {
            dialPreview = i;
            updateDial();
          }
        }
        return;
      }
      const ti = targetIdx(e.target);
      if (ti !== dialPreview) {
        dialPreview = ti;
        updateDial();
      }
    });
    const end = (e: PointerEvent): void => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      drag = null;
      dial.classList.remove("dragging");
      if (d.moved) {
        const i = idxAt(((dialAngle % 360) + 360) % 360);
        dialPreview = null;
        setConcept(model.concepts[i].id);
        rotateToIndex(i, true);
      } else if (d.ti !== null) {
        dialPreview = null;
        setConcept(model.concepts[d.ti].id);
      }
    };
    dial.addEventListener("pointerup", end);
    dial.addEventListener("pointercancel", end);
    dial.addEventListener("pointerleave", () => {
      if (drag) return;
      if (dialPreview !== null) {
        dialPreview = null;
        updateDial();
      }
    });
    dial.addEventListener("keydown", (e) => {
      if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const i = conceptIndex(S.concept);
      let ni: number | null = null;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") ni = (i + 1) % N;
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") ni = (i - 1 + N) % N;
      else if (e.key === "Home") ni = 0;
      else if (e.key === "End") ni = N - 1;
      if (ni === null) return;
      e.preventDefault();
      e.stopPropagation();
      setConcept(model.concepts[ni].id);
    });
  }

  // ---------- evidence and inferred claims ----------
  /** Code lines that show a claim, linked to the file at the head or base commit (plain text when no link can be built). */
  function evidenceList(list: CleanEvidence[] | null | undefined, limit = 8): string {
    if (!list || !list.length) return "";
    const items = list.slice(0, limit).map((ev) => {
      const loc = `${ev.path}${ev.line ? `:${ev.line}` : ""}`;
      // File name and line number wrap as one unit; ev.line is a positive integer or null.
      const sp = P.shortPath(ev.path, 3);
      const cut = sp.lastIndexOf("/") + 1;
      const shown = `${esc(sp.slice(0, cut))}<span class="evn">${esc(sp.slice(cut))}${ev.line ? `:${P.count(ev.line)}` : ""}</span>`;
      const url = P.blobUrl(pr, ev.side, ev.path, ev.line);
      const where = ev.side === "base" ? "the base commit (before the PR)" : ev.side === "head" ? "the reviewed commit" : "an unknown commit";
      const link = url
        ? `<a class="evl" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(`${loc} at ${where}`)}">${shown}</a>`
        : `<span class="evl" title="${esc(loc)}">${shown}</span>`;
      const side = ev.side === "base" ? `<span class="evside" title="A line from before the PR (base commit)">before</span>` : "";
      return `<li>${link}${side}${ev.text ? `<code>${esc(ev.text)}</code>` : ""}</li>`;
    });
    const more = list.length > limit ? `<li class="evl">+ ${list.length - limit} more</li>` : "";
    return `<ul class="ev">${items.join("")}${more}</ul>`;
  }
  function inferredNote(text: string | null | undefined): string {
    return text ? `<p class="infer"><span class="ichip" title="The code alone does not settle this claim">Inferred</span>${esc(text)}</p>` : "";
  }

  // ---------- inspector ----------
  function countsBlock(title: string, c: StatusCounts): string {
    const total = c.added + c.modified + c.removed + c.unchanged;
    if (!total) return "";
    const bar = P.STATUS_IDS.filter((s) => c[s]).map((s) => `<i class="st-${s}" style="width:${(c[s] / total) * 100}%"></i>`).join("");
    const legend = P.STATUS_IDS.filter((s) => c[s]).map((s) => `<span class="st-${s}"><span class="g">${glyph(s)}</span>${c[s]} ${esc(ST[s].label.toLowerCase())}</span>`).join("");
    return `<dt>${esc(title)}</dt><dd><div class="bar">${bar}</div><div class="bar-legend">${legend}</div></dd>`;
  }
  /** The connections into a box from outside it, each a row that selects the box it comes from. */
  function incomingList(arr: ModelEdge[], selfId: string): string {
    if (!arr.length) return "";
    const LIM = 24;
    const rows = arr.slice(0, LIM).map((e) => connRow(e, selfId)).join("");
    return `<div class="i-h"><span>Incoming</span><span>${arr.length}</span></div><ul class="conn">${rows}</ul>${arr.length > LIM ? `<div class="more">+ ${arr.length - LIM} more</div>` : ""}`;
  }
  function connRow(e: ModelEdge, selfId: string): string {
    const o = model.node(e.from);
    if (!o) return "";
    const kind = edgeKindLabel(e.kind);
    const remote = P.REMOTE_EDGE_KINDS.has(e.kind);
    const via = e.to !== selfId ? ` · via ${esc(model.node(e.to) ? model.node(e.to)!.label : e.to)}` : "";
    const inf = e.inferred ? ` · <span class="kd" title="${esc(`Inferred: ${e.inferred}`)}">inferred</span>` : "";
    return `<li><button type="button" data-jump="${esc(e.from)}" class="st-${e.status}" title="${esc(o.label)}${e.label ? " · " + esc(e.label) : ""}${e.inferred ? ` · inferred: ${esc(e.inferred)}` : ""}">
      <span class="g">${glyph(e.status)}</span>
      <span><span class="who st-${o.status}">← ${esc(o.label)}</span>
      <span class="what"><span class="kd${remote ? " remote" : ""}">${esc(kind)}</span>${e.label ? ` · ${esc(e.label)}` : ""}${inf}${via}</span></span></button></li>`;
  }
  function renderInspector(): void {
    const box = $("#insp");
    const lay = scene.layout;
    if (S.edgeSel && lay && lay.edgeMap.has(S.edgeSel)) {
      box.innerHTML = edgeInspector(lay.edgeMap.get(S.edgeSel)!);
      return;
    }
    if (!S.selected || !model.nodes.has(S.selected)) {
      box.innerHTML = emptyInspector();
      return;
    }
    const n = model.node(S.selected)!;
    if (n.kind === "stack") {
      box.innerHTML = stackInspector(n);
      return;
    }
    const lines = n.linesTotal;
    const inc = model.edges.filter((e) => model.isDescendantOrSelf(e.to, n.id) && !model.isDescendantOrSelf(e.from, n.id));
    const crumbs = n.ancestors.map((id) => `<button type="button" data-jump="${esc(id)}">${esc(model.node(id)!.label)}</button>`).join("<span>›</span>");
    const concepts = [...n.conceptsDeep].filter((c) => model.conceptById.has(c));
    let html = `<div class="i-top"><span class="i-kind st-${n.status}"><span class="ib"><svg viewBox="0 0 24 24" class="icon">${icon(n.kind)}</svg></span>${esc(kindLabel(n.kind))}</span>
      <button class="xbtn" type="button" data-close="1" aria-label="Clear selection" title="Clear selection (Esc)">${UIICON.x}</button></div>
      <h2 class="i-title st-${n.status}">${esc(n.label)}</h2>
      ${crumbs ? `<div class="crumbs">${crumbs}</div>` : ""}
      <div class="tagrow">${statusChip(n.status)}</div>`;
    html += placementHint(n);
    const scope = model.scope.box(n.id);
    if (scope.unwired) {
      const detail = usageDetail(scope, labelOf);
      html += `<div class="hint ins-hint">${UIICON.info}<div><b>New library with no runtime callers.</b>${detail ? ` ${esc(detail)}` : ""}</div></div>`;
    } else if (n.level === 0 && scope.only?.length && n.kind !== "infra") {
      html += `<div class="hint ins-hint">${UIICON.info}<div>Only <b>${esc(rolesText(scope.only))}</b> changed in this ${esc(kindLabel(n.kind))}; no production source files changed.</div></div>`;
    }
    if (n.summary) html += `<p class="i-sum">${esc(n.summary)}</p>`;
    html += `<dl class="facts">`;
    if (n.path) {
      // A file links to its blob: the base commit when the PR removed it, else the reviewed commit.
      const side = n.status === "removed" ? "base" : "head";
      const url = FILE_KINDS.has(n.kind) || n.level === 2 ? P.blobUrl(pr, side, n.path) : null;
      const at = side === "base" ? "at the base commit (before the PR)" : "at the reviewed commit";
      html += `<dt>Path</dt><dd class="path">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener" title="Open ${esc(at)}">${esc(n.path)}</a>` : esc(n.path)}</dd>`;
    }
    if (n.previousPath) {
      const url = P.blobUrl(pr, "base", n.previousPath);
      html += `<dt>Renamed</dt><dd class="path">from ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener" title="Open at the base commit (before the PR)">${esc(n.previousPath)}</a>` : esc(n.previousPath)}</dd>`;
    }
    const fl = P.fmtLines(lines);
    if (fl) html += `<dt>Lines</dt><dd class="lines">${esc(fl).replace(/\+\d+/g, (m) => `<span class="a">${m}</span>`).replace(/−\d+/g, (m) => `<span class="r">${m}</span>`)}</dd>`;
    if (n.children.length) {
      html += countsBlock("Files", n.fileCounts);
      html += countsBlock("Items", n.leafCounts);
    }
    if (concepts.length) html += `<dt>Concepts</dt><dd><div class="cchips">${concepts.map((c) => `<button class="cchip${S.concept === c ? " on" : ""}" type="button" data-concept="${esc(c)}">${esc(model.conceptById.get(c)!.label)}</button>`).join("")}</div></dd>`;
    html += `</dl>`;
    html += changeBlock(n);
    if (n.evidence.length) html += `<div class="i-h"><span>Where it is in the code</span><span>${n.evidence.length}</span></div>${evidenceList(n.evidence)}`;
    html += incomingList(inc, n.id);
    if (n.children.length) {
      const kids = n.children.slice(0, 30);
      html += `<div class="i-h"><span>Contains</span><span>${n.children.length}</span></div><div class="chips">${kids.map((c) => nodeChip(c.id)).join("")}</div>`;
    }
    box.innerHTML = html;
  }
  /** Where the selected node is on the stage when it is not drawn as its own box. */
  function placementHint(n: ModelNode): string {
    const lay = scene.layout;
    if (!lay || isAlt()) return "";
    const curLevel = S.level ?? model.maxLevel;
    if (n.kind === "concept" && curLevel >= 0)
      return `<div class="hint ins-hint">${UIICON.info}<div>A concept is drawn at Concepts detail.<br><button class="linkbtn" type="button" data-level="-1">Show concepts →</button></div></div>`;
    if ((n.kind === "stack" || n.kind === "stack-group") && !lay.stacked)
      return `<div class="hint ins-hint">${UIICON.info}<div>Drawn on the Map with <b>Stack repeats</b> on.<br><button class="linkbtn" type="button" data-stackon="${n.kind === "stack" ? esc(n.id) : ""}">Turn it on →</button></div></div>`;
    const lvlName = P.levelInfo(curLevel).label.toLowerCase();
    const hint = (body: string): string => `<div class="hint ins-hint">${UIICON.info}<div>${body}</div></div>`;
    const deeper = (repId: string): string => {
      const lvl = Math.min(model.maxLevel, n.level);
      return hint(
        `Drawn inside <b>${esc(model.node(repId)!.label)}</b> at ${esc(lvlName)} detail.${lvl > curLevel ? `<br><button class="linkbtn" type="button" data-level="${lvl}" data-focus="${esc(n.id)}">Show at ${esc(P.levelInfo(lvl).label.toLowerCase())} detail →</button>` : ""}`,
      );
    };
    const rep = drawnRep(n.id);
    if (rep === n.id) return "";
    if (n.level <= curLevel || !rep) return hint(`Hidden by the current filters${rep ? `; it belongs to <b>${esc(model.node(rep)!.label)}</b>` : ""}.`);
    return deeper(rep);
  }
  function emptyInspector(): string {
    const readerRows: [string, string][] = [
      ["Click", "A block steps into the next level; code opens the file's diff"],
      [`1–${PS_LEVELS.length}`, "Jump to a detail level"],
      ["= −", "Next / previous level"],
      ["[ ]", "Previous / next concept"],
      ["P", "Code beside: each block's code next to its pseudocode"],
    ];
    const byMode: Record<Mode, [string, string][]> = {
      map: [[`1–${model.levels.length}`, "Detail level"], ["[ ]", "Previous / next concept"], ["F", "Fit the map"]],
      pseudo: readerRows,
      patterns: [["Click", "A file opens its diff at its one-off lines; a before ↔ after pair, both sides"]],
      migration: [["Click", "A tool isolates its flows; a package lists its files"]],
    };
    const rows = [...byMode[S.mode]];
    rows.push([MODES.map((m) => MODE_INFO[m].key).join(" "), MODES.map((m) => MODE_INFO[m].label).join(" · ")]);
    if (S.mode === "map") rows.push(["Drag", "Pan · scroll to zoom"]);
    rows.push(["Esc", "Clear the selection"]);
    const keys = `<div class="keys">${rows.map(([k, t]) => `<kbd>${k}</kbd><span>${t}</span>`).join("")}</div>`;
    const intro = S.mode === "pseudo"
      ? `<p>Scroll through each level before moving closer. Use the concept lens to follow one area. Click a heading to inspect it, or code to open the file diff.</p>`
      : `<p>Click any box or connection to see what changed in it: its summary, lines, where it is in the code and what connects into it.</p>`;
    return `<div class="insp-empty"><div class="kicker">Inspector</div>${intro}${keys}</div>`;
  }
  /** Map: a selected connection lists the edges merged into it. */
  function edgeInspector(e: AggregatedEdge): string {
    const a = model.node(e.from)!;
    const b = model.node(e.to)!;
    const kinds = e.kinds.map((k) => edgeKindLabel(k)).join(" + ");
    const rows = e.edges
      .map((x) => {
        const f = model.node(x.from);
        const t = model.node(x.to);
        const remote = P.REMOTE_EDGE_KINDS.has(x.kind);
        return `<li><button type="button" data-jump="${esc(x.from)}" class="st-${x.status}" title="${esc(f ? f.label : x.from)} → ${esc(t ? t.label : x.to)}">
          <span class="g">${glyph(x.status)}</span>
          <span><span class="who">${esc(f ? f.label : x.from)} → ${esc(t ? t.label : x.to)}</span>
          <span class="what"><span class="kd${remote ? " remote" : ""}">${esc(edgeKindLabel(x.kind))}</span>${x.label ? ` · ${esc(x.label)}` : ""}</span></span></button>
          ${inferredNote(x.inferred)}${evidenceList(x.evidence, 4)}</li>`;
      })
      .join("");
    const inf = e.inferredCount
      ? `<span class="ichip" title="The code alone does not settle ${e.count > 1 ? "these claims" : "this claim"}">Inferred${e.count > 1 ? ` · ${e.inferredCount} of ${e.count}` : ""}</span>`
      : "";
    return `<div class="i-top"><span class="i-kind st-${e.status}"><span class="ib">${UIICON.edge}</span>${e.remote ? "cross-service" : "in-process"} connection</span>
      <button class="xbtn" type="button" data-close="1" aria-label="Clear selection" title="Clear selection (Esc)">${UIICON.x}</button></div>
      <h2 class="i-title st-${e.status}">${esc(a.label)} → ${esc(b.label)}</h2>
      <div class="tagrow">${statusChip(e.status)}${inf}</div>
      <dl class="facts"><dt>Kind</dt><dd>${esc(kinds)}</dd><dt>Merged</dt><dd>${e.count} edge${e.count === 1 ? "" : "s"} at ${esc(P.levelInfo(S.level ?? model.maxLevel).label.toLowerCase())} detail</dd>${e.labels.length ? `<dt>Labels</dt><dd>${e.labels.map(esc).join("<br>")}</dd>` : ""}</dl>
      <div class="i-h"><span>Endpoints</span></div><div class="chips">${nodeChip(a.id)}${nodeChip(b.id)}</div>
      <div class="i-h"><span>Underlying edges · evidence</span><span>${e.count}</span></div><ul class="conn">${rows}</ul>`;
  }
  function scrollDockTo(on: boolean): void {
    const dock = $(".dock");
    if (on) {
      const top = $("#insp").getBoundingClientRect().top - dock.getBoundingClientRect().top + dock.scrollTop;
      if (top - dock.scrollTop > dock.clientHeight * 0.4) dock.scrollTo({ top: top - 6, behavior: reduceMotion ? "auto" : "smooth" });
    } else if (dock.scrollTop) dock.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  }
  function select(id: string | null, opts: { center?: boolean } = {}): void {
    if (id && !model.nodes.has(id)) id = null;
    S.selected = id;
    S.edgeSel = null;
    writeHash();
    renderInspector();
    restyle();
    if (id && opts.center) bringIntoView(id);
    scrollDockTo(!!id);
  }
  function selectEdge(eid: string | null): void {
    S.selected = null;
    S.edgeSel = eid;
    writeHash();
    renderInspector();
    restyle();
    scrollDockTo(!!eid);
  }
  // ---------- tooltip ----------
  const tip = $("#tip");
  function showTip(html: string, e: MouseEvent): void {
    tip.innerHTML = html;
    tip.classList.add("on");
    moveTip(e);
  }
  function moveTip(e: MouseEvent): void {
    if (!tip.classList.contains("on")) return;
    const st = $("#stage").getBoundingClientRect();
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    let x = e.clientX - st.left + 16;
    let y = e.clientY - st.top + 18;
    if (x + tw > st.width - 8) x = e.clientX - st.left - tw - 14;
    if (y + th > st.height - 8) y = e.clientY - st.top - th - 14;
    tip.style.transform = `translate(${Math.max(6, x)}px,${Math.max(6, y)}px)`;
  }
  function hideTip(): void {
    tip.classList.remove("on");
  }
  function nodeTip(id: string): string {
    const n = model.node(id)!;
    const lines = P.fmtLines(n.linesTotal);
    return `<b>${esc(n.label)}</b><div class="k"><span class="gl">${glyph(n.status)}</span> ${esc(ST[n.status].label)} ${esc(kindLabel(n.kind))}${lines ? ` · ${esc(lines)}` : ""}</div>${n.summary ? `<div>${esc(n.summary)}</div>` : ""}`;
  }
  /** The connection as drawn (the current layout's edge, as the edge inspector reads it); "" when it is not on the stage. */
  function edgeTip(id: string): string {
    const e = scene.layout ? scene.layout.edgeMap.get(id) : null;
    const a = e && model.node(e.from);
    const b = e && model.node(e.to);
    if (!e || !a || !b) return "";
    const kinds = e.kinds.map((k) => edgeKindLabel(k)).join(" + ");
    const firstInf = e.inferredCount ? e.edges.find((x) => x.inferred)?.inferred || "" : "";
    const inf = e.inferredCount
      ? `<div class="tinf"><i>inferred${e.count > 1 ? ` ${e.inferredCount} of ${e.count}` : ""}</i>${esc(firstInf)}</div>`
      : "";
    return `<b>${esc(a.label)} → ${esc(b.label)}</b><div class="k"><span class="gl">${glyph(e.status)}</span> ${esc(ST[e.status].label)} · ${esc(kinds)}${e.remote ? " · cross-service" : ""}${e.count > 1 ? ` · ${e.count} merged` : ""}</div>${e.labels.length ? `<div>${e.labels.map(esc).join("<br>")}</div>` : ""}${inf}`;
  }

  // ---------- canvas interaction ----------
  let pan: { id: number; x: number; y: number; cx: number; cy: number; moved: boolean; target: EventTarget | null } | null = null;
  function idFromTarget(t: EventTarget | null): { id?: string | null; type?: "card" | "frame"; edge?: string } {
    if (!(t instanceof Element)) return { id: null };
    const card = t.closest<SVGElement>(".card");
    if (card) return { id: card.dataset.id, type: "card" };
    const fh = t.closest<SVGElement>(".fhead");
    if (fh) return { id: fh.closest<SVGElement>(".frame")?.dataset.id ?? null, type: "frame" };
    const edge = t.closest<SVGElement>(".edge");
    if (edge) return { edge: edge.dataset.id };
    return { id: null };
  }
  function setHover(id: string | null, edgeId: string | null): void {
    if (S.hover === id && S.hoverEdge === edgeId) return;
    S.hover = id;
    S.hoverEdge = edgeId;
    restyle();
  }
  /** The stage changed size (window resize, the side panel dragged): the Map opens again where it opens, unless the
   *  viewer moved the camera. */
  function onStageResize(): void {
    if (S.mode === "migration" && altKind === "migration") renderMigration();
    if (isAlt()) return;
    if (!userCam) mapHome({ instant: true });
    else applyCam();
  }
  function wireCanvas(): void {
    svgRoot.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      pan = { id: e.pointerId, x: e.clientX, y: e.clientY, cx: cam.cx, cy: cam.cy, moved: false, target: e.target };
    });
    window.addEventListener("pointermove", (e) => {
      if (pan && e.pointerId === pan.id) {
        const dx = e.clientX - pan.x;
        const dy = e.clientY - pan.y;
        if (!pan.moved && Math.hypot(dx, dy) > 4) {
          pan.moved = true;
          svgRoot.classList.add("panning");
          stopCam();
          hideTip();
        }
        if (pan.moved) {
          cam.cx = pan.cx - dx / cam.k;
          cam.cy = pan.cy - dy / cam.k;
          userCam = true;
          applyCam();
        }
      }
    });
    window.addEventListener("pointerup", (e) => {
      if (!pan || e.pointerId !== pan.id) return;
      const p = pan;
      pan = null;
      svgRoot.classList.remove("panning");
      if (p.moved) return;
      const hit = idFromTarget(p.target);
      if (hit.id) select(hit.id);
      else if (hit.edge) selectEdge(hit.edge);
      else select(null);
    });
    svgRoot.addEventListener("dblclick", (e) => {
      const hit = idFromTarget(e.target);
      if (hit.id && hit.type === "card") {
        const n = model.node(hit.id)!;
        const deeper = n.children.length ? Math.min(model.maxLevel, Math.min(...n.children.map((c) => c.level))) : null;
        if (n.kind === "concept") {
          if (n.concept) setConcept(n.concept);
          setLevel(0);
        } else if (deeper !== null && deeper > (S.level ?? model.maxLevel)) setLevel(deeper, { focusId: hit.id });
      } else if (!hit.id && !hit.edge) fitAction();
    });
    svgRoot.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        stopCam();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
        const vp = viewport();
        const px = e.clientX - vp.left;
        const py = e.clientY - vp.top;
        const wx = (px - vp.ox) / cam.k + cam.cx;
        const wy = (py - vp.oy) / cam.k + cam.cy;
        const dy = e.deltaY * unit;
        const k2 = kClamp(cam.k * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0018)));
        cam.k = k2;
        cam.cx = wx - (px - vp.ox) / k2;
        cam.cy = wy - (py - vp.oy) / k2;
        userCam = true;
        applyCam();
      },
      { passive: false },
    );
    svgRoot.addEventListener("pointerover", (e) => {
      if (pan && pan.moved) return;
      const hit = idFromTarget(e.target);
      if (hit.id) {
        setHover(hit.id, null);
        showTip(nodeTip(hit.id), e);
      } else if (hit.edge) {
        setHover(null, hit.edge);
        const html = edgeTip(hit.edge);
        if (html) showTip(html, e);
        else hideTip();
      } else {
        setHover(null, null);
        hideTip();
      }
    });
    svgRoot.addEventListener("pointermove", (e) => {
      if (!pan || !pan.moved) moveTip(e);
    });
    svgRoot.addEventListener("pointerleave", () => {
      hideTip();
      setHover(null, null);
    });
    // Keyboard: boxes are focusable; Enter or Space selects the focused box.
    svgRoot.addEventListener("keydown", (e) => {
      if (e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key !== "Enter" && e.key !== " ") return;
      const g = e.target instanceof Element ? e.target.closest<SVGElement>(".card, .frame") : null;
      if (!g || !g.matches(":focus-visible") || !g.dataset.id) return;
      e.preventDefault();
      e.stopPropagation();
      select(g.dataset.id);
    });
    svgRoot.addEventListener("focusin", (e) => {
      const g = e.target instanceof Element ? e.target.closest<SVGElement>(".card, .frame") : null;
      if (!g || !g.matches(":focus-visible") || !g.dataset.id) return;
      setHover(g.dataset.id, null);
      bringIntoView(g.dataset.id);
    });
    svgRoot.addEventListener("focusout", () => setHover(null, null));
    $("#z-in").addEventListener("click", () => zoomBy(1.3));
    $("#z-out").addEventListener("click", () => zoomBy(1 / 1.3));
    $("#z-fit").addEventListener("click", () => fitAction());
    window.addEventListener("resize", () => {
      dock.fit();
      onStageResize();
    });
  }

  // ---------- delegated buttons (view menu, inspector, Pseudocode) ----------
  function wireDelegates(): void {
    document.addEventListener("click", (e) => {
      const t = e.target instanceof Element ? e.target.closest<HTMLElement>("button, [data-jump]") : null;
      if (!t) return;
      if (t.dataset.mode !== undefined) setMode(t.dataset.mode);
      else if (t.dataset.node !== undefined) select(t.dataset.node, { center: true });
      else if (t.dataset.jump !== undefined) select(t.dataset.jump, { center: true });
      else if (t.dataset.level !== undefined) setLevel(Number(t.dataset.level), t.dataset.focus ? { focusId: t.dataset.focus } : {});
      else if (t.dataset.concept !== undefined) setConcept(t.dataset.concept);
      else if (t.dataset.clear !== undefined) clearFilter(t.dataset.clear);
      else if (t.dataset.close !== undefined) select(null);
      else if (t.dataset.l !== undefined && t.closest("#stops")) setLevel(Number(t.dataset.l));
    });
  }

  // ---------- keyboard ----------
  // Every view: M D R G switch view (the ones the page has), P opens Pseudocode with the code beside it (in Pseudocode,
  // turns Code beside on and off), 1–5 detail (the Map: Concepts … its deepest level; Pseudocode: PR … Files), [ ]
  // concept, F fits the Map, = − zoom the Map (Pseudocode: one detail level), Esc closes the diff drawer, then clears
  // the selection. Shift+key combinations are left to the browser, and Pseudocode keeps the arrows, Space and Page keys
  // for scrolling.
  function wireKeys(): void {
    window.addEventListener("keydown", (e) => {
      if (e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      // The dial handles (and stops) its own arrows, Home and End; every other shortcut still works while it has focus.
      const k = e.key;
      const kl = k.length === 1 ? k.toLowerCase() : k;
      if (MODE_BY_KEY[kl]) setMode(MODE_BY_KEY[kl]);
      else if (kl === "p" && MODES.includes("pseudo")) {
        if (S.mode === "pseudo") setBeside(!S.beside);
        else {
          S.beside = true;
          setMode("pseudo");
        }
      }
      else if (k === "Escape" && closeDrawer()) hideTip();
      else if (/^[1-5]$/.test(k)) {
        const R = levelRange();
        const L = R.min + Number(k) - 1;
        if (L > R.max) return;
        setLevel(L);
      } else if (k === "[") stepConcept(-1);
      else if (k === "]") stepConcept(1);
      else if (kl === "f") fitAction();
      else if (k === "=") zoomBy(1.3);
      else if (k === "-") zoomBy(1 / 1.3);
      else if (k === "Escape" && (S.selected || S.edgeSel)) select(null);
      else return;
      e.preventDefault();
    });
  }

  // ---------- Map filters ----------
  function updateMapTools(): void {
    const disabled = S.concept === "all";
    $("#tg-changed").setAttribute("aria-checked", String(S.changedOnly));
    $("#tg-hide").setAttribute("aria-checked", String(S.hideOthers));
    $("#tg-hide").setAttribute("aria-disabled", String(disabled));
    $("#tg-hide-hint").textContent = disabled ? "(pick a concept)" : "";
    const st = $("#tg-stack");
    st.hidden = !model.stacks.length;
    st.setAttribute("aria-checked", String(S.stacked));
  }
  function afterMapFilter(): void {
    writeHash();
    updateMapTools();
    if (S.mode !== "map") return;
    relayout({ after: () => (mapHome(), renderInspector()) });
  }
  function wireMapTools(): void {
    $("#tg-changed").addEventListener("click", () => {
      S.changedOnly = !S.changedOnly;
      afterMapFilter();
    });
    $("#tg-hide").addEventListener("click", () => {
      if (S.concept === "all") return;
      S.hideOthers = !S.hideOthers;
      afterMapFilter();
    });
    $("#tg-stack").addEventListener("click", () => {
      S.stacked = !S.stacked;
      updateDetail();
      afterMapFilter();
    });
  }

  // ---------- view switch ----------
  let modeMarkerPlaced = false; // the first placement does not slide
  function markMode(): void {
    document.querySelectorAll<HTMLButtonElement>("#modesw button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === S.mode)));
    placeModeMarker(modeMarkerPlaced);
    modeMarkerPlaced = true;
    // A narrow window shows the views as a row of tabs that scrolls sideways: keep the current one in sight.
    const views = $("#views");
    const on = views.querySelector<HTMLElement>('button[aria-checked="true"]');
    if (on && views.scrollWidth > views.clientWidth) {
      const vr = views.getBoundingClientRect();
      const br = on.getBoundingClientRect();
      if (br.left < vr.left) views.scrollLeft -= vr.left - br.left + 8;
      else if (br.right > vr.right) views.scrollLeft += br.right - vr.right + 8;
    }
  }
  function updateModeChrome(): void {
    document.body.dataset.mode = S.mode;
    markMode();
    updateMapTools();
    renderDetailStops(); // Pseudocode has its own stops
    updateDetail();
    syncAlt();
  }
  /** Switch view. Detail, concept, selection, inspector and dial carry over. Pseudocode entered from another view starts
   *  at the top (the whole PR, or Concepts under a lens). The Map brings the selected box into view. */
  async function setMode(mode: Mode | string): Promise<void> {
    if (!MODES.includes(mode as Mode) || mode === S.mode) return;
    const nextMode = mode as Mode;
    const from = S.mode;
    stopCam();
    hideTip();
    S.mode = nextMode;
    if (nextMode !== "pseudo") S.at = null;
    else if (from !== "pseudo" && !hashHeld) {
      S.level = S.concept === "all" ? -2 : -1;
      S.at = 0;
    }
    if (S.level !== null) S.level = clamp(S.level, levelRange().min, levelRange().max); // Pseudocode's PR level
    S.hover = null;
    S.hoverEdge = null;
    if (isAlt(nextMode)) S.edgeSel = null;
    updateModeChrome();
    updateDial(); // Pseudocode counts blocks
    writeHash();
    if (isAlt(nextMode)) return renderInspector();
    const seq = ++renderSeq;
    let lay: MapLayout;
    try {
      lay = await currentLayout();
    } catch (err) {
      if (seq === renderSeq) stageError(err);
      return;
    }
    if (seq !== renderSeq) return;
    buildScene(lay, false, { fresh: true });
    if (S.edgeSel && !scene.edges.has(S.edgeSel)) S.edgeSel = null;
    restyle();
    renderInspector();
    mapHome({ instant: true });
    if (S.selected) bringIntoView(S.selected, { instant: true });
    warm();
  }

  // ---------- URL hash edits (back/forward, pasted links) ----------
  /** Apply a link as one move: every key is read first (app/page/nav.ts), the steps below change the page without
   *  writing the link, and the link is written once at the end, normalized (v=pinned becomes v=pseudo&beside=1). */
  function onHashChange(): void {
    const to = readHash(location.hash, NAV);
    const linkLevel = to.level;
    if (to.level === null) {
      const R = levelRange(to.mode);
      to.level = to.mode === "pseudo" ? R.min : clamp(S.level ?? R.min, R.min, R.max);
    }
    const ch = diffNav(navState(), to);
    hashHeld++;
    try {
      if (ch.filters) {
        S.changedOnly = to.changedOnly;
        S.hideOthers = to.hideOthers;
        S.stacked = to.stacked;
        updateMapTools();
        if (S.mode === "map" && to.mode === "map") relayout({ after: () => mapHome() });
      }
      if (ch.beside) S.beside = to.beside;
      if (ch.mode) {
        Object.assign(S, { level: to.level, concept: to.concept, selected: to.selected, at: to.at });
        updateDetail();
        dialAngle = (conceptIndex(S.concept) * 360) / model.concepts.length;
        setKnobAngle(dialAngle, false);
        updateDial();
        setMode(to.mode);
      } else {
        if (ch.concept) setConcept(to.concept);
        if (S.mode === "pseudo" && (ch.level || ch.at || ch.concept || ch.beside)) reader.show(to.concept, to.level, S.beside, to.at ?? 0);
        else if (ch.level) setLevel(to.level);
        if (ch.selected) select(to.selected, { center: S.mode !== "pseudo" });
      }
      if (to.mode === "pseudo" && to.selected && to.at === null) reader.reveal(to.selected, linkLevel ?? undefined);
    } finally {
      hashHeld--;
      writeHash();
    }
  }

  // =================================================================================================================
  // Change analysis (app/lib/changes.ts): Patterns and Migration views, the Map's Concepts level, stacked boxes and
  // the diff drawer. Pseudocode, Patterns and Migration draw into #alt over the stage; the drawer slides over the
  // stage from the right.
  // =================================================================================================================
  const altBox = $("#alt");
  const drawerEl = $<DrawerEl>("#drawer");
  const PCOLORS = ["#4e79a7", "#e8853a", "#59a14f", "#d4534f", "#3f9f99", "#c9a227", "#a26b9a", "#e07c8f", "#8c6d52", "#6b8fd6", "#7f9c3c", "#b07aa1"];
  const PAT = new Map<string, ColoredPattern>((CH ? CH.patterns : []).map((p, i) => [p.id, { ...p, color: PCOLORS[i % PCOLORS.length] }]));
  const AUTO = new Map<string, AutoRepeat>((CH ? CH.autos : []).map((a) => [a.id, a]));
  const VERDICT: Record<Verdict, string> = { mechanical: "Skim", "check-once": "Check once", port: "Compare ported code" };
  const VERDICT_ORDER: Verdict[] = ["port", "check-once", "mechanical"];
  const fileNodeByPath = new Map<string, ModelNode>(
    [...model.nodes.values()].filter((n): n is ModelNode & { path: string } => n.level === 2 && Boolean(n.path) && !n.synthetic).map((n) => [n.path, n]),
  );
  const baseName = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
  const sumOf = <T>(xs: T[], f: (x: T) => number): number => xs.reduce((a, x) => a + f(x), 0);
  const fmtN = (n: number): string => Number(n).toLocaleString("en-US");
  const tagColor = (tag: string | null | undefined): string => (tag && PAT.has(tag) ? PAT.get(tag)!.color : lineClass(tag) === "auto" ? "var(--faint)" : "transparent");
  const tagName = (tag: string | null | undefined): string =>
    tag && PAT.has(tag) ? PAT.get(tag)!.label : tag && lineClass(tag) === "auto" ? `repeated ×${AUTO.get(tag) ? AUTO.get(tag)!.files.length : "?"}` : "";
  const pairOf = (path: string): ConfigPair | null => (CH ? CH.pairs.find((p) => p.before === path || p.after.includes(path)) || null : null);
  const verdictChip = (v: string): string => `<span class="verdict v-${esc(v)}">${esc(own(VERDICT, v) || v)}</span>`;
  const unitLabel = (id: string): string => (model.nodes.has(id) ? model.node(id)!.label : String(id).replace(/^src\/(apps|libs|scripts|examples|database)\//, ""));
  const fileLabel = (path: string): string => {
    const n = fileNodeByPath.get(path);
    return n ? n.label : baseName(path);
  };
  /** The service (top-level box) a node sits in; concepts are above it. */
  const serviceOf = (n: ModelNode | null | undefined): ModelNode | null => {
    const id = n && (n.level === 0 ? n.id : n.ancestors.find((a) => model.node(a)!.level === 0));
    return id ? model.node(id)! : null;
  };
  const isAlt = (m: Mode = S.mode): boolean => ALT_MODES.includes(m as AltMode);

  // ---------- drawer: a file's diff (one-off code first, each repeat named), file lists, before/after pairs ----------
  const drawerHist: (() => void)[] = [];
  /** The click being handled began outside the open drawer, which closes once the click is handled (wireDrawer). */
  let clickedOutside = false;
  function showDrawer(render: () => void, { wide = false, push = true }: { wide?: boolean; push?: boolean } = {}): void {
    if (clickedOutside) {
      // A click outside put something else in the drawer: it stays open, as a new drawer with no way back.
      clickedOutside = false;
      drawerHist.length = 0;
      push = false;
    }
    if (push && drawerEl.classList.contains("open") && drawerEl._render) drawerHist.push(drawerEl._render);
    drawerEl._render = render;
    drawerEl.classList.toggle("wide", wide);
    render();
    drawerEl.hidden = false;
    requestAnimationFrame(() => drawerEl.classList.add("open"));
  }
  function closeDrawer(): boolean {
    if (!drawerEl.classList.contains("open")) return false;
    drawerEl.classList.remove("open");
    drawerHist.length = 0;
    return true;
  }
  const drHead = (title: string, sub: string, tools = ""): string => `<div class="dr-h"><div>
      <h3>${drawerHist.length ? `<button type="button" class="dchip" data-dr="back">← back</button> ` : ""}${title}</h3>
      <div class="dr-sub">${sub}</div>${tools ? `<div class="dr-tools">${tools}</div>` : ""}</div>
      <button type="button" class="xbtn" data-dr="close" aria-label="Close" title="Close (Esc, or click outside)">${UIICON.x}</button></div>`;
  /** One-off lines and hunk headers stay, with 2 lines of context; runs of 3+ other lines fold into a summary row. */
  function diffHtml(f: AnalyzedFile, collapse: boolean): string {
    const rows = f.lines.map(([s, t, tag]) => {
      if (s === "@") return { kind: "hunk", tag, html: `<div class="dl hunk"><span></span><span>${esc(t)}</span><span></span></div>` };
      const cls = s === "+" || s === "-" ? lineClass(tag) : null;
      const novel = cls === "novel";
      return {
        kind: !cls ? "ctx" : novel ? "novel" : "repeat",
        tag,
        html: `<div class="dl ${!cls ? "ctx" : `${s === "+" ? "add" : "rem"} ${novel ? "novel" : "pat"}`}"><span class="gut">${cls ? s : ""}</span><span>${esc(t) || " "}</span><span class="tag">${cls && !novel && cls !== "trivial" ? esc(tagName(tag)) : ""}</span></div>`,
      };
    });
    if (!collapse) return `<div class="ddiff">${rows.map((r) => r.html).join("")}</div>`;
    const keep = rows.map((r) => r.kind === "novel" || r.kind === "hunk");
    rows.forEach((r, i) => {
      if (r.kind === "novel") for (let j = Math.max(0, i - 2); j <= Math.min(rows.length - 1, i + 2); j++) if (rows[j].kind === "ctx") keep[j] = true;
    });
    let out = "";
    for (let i = 0; i < rows.length; ) {
      let j = i;
      while (j < rows.length && !keep[j]) j++;
      if (j === i) {
        out += rows[i++].html;
        continue;
      }
      if (j - i < 3) out += rows.slice(i, j).map((r) => r.html).join("");
      else {
        const counts = new Map<string, number>();
        for (let k = i; k < j; k++) {
          const what = rows[k].kind === "ctx" ? "context" : lineClass(rows[k].tag) === "trivial" ? "punctuation" : tagName(rows[k].tag) || "other";
          counts.set(what, (counts.get(what) || 0) + 1);
        }
        out += `<button type="button" class="dfold" data-dr="fold">⋯ ${j - i} lines folded: ${esc([...counts].map(([k, n]) => `${n} ${k}`).join(" · "))}</button><div hidden>${rows.slice(i, j).map((r) => r.html).join("")}</div>`;
      }
      i = j;
    }
    return `<div class="ddiff">${out}</div>`;
  }
  const stChip = (s: Status): string => `<span class="sc st-${s}"><span class="g">${glyph(s)}</span>${esc(ST[s].label)}</span>`;
  /** Why a file's diff in the page stops early, and where to read the rest. */
  function truncNote(f: AnalyzedFile): string {
    const why = f.cut === "page" ? "The page holds only part of this PR's diff" : "This file's diff is too long to embed in full";
    const rest = f.omitted ? `${fmtN(f.omitted)} changed line${f.omitted === 1 ? " is" : "s are"} not shown` : "Some lines are not shown";
    const url = P.blobUrl(pr, f.status === "removed" ? "base" : "head", f.path);
    return `${why}: ${rest}.${url ? ` <a href="${esc(url)}" target="_blank" rel="noopener">Open the file on GitHub</a>.` : ""}`;
  }
  function openDiff(path: string, opts: { all?: boolean } = {}): void {
    const f = CHF.get(path);
    if (!f) return;
    let all = opts.all ?? f.novel === 0;
    const render = (): void => {
      const tags = [...new Set(f.lines.map((x) => x[2]).filter((t): t is string => lineClass(t) === "pattern" || lineClass(t) === "auto"))];
      const pair = pairOf(path);
      const node = fileNodeByPath.get(path);
      const tools = [
        `<button type="button" class="dchip" data-dr="toggle">${all ? "Only one-off code" : "Show every line"}</button>`,
        pair ? `<button type="button" class="dchip" data-dr="pair">Before ↔ after</button>` : "",
        node && S.selected !== node.id ? `<button type="button" class="dchip" data-jump="${esc(node.id)}">Inspect</button>` : "",
        ...tags.filter((t) => PAT.has(t)).map((t) => `<span class="dchip static"><span class="psw" style="background:${tagColor(t)}"></span>${esc(PAT.get(t)!.label)}</span>`),
        tags.some((t) => lineClass(t) === "auto") ? `<span class="dchip static"><span class="psw" style="background:var(--faint)"></span>auto-detected repeats</span>` : "",
      ].join("");
      const sub = `${stChip(f.status)} <span class="cnt">${esc(P.fmtLines(node ? node.linesTotal : null) || "")}</span> · <b class="novel-n">${f.novel}</b> one-off of ${f.changed} changed lines${f.generated ? " · generated" : ""}${
        node && node.summary ? `<div class="dr-sum">${esc(node.summary)}</div>` : ""
      }`;
      const body = f.generated
        ? `<p class="dr-note">A generated file: its lines are not shown.</p>`
        : f.truncated
          ? `<p class="dr-note">${truncNote(f)}</p>${f.lines.length ? diffHtml(f, !all) : ""}`
          : diffHtml(f, !all);
      drawerEl.innerHTML = drHead(esc(path), sub, tools) + `<div class="dr-b">${body}</div>`;
      drawerEl._toggle = () => {
        all = !all;
        render();
      };
      drawerEl._pair = pair;
    };
    showDrawer(render);
  }
  function openFileList(title: string, paths: string[], sub = ""): void {
    const files = paths
      .map((p) => CHF.get(p))
      .filter((f): f is AnalyzedFile => Boolean(f))
      .sort((a, b) => b.novel - a.novel || a.path.localeCompare(b.path));
    showDrawer(() => {
      drawerEl.innerHTML =
        drHead(esc(title), `${files.length} file${files.length === 1 ? "" : "s"} · <b class="novel-n">${sumOf(files, (f) => f.novel)}</b> one-off lines${sub ? ` · ${esc(sub)}` : ""}`) +
        `<div class="dr-b"><div class="dlist">${files
          .map(
            (f) => `<button type="button" class="drow" data-open="file:${esc(f.path)}"><span><b>${esc(fileLabel(f.path))}</b><small>${esc(f.path)}</small></span>
              ${stChip(f.status)}<span class="novel-n" title="one-off lines of ${f.changed} changed">${f.novel || ""}</span></button>`,
          )
          .join("")}</div></div>`;
    });
  }
  function openPair(pair: ConfigPair): void {
    const before = CHF.get(pair.before);
    const afters = pair.after.map((p) => CHF.get(p)).filter((f): f is AnalyzedFile => Boolean(f));
    if (!before) return;
    showDrawer(
      () => {
        drawerEl.innerHTML =
          drHead(
            `Ported: ${esc(baseName(pair.before))} → ${afters.map((f) => esc(baseName(f.path))).join(", ")}`,
            `Lines with no pattern named beside them exist in no other file (punctuation aside): the deleted custom logic on the left should reappear on the right.`,
          ) +
          `<div class="dr-b split"><div><h4>Before · ${esc(before.path)}</h4>${diffHtml(before, false)}</div><div>${afters.map((f) => `<h4>After · ${esc(f.path)}</h4>${diffHtml(f, false)}`).join("")}</div></div>`;
      },
      { wide: true },
    );
  }
  function wireDrawer(): void {
    drawerEl.addEventListener("click", (e) => {
      const b = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-dr]") : null;
      if (!b) return;
      const act = b.dataset.dr;
      if (act === "close") closeDrawer();
      else if (act === "back") {
        const r = drawerHist.pop();
        if (r) showDrawer(r, { push: false });
      } else if (act === "fold") {
        (b.nextElementSibling as HTMLElement).hidden = false;
        b.remove();
      } else if (act === "toggle") drawerEl._toggle && drawerEl._toggle();
      else if (act === "pair") drawerEl._pair && openPair(drawerEl._pair);
    });
    drawerEl.addEventListener("transitionend", () => {
      if (!drawerEl.classList.contains("open")) drawerEl.hidden = true;
    });
    // A click outside the open drawer closes it once the click's own handlers have run, unless one of them put
    // something else in it (another file, a list, a pair: see showDrawer). Inside or outside is settled before any
    // handler runs, since one may re-render the drawer or remove the clicked button. A drag (selecting text, panning
    // the Map) is no click.
    let downAt = { x: 0, y: 0 };
    window.addEventListener("pointerdown", (e) => {
      downAt = { x: e.clientX, y: e.clientY };
    }, true);
    window.addEventListener("click", (e) => {
      const inside = e.target instanceof Node && drawerEl.contains(e.target);
      const dragged = e.detail > 0 && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6;
      clickedOutside = drawerEl.classList.contains("open") && !inside && !dragged;
      if (clickedOutside)
        setTimeout(() => {
          if (clickedOutside) closeDrawer();
          clickedOutside = false;
        });
    }, true);
    // data-open anywhere (views, inspector, drawer): file:<path> · pat:<id> · unit:<id> · pair:<i>
    document.addEventListener("click", (e) => {
      const t = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-open]") : null;
      if (!t || !t.dataset.open) return;
      const v = t.dataset.open;
      const i = v.indexOf(":");
      const kind = v.slice(0, i);
      const arg = v.slice(i + 1);
      if (kind === "file") openDiff(arg);
      else if (kind === "pat" && PAT.has(arg)) openFileList(PAT.get(arg)!.name, PAT.get(arg)!.files, `${PAT.get(arg)!.variants.length} with extra one-off code`);
      else if (kind === "unit" && CH) openFileList(unitLabel(arg), CH.files.filter((f) => f.unit === arg).map((f) => f.path), arg);
      else if (kind === "pair" && CH && CH.pairs[Number(arg)]) openPair(CH.pairs[Number(arg)]);
    });
    // Stack controls: turn "Stack repeats" on (and select a stack), from the inspector and the Patterns cards.
    document.addEventListener("click", (e) => {
      const t = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-stackon]") : null;
      if (!t) return;
      showStackOnMap(t.dataset.stackon || null);
    });
  }
  async function showStackOnMap(stackId: string | null): Promise<void> {
    if (!S.stacked) {
      S.stacked = true;
      updateMapTools();
      writeHash();
    }
    if (S.mode !== "map") await setMode("map");
    else {
      syncAlt();
      await relayout({ after: () => mapHome() });
    }
    if ((S.level ?? 0) < 2) await setLevel(Math.min(2, model.maxLevel));
    if (stackId) select(stackId, { center: true });
  }

  // ---------- the alt layer: which view is drawn over the stage ----------
  /** What #alt holds: Pseudocode's reader, or the page Patterns or Migration draws. */
  type AltKind = "reader" | "patterns" | "migration";
  let altKind: AltKind | null = null;
  function syncAlt(): void {
    const want: AltKind | null = !isAlt() ? null : S.mode === "pseudo" ? "reader" : S.mode === "patterns" ? "patterns" : "migration";
    if (altKind === "reader" && want !== "reader") reader.clear();
    document.body.dataset.alt = want || "";
    if (!want) {
      if (altKind) {
        altBox.hidden = true;
        altBox.textContent = "";
        altKind = null;
        if (scene.layout) document.body.dataset.boxes = String(scene.cards.size);
      }
      return;
    }
    altBox.hidden = false;
    if (want === "reader") {
      if (altKind !== "reader") altBox.className = "alt alt-reader";
      altKind = want;
      reader.show(S.concept, S.level ?? -2, S.beside, S.at ?? 0);
      return;
    }
    if (want !== altKind) {
      altKind = want;
      altBox.textContent = "";
      altBox.className = `alt alt-${want}`;
      if (want === "patterns") renderPatterns();
      else renderMigration();
    }
  }
  function wireAlt(): void {
    altBox.addEventListener("mousemove", (e) => {
      const t = e.target instanceof Element ? e.target.closest<HTMLElement | SVGElement>("[data-tip]") : null;
      if (t && t.dataset.tip) showTip(esc(t.dataset.tip).replace(/\n/g, "<br>"), e);
      else hideTip();
    });
    altBox.addEventListener("mouseleave", hideTip);
  }

  // ---------- Pseudocode (app/page/guided-scroll.ts) ----------
  // One scroll surface that visits every block of a level before the next: the whole PR, then each concept, service,
  // module and file (app/page/pseudocode.ts). Where the graph has no pseudocode for a box, the boxes inside it stand
  // in, down to a file's code. Code beside keeps each block's pseudocode next to its code.
  const PS = createPseudocode(model, CH);
  const reader = createGuidedScroll({
    box: altBox,
    model,
    ps: PS,
    labels: PS_LEVELS.map((l) => l.label),
    title: MODE_INFO.pseudo.label,
    setBeside,
    escape: esc,
    inspect: select,
    // The reader already labels each scope. Keep file paths and source numbers.
    figure: (b, i) => psBlockHtml(b.path ? b : { ...b, isPr: false, label: null }, i),
    scope: psScopeHtml,
    position(level, at) {
      const changed = level !== S.level;
      Object.assign(S, { level, at });
      if (changed) {
        updateDetail();
        if ($("#dial-cl")) updateDial(); // not before the dial is drawn
      }
      writeHash();
    },
    diff(path, line) {
      const f = CHF.get(path);
      if (!f) return;
      openDiff(path, { all: true });
      if (line === null) return;
      const index = diffRows(f.lines, { removed: f.status === "removed" }).findIndex(r => r.n === line);
      const row = drawerEl.querySelectorAll<HTMLElement>(".dl:not(.hunk)")[index];
      if (row) {
        row.classList.add("gs-target");
        row.scrollIntoView({ block: "center" });
      }
    },
  });
  /** Code beside, from its switch over the reader or the P key: each block's code next to its pseudocode, or one column
   *  again, at the same level and block. The link keeps it while another view is open. */
  function setBeside(on: boolean): void {
    if (S.beside === on) return;
    S.beside = on;
    writeHash();
    if (S.mode === "pseudo") reader.show(S.concept, S.level ?? -2, S.beside, S.at ?? 0);
  }
  const psBlocks = PS.blocks;
  const psRoots = PS.roots;
  /** Header on the whole-PR pseudocode card: a non-runtime callout when no existing runtime paths changed, plus a
   *  compact scope strip of every changed top-level box and its role/callers. */
  function psPrHeaderHtml(): string {
    const impact = describePr(model.scope.pr(), labelOf);
    const roots = psRoots("all");
    let out = "";
    if (impact.headline) {
      out += `<div class="psb-impact" role="note"><span class="psb-impact-h">${UIICON.info}<span>${esc(impact.headline)}</span></span>${impact.detail ? `<span class="psb-impact-d">${esc(impact.detail)}</span>` : ""}</div>`;
    }
    if (roots.length) {
      const pills = roots
        .map((r) => {
          const sc = model.scope.box(r.id);
          const tag = scopeTag(sc);
          const used = usageTag(sc, labelOf);
          const detail = usageDetail(sc, labelOf);
          const note = sc.unwired
            ? UNWIRED_TAG
            : tag
              ? tag
              : r.status === "added"
                ? used
                  ? `new ${kindLabel(r.kind)} · ${used}`
                  : `new ${kindLabel(r.kind)}`
                : used || P.fmtLines(r.linesTotal);
          const tipParts = [`${ST[r.status].label} ${kindLabel(r.kind)}`];
          const fl = P.fmtLines(r.linesTotal);
          if (fl) tipParts.push(fl);
          if (detail) tipParts.push(detail);
          else if (tag) tipParts.push(tag);
          return `<span class="ps-pill st-${r.status}${sc.unwired ? " warn" : ""}" title="${esc(tipParts.join(" · "))}"><span class="psb-st">${glyph(r.status)}</span><b>${esc(r.label)}</b>${note ? `<em>${esc(note)}</em>` : ""}</span>`;
        })
        .join("");
      out += `<div class="psb-scope">${pills}</div>`;
    }
    return out;
  }
  /** A service's or module's scope tags and lines, under its heading in Pseudocode. */
  function psNodeMeta(n: ModelNode): string {
    const sc = model.scope.box(n.id);
    const tag = scopeTag(sc);
    const parentRoot = n.level === 1 ? serviceOf(n) : null;
    const rootSc = parentRoot ? model.scope.box(parentRoot.id) : null;
    const tags: string[] = [];
    if (n.level === 0) {
      const used = usageTag(sc, labelOf);
      const detail = usageDetail(sc, labelOf) ?? "";
      if (sc.unwired) tags.push(`<span class="psb-tag warn" title="${esc(detail)}">${UNWIRED_TAG}</span>`);
      else {
        if (n.status === "added" && n.kind === "library") tags.push(`<span class="psb-tag">new library</span>`);
        if (used) tags.push(`<span class="psb-tag" title="${esc(detail)}">${esc(used)}</span>`);
        if (tag) tags.push(`<span class="psb-tag muted">${esc(tag)}</span>`);
      }
    } else {
      if (parentRoot) tags.push(`<span class="psb-parent">in ${esc(parentRoot.label)}</span>`);
      if (tag) tags.push(`<span class="psb-tag muted">${esc(tag)}</span>`);
      else if (rootSc?.unwired) tags.push(`<span class="psb-tag warn" title="${esc(usageDetail(rootSc, labelOf) ?? "")}">no runtime callers</span>`);
    }
    const fl = P.fmtLines(n.linesTotal);
    if (fl) tags.push(`<span class="psb-lines">${esc(fl)}</span>`);
    return tags.join("");
  }
  /** A concept's runtime tag, under its heading in Pseudocode. */
  function psConceptMeta(id: string): string {
    const tag = conceptTag(model.scope.concept(id));
    return tag ? `<span class="psb-tag${tag.warn ? " warn" : " muted"}">${esc(tag.text)}</span>` : "";
  }
  /** What Pseudocode shows under a stop's heading: for the whole PR its runtime impact and the scope of every changed
   *  top-level box; for a service or module its scope tags; for a concept its runtime tag. */
  function psScopeHtml(b: PsBlock): string {
    if (b.isPr) {
      const h = psPrHeaderHtml();
      return h ? `<div class="gs-scope">${h}</div>` : "";
    }
    // A concept's block may stand on a synthetic node; it reads as the concept.
    const n = b.node ? model.node(b.node) : undefined;
    const tags = n && !n.synthetic && n.level <= 1 ? psNodeMeta(n) : b.concept ? psConceptMeta(b.concept) : "";
    return tags ? `<div class="gs-tags">${tags}</div>` : "";
  }
  /** A block's label inside a figure: a file's path (and line) for files and code, else its text. */
  function psLabelHtml(b: PsBlock): string {
    if (!b.label) return "";
    if (b.label.text !== undefined) return `<div class="psb-h"><span class="psb-t">${esc(b.label.text)}</span></div>`;
    const p = b.label.path;
    const i = p.lastIndexOf("/");
    const dir = i >= 0 ? `${P.shortPath(p.slice(0, i), 4)}/` : "";
    return `<div class="psb-h path" title="${esc(p)}"><span class="psb-dir"><bdo dir="ltr">${esc(dir)}</bdo></span><span class="psb-t">${esc(p.slice(i + 1))}</span>${b.label.line ? `<span class="psb-ln">:${b.label.line}</span>` : ""}</div>`;
  }
  /** Leading whitespace as columns (a tab is 4) and the text after it. */
  function psIndent(text: string): { w: number; rest: string } {
    const m = /^[ \t]*/.exec(text)![0];
    let w = 0;
    for (const ch of m) w = ch === "\t" ? w + 4 - (w % 4) : w + 1;
    return { w, rest: text.slice(m.length) };
  }
  function psBlockHtml(b: PsBlock, i: number): string {
    // Code drops the indent its rows share; a wrapped row continues under its own indent, a little further in.
    const lines = b.rows.map((r) => (r.gap ? null : psIndent(r.text)));
    const shared = b.code ? Math.min(...lines.filter((l): l is { w: number; rest: string } => Boolean(l && l.rest)).map((l) => l.w), 1e9) : 0;
    const cut = shared < 1e9 ? shared : 0;
    const rows = b.rows
      .map((r, j) => {
        const pn = b.code ? '<span class="pn"></span>' : "";
        if (r.gap && r.hidden && b.path)
          return `<button type="button" class="pr gap fold" data-psdiff="${esc(b.path)}">${pn}<span class="pm">⋯</span><span>${fmtN(r.hidden)} changed line${r.hidden === 1 ? "" : "s"} folded</span></button>`;
        if (r.gap) return `<div class="pr gap">${pn}<span class="pm">⋯</span><span></span></div>`;
        // The indent is padding, not spaces, so a row never wraps between its indent and its text.
        const ln = lines[j]!;
        const ind = Math.max(0, ln.w - cut);
        return `<div class="pr ${r.t === "+" ? "add" : r.t === "-" ? "rem" : "ctx"}">${b.code ? `<span class="pn">${r.n ?? ""}</span>` : ""}<span class="pm">${r.t === "-" ? "−" : r.t === "+" ? "+" : ""}</span><span class="pt"${ind ? ` style="--in:${Math.min(ind, 40)}ch"` : ""}>${esc(ln.rest) || " "}</span></div>`;
      })
      .join("");
    const more = b.more ? `<button type="button" class="pr more" data-psdiff="${esc(b.path ?? "")}">⋯ ${fmtN(b.more)} more line${b.more === 1 ? "" : "s"}</button>` : "";
    return `<figure class="psb${b.code ? " code" : ""}" tabindex="0" data-i="${i}"${b.node ? ` data-psn="${esc(b.node)}"` : ""}${b.concept ? ` data-psc="${esc(b.concept)}"` : ""}>${psLabelHtml(b)}<div class="psb-b">${rows}${more}</div></figure>`;
  }

  // ---------- Patterns view ----------
  function renderPatterns(): void {
    if (!CH) return;
    const pats = [...PAT.values()].sort((a, b) => VERDICT_ORDER.indexOf(a.verdict) - VERDICT_ORDER.indexOf(b.verdict) || b.files.length - a.files.length);
    const t = CH.totals;
    const total = t.changed + t.generated;
    const seg = (
      [
        ["One-off code", t.novel, "var(--novel)"],
        ["Named patterns", t.named, "var(--add)"],
        ["Auto-detected repeats", t.auto, "var(--add-tint)"],
        ["Punctuation only", t.trivial, "var(--line-2)"],
        ["Generated", t.generated, "var(--ctx-tint)"],
      ] as [string, number, string][]
    ).filter((s) => s[1]);
    const stackFor = (pid: string): ModelNode | undefined => model.stacks.find((s) => s.pattern === pid);
    const card = (p: ColoredPattern): string => {
      const members = p.files
        .map((x) => CHF.get(x))
        .filter((f): f is AnalyzedFile => Boolean(f))
        .sort((a, b) => b.novel - a.novel || a.path.localeCompare(b.path));
      const units = new Set(members.map((f) => f.unit));
      const st = stackFor(p.id);
      return `<article class="pcard" id="pat-${esc(p.id)}" style="--pc:${p.color}">
        <header class="ph"><div class="pnum"><b>${p.files.length}</b><span>files</span></div><div>
        <h3>${esc(p.name)}</h3>
        <div class="pstats">${verdictChip(p.verdict)}<span>${units.size} packages · ${fmtN(p.lines)} lines</span>${p.variants.length ? `<span class="novel-n">${p.variants.length} with extra one-off code</span>` : ""}</div></div></header>
        <p>${esc(p.summary)}</p>
        <div class="psample">${p.sample.map(([s, l, n]) => `<div><span class="n">${n}×</span><span class="${s === "-" ? "m" : "p"}">${esc(s)} ${esc(l)}</span></div>`).join("")}</div>
        <div class="pinst">${members
          .map((f) => `<button type="button" class="dchip${f.novel ? " var" : ""}" data-open="file:${esc(f.path)}" data-tip="${esc(f.path)}${f.novel ? `\n${f.novel} one-off lines` : ""}">${esc(unitLabel(f.unit))} · ${esc(baseName(f.path))}${f.novel ? ` <b>+${f.novel}</b>` : ""}</button>`)
          .join("")}</div>
        ${st ? `<button type="button" class="linkbtn pmap" data-stackon="${esc(st.id)}">Show as one box on the map →</button>` : ""}</article>`;
    };
    altBox.innerHTML = `<div class="alt-doc"><div class="pkpis">
        <div class="kpi"><b>${fmtN(CH.files.length)}</b><span>files changed · ${fmtN(total)} lines</span></div><div class="kpi op">→</div>
        <div class="kpi"><b>${PAT.size}</b><span>named pattern${PAT.size === 1 ? "" : "s"}</span></div><div class="kpi op">+</div>
        <div class="kpi"><b class="novel-n">${fmtN(t.novel)}</b><span>one-off lines in ${CH.files.filter((f) => f.novel).length} files</span></div></div>
      <div class="pmix">${seg.map(([l, n, c]) => `<div style="width:${(100 * n) / Math.max(1, total)}%;background:${c}" data-tip="${esc(l)}: ${fmtN(n)} lines"></div>`).join("")}</div>
      <div class="pmix-legend">${seg.map(([l, n, c]) => `<span><span class="psw" style="background:${c}"></span>${esc(l)} <b>${fmtN(n)}</b></span>`).join("")}</div>
      <div class="pcols${CH.pairs.length ? "" : " solo"}"><div>
        ${pats.length ? `<div class="kicker">Patterns · review each once</div>${pats.map(card).join("")}` : `<p class="muted">No named patterns: the review names none for this PR.</p>`}
      </div>${CH.pairs.length ? `<div class="pside"><div class="pbox"><div class="kicker">Ported configs · before ↔ after</div><p class="muted small">A deleted config beside the one that replaced it; numbers are one-off lines on each side.</p>${CH.pairs
          .map((p, i) => {
            const b = CHF.get(p.before)!;
            const after = sumOf(p.after, (x) => (CHF.get(x) ? CHF.get(x)!.novel : 0));
            return `<button type="button" class="drow" data-open="pair:${i}"><span><b>${esc(unitLabel(b.unit))}</b><small>${esc(baseName(p.before))} → ${p.after.map(baseName).map(esc).join(", ")}</small></span><span class="cnt">${b.novel} → ${after}</span></button>`;
          })
          .join("")}</div></div>` : ""}</div></div>`;
    document.body.dataset.boxes = String(pats.length + CH.pairs.length);
  }

  // ---------- Migration view ----------
  const TOOL_COLORS = ["#e8853a", "#4e79a7", "#3f9f99", "#59a14f", "#a26b9a", "#8c6d52", "#c9a227"];
  const NEW_COLORS = ["#7b61ff", "#c04fb0", "#d4534f", "#3f9f99", "#8c8c8c", "#6b8fd6"];
  function renderMigration(): void {
    if (!CH || !CH.migration) return;
    const M = CH.migration;
    const olds = M.from.filter((t) => M.swaps.some((s) => s.side === "old" && s.tool === t));
    const news = M.to.filter((t) => M.swaps.some((s) => s.side === "new" && s.tool === t));
    const color = (t: string): string => (olds.includes(t) ? TOOL_COLORS[M.from.indexOf(t) % TOOL_COLORS.length] : NEW_COLORS[M.to.indexOf(t) % NEW_COLORS.length]);
    const tot = (side: "old" | "new", t: string): number => sumOf(M.swaps.filter((s) => s.side === side && s.tool === t), (s) => s.n);
    olds.sort((a, b) => tot("old", b) - tot("old", a));
    news.sort((a, b) => tot("new", b) - tot("new", a));
    const mids = [...new Set(M.swaps.map((s) => s.unit))].map((id) => {
      const ins = M.swaps.filter((s) => s.unit === id && s.side === "old");
      const outs = M.swaps.filter((s) => s.unit === id && s.side === "new");
      const dom = (xs: MigrationSwap[], order: string[]): number => {
        const top = [...xs].sort((a, b) => b.n - a.n)[0];
        return top ? order.indexOf(top.tool) : 99;
      };
      return { id, ins, outs, in: sumOf(ins, (s) => s.n), out: sumOf(outs, (s) => s.n), k1: dom(ins, olds), k2: dom(outs, news) };
    });
    mids.sort((a, b) => a.k1 - b.k1 || a.k2 - b.k2 || b.in + b.out - (a.in + a.out));
    altBox.innerHTML = `<div class="alt-doc"><div class="flow-wrap"><div class="pbox flow" id="flow"></div><div class="pside" id="flow-side"></div></div></div>`;
    const flow = $("#flow");
    const W = Math.max(640, flow.clientWidth - 24);
    const sumOld = Math.max(1, sumOf(olds, (t) => tot("old", t)));
    const sumNew = Math.max(1, sumOf(news, (t) => tot("new", t)));
    const sumMid = Math.max(1, sumOf(mids, (m) => Math.max(m.in, m.out)));
    const H = Math.max(520, mids.length * 26 + 60);
    const scale = Math.min((H - 16 * olds.length) / sumOld, (H - 16 * news.length) / sumNew, (H - 7 * mids.length) / sumMid);
    const xL = 112;
    const xM = Math.round(W * 0.5);
    const xR = W - 190;
    const NW = 14;
    const place = <T>(items: T[], val: (it: T) => number, gap: number): { it: T; y: number; h: number }[] => {
      let y = 10;
      return items.map((it) => {
        const h = Math.max(3, val(it) * scale);
        const r = { it, y, h };
        y += h + gap;
        return r;
      });
    };
    const L = place(olds, (t) => tot("old", t), 16);
    const Mi = place(mids, (m) => Math.max(m.in, m.out), 7);
    const R = place(news, (t) => tot("new", t), 16);
    const off = new Map<string, number>();
    const take = (key: string, y0: number, h: number): number => {
      const cur = off.has(key) ? off.get(key)! : y0;
      off.set(key, cur + h);
      return cur;
    };
    const band = (x0: number, y0: number, x1: number, y1: number, h: number): string => {
      const xm = (x0 + x1) / 2;
      return `M${r1(x0)},${r1(y0)} C${r1(xm)},${r1(y0)} ${r1(xm)},${r1(y1)} ${r1(x1)},${r1(y1)} L${r1(x1)},${r1(y1 + h)} C${r1(xm)},${r1(y1 + h)} ${r1(xm)},${r1(y0 + h)} ${r1(x0)},${r1(y0 + h)} Z`;
    };
    let links = "";
    for (const m of Mi)
      for (const s of [...m.it.ins].sort((a, b) => olds.indexOf(a.tool) - olds.indexOf(b.tool))) {
        const l = L.find((x) => x.it === s.tool)!;
        const h = s.n * scale;
        links += `<path class="fl-link" data-k="${esc(s.tool)}|${esc(m.it.id)}" d="${band(xL + NW, take(`L:${s.tool}`, l.y, h), xM, take(`Mi:${m.it.id}`, m.y, h), h)}" fill="${color(s.tool)}" data-tip="${esc(`${s.tool} → ${unitLabel(m.it.id)}: ${s.n} removed lines in ${s.files.length} files`)}"/>`;
      }
    for (const r of R)
      for (const m of Mi)
        for (const s of m.it.outs.filter((x) => x.tool === r.it)) {
          const h = s.n * scale;
          links += `<path class="fl-link" data-k="${esc(m.it.id)}|${esc(s.tool)}" d="${band(xM + NW, take(`Mo:${m.it.id}`, m.y, h), xR, take(`R:${s.tool}`, r.y, h), h)}" fill="${color(s.tool)}" data-tip="${esc(`${unitLabel(m.it.id)} → ${s.tool}: ${s.n} added lines in ${s.files.length} files`)}"/>`;
        }
    const node = (x: number, r: { y: number; h: number }, label: string, n: number, key: string, anchor: string, fill: string): string =>
      `<g class="fl-node" data-flow="${esc(key)}"><rect x="${x}" y="${r1(r.y)}" width="${NW}" height="${r1(r.h)}" rx="3" fill="${fill}"/><text x="${anchor === "end" ? x - 8 : x + NW + 8}" y="${r1(r.y + r.h / 2 + 4)}" text-anchor="${anchor}">${esc(label)} <tspan class="n">${n}</tspan></text></g>`;
    const svgH = Math.max(...[...L, ...Mi, ...R].map((r) => r.y + r.h), 100) + 16;
    flow.innerHTML = `<div class="flow-h"><span>Old tool · lines removed</span><span>Package</span><span>New mechanism · lines added</span></div>
      <svg viewBox="0 0 ${W} ${r1(svgH)}" style="height:${r1(svgH)}px">${links}
      ${L.map((r) => node(xL, r, r.it, tot("old", r.it), `tool:${r.it}`, "end", color(r.it))).join("")}
      ${Mi.map((r) => node(xM, r, unitLabel(r.it.id), r.it.in + r.it.out, `unit:${r.it.id}`, "end", "var(--ink-2)")).join("")}
      ${R.map((r) => node(xR, r, r.it, tot("new", r.it), `tool:${r.it}`, "start", color(r.it))).join("")}</svg>
      <p class="muted small">Band width counts changed lines that mention the tool. Hover a band; click a tool to isolate its flows, a package to list its files.</p>`;
    const leftovers = M.leftovers;
    $("#flow-side").innerHTML = `<div class="pbox"><div class="kicker">Old tools removed</div>${olds
      .map((t) => `<div class="drow static"><span><span class="psw" style="background:${color(t)}"></span> <b>${esc(t)}</b><small>${new Set(M.swaps.filter((s) => s.side === "old" && s.tool === t).map((s) => s.unit)).size} packages</small></span><span class="cnt">${fmtN(tot("old", t))} lines</span></div>`)
      .join("")}</div>
      <div class="pbox"><div class="kicker">Still on old tools at the head commit</div>${
        leftovers.length
          ? `<p class="muted small">Files that still mention an old tool. Check each is out of scope.</p>${leftovers
              .map(
                (l) => `<div class="left-item"><b>${esc(l.path)}</b>${[...new Set(l.refs.flatMap((r) => r.tools))].map((t) => ` <span class="dchip static">${esc(t)}</span>`).join("")}${l.refs
                  .slice(0, 3)
                  .map((r) => `<code>${r.line}: ${esc(r.text)}</code>`)
                  .join("")}${l.refs.length > 3 ? `<span class="muted small">+${l.refs.length - 3} more</span>` : ""}</div>`,
              )
              .join("")}`
          : M.leftoversNote
            ? `<p class="muted small">${esc(M.leftoversNote)}</p>`
            : `<p class="muted small">Nothing at the head commit still mentions an old tool in the paths searched.</p>`
      }</div>`;
    let focus: string | null = null;
    flow.querySelectorAll<SVGElement>(".fl-node").forEach((g) =>
      g.addEventListener("click", () => {
        const key = g.dataset.flow || "";
        if (key.startsWith("unit:")) {
          const id = key.slice(5);
          openFileList(unitLabel(id), CH.files.filter((f) => f.unit === id).map((f) => f.path), id);
          return;
        }
        const tool = key.slice(5);
        focus = focus === tool ? null : tool;
        flow.classList.toggle("focus", !!focus);
        const units = new Set<string>();
        flow.querySelectorAll<SVGPathElement>(".fl-link").forEach((p) => {
          const [a, b] = (p.dataset.k || "").split("|");
          if (a === tool) units.add(b);
          if (b === tool) units.add(a);
        });
        flow.querySelectorAll<SVGPathElement>(".fl-link").forEach((p) => {
          const [a, b] = (p.dataset.k || "").split("|");
          p.classList.toggle("on", !!focus && (a === tool || b === tool || units.has(a) || units.has(b)));
        });
      }),
    );
    document.body.dataset.boxes = String(L.length + Mi.length + R.length);
  }

  // ---------- inspector additions: a stack box, and a changed file's analysis ----------
  function stackInspector(n: ModelNode): string {
    const memberIds = n.members || [];
    const members = memberIds.map((id) => model.node(id)).filter((m): m is ModelNode => Boolean(m));
    const inside = (id: string): boolean => memberIds.some((m) => model.isDescendantOrSelf(id, m));
    const inc = model.edges.filter((e) => inside(e.to) && !inside(e.from));
    const pat = n.pattern ? PAT.get(n.pattern) : undefined;
    const rows = members
      .map((m) => {
        const f = m.path ? CHF.get(m.path) : undefined;
        return `<li><button type="button" class="st-${m.status}" data-open="file:${esc(m.path ?? "")}" title="${esc(m.path ?? "")}"><span class="g">${glyph(m.status)}</span><span><span class="who">${esc(m.label)}</span><span class="what">${esc(serviceOf(m) ? serviceOf(m)!.label : "")}${f && f.novel ? ` · <span class="novel-n">${f.novel} one-off</span>` : ""}</span></span></button></li>`;
      })
      .join("");
    return `<div class="i-top"><span class="i-kind st-${n.status}"><span class="ib"><svg viewBox="0 0 24 24" class="icon">${icon(n.kind)}</svg></span>${esc(kindLabel(n.kind))}</span>
      <button class="xbtn" type="button" data-close="1" aria-label="Clear selection" title="Clear selection (Esc)">${UIICON.x}</button></div>
      <h2 class="i-title st-${n.status}">${esc(n.label)}</h2>
      <div class="tagrow">${statusChip(n.status)}${pat ? verdictChip(pat.verdict) : ""}</div>
      ${placementHint(n)}
      <p class="i-sum">${esc(n.summary)}</p>
      ${pat ? `<p class="i-sum muted">${esc(pat.summary)}</p>` : ""}
      <dl class="facts"><dt>Files</dt><dd>${members.length}</dd>${P.fmtLines(n.linesTotal) ? `<dt>Lines</dt><dd class="lines">${esc(P.fmtLines(n.linesTotal))}</dd>` : ""}</dl>
      ${pat && ALT_MODES.includes("patterns") ? `<button type="button" class="linkbtn" data-patmode="${esc(pat.id)}">Open the pattern →</button>` : ""}
      <div class="i-h"><span>Files in this stack</span><span>${members.length}</span></div><ul class="conn">${rows}</ul>
      ${incomingList(inc, n.id)}`;
  }
  function changeBlock(n: ModelNode): string {
    if (!n.path || !CH) return "";
    const f = CHF.get(n.path);
    if (!f) return "";
    const pats = f.patterns.filter((id) => PAT.has(id));
    const pair = pairOf(n.path);
    const stack = model.stackOf(n.id);
    return `<div class="i-h"><span>Change analysis</span><span>${f.novel} one-off of ${f.changed}</span></div>
      <div class="cchips">${pats.map((id) => `<button type="button" class="cchip" data-patmode="${esc(id)}"><span class="psw" style="background:${PAT.get(id)!.color}"></span>${esc(PAT.get(id)!.label)}</button>`).join("")}</div>
      <div class="ca-acts"><button type="button" class="linkbtn" data-open="file:${esc(n.path)}">${f.novel ? "Read the one-off code" : "Show the diff"} →</button>
      ${pair ? `<button type="button" class="linkbtn" data-open="pair:${CH.pairs.indexOf(pair)}">Before ↔ after →</button>` : ""}
      ${stack && !(S.mode === "map" && S.stacked) ? `<button type="button" class="linkbtn" data-stackon="${esc(stack)}">Part of ${esc(model.node(stack)!.label)} →</button>` : ""}</div>`;
  }
  function wirePatternLinks(): void {
    document.addEventListener("click", async (e) => {
      const t = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-patmode]") : null;
      if (!t) return;
      const id = t.dataset.patmode;
      if (!ALT_MODES.includes("patterns")) return;
      if (S.mode !== "patterns") await setMode("patterns");
      const el = document.getElementById(`pat-${id}`);
      if (el) {
        el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
        el.classList.add("flash");
        setTimeout(() => el.classList.remove("flash"), 1400);
      }
    });
  }

  // ---------- boot ----------
  /** Map (Blueprint's rule): the deepest level whose whole map fits at a readable zoom (MAP_READ_K); otherwise Modules,
   *  which then opens at the readable floor with the overview. Services stays opt-in: it hides the module structure. */
  // Walks up from Modules and stops at the first level that does not fit, so a big graph never lays out the deep levels
  // it cannot show. Before laying a level out, its boxes' area is checked against the room at the readable zoom, at the
  // packing density the level below achieved (deeper levels nest more frames, so they pack no denser).
  async function mapDefaultLevel(): Promise<number> {
    const vp = viewport();
    const fitsAt = (b: Rect): boolean => Math.min(vp.uw / b.w, vp.uh / b.h) >= MAP_READ_K;
    const room = (vp.uw / MAP_READ_K) * (vp.uh / MAP_READ_K);
    const floor = Math.min(1, model.maxLevel);
    let best = floor;
    let fill = 1;
    for (let l = floor; l <= model.maxLevel; l++) {
      const st: LayoutQuery = { ...S, level: l };
      if (l > floor) {
        let area = 0;
        for (const n of mapView(st).leaves) {
          const d = cardDims(n);
          area += d.w * d.h;
        }
        if (area / Math.max(0.05, fill) > room) break;
      }
      const lay = await layoutFor(st);
      if (!fitsAt(lay.bounds)) break;
      best = l;
      fill = Math.min(fill, lay.fill || 1);
    }
    return best;
  }
  /** Can this Map level be laid out in the background without holding the main thread for long? */
  const warmable = (st: LayoutQuery): boolean => mapCost(mapView(st)) <= WARM_MAP_BUDGET;
  let warmSeq = 0;
  /** Lay out the Map's other levels in the background so the slider feels instant. Levels too big to lay out without
   *  stalling the page for long are left to lay out when they are asked for. */
  function warm(): void {
    const my = ++warmSeq;
    if (isAlt()) return;
    let L = model.minLevel;
    const step = (): void => {
      if (my !== warmSeq || S.mode !== "map" || L > model.maxLevel) return;
      const st: LayoutQuery = { ...S, level: L++ };
      if (layoutCache.has(layoutKey(st)) || !warmable(st)) return step();
      layoutFor(st).then(
        () => setTimeout(step, 60),
        () => setTimeout(step, 60),
      );
    };
    setTimeout(step, 700);
  }
  async function init(): Promise<void> {
    renderHeader();
    renderModeSwitch();
    renderZoomButtons();
    dock.restore();
    dock.wire();
    updateModeChrome();
    renderDetail();
    renderDial();
    wireDial();
    wireCanvas();
    wireDelegates();
    wireKeys();
    wireMapTools();
    wireDrawer();
    wireAlt();
    wirePatternLinks();
    wireMinimap();
    if (!elk && !isAlt()) {
      if (S.level === null) S.level = Math.min(1, model.maxLevel);
      updateDetail();
      updateDial();
      failStage(NO_ENGINE);
      window.addEventListener("hashchange", onHashChange);
      return;
    }
    if (isAlt()) {
      // Opened on a view drawn over the stage: no scene until the Map is chosen. Pseudocode has opened at the link's
      // level (the whole PR without one); a link that selects a box but names no block scrolls to the box's block.
      if (S.level === null) S.level = Math.min(1, model.maxLevel);
      if (S.mode === "pseudo" && S.selected && initialNav.at === null) reader.reveal(S.selected, initialNav.level ?? undefined);
      updateDetail();
      dialAngle = (conceptIndex(S.concept) * 360) / model.concepts.length;
      setKnobAngle(dialAngle, false);
      updateDial();
      renderInspector();
      writeHash();
      window.addEventListener("hashchange", onHashChange);
      setTimeout(() => (document.body.dataset.ready = "1"), reduceMotion ? 0 : 200);
      return;
    }
    if (S.level === null) S.level = await mapDefaultLevel();
    updateDetail();
    dialAngle = (conceptIndex(S.concept) * 360) / model.concepts.length;
    setKnobAngle(dialAngle, false);
    updateDial();
    const lay = await currentLayout();
    buildScene(lay, false);
    restyle();
    renderInspector();
    mapHome({ instant: true });
    if (S.selected) {
      bringIntoView(S.selected, { instant: true });
      const dock = $(".dock");
      dock.scrollTop = $("#insp").getBoundingClientRect().top - dock.getBoundingClientRect().top - 6;
    }
    writeHash();
    window.addEventListener("hashchange", onHashChange);
    // Ready once the first render is on the stage and its cards have faded in.
    setTimeout(() => {
      if (document.body.dataset.ready !== "error") document.body.dataset.ready = "1";
    }, reduceMotion ? 0 : 450);
    warm();
  }
  init().catch((err: unknown) => {
    console.error(err);
    failStage(`This view could not be drawn: ${err && (err as Error).message ? (err as Error).message : err}`);
  });
