/* UI of the interactive PR review: the Map and Lanes views with the tour (the story steps, stepped through over either
 * view's own diagram), the detail slider, concept dial and inspector; with pseudocode in the graph the zoomable
 * Pseudocode mode; with a change analysis also the Patterns and Migration modes, the Map's Concepts level and stacked
 * boxes, and the diff drawer. Bundled with core.ts by Vite and inlined by app/build.ts. The DOM-free parts live beside
 * it: what each view shows (core.ts), the layouts (map-layout.ts, lanes-layout.ts, geometry.ts), the camera framing
 * (framing.ts), links (nav.ts), Pseudocode blocks (pseudocode.ts) and runtime scope (scope.ts). */
import { lineClass } from "../lib/change-rules.ts";
import type { AnalyzedFile, AutoRepeat, ConfigPair, MigrationSwap } from "../lib/change-types.ts";
import { FILE_KINDS as PR_FILE_KINDS, type LineCounts, type Status, type Verdict } from "../pr-graph.ts";
import type {
  AnimBoxState,
  AnimCardState,
  AnyLayout,
  AppState,
  CachedView,
  Camera,
  CardDims,
  ChannelBand,
  ColoredPattern,
  DrawerEl,
  EdgeGeo,
  EdgeLabelInfo,
  FocusTagItem,
  HighlightStep,
  Insets,
  KpColors,
  LabelState,
  LaneBand,
  LaneBase,
  LaneHeadEl,
  LanesLayout,
  LanesStepSets,
  LayoutQuery,
  LayoutRect,
  MapLabelItem,
  MapLayout,
  MapStepSets,
  ModeInfo,
  MoreMarker,
  Point,
  PsAnchor,
  Rect,
  Scene,
  SceneCardEl,
  SceneEdgeEl,
  SceneFrameEl,
  SceneLabelEl,
  SceneLaneEl,
  Step,
  Viewport,
} from "./app-types.ts";
import {
  PRG,
  type AggregatedEdge,
  type CleanEvidence,
  type LevelInfo,
  type MatchState,
  type ModelEdge,
  type ModelNode,
  type StatusCounts,
} from "./core.ts";
import { altModes, diffNav, levelRange as detailRange, readHash, writeHash as writeNavHash, type AltMode, type Mode, type NavContext, type NavState } from "./nav.ts";
import {
  camShowsAll,
  fitTarget,
  kClamp as clampZoom,
  lanesClamp as clampLanes,
  lanesShowMost,
  lanesStepSets,
  MAP_READ_K,
  mapHomeTarget,
  mapStepSets,
  mapStepTarget,
} from "./framing.ts";
import { bezAt, bezTangent, curveEdgeGeometry, overlapArea, polyGeometry } from "./geometry.ts";
import { bandY, createLanes, isMore, LC, lanesEdgeGeometry } from "./lanes-layout.ts";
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
  more: `750 10.5px ${UI}`,
  dial: `600 12px ${UI}`,
  dialSel: `800 12px ${UI}`,
  dialC: `750 14px ${UI}`,
  far: `650 19px ${UI}`,
  farF0: `750 23px ${UI}`,
  farFn: `650 19px ${UI}`,
  crumb: `500 11px ${UI}`,
  port: `650 14px ${UI}`,
  chip: `650 12px ${UI}`,
  subB: `700 12px ${UI}`,
  lempty: `600 13px ${UI}`,
  lbtn: `750 12.5px ${UI}`,
  flow: `650 12px ${UI}`,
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
/** Modes drawn over the stage instead of a diagram, as far as the data supports them (app/page/nav.ts). */
const ALT_MODES: AltMode[] = altModes(model.data, CH);
const MODES: Mode[] = ["map", "lanes", ...ALT_MODES];
const MODE_INFO: Record<Mode, ModeInfo> = {
  map: { label: "Map", key: "M", hint: "nested architecture map", short: "architecture" },
  lanes: { label: "Lanes", key: "L", hint: "one swimlane per concept, upstream to downstream", short: "by concept" },
  pseudo: { label: "Pseudocode", key: "D", hint: "the change as a pseudocode diff; Detail zooms from the whole PR down to the code", short: "zoomable diff" },
  patterns: { label: "Patterns", key: "R", hint: "repeated changes, each reviewed once", short: "repeated edits" },
  migration: { label: "Migration", key: "G", hint: "the old tool each package leaves and what replaces it", short: "old → new tools" },
};
const MODE_BY_KEY: Record<string, Mode> = {
  m: "map",
  l: "lanes",
  ...(ALT_MODES.includes("pseudo") ? { d: "pseudo" as const } : {}),
  ...(ALT_MODES.includes("patterns") ? { r: "patterns" as const } : {}),
  ...(ALT_MODES.includes("migration") ? { g: "migration" as const } : {}),
};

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
    prev: '<svg viewBox="0 0 24 24" class="icon"><path d="M15 5l-7 7 7 7"/></svg>',
    next: '<svg viewBox="0 0 24 24" class="icon"><path d="M9 5l7 7-7 7"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><rect x="6.5" y="5.5" width="4" height="13" rx="1.2" fill="currentColor"/><rect x="13.5" y="5.5" width="4" height="13" rx="1.2" fill="currentColor"/></svg>',
    plus: '<svg viewBox="0 0 24 24" class="icon"><path d="M12 5v14M5 12h14"/></svg>',
    minus: '<svg viewBox="0 0 24 24" class="icon"><path d="M5 12h14"/></svg>',
    fit: '<svg viewBox="0 0 24 24" class="icon"><path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/><circle cx="12" cy="12" r="2.5"/></svg>',
    info: '<svg viewBox="0 0 24 24" class="icon"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6h.01"/></svg>',
    lens: '<svg viewBox="0 0 24 24" class="icon"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/></svg>',
    eye: '<svg viewBox="0 0 24 24" class="icon"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    grid: '<svg viewBox="0 0 24 24" class="icon"><rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/></svg>',
    x: '<svg viewBox="0 0 24 24" class="icon"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    ext: '<svg viewBox="0 0 24 24" class="icon ext"><path d="M14 4.5h5.5V10M19.5 4.5 11 13M17 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 4 18.5v-10A1.5 1.5 0 0 1 5.5 7H10"/></svg>',
    out: '<svg viewBox="0 0 24 24" class="icon" width="18" height="18"><path d="M5 12h12M13 7l5 5-5 5"/></svg>',
    in: '<svg viewBox="0 0 24 24" class="icon" width="18" height="18"><path d="M19 12H7M11 7l-5 5 5 5"/></svg>',
    restart: '<svg viewBox="0 0 24 24" class="icon"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9"/><path d="M4.5 4.5V9H9"/></svg>',
    map: '<svg viewBox="0 0 24 24" class="icon"><rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M3.5 8.5h17"/><rect x="6.5" y="11.2" width="5" height="5.6" rx="1.2"/><rect x="13.8" y="11.2" width="3.7" height="5.6" rx="1.2"/></svg>',
    lanes: '<svg viewBox="0 0 24 24" class="icon"><rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M3.5 9.4h17M3.5 14.6h17M8.3 4v16"/></svg>',
    tour: '<svg viewBox="0 0 24 24" class="icon"><circle cx="6" cy="17.5" r="2.2"/><circle cx="18" cy="6.5" r="2.2"/><path d="M8.2 17.5h6.3a3 3 0 0 0 0-6h-5a3 3 0 0 1 0-6h6.3"/></svg>',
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

  // ---------- story steps (the tour: Overview, one step per highlight, The full picture) ----------
  const HIGHLIGHTS = model.highlights
    .map((h) => ({ ...h, nodeIds: (h.nodeIds || []).filter((id) => model.nodes.has(id)) }))
    .filter((h) => h.title);
  const STEPS: Step[] = [
    { type: "overview", title: "Overview" },
    ...HIGHLIGHTS.map((h, i): HighlightStep => ({ type: "highlight", n: i + 1, title: h.title, description: h.description || "", nodeIds: h.nodeIds, evidence: h.evidence, inferred: h.inferred })),
    { type: "everything", title: "The full picture" },
  ];
  const LAST = STEPS.length - 1;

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
  /** Lanes: the deepest of Modules and Files with at most 44 boxes. */
  function lanesDefaultLevel(): number {
    let best = Math.min(1, model.maxLevel);
    for (let L = best; L <= Math.min(2, model.maxLevel); L++) if (getView(L, "all").leaves.length <= 44) best = L;
    return best;
  }

  // ---------- detail levels per mode ----------
  // Pseudocode zooms one step further out (the whole PR, d=-2) and always reaches the code (d=3), whatever the graph's
  // deepest level; every other mode runs from the Concepts level to the graph's deepest level.
  const PS_LEVELS: LevelInfo[] = [
    { level: -2, label: "PR", hint: "The whole pull request" },
    { level: -1, label: "Concepts", hint: "One block per concept" },
    { level: 0, label: "Services", hint: "One block per service or system" },
    { level: 1, label: "Modules", hint: "One block per module" },
    { level: 2, label: "Files", hint: "Each changed file: its pseudocode, or its code" },
    { level: 3, label: "Code", hint: "The changed code of each symbol or file" },
  ];
  const levelRange = (mode: Mode = S.mode): { min: number; max: number; stops: LevelInfo[] } => ({ ...detailRange(mode, model), stops: mode === "pseudo" ? PS_LEVELS : model.levels });
  const levelLabel = (L: number, mode: Mode = S.mode): LevelInfo => (mode === "pseudo" ? PS_LEVELS.find((l) => l.level === L) || PS_LEVELS[0] : P.levelInfo(L));

  // ---------- state, and the link that carries it (app/page/nav.ts: v, d, c, s, tour, step, changed, hide, stack) ----------
  // The tour is not a view: tour=1 turns it on over Map or Lanes (kept, hidden, in the other views). Links from before
  // (v=tour) open the Map with it on. The connection selected in Map or Lanes, autoplay and hover stay out of the link.
  const NAV: NavContext = {
    modes: MODES,
    minLevel: model.minLevel,
    maxLevel: model.maxLevel,
    hasConcept: (id) => model.conceptById.has(id),
    hasNode: (id) => model.nodes.has(id),
    lastStep: LAST,
    hasStacks: model.stacks.length > 0,
  };
  const S: AppState = { ...readHash(location.hash, NAV), edgeSel: null, playing: false, hover: null, hoverEdge: null };
  const navState = (): NavState => ({
    mode: S.mode,
    level: S.level,
    concept: S.concept,
    selected: S.selected,
    tour: S.tour,
    step: S.step,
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

  // ---------- layouts: one per mode, cached by what each one depends on ----------
  // map: per level and Map filters (one nested ELK graph) · lanes: per level and focused concept (swimlanes with a
  // fisheye on the focused lane). Neither depends on the tour: a story step only restyles and moves the camera.
  const elk = typeof ELK !== "undefined" ? new ELK() : null;
  const layoutCache = new Map<string, Promise<AnyLayout>>();
  function layoutKey(st: LayoutQuery): string {
    if (st.mode === "map") return `map|${st.level}|${st.changedOnly ? 1 : 0}|${st.hideOthers && st.concept !== "all" ? st.concept : "*"}|${st.stacked ? 1 : 0}`;
    return `lanes|${st.level}|${st.concept}`;
  }
  function layoutFor(st0: LayoutQuery | AppState): Promise<AnyLayout> {
    const st: LayoutQuery = { mode: st0.mode, level: st0.level ?? model.maxLevel, concept: st0.concept, changedOnly: st0.changedOnly, hideOthers: st0.hideOthers, stacked: st0.stacked };
    const key = layoutKey(st);
    let p = layoutCache.get(key);
    if (!p) {
      p = !elk && st.mode !== "lanes"
        ? Promise.reject(new Error(NO_ENGINE))
        : st.mode === "map"
          ? computeMapLayout(mapView(st), key)
          : Promise.resolve().then(() => computeLanesLayout(st.level, st.concept));
      p = p.then((lay) => {
        lay.key = key;
        lay.stacked = st.mode === "map" && !!st.stacked;
        // Diagnostics: how long each layout took, by cache key.
        window.__layoutMs = Object.assign(window.__layoutMs || {}, { [key]: Math.round(lay.ms || 0) });
        return lay;
      });
      layoutCache.set(key, p);
    }
    return p;
  }
  const currentLayout = (): Promise<AnyLayout> => layoutFor(S);
  /** Shared bookkeeping every layout carries: frames, edges by id and edge label metrics. */
  function finishLayout<T extends AnyLayout>(lay: Omit<T, "key" | "stacked" | "frameSet" | "edgeMap" | "labelInfo" | "geo" | "liveGeo" | "ms"> & Partial<Pick<T, "key" | "stacked" | "geo" | "liveGeo" | "ms">>): T {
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
    // The stage is measured without the story rail, so turning the tour on or off never changes the Map's layout.
    const vp = viewport("map", true);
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

  // ---------- Lanes layout: one swimlane per concept, columns by dependency rank, barycentre ordering ----------
  // Lanes' pinned lane headers: 240px wide; on a narrow stage (the tour's rail beside the side panel on a small window)
  // 160px with titles only, so the board keeps room. The stylesheet's container query on .stage uses the same width.
  const LRAIL_W = 240;
  const LRAIL_NARROW_W = 160;
  const NARROW_STAGE = 700;
  const lrailW = (stageW: number): number => (stageW < NARROW_STAGE ? LRAIL_NARROW_W : LRAIL_W);
  const lanes = createLanes(model, { width: (text, style) => measure(text, style === "chip" ? F.chip : F.more) });
  const emptyCounts = (): StatusCounts => ({ added: 0, modified: 0, removed: 0, unchanged: 0 });
  /** Breadcrumb that fits one line: keeps the nearest container whole, shortens the service first, drops middles. */
  function crumbText(n: ModelNode, W: number): string {
    const anc = n.ancestors.filter((id) => (model.node(id)?.level ?? -1) >= 0); // the lane already names the concept
    if (n.kind === "concept") {
      const fc = n.fileCounts;
      const files = fc.added + fc.modified + fc.removed;
      return `${n.children.length} service${n.children.length === 1 ? "" : "s"}${files ? ` · ${files} file${files === 1 ? "" : "s"}` : ""}`;
    }
    if (!anc.length) return kindLabel(n.kind);
    const labels = anc.map((id) => model.node(id)!.label);
    const fits = (t: string): boolean => measure(t, F.crumb) <= W;
    const full = labels.join(" › ");
    if (fits(full) || labels.length === 1) return full;
    const head = labels[0];
    const last = labels[labels.length - 1];
    const mid = labels.length > 2 ? " › … › " : " › ";
    if (fits(head + mid + last)) return head + mid + last;
    const room = W - measure(mid + last, F.crumb);
    if (room >= 44) return fitText(head, F.crumb, room) + mid + last;
    return last;
  }
  function laneKindText(n: ModelNode): string {
    if (n.level === 0) {
      const nf = P.STATUS_IDS.reduce((s, k) => s + n.fileCounts[k], 0);
      return nf ? `${nf} file${nf === 1 ? "" : "s"}` : n.status === "unchanged" ? "context" : kindLabel(n.kind);
    }
    return kindLabel(n.kind) + (n.language && n.level >= 2 ? ` · ${n.language}` : "");
  }
  const laneBaseCache = new Map<number, LaneBase>();
  function getLaneBase(level: number): LaneBase {
    let base = laneBaseCache.get(level);
    if (!base) {
      base = lanes.base(getView(level, "all"));
      laneBaseCache.set(level, base);
    }
    return base;
  }
  function computeLanesLayout(level: number, concept: string): LanesLayout {
    const t0 = performance.now();
    const view = getView(level, concept);
    const base = getLaneBase(level);
    const lg = lanes.geometry(base, view, lanes.focusOf(concept));
    const dims = new Map<string, CardDims>();
    for (const [id, r] of lg.rects) {
      if (r.mode === "more") {
        const m = lg.more.get(id)!;
        dims.set(id, { variant: "more", w: r.w, h: r.h, big: false, more: m, sig: `more|${Math.round(r.w)}|${m.ids.length}|${m.ids[0]}` });
        continue;
      }
      const it = base.items.get(id)!;
      const variant: CardDims["variant"] = r.mode === "box" ? "lane" : (r.mode ?? "lane");
      const home = r.guest ? lanes.defs[it.lane] : null;
      dims.set(id, { variant, w: r.w, h: r.h, big: false, home, inside: it.inside || 0, sig: `${variant}|${Math.round(r.w)}|${Math.round(r.h)}|${home ? home.key : ""}` });
    }
    const lay = finishLayout<LanesLayout>({
      mode: "lanes",
      level,
      concept,
      view,
      base,
      lg,
      lanes: lg.lanes,
      rects: lg.rects,
      dims,
      cardIds: [...lg.rects.keys()],
      frameIds: [],
      edges: lg.edges.map((g) => g.e),
      bounds: { x: 0, y: 0, w: lg.width, h: lg.height },
    });
    lay.lanes = lg.lanes;
    lay.geo = lanesEdgeGeometry(lg, (id) => lg.rects.get(id), null);
    lay.liveGeo = (rectOf) => lanesEdgeGeometry(lg, rectOf, liveBandY);
    lay.ms = performance.now() - t0;
    return lay;
  }
  /** A channel's y while lanes are animating (lane bands are scene items with a live rect). */
  function liveBandY(b: ChannelBand): number {
    const band = scene.lanes.get(b.lane);
    return bandY(b, (band && band._s) || null);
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
  // tag (Map and Lanes: cross-service kinds and merged counts), shown only where it collides with nothing.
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
      // Lanes' folded-lane markers stay clear of labels even when faded: they are small and a tag would hide them.
      if (r && (o === "" || Number(o) > 0.5 || r.mode === "pip" || r.mode === "chip" || r.mode === "more")) obstacles.push(r);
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
  const gBands = $<SVGGElement>("#L-bands");
  const gDecor = $<SVGGElement>("#L-decor");
  const gFrames = $<SVGGElement>("#L-frames");
  const gFHeads = $<SVGGElement>("#L-fheads");
  const gEdges = $<SVGGElement>("#L-edges");
  const gCards = $<SVGGElement>("#L-cards");
  const gLabels = $<SVGGElement>("#L-labels");
  const scene: Scene = { layout: null, cards: new Map(), frames: new Map(), edges: new Map(), labels: new Map(), lanes: new Map() };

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
  function linesTspans(l: LineCounts | null | undefined): string {
    // Numbers only: these go into SVG markup.
    const added = P.count(l && l.added);
    const removed = P.count(l && l.removed);
    const parts: string[] = [];
    if (added) parts.push(`<tspan class="a">+${added}</tspan>`);
    if (removed) parts.push(`<tspan class="r">−${removed}</tspan>`);
    return parts.join(" ");
  }
  /** Lanes' box in Map's card style: breadcrumb (where it lives, since lanes drop the nesting), label, kind or home lane, lines. */
  function laneCardInner(n: ModelNode, d: CardDims): string {
    const { w, h } = d;
    const crumb = crumbText(n, w - 46 - 32);
    const lbl = fitText(n.label, F.lbl, w - 46 - 12);
    const lt = P.fmtLines(n.linesTotal);
    const ltW = lt ? measure(lt, F.subB) + 10 : 0;
    const left = d.home ? `from ${d.home.label}` : laneKindText(n);
    const leftT = fitText(left, d.home ? F.subB : F.sub, w - 46 - 12 - ltW);
    const iy = (h - 28) / 2;
    return `<g class="em">
      <rect class="halo" x="-6" y="-6" width="${w + 12}" height="${h + 12}" rx="20"/>
      <rect class="shadow" x="1.5" y="4" width="${w - 3}" height="${h}" rx="14"/>
      <rect class="body" width="${w}" height="${h}" rx="14"/>
      <g class="near-only">
        <rect class="ibox" x="10" y="${iy}" width="28" height="28" rx="9"/>
        <g class="icon" transform="translate(13,${iy + 3}) scale(0.92)">${icon(n.kind)}</g>
        <text class="crumb" x="46" y="17">${esc(crumb)}</text>
        <text class="lbl" x="46" y="36">${esc(lbl)}</text>
        <text class="sub${d.home ? " from" : ""}" x="46" y="53">${esc(leftT)}</text>
        ${lt ? `<text class="subr" x="${w - 12}" y="53">${linesTspans(n.linesTotal)}</text>` : ""}
      </g>
      <g class="far-only">
        <g class="icon" transform="translate(11,${h / 2 - 12.5}) scale(1.05)">${icon(n.kind)}</g>
        <text class="lbl2">${farLabel(n, w, h, 42)}</text>
      </g>
      ${badgeSvg(n, w - 16, 16, 9)}
    </g>`;
  }
  /** Lanes' group endpoint: a container that edges attach to, drawn like a small dashed frame. */
  function portCardInner(n: ModelNode, d: CardDims): string {
    const { w, h } = d;
    const lbl = fitText(n.label, F.port, w - 40 - 30);
    const sub = fitText(`${d.home ? `from ${d.home.label} · ` : ""}${kindLabel(n.kind)} · group · ${d.inside} inside`, F.sub, w - 40 - 12);
    return `<g class="em">
      <rect class="halo" x="-6" y="-6" width="${w + 12}" height="${h + 12}" rx="19"/>
      <rect class="body" width="${w}" height="${h}" rx="13"/>
      <g class="near-only">
        <g class="icon ficon" transform="translate(13,${h / 2 - 16}) scale(0.72)">${icon(n.kind)}</g>
        <text class="lbl" x="40" y="${h / 2 - 4}">${esc(lbl)}</text>
        <text class="sub" x="40" y="${h / 2 + 13}">${esc(sub)}</text>
      </g>
      <g class="far-only"><text class="lbl2" x="16" y="${h / 2}">${esc(fitText(n.label, F.far, w - 50))}</text></g>
      ${badgeSvg(n, w - 16, 16, 8.5)}
    </g>`;
  }
  /** Collapsed lane, relevant column: a labelled chip. */
  function chipCardInner(n: ModelNode, d: CardDims): string {
    const { w, h } = d;
    return `<g class="em">
      <rect class="halo" x="-4" y="-4" width="${w + 8}" height="${h + 8}" rx="${h / 2 + 4}"/>
      <rect class="body" width="${w}" height="${h}" rx="${h / 2}"/>
      ${badgeSvg(n, h / 2, h / 2, 7.5)}
      <text class="ctext" x="${h / 2 + 11}" y="${h / 2}">${esc(fitText(n.label, F.chip, w - h / 2 - 19))}</text>
    </g>`;
  }
  /** Collapsed lane, everything else: a status pip. */
  function pipCardInner(_n: ModelNode, d: CardDims): string {
    const { w, h } = d;
    return `<g class="em"><rect class="halo" x="-4" y="-4" width="${w + 8}" height="${h + 8}" rx="6"/><rect class="body" width="${w}" height="${h}" rx="3"/></g>`;
  }
  /** Collapsed lane, a run too dense to draw: "+N", standing for the boxes folded into it. */
  function moreCardInner(d: CardDims): string {
    const { w, h } = d;
    return `<g class="em"><rect class="halo" x="-4" y="-4" width="${w + 8}" height="${h + 8}" rx="${h / 2 + 4}"/><rect class="body" width="${w}" height="${h}" rx="${h / 2}"/><text class="mtext" x="${w / 2}" y="${h / 2}">+${P.count(d.more!.ids.length)}</text></g>`;
  }
  function moreLabel(m: MoreMarker): string {
    return `${m.ids.length} more box${m.ids.length === 1 ? "" : "es"} in ${m.lane.label}`;
  }
  function createMoreCard(id: string, d: CardDims): SceneCardEl {
    const g = el("g", {
      class: "card v-more",
      "data-id": id,
      role: "button",
      tabindex: "0",
      "aria-label": `${moreLabel(d.more!)}; ${d.more!.lane.concept ? "open the lane" : "show every lane"}`,
    }) as SceneCardEl;
    g.innerHTML = moreCardInner(d);
    g._em = g.firstElementChild as SVGElement;
    g._w = d.w;
    g._h = d.h;
    g._sig = d.sig;
    return g;
  }
  function createCard(n: ModelNode | { id: string }, d: CardDims): SceneCardEl {
    if (d.variant === "more") return createMoreCard(n.id, d);
    const mn = n as ModelNode;
    const g = el("g", {
      class: `card v-${d.variant} st-${mn.status}${d.big ? " big" : ""}`,
      "data-id": mn.id,
      role: "button",
      tabindex: "0",
      "aria-label": `${mn.label}, ${kindLabel(mn.kind)}, ${ST[mn.status].label}`,
    }) as SceneCardEl;
    g.innerHTML =
      d.variant === "lane" ? laneCardInner(mn, d) : d.variant === "port" ? portCardInner(mn, d) : d.variant === "chip" ? chipCardInner(mn, d) : d.variant === "pip" ? pipCardInner(mn, d) : stdCardInner(mn, d);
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
  function removeEl(e: SceneCardEl | SceneFrameEl | SceneLaneEl): void {
    e.remove();
    if ("_topEm" in e && e._top) e._top.remove();
  }

  // Lanes: one band per lane in world space (the pinned headers live in #lrail and follow the bands).
  function createLaneBand(): SceneLaneEl {
    const g = el("g", { class: "lane" }) as SceneLaneEl;
    g.innerHTML = `<rect class="lbg" x="0" y="0" width="1" height="1"/><path class="ltop" d="M0,0"/><g class="lmsg"></g>`;
    g._bg = g.children[0] as SVGRectElement;
    g._top = g.children[1] as SVGPathElement;
    g._msg = g.children[2] as SVGGElement;
    return g;
  }
  function refreshLaneBand(g: SceneLaneEl, lane: LaneBand, i: number, lay: AnyLayout): void {
    g.setAttribute("class", `lane${i % 2 ? " alt" : ""}${lane.collapsed ? " collapsed" : ""}${lane.focused ? " focused" : ""}`);
    g.dataset.lane = lane.key;
    let html = "";
    if (!lane.collapsed && !lane.cells.size) {
      const t = `Empty at ${P.levelInfo(lay.level).label.toLowerCase()} level`;
      html = `<text class="lempty" x="${LC.PAD_X}" y="0">${esc(t)}</text>`;
      const relN = lane.L.related;
      if (relN && !lane.focused) {
        const bt = `Focus to see ${relN} related`;
        const bw = Math.ceil(measure(bt, F.lbtn) + 24);
        html += `<g class="lane-focus" data-focus="${esc(lane.key)}" transform="translate(${r1(LC.PAD_X + measure(t, F.lempty) + 12)},-13)"><rect width="${bw}" height="26" rx="13"/><text x="12" y="13">${esc(bt)}</text></g>`;
      }
    }
    g._msg.innerHTML = html;
  }
  function setLaneGeom(g: SceneLaneEl, s: AnimBoxState): void {
    g.setAttribute("transform", `translate(0,${r1(s.y)})`);
    g._bg.setAttribute("width", String(Math.max(1, r1(s.w))));
    g._bg.setAttribute("height", String(Math.max(0, r1(s.h))));
    g._top.setAttribute("d", `M0,0 H${r1(s.w)}`);
    g._msg.setAttribute("transform", `translate(0,${r1(s.h / 2)})`);
  }
  /** Lanes: "upstream → downstream" caption and dashed guides between open columns. */
  function buildLaneDecor(lay: AnyLayout): void {
    if (lay.mode !== "lanes") {
      gDecor.textContent = "";
      return;
    }
    const lg = lay.lg;
    let html = "";
    for (let r = 1; r < lay.base.cols; r++) {
      if (!lg.active[r] || !lg.active[r - 1]) continue;
      const x = lg.colX[r] - LC.COL_GAP / 2;
      html += `<path class="colguide" d="M${r1(x)},${LC.TOP_H} V${r1(lg.height - LC.BOTTOM)}"/>`;
    }
    const x0 = LC.PAD_X;
    const y = LC.TOP_H / 2;
    const w1 = measure("upstream", F.flow) + 1;
    html += `<g class="flowcap"><text x="${x0}" y="${y}">upstream</text><path d="M${r1(x0 + w1 + 10)},${y} h56"/><path d="M${r1(x0 + w1 + 61)},${y - 3.5} l5,3.5 l-5,3.5"/><text x="${r1(x0 + w1 + 76)}" y="${y}">downstream</text></g>`;
    gDecor.innerHTML = html;
  }
  type SceneAnimItem =
    | { el: SceneCardEl; type: "card"; from: AnimCardState; to: AnimCardState; remove?: boolean }
    | { el: SceneFrameEl; type: "frame"; from: AnimBoxState; to: AnimBoxState; remove?: boolean }
    | { el: SceneLaneEl; type: "lane"; from: AnimBoxState; to: AnimBoxState; remove?: boolean };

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
      if (it.type === "lane") setLaneGeom(it.el, s);
      else setFrameGeom(it.el, s);
      it.el.style.opacity = s.o >= 0.999 ? "" : s.o.toFixed(3);
      if (it.type === "frame" && it.el._top) it.el._top.style.opacity = it.el.style.opacity;
    }
  }
  function clearEdges(): void {
    gEdges.textContent = "";
    gLabels.textContent = "";
    scene.edges.clear();
    scene.labels.clear();
  }
  function buildEdges(lay: AnyLayout, fade: boolean): void {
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
  const NO_ENGINE = "The layout engine is missing, so the Map cannot be drawn. Lanes does not need it.";
  /** Show a real failure on the stage. The first render failing marks the page data-ready="error". */
  function failStage(msg: string): void {
    clearScene();
    document.querySelectorAll("#stage .empty-stage").forEach((e) => e.remove());
    const d = document.createElement("div");
    d.className = "empty-stage";
    d.setAttribute("role", "alert");
    const lanesBtn = !elk && S.mode !== "lanes" ? `<button class="btn" type="button" data-mode="lanes">${UIICON.lanes}<span class="t">Open Lanes</span></button>` : "";
    d.innerHTML = `<div class="es-box"><p>${esc(msg)}</p>${lanesBtn}</div>`;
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
    if (lay.mode === "map") {
      // The lens's own view says which drawn boxes belong to it (the layout's view is the lens's only under Hide others).
      if (lay.view.visible.size && (!c || hasLensMatch(getView(lay.level, S.concept, !S.changedOnly, !!lay.stacked), lay.view.visible))) return null;
      if (!c)
        return { title: "Nothing changed here", body: `Every box at ${esc(lvl)} detail is unchanged context, which <b>Changed only</b> hides.`, clear: "changed", button: "Turn off Changed only" };
      if (S.changedOnly && hasLensMatch(getView(lay.level, S.concept, true, !!lay.stacked)))
        return { title: `Nothing in ${esc(c.label)} changed`, body: `Every box in the ${lens} lens at ${esc(lvl)} detail is unchanged context, which <b>Changed only</b> hides.`, clear: "changed", button: "Turn off Changed only" };
      return { title: `Nothing in ${esc(c.label)}`, body: `No box at ${esc(lvl)} detail belongs to the ${lens} lens${S.hideOthers ? ", and <b>Hide others</b> removes the rest" : ""}.`, clear: "concept", button: "Show all concepts" };
    }
    if (!c) return null;
    if (hasLensMatch(getView(lay.level, S.concept, true, !!lay.stacked))) return null;
    return { title: `Nothing in ${esc(c.label)}`, body: `No box at ${esc(lvl)} detail belongs to the ${lens} lens.`, clear: "concept", button: "Show all concepts" };
  }
  let emptyKey = "";
  function updateEmptyFilter(): void {
    const lay = scene.layout;
    const key = lay ? `${lay.key}|${S.mode}|${S.concept}|${S.changedOnly}|${S.hideOthers}` : "";
    if (key === emptyKey) return;
    emptyKey = key;
    const box = $("#empty-filter");
    const info = lay && lay.mode === S.mode ? emptyFilterInfo() : null;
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
    } else if (what === "map") {
      // A story step's boxes that the Map's filters removed: both filters that remove boxes go off.
      S.changedOnly = false;
      S.hideOthers = false;
      afterMapFilter();
    }
  }
  /** Boxes standing for nodes on the stage now (Lanes' "+N" markers are not boxes). */
  function countBoxes(): number {
    let n = 0;
    for (const id of scene.cards.keys()) if (model.nodes.has(id)) n++;
    return n;
  }

  let trans: { finish: () => void } | null = null;
  const MODE_DUR: Record<Mode, number> = { map: 440, lanes: 460, pseudo: 0, patterns: 0, migration: 0 };
  /** Empty the stage (a mode switch starts a fresh scene; the cards fade in where the new layout puts them). */
  function clearScene(): void {
    if (trans) trans.finish();
    gFrames.textContent = "";
    gFHeads.textContent = "";
    gCards.textContent = "";
    gBands.textContent = "";
    gDecor.textContent = "";
    scene.cards = new Map();
    scene.frames = new Map();
    scene.lanes = new Map();
    clearEdges();
    scene.layout = null;
  }
  function buildScene(lay: AnyLayout, animate: boolean, opts: { fresh?: boolean } = {}): Promise<void> {
    if (trans) trans.finish();
    if (opts.fresh) clearScene();
    animate = animate && !reduceMotion && !!scene.layout;
    const prev = scene.layout;
    const items: SceneAnimItem[] = [];
    const oldCards = scene.cards;
    const oldFrames = scene.frames;
    const oldLanes = scene.lanes;
    const cards = new Map<string, SceneCardEl>();
    const frames = new Map<string, SceneFrameEl>();
    const lanes = new Map<string, SceneLaneEl>();
    const nearestRect = (layout: AnyLayout | null, id: string): LayoutRect | null => {
      if (!layout) return null;
      if (layout.rects.has(id)) return layout.rects.get(id)!;
      const n = model.node(id);
      if (!n) return null; // a Lanes "+N" marker
      if (layout.lg && layout.lg.alias.has(id)) return layout.rects.get(layout.lg.alias.get(id)!) || null;
      for (let i = n.ancestors.length - 1; i >= 0; i--) if (layout.rects.has(n.ancestors[i])) return layout.rects.get(n.ancestors[i])!;
      for (const [k, r] of layout.rects) if (model.isDescendantOrSelf(k, id)) return r;
      return null;
    };
    const bandW = lay.bounds.w + 3000;
    (lay.lanes || []).forEach((lane, i) => {
      let g = oldLanes.get(lane.key);
      let from: AnimBoxState;
      if (g) {
        oldLanes.delete(lane.key);
        from = { ...g._s! };
      } else {
        g = createLaneBand();
        from = { x: 0, y: lane.y, w: bandW, h: animate ? 0 : lane.h, o: animate ? 0 : 1 };
      }
      refreshLaneBand(g, lane, i, lay);
      gBands.appendChild(g);
      lanes.set(lane.key, g);
      items.push({ el: g, type: "lane", from, to: { x: 0, y: lane.y, w: bandW, h: lane.h, o: 1 } });
    });
    for (const g of oldLanes.values()) {
      if (!animate) g.remove();
      else items.push({ el: g, type: "lane", from: { ...g._s! }, to: { ...g._s!, h: 0, o: 0 }, remove: true });
    }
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
        g = createFrame(n, r, lay.mode === "map");
        const p0 = animate ? nearestRect(prev, id) : null;
        from = p0 ? { x: p0.x, y: p0.y, w: p0.w, h: p0.h, o: 0 } : { x: r.x, y: r.y, w: r.w, h: r.h, o: animate ? 0 : 1 };
      }
      gFrames.appendChild(g);
      if (g._top) gFHeads.appendChild(g._top);
      frames.set(id, g);
      items.push({ el: g, type: "frame", from, to: { x: r.x, y: r.y, w: r.w, h: r.h, o: 1 } });
    }
    for (const id of lay.cardIds) {
      const n = model.node(id) || { id }; // { id }: a Lanes "+N" marker
      const r = lay.rects.get(id);
      const d = lay.dims.get(id);
      if (!r || !d) continue;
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
          // Same box, new shape (e.g. a Lanes box folding into a chip): cross-fade from where it was.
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
    scene.lanes = lanes;
    scene.layout = lay;
    document.querySelectorAll("#stage .empty-stage").forEach((e) => e.remove());
    if (!altKind) document.body.dataset.boxes = String(countBoxes()); // an overlay view reports its own
    if (document.body.dataset.ready === "error") document.body.dataset.ready = "1"; // a later mode rendered after all
    buildLaneDecor(lay);
    buildMapLabels(lay);
    renderLaneRail(lay);
    lastTagKey = "";
    if (!animate) {
      for (const it of items) {
        applyItem(it, 1);
        if (it.remove) removeEl(it.el);
      }
      buildEdges(lay, !prev);
      updateLaneRail();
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
    updateLaneRail();
    const D = MODE_DUR[lay.mode] || 600;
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
        updateLaneRail();
        restyle();
        resolve();
      };
      trans = { finish: done };
      const tick = (now: number): void => {
        const t = clamp((now - t0) / D, 0, 1);
        const e = ease(t);
        for (const it of items) applyItem(it, e);
        if (live) live();
        updateLaneRail();
        if (t < 1) raf = requestAnimationFrame(tick);
        else done();
      };
      raf = requestAnimationFrame(tick);
    });
  }

  // ---------- emphasis: each mode keeps its own fading rules, drawn with the same cards, frames and edges ----------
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
    return id && lay && lay.mode === "map" ? lay.view.rep(id) : null;
  }
  /** Lanes: the boxes that stand for a node (itself, its representative, or the visible parts of a container). */
  function itemsForNode(id: string | null | undefined, lay: AnyLayout | null = scene.layout): string[] {
    return id && lay && lay.mode === "lanes" ? lanes.itemsFor(lay, id) : [];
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
    if (lay.mode === "map") restyleMap(lay);
    else restyleLanes(lay);
    placeShownLabels();
    queueMinimap();
    updateEmptyFilter();
  }

  // The tour: a story step lights its boxes in whichever view is drawn (Map or Lanes), by that view's own rules below.
  /** Is the story rail showing: the tour is on and the view draws a diagram (Map or Lanes)? */
  const tourShown = (): boolean => S.tour && !isAlt();
  /** The step whose boxes the diagram emphasises now: a highlight while the tour shows, else null. */
  function activeStep(): HighlightStep | null {
    const st = STEPS[S.step];
    return tourShown() && st.type === "highlight" ? st : null;
  }
  /** Does the tour place the camera after a relayout: at a highlight (framed) or The full picture (fitted)? At Overview
   *  each view keeps its own rules (frameStep would only send it home). */
  const tourFrames = (): boolean => tourShown() && STEPS[S.step].type !== "overview";
  /** What a highlight step lights in a layout, worked out once per layout and step. */
  function stepSetsFor(lay: MapLayout, st: HighlightStep): MapStepSets;
  function stepSetsFor(lay: LanesLayout, st: HighlightStep): LanesStepSets;
  function stepSetsFor(lay: AnyLayout, st: HighlightStep): MapStepSets | LanesStepSets;
  function stepSetsFor(lay: AnyLayout, st: HighlightStep): MapStepSets | LanesStepSets {
    if (lay.mode === "map") {
      if (!lay.stepSets) lay.stepSets = new Map();
      let set = lay.stepSets.get(st.n);
      if (!set) {
        set = mapStepSets(model, lay, st.nodeIds);
        lay.stepSets.set(st.n, set);
      }
      return set;
    }
    if (!lay.stepSets) lay.stepSets = new Map();
    let set = lay.stepSets.get(st.n);
    if (!set) {
      set = lanesStepSets((id) => lanes.itemsFor(lay, id), st.nodeIds);
      lay.stepSets.set(st.n, set);
    }
    return set;
  }
  // Map (Blueprint): the concept lens fades boxes while the layout stays put; hovering a box or connection isolates it and
  // its neighbours (ancestors half-lit); a selection keeps them lit and dims the rest more gently. At a story step its
  // boxes keep full strength and a focus ring, their neighbours stay readable and the rest fades (frames less, so the
  // map's structure still reads); a selection made during the step lights up on top of that.
  function restyleMap(lay: MapLayout): void {
    const v = getView(lay.level, S.concept, !S.changedOnly, !!lay.stacked);
    const hoverId = S.hover && (scene.cards.has(S.hover) || scene.frames.has(S.hover)) ? S.hover : null;
    const hoverEdge = S.hoverEdge && scene.edges.has(S.hoverEdge) ? S.hoverEdge : null;
    const sel = drawnRep(S.selected);
    const selEdge = S.edgeSel && scene.edges.has(S.edgeSel) ? S.edgeSel : null;
    const mode = hoverId || hoverEdge ? "hover" : sel || selEdge ? "sel" : "";
    const step = activeStep();
    // A step whose boxes the filters all removed fades nothing: the map keeps its normal look (the rail says why).
    const E0 = step ? stepSetsFor(lay, step) : null;
    const E = E0 && E0.top.length ? E0 : null;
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
    /** A box's strength at the story step, from its strength under the concept lens. */
    const stepOp = (id: string, base: number, frame: boolean): number => {
      if (E!.focus.has(id)) return base < 0.5 ? 0.32 : 1;
      if (frame && E!.frameFocus.has(id)) return base;
      if (E!.near.has(id) || (frame && E!.frameNear.has(id))) return (frame ? 0.8 : 0.75) * base;
      return (frame ? 0.38 : 0.14) * base;
    };
    const nodeOp = (id: string, frame: boolean): number => {
      const st = v.state.get(id) || "match";
      const base = st === "match" ? 1 : st === "context" ? 0.5 : 0.12;
      if (mode === "hover") return hlN.has(id) ? 1 : anc.has(id) ? 0.6 : 0.14;
      const lit = E ? stepOp(id, base, frame) : base;
      if (mode === "sel") return hlN.has(id) ? 1 : anc.has(id) ? Math.max(base, lit) : E ? lit : st === "none" ? 0.1 : 0.5;
      return lit;
    };
    for (const [id, g] of scene.cards) {
      setOp(g, nodeOp(id, false));
      g.classList.toggle("is-sel", id === sel);
      g.classList.toggle("is-hot", mode === "hover" && hlN.has(id) && (hoverId === id || !!hoverEdge));
      g.classList.toggle("is-focus", !!E && E.focus.has(id));
    }
    for (const [id, g] of scene.frames) {
      setOp(g, nodeOp(id, true));
      g.classList.toggle("is-sel", id === sel);
      g.classList.toggle("is-hot", hoverId === id);
      g.classList.toggle("is-focus", !!E && E.top.includes(id));
      if (g._top) g._top.classList.toggle("is-hot", hoverId === id);
    }
    syncMapLabelOpacity();
    for (const [id, g] of scene.edges) {
      const e = v.emap.get(id) || lay.edgeMap.get(id)!;
      const on = hlE.has(id);
      const inStep = !!E && E.focusEdges.has(id);
      const byStep = !!E && E.nearEdges.has(id);
      let op = e.matched ? 1 : 0.07;
      if (mode === "hover") op = on ? 1 : 0.12;
      else {
        if (E) op *= inStep ? 1 : byStep ? 0.5 : 0.07;
        if (mode === "sel") op = on ? 1 : E ? op : e.matched ? 0.3 : 0.07;
      }
      setOp(g, op);
      g.classList.toggle("is-hot", on && mode === "hover");
      g.classList.toggle("is-sel", id === selEdge);
      g.classList.remove("gone");
      // Full labels while hovering, for a selected connection and for the step's own connections; otherwise short tags
      // for cross-service and merged edges (at a step, only on the connections it touches).
      let lab: LabelState = "";
      if (on && ((mode === "hover" && hlE.size <= 14) || id === focusEdge)) lab = "prio";
      else if (inStep && mode !== "hover" && e.matched) lab = "prio";
      else if ((e.remote || e.count > 1) && (mode ? on : E ? inStep || byStep : e.matched)) lab = "amb";
      setLabelState(id, lab);
    }
    // Zoomed out, the step's boxes get name tags above the Map's own.
    const tags = E ? E.top : [];
    const tagKey = `${lay.key}|${tags.join(",")}`;
    if (tagKey !== lastTagKey) {
      lastTagKey = tagKey;
      buildFocusTags(tags);
      updateMapLabels();
    }
  }

  // Lanes: hovering a box or connection dims everything else hard; a selection dims softly. At a story step its boxes
  // stay lit with a focus ring and the rest dims hard; a selection made during the step lights up as well. Edges outside
  // the focused lane are hidden unless they light up.
  function restyleLanes(lay: LanesLayout): void {
    const lg = lay.lg;
    const view = lay.view;
    const at = lg.at; // an end folded into a "+N" marker is lit through the marker
    const step = activeStep();
    const story0 = step ? stepSetsFor(lay, step).focus : null;
    const story = story0 && story0.size ? story0 : null;
    let focusIds: string[] = [];
    let mode: "edge" | "hover" | "story" | "edge-sel" | "sel" | null = null;
    const selIds = new Set(S.edgeSel ? [] : itemsForNode(S.selected, lay));
    const selEdge = S.edgeSel ? lg.edgeById.get(S.edgeSel) ?? null : null;
    if (S.hoverEdge && lg.edgeById.has(S.hoverEdge)) {
      const g = lg.edgeById.get(S.hoverEdge)!;
      focusIds = [at(g.a.id), at(g.b.id)];
      mode = "edge";
    } else if (S.hover) {
      focusIds = itemsForNode(S.hover, lay);
      mode = "hover";
    } else if (story) {
      focusIds = [...story];
      mode = "story";
    } else if (selEdge) {
      focusIds = [at(selEdge.a.id), at(selEdge.b.id)];
      mode = "edge-sel";
    } else if (selIds.size) {
      focusIds = [...selIds];
      mode = "sel";
    }
    const fset = new Set(focusIds);
    const nb = new Set<string>();
    const hot = new Set<string>();
    for (const g of lg.edges) {
      const a = at(g.a.id);
      const b = at(g.b.id);
      let h: boolean;
      if (mode === "edge") h = g.e.id === S.hoverEdge;
      else if (mode === "edge-sel") h = g === selEdge;
      // the step's own connections, and those of a selection made during the step
      else if (mode === "story") h = (fset.has(a) && fset.has(b)) || g === selEdge || selIds.has(a) || selIds.has(b);
      else h = fset.has(a) || fset.has(b);
      if (h) {
        hot.add(g.e.id);
        nb.add(a);
        nb.add(b);
      }
    }
    const dim = mode === "hover" || mode === "edge" || mode === "story";
    const soft = mode === "sel" || mode === "edge-sel";
    const moreState = (m: MoreMarker): MatchState => {
      const sts = m.ids.map((x) => view.state.get(x));
      return sts.includes("match") ? "match" : sts.includes("context") ? "context" : "none";
    };
    for (const [id, c] of scene.cards) {
      const st: MatchState = lg.more.has(id) ? moreState(lg.more.get(id)!) : view.state.get(id) || "match";
      const sk = st === "context" ? 0.55 : st === "none" ? 0.2 : 1;
      const lit = fset.has(id) || nb.has(id) || selIds.has(id);
      const dk = lit ? 1 : dim ? 0.26 : soft ? 0.5 : 1;
      setOp(c, sk * dk);
      c.classList.toggle("is-hot", fset.has(id) && (mode === "hover" || mode === "edge"));
      c.classList.toggle("is-sel", selIds.has(id));
      c.classList.toggle("is-focus", !!story && story.has(id));
    }
    const shownText = new Set<string>();
    for (const [id, g] of scene.edges) {
      const eg = lg.edgeById.get(id);
      if (!eg) continue;
      const h = hot.has(id);
      g.classList.toggle("gone", !(eg.vis || h));
      setOp(g, h ? 1 : dim || soft ? 0.14 : eg.muted ? 0.3 : 1);
      g.classList.toggle("is-hot", h);
      g.classList.toggle("is-sel", eg === selEdge);
      const short = eg.e.remote || eg.e.count > 1;
      let lab: LabelState = "";
      if (h) {
        // the same label fanning out from one box is said once; the rest keep their short tag
        const t = lay.labelInfo.get(id)!.t;
        if (!shownText.has(t)) {
          shownText.add(t);
          lab = "prio";
        } else if (short) lab = "amb";
      } else if (!mode && eg.vis && !eg.muted && short) lab = "amb";
      setLabelState(id, lab);
    }
  }
  let lastTagKey = "";

  // ---------- camera (one pan/zoom camera for every mode) ----------
  const cam: Camera = { cx: 0, cy: 0, k: 1 };
  // The user moved the camera (Map, or any view on the tour), so a stage resize keeps it instead of refitting the view
  // or reframing the story step.
  let userCam = false;
  const dotPattern = document.getElementById("dots")!;
  // Stage area each mode frames into: Map keeps clear of its filter bar, Lanes of its lane headers.
  const MAP_INSET: Insets = { t: 70, b: 28, l: 24, r: 64 };
  const INSETS: Record<Mode, Insets> = {
    map: MAP_INSET,
    lanes: { t: 0, b: 0, l: LRAIL_W, r: 0 },
    pseudo: MAP_INSET,
    patterns: MAP_INSET,
    migration: MAP_INSET,
  };
  const kClamp = (k: number, mode: Mode = S.mode): number => clampZoom(k, mode);
  /** The story rail's width now (0 while it is hidden). */
  const railW = (): number => (tourShown() ? $("#rail").getBoundingClientRect().width : 0);
  /** Stage geometry for a mode. `bare`: as if the story rail were closed (the Map is laid out for that stage). */
  function viewport(mode: Mode = S.mode, bare = false): Viewport {
    const r = svgRoot.getBoundingClientRect();
    const w = (r.width || 800) + (bare ? railW() : 0);
    const h = r.height || 600;
    const ins = mode === "lanes" ? { ...INSETS.lanes, l: lrailW(r.width || 800) } : INSETS[mode];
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
    updateLaneRail(vp);
    queueMinimap();
  }
  /** Is a world rectangle fully inside the mode's framing area, at a readable zoom? */
  function rectInView(r: Rect): boolean {
    const vp = viewport();
    const sx = vp.ox + (r.x - cam.cx) * cam.k;
    const sy = vp.oy + (r.y - cam.cy) * cam.k;
    return sx >= vp.ins.l && sy >= vp.ins.t && sx + r.w * cam.k <= vp.ins.l + vp.uw && sy + r.h * cam.k <= vp.ins.t + vp.uh && cam.k >= 0.45;
  }

  // ---------- map labels: root names at a constant screen size when zoomed out ----------
  const mapBox = $("#maplabels");
  let mapItems: MapLabelItem[] = [];
  function buildMapLabels(lay: AnyLayout): void {
    mapBox.textContent = "";
    mapItems = [];
    focusTags = [];
    if (lay.mode === "lanes") return;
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
  let focusTags: FocusTagItem[] = [];
  function buildFocusTags(ids: string[]): void {
    focusTags.forEach((t) => t.el.remove());
    focusTags = [];
    const lay = scene.layout;
    if (!lay) return;
    for (const id of ids) {
      const rect = lay.rects.get(id);
      if (!rect) continue;
      const n = model.node(id)!;
      const d = document.createElement("div");
      d.className = `ml focus st-${n.status}`;
      d.innerHTML = `<span class="g">${glyph(n.status)}</span><span class="t">${esc(n.label)}</span>`;
      mapBox.appendChild(d);
      focusTags.push({ id, el: d, rect, frame: lay.frameSet.has(id), w: d.offsetWidth, h: d.offsetHeight });
    }
  }
  function updateMapLabels(vp?: Viewport): void {
    const k = cam.k;
    const opMap = clamp((0.47 - k) / 0.07, 0, 1);
    const opTag = clamp((0.5 - k) / 0.08, 0, 1);
    mapBox.style.opacity = Math.max(opMap, focusTags.length ? opTag : 0).toFixed(2);
    if (opMap <= 0 && (opTag <= 0 || !focusTags.length)) return;
    vp = vp || viewport();
    const placed: Rect[] = [];
    // The step's tags stay on the stage (clear of the rail beside it) and off the Overview minimap.
    const lay = scene.layout;
    const kr = opTag > 0 && focusTags.length && lay && lay.mode === "map" && !camShowsAll(vp, cam, lay.bounds) ? cachedMinimapRect(lay, vp) : null;
    for (const it of focusTags) {
      const r = it.rect;
      const sx = vp.ox + (r.x - cam.cx) * k;
      const sy = vp.oy + (r.y - cam.cy) * k;
      const w = Math.min(it.w, 240);
      it.el.style.maxWidth = "240px";
      let x = clamp(it.frame ? sx + 6 : sx + (r.w * k) / 2 - w / 2, 8, Math.max(8, vp.w - w - 8));
      const y = clamp(it.frame ? sy + 6 : sy - it.h - 4, 8, Math.max(8, vp.h - it.h - 8));
      // A box off the stage has no tag (a clamped one would point nowhere).
      let off = !(sx + r.w * k > 0 && sx < vp.w && sy + r.h * k > 0 && sy < vp.h);
      if (!off && kr && overlapArea({ x, y, w, h: it.h }, kr) > 0) {
        if (kr.x + kr.w + 6 + w <= vp.w - 8) x = kr.x + kr.w + 6;
        else off = true;
      }
      const box = { x: x - 2, y: y - 2, w: w + 4, h: it.h + 4 };
      const hit = off || placed.some((b) => overlapArea(box, b) > 0);
      it.el.classList.toggle("hide", hit || opTag <= 0);
      it.el.style.opacity = opTag.toFixed(2);
      if (!hit && opTag > 0) placed.push(box);
      it.el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
    }
    // The Map's own name tags keep off the step's.
    if (lay && lay.mode === "map") return placeMapNameTags(vp, opMap, placed);
    for (const it of mapItems) {
      if (opMap <= 0) {
        it.el.classList.add("hide");
        continue;
      }
      const r = it.rect;
      const sx = vp.ox + (r.x - cam.cx) * k;
      const sy = vp.oy + (r.y - cam.cy) * k;
      const maxW = it.frame ? Math.max(it.depth ? 60 : 120, r.w * k - 12) : Math.max(150, r.w * k + 30);
      if (it.depth && (r.w * k < 70 || r.h * k < 34)) {
        it.el.classList.add("hide");
        continue;
      }
      const w = Math.min(it.w, maxW);
      it.el.style.maxWidth = `${Math.round(maxW)}px`;
      const x = it.frame ? sx + 6 : sx + (r.w * k) / 2 - w / 2;
      const y = it.frame ? sy + 6 : sy + (r.h * k) / 2 - it.h / 2;
      const box = { x: x - 3, y: y - 3, w: w + 6, h: it.h + 6 };
      const hit = placed.some((b) => overlapArea(box, b) > 0);
      it.el.classList.toggle("hide", hit);
      if (!hit) placed.push(box);
      it.el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
    }
  }
  /** Map: zoomed-out name tags never cover another box or another tag (as Blueprint's overlays). A frame's tag sits in the
   *  frame's header strip, shrunk to fit it (down to 0.7×), or else straddles the frame's top edge; a box's tag sits on that
   *  box. Outer frames are placed first; a tag with no free spot is skipped. */
  function placeMapNameTags(vp: Viewport, opMap: number, reserved: Rect[] = []): void {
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
    const placed: Rect[] = [...reserved];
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
  /** The camera for a highlight step in the drawn view, or null when none of its boxes is drawn. Map frames the step's
   *  boxes, with their neighbours when that keeps a readable zoom, clear of the filter bar and of the Overview minimap;
   *  Lanes scrolls to them (see lanesShowMost). */
  function stepTarget(lay: AnyLayout, st: HighlightStep): Camera | null {
    const vp = viewport(lay.mode);
    if (lay.mode === "lanes") {
      const E = stepSetsFor(lay, st);
      if (!E.top.length) return null;
      return lanesShowMost(vp, E.top.map((id) => lay.rects.get(id)).filter((r): r is LayoutRect => Boolean(r)), cam.k, lay.bounds);
    }
    return mapStepTarget(vp, lay, stepSetsFor(lay, st), () => cachedMinimapRect(lay, vp));
  }
  /** Map: where the Overview minimap sits on the stage (stage pixels) for this layout, or null while it cannot show (a
   *  stage too narrow for it). Its canvas is sized as drawKeyPlan sizes it; the rest is measured from its stylesheet. */
  function minimapRect(lay: MapLayout, vp: Viewport): Rect | null {
    if (vp.w <= KP_MIN_STAGE || !kp.offsetParent) return null;
    const B = lay.bounds;
    const s = Math.min(KP_W / B.w, KP_H / B.h);
    const head = kp.firstElementChild as HTMLElement;
    const cs = getComputedStyle(kp);
    const px = (p: keyof CSSStyleDeclaration): number => parseFloat(String(cs[p])) || 0;
    // The header: its title, the gap, and the widest "in view" figure (empty until the minimap first draws).
    const pct = $("#kp-pct");
    const headW = (head.firstElementChild as HTMLElement).offsetWidth + (parseFloat(getComputedStyle(head).columnGap) || 0) + Math.max(pct.offsetWidth, measure("100% in view", getComputedStyle(pct).font));
    const w = Math.max(Math.max(40, Math.round(B.w * s)), headW) + px("paddingLeft") + px("paddingRight") + px("borderLeftWidth") + px("borderRightWidth");
    const h = Math.max(24, Math.round(B.h * s)) + head.offsetHeight + (parseFloat(getComputedStyle(head).marginBottom) || 0) + px("paddingTop") + px("paddingBottom") + px("borderTopWidth") + px("borderBottomWidth");
    return { x: px("left"), y: vp.h - px("bottom") - h, w, h };
  }
  let kpRectMemo: { key: string; r: Rect | null } = { key: "", r: null };
  /** minimapRect, measured once per layout and stage size (the name tags ask on every camera frame). */
  function cachedMinimapRect(lay: MapLayout, vp: Viewport): Rect | null {
    const key = `${lay.key}|${Math.round(vp.w)}|${Math.round(vp.h)}`;
    if (kpRectMemo.key !== key) kpRectMemo = { key, r: minimapRect(lay, vp) };
    return kpRectMemo.r;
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
  /** The tour's camera for the current step in the drawn view: a highlight frames its boxes, Overview opens the view's
   *  home camera, The full picture fits the whole diagram. */
  function frameStep(opts: FlyOpts = {}): void {
    const lay = scene.layout;
    if (!lay || !tourShown()) return;
    userCam = false;
    const st = STEPS[S.step];
    const t = st.type === "highlight" ? stepTarget(lay, st) : null;
    if (t) flyTo(t, opts.instant || opts.mode ? opts : lay.mode === "lanes" ? { mode: "ease", duration: 520 } : {});
    else if (st.type === "everything") (lay.mode === "map" ? fitMap : lanesFitWidth)(opts);
    else viewHome(opts);
  }
  function zoomBy(f: number): void {
    if (S.mode === "pseudo") return psZoom(f > 1 ? 1 : -1);
    if (isAlt()) return;
    stopCam();
    let t: Camera = { cx: cam.cx, cy: cam.cy, k: kClamp(cam.k * f) };
    if (S.mode === "lanes") t = lanesClamp(t);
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
    if (!scene.layout || scene.layout.mode !== "map") return;
    userCam = false;
    // Where the Map opens (and re-opens after a relayout); the Overview shows the rest and F fits everything.
    flyTo(mapHomeTarget(viewport("map"), scene.layout, (id) => model.node(id)!.status !== "unchanged"), opts.instant ? { instant: true } : { mode: "ease", duration: 440 });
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
  // Lanes: the camera behaves like the original's scroll box: the board starts at the top-left and never scrolls past its edges.
  function lanesClamp(t: Camera): Camera {
    const lay = scene.layout;
    return lay && lay.mode === "lanes" ? clampLanes(viewport("lanes"), t, lay.bounds) : t;
  }
  function lanesAt(x0: number, y0: number, k: number): Camera {
    const vp = viewport("lanes");
    return lanesClamp({ cx: x0 + vp.uw / 2 / k, cy: y0 + vp.uh / 2 / k, k });
  }
  function lanesFitWidth(opts: FlyOpts = {}): void {
    const lay = scene.layout;
    if (!lay) return;
    const vp = viewport();
    const k = kClamp(Math.min(1, (vp.uw - 8) / lay.bounds.w));
    flyTo(lanesClamp({ cx: cam.cx, cy: cam.cy, k }), opts.instant ? { instant: true } : { mode: "ease", duration: 300 });
  }
  /** Scroll so the focused lane's first boxes are in view (from `opts.from`, a camera, rather than the current one). */
  function revealLane(key: string, opts: FlyOpts = {}): void {
    const lay = scene.layout;
    if (!lay || lay.mode !== "lanes") return;
    const g = lay.lanes.find((l) => l.key === key);
    if (!g) return;
    const vp = viewport();
    const c = opts.from || cam;
    const k = c.k;
    let x0 = c.cx - vp.uw / 2 / k;
    let y0 = c.cy - vp.uh / 2 / k;
    const vw = vp.uw / k;
    const vh = vp.uh / k;
    const xs: number[] = [];
    for (const [id, r] of lay.rects) if (r.mode !== "pip" || lay.base.items.get(id)!.lane === g.def.idx) xs.push(r.x);
    if (g.y < y0 + 20 / k || g.y + Math.min(g.h, vh * 0.7) > y0 + vh) y0 = Math.max(0, g.y - 52 / k);
    if (xs.length) {
      const xm = Math.min(...xs);
      if (xm < x0 + 16 / k || xm > x0 + vw - 220 / k) x0 = Math.max(0, xm - 32 / k);
    }
    flyTo(lanesAt(x0, y0, k), opts.instant ? { instant: true } : { mode: "ease", duration: 420 });
  }
  /** Scroll the least needed to show these boxes with a margin. */
  function scrollToItems(ids: string[], opts: FlyOpts = {}): void {
    const lay = scene.layout;
    if (!lay || lay.mode !== "lanes") return;
    const rs = ids.map((id) => lay.rects.get(id)).filter((r): r is LayoutRect => Boolean(r));
    if (!rs.length) return;
    const vp = viewport();
    const k = cam.k;
    const x1 = Math.min(...rs.map((r) => r.x));
    const x2 = Math.max(...rs.map((r) => r.x + r.w));
    const y1 = Math.min(...rs.map((r) => r.y));
    const y2 = Math.max(...rs.map((r) => r.y + r.h));
    let x0 = cam.cx - vp.uw / 2 / k;
    let y0 = cam.cy - vp.uh / 2 / k;
    const vw = vp.uw / k;
    const vh = vp.uh / k;
    const m = 40 / k;
    if (x1 < x0 + m || x2 > x0 + vw - m) x0 = Math.max(0, x1 - Math.max(m, (vw - (x2 - x1)) / 2));
    if (y1 < y0 + m || y2 > y0 + vh - m) y0 = Math.max(0, y1 - Math.max(m, (vh - (y2 - y1)) / 2));
    const t = lanesAt(x0, y0, k);
    if (Math.abs(t.cx - cam.cx) > 0.5 || Math.abs(t.cy - cam.cy) > 0.5) {
      userCam = true;
      flyTo(t, opts.instant ? { instant: true } : { mode: "ease", duration: 380 });
    }
  }
  /** Each view's own home camera: Map's (see mapHome); Lanes' top-left at 100%, scrolled to the focused lane. */
  function viewHome(opts: FlyOpts = {}): void {
    if (!scene.layout || isAlt()) return;
    if (S.mode === "map") return mapHome(opts);
    userCam = false;
    const home = lanesAt(0, 0, kClamp(1));
    if (S.concept !== "all") revealLane(S.concept, { ...opts, from: home });
    else flyTo(home, opts.instant ? { instant: true } : { mode: "ease", duration: 420 });
  }
  /** Where the camera starts in a view: on the current story step while the tour shows, else at the view's home. */
  function homeCamera(opts: FlyOpts = {}): void {
    if (tourShown()) frameStep(opts);
    else viewHome(opts);
  }
  /** Bring a node's box into view the way the current mode does it; the camera moves only when the box is out of view
   *  (or, on the Map, too small to read). */
  function bringIntoView(id: string | null | undefined, opts: FlyOpts = {}): void {
    if (id && S.mode === "pseudo") return psReveal(id);
    if (!id || !scene.layout || isAlt()) return;
    if (S.mode === "map") revealMap(drawnRep(id), opts);
    else scrollToItems(itemsForNode(id), opts);
  }
  /** F, the zoom panel's fit button and a double-click on the empty stage: frame the story step while the tour shows,
   *  else fit the view (the whole Map; Lanes' width). */
  function fitAction(): void {
    if (isAlt()) return;
    if (tourShown()) frameStep();
    else if (S.mode === "map") fitMap();
    else lanesFitWidth();
  }

  // ---------- Lanes: pinned lane headers (click to focus a lane, like the dial) ----------
  const lall = $("#lall");
  const lheads = $("#lheads");
  const laneHeadEls = new Map<string, LaneHeadEl>();
  function miniCounts(c: StatusCounts, noCtx?: boolean): string {
    return `<span class="mcounts">${P.STATUS_IDS.filter((s) => c[s] > 0 && (s !== "unchanged" || !noCtx))
      .map((s) => `<span class="st-${s}" title="${esc(ST[s].label)}"><span class="g">${glyph(s)}</span>${c[s]}</span>`)
      .join("")}</span>`;
  }
  function laneHeadHtml(g: LaneBand): string {
    const d = g.def;
    const L = g.L;
    const focusLabel = S.concept === "all" ? "" : model.conceptById.get(S.concept)!.label;
    const rel =
      g.collapsed && g.rel
        ? `<span class="rel" title="${g.rel} box${g.rel === 1 ? "" : "es"} from this lane also belong to ${esc(focusLabel)} and are shown in its open lane">${g.rel} in focus</span>`
        : !g.collapsed && !L.n && L.related
          ? `<span class="rel" title="${L.related} boxes in other lanes touch ${esc(d.label)}">${L.related} related</span>`
          : "";
    const gathered = g.focused && g.guests ? `<div class="gath" title="Boxes whose main concept is another lane but that also belong to ${esc(d.label)}; each is tagged with its home lane">+ ${g.guests} gathered from other lanes</div>` : "";
    return `<div class="row"><span class="t">${esc(d.label)}</span>${rel}${miniCounts(L.counts)}</div>${gathered}<div class="desc">${esc(d.description || "")}</div>`;
  }
  function renderLaneRail(lay: AnyLayout): void {
    if (lay.mode !== "lanes") {
      lheads.textContent = "";
      laneHeadEls.clear();
      return;
    }
    const total = lay.view.leaves.length;
    lall.innerHTML = `<span class="t">All</span><span class="n">${total} box${total === 1 ? "" : "es"}</span>${miniCounts(lay.view.stats, true)}`;
    lall.classList.toggle("on", S.concept === "all");
    lall.title = "Show every lane (0)";
    const keep = new Set<string>();
    for (const g of lay.lanes) {
      keep.add(g.key);
      let h = laneHeadEls.get(g.key);
      if (!h) {
        h = document.createElement("div") as LaneHeadEl;
        h.dataset.lane = g.key;
        lheads.appendChild(h);
        laneHeadEls.set(g.key, h);
      }
      h.className = `lh${g.collapsed ? " collapsed" : ""}${g.focused ? " focused" : ""}${g.def.concept ? "" : " other"}`;
      h.innerHTML = laneHeadHtml(g);
      h.title = g.def.concept ? `${g.def.label}: ${g.def.description}\nClick to ${S.concept === g.def.key ? "show all lanes" : "focus this lane"}` : g.def.description;
      h._lane = g;
    }
    for (const [k, h] of laneHeadEls)
      if (!keep.has(k)) {
        h.remove();
        laneHeadEls.delete(k);
      }
  }
  function updateLaneRail(vp?: Viewport): void {
    if (S.mode !== "lanes" || !scene.layout || scene.layout.mode !== "lanes") return;
    vp = vp || viewport();
    const k = cam.k;
    const sy = (y: number): number => vp!.oy + (y - cam.cy) * k;
    lall.style.transform = `translateY(${r1(sy(0))}px)`;
    lall.style.height = `${r1(LC.TOP_H * k)}px`;
    for (const [key, h] of laneHeadEls) {
      const band = scene.lanes.get(key);
      const s = band && band._s;
      if (!s) continue;
      const hh = s.h * k;
      h.style.transform = `translateY(${r1(sy(s.y))}px)`;
      h.style.height = `${r1(Math.max(0, hh))}px`;
      h.style.opacity = s.o >= 0.999 ? "" : s.o.toFixed(2);
      h.classList.toggle("short", !h._lane.collapsed && hh < 86);
    }
  }
  function wireLaneRail(): void {
    lheads.addEventListener("click", (e) => {
      const h = (e.target as Element | null)?.closest<LaneHeadEl>(".lh");
      if (!h || !h._lane || !h._lane.def.concept) return;
      const key = h._lane.def.key;
      setConcept(S.concept === key ? "all" : key);
    });
    lall.addEventListener("click", () => setConcept("all"));
    lall.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      e.stopPropagation();
      setConcept("all");
    });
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
    if (S.mode !== "map" || !lay || lay.mode !== "map") {
      kp.classList.remove("on");
      return;
    }
    const vp = viewport();
    const vx0 = cam.cx - vp.uw / 2 / cam.k, vx1 = cam.cx + vp.uw / 2 / cam.k;
    const vy0 = cam.cy - vp.uh / 2 / cam.k, vy1 = cam.cy + vp.uh / 2 / cam.k;
    const B = lay.bounds;
    const tol = 24;
    const fits = vx0 <= tol && vy0 <= tol && vx1 >= B.w - tol && vy1 >= B.h - tol;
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
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      readKpColors();
      queueMinimap();
    });
  }

  // ---------- header ----------
  function statusChip(s: Status, count: number | string, label: string, title = ST[s].label): string {
    return `<span class="sc st-${s}" title="${esc(title)}"><span class="g">${glyph(s)}</span>${label ? `${esc(label)} ` : ""}<b>${count}</b></span>`;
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
    const counts = model.totals.files;
    const hasFiles = counts.added + counts.modified + counts.removed + counts.unchanged > 0;
    const basis = hasFiles ? counts : model.totals.nodes;
    // Changed statuses count files (matching "N files changed"); Context counts the unchanged boxes drawn for
    // orientation, which are rarely files.
    const legend = P.STATUS_IDS.map((s) => {
      const ctx = s === "unchanged";
      const n = ctx ? model.totals.nodes.unchanged : basis[s];
      const what = ctx ? "unchanged boxes shown for context" : hasFiles ? `${ST[s].label.toLowerCase()} files` : `${ST[s].label.toLowerCase()} boxes`;
      return statusChip(s, n, ST[s].label, `${n} ${what}`);
    }).join("");
    const edgeSvg = (k: string): string => {
      if (k === "remote") return `<svg viewBox="0 0 30 10"><path d="M1 5h28" stroke="var(--ctx)" stroke-width="6"/><path d="M1 5h28" stroke="var(--paper)" stroke-width="2"/></svg>`;
      if (k === "inproc") return `<svg viewBox="0 0 30 10"><path d="M2 5h26" stroke="var(--ctx)" stroke-width="2" stroke-linecap="round"/></svg>`;
      if (k === "struct") return `<svg viewBox="0 0 30 10"><path d="M2 5h26" stroke="var(--ctx)" stroke-width="1.8" stroke-dasharray="0.5 5" stroke-linecap="round"/></svg>`;
      return `<svg viewBox="0 0 30 10"><path d="M1 5h28" stroke="var(--rem)" stroke-width="2" stroke-dasharray="7 4"/></svg>`;
    };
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
        </div>
        <div class="legend" aria-label="Changed ${hasFiles ? "files" : "boxes"} by status, and context boxes">${legend}</div>
        <div class="edge-legend" aria-label="Connection legend">
          <span>${edgeSvg("remote")}cross-service</span><span>${edgeSvg("inproc")}in-process</span><span>${edgeSvg("struct")}imports · tests · deploys</span><span>${edgeSvg("removed")}removed</span>
        </div>
      </div>`;
    $("#sum").addEventListener("click", (e) => (e.currentTarget as Element).classList.toggle("open"));
  }
  /** The views at the top of the side panel: one row each, with a selection that slides between them; under them the
   *  tour's switch, a row of the same shape. */
  function renderModeSwitch(): void {
    $("#modesw").innerHTML =
      `<span class="mind" aria-hidden="true"></span>` +
      MODES.map(
        (m) =>
          `<button type="button" role="radio" data-mode="${m}" aria-checked="${S.mode === m}" aria-label="${esc(MODE_INFO[m].label)}" title="${esc(MODE_INFO[m].label)}: ${esc(MODE_INFO[m].hint)} (${MODE_INFO[m].key})">${UIICON[m]}<span class="mrow-l">${esc(MODE_INFO[m].label)}<span class="mrow-h">${esc(MODE_INFO[m].short)}</span></span><kbd aria-hidden="true">${MODE_INFO[m].key}</kbd></button>`,
      ).join("");
    const sw = $("#tour-sw");
    sw.title = "Tour: step through the story over the Map or Lanes (T)";
    sw.setAttribute("aria-label", "Tour");
    sw.setAttribute("aria-controls", "rail");
    sw.innerHTML = `${UIICON.tour}<span class="mrow-l">Tour<span class="mrow-h">${HIGHLIGHTS.length ? esc(keyChanges()) : "the story"}</span></span><span class="sw" aria-hidden="true"></span><kbd aria-hidden="true">T</kbd>`;
  }
  function placeModeMarker(animate = true): void {
    const b = document.querySelector<HTMLElement>(`#modesw button[data-mode="${S.mode}"]`);
    const m = document.querySelector<HTMLElement>("#modesw .mind");
    if (!b || !m) return;
    m.classList.toggle("still", !animate);
    m.style.transform = `translateY(${b.offsetTop}px)`;
    m.style.height = `${b.offsetHeight}px`;
  }

  // ---------- resizable panels: the story rail (the tour, left) and the side panel ----------
  const STAGE_MIN = 420; // stage width each panel leaves beside the other
  interface PanelResizerConfig {
    grip: string;
    panel: string;
    key: string;
    prop: string;
    min: number;
    max: () => number;
    grows: 1 | -1;
  }
  function panelResizer({ grip: gripSel, panel, key, prop, min, max, grows }: PanelResizerConfig) {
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
            want = startW + (ev.clientX - startX) * grows;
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
        // Keyboard: the arrow pointing into the panel's free side widens it; Home/End jump to the limits.
        grip.addEventListener("keydown", (e) => {
          const step = e.shiftKey ? 80 : 24;
          let w: number | null = null;
          if (e.key === "ArrowLeft") w = width() - step * grows;
          else if (e.key === "ArrowRight") w = width() + step * grows;
          else if (e.key === "Home") w = min;
          else if (e.key === "End") w = max();
          else return;
          e.preventDefault();
          e.stopPropagation(); // the arrows also step the tour
          r.set(w, { save: true });
        });
      },
    };
    return r;
  }
  const DOCK_MIN = 280;
  const RAIL_MIN = 240;
  const dock = panelResizer({
    grip: "#dock-grip",
    panel: "#dock",
    key: "pr-change-diagram.dock-width",
    prop: "--dock-w",
    min: DOCK_MIN,
    max: () => Math.max(DOCK_MIN, Math.min(760, window.innerWidth - railW() - STAGE_MIN)),
    grows: -1,
  });
  const rail = panelResizer({
    grip: "#rail-grip",
    panel: "#rail",
    key: "pr-change-diagram.rail-width",
    prop: "--rail-set", // not --rail-w, which the stylesheet zeroes while the tour is hidden
    min: RAIL_MIN,
    max: () => Math.max(RAIL_MIN, Math.min(640, window.innerWidth - $("#dock").getBoundingClientRect().width - STAGE_MIN)),
    grows: 1,
  });

  // ---------- story rail (left of the stage while the tour shows) ----------
  function stepNum(st: Step): string {
    if (st.type === "overview") return UIICON.eye;
    if (st.type === "everything") return UIICON.grid;
    return String(st.n);
  }
  const keyChanges = (): string => `${HIGHLIGHTS.length} key change${HIGHLIGHTS.length === 1 ? "" : "s"}`;
  function renderRail(): void {
    $("#steps").innerHTML = STEPS.map(
      (st, i) => `<li class="step" data-i="${i}">
        <button class="step-head" type="button" data-step="${i}" aria-label="Step ${i + 1} of ${STEPS.length}: ${esc(st.title)}"><span class="num" aria-hidden="true">${stepNum(st)}</span><span class="ttl">${esc(st.title)}</span></button>
        <div class="step-body"></div></li>`,
    ).join("");
  }
  function nodeChip(id: string, extraCls = ""): string {
    const n = model.node(id)!;
    return `<button class="chip st-${n.status}${S.selected === id ? " sel" : ""} ${extraCls}" type="button" data-node="${esc(id)}" title="${esc(n.label)} · ${esc(kindLabel(n.kind))} · ${esc(ST[n.status].label)}"><span class="g">${glyph(n.status)}</span><span class="t">${esc(n.label)}</span></button>`;
  }
  function nextButton(i: number): string {
    if (i >= LAST) return `<button class="btn" type="button" data-go="0">${UIICON.restart}<span class="t">Back to the start</span></button>`;
    const nx = STEPS[i + 1];
    const lbl = i === 0 ? "Start the tour" : nx.type === "everything" ? "See the full picture" : `Next: ${nx.title}`;
    return `<button class="btn primary" type="button" data-go="${i + 1}" title="${esc(nx.title)}"><span class="t">${esc(lbl)}</span>${UIICON.next}</button>`;
  }
  /** The Map's filters that are on, by name (Hide others only counts under a concept lens). */
  function mapFilterNames({ hiding = false } = {}): string[] {
    const on: string[] = [];
    if (S.changedOnly) on.push("Changed only");
    if (S.hideOthers && S.concept !== "all") on.push("Hide others");
    if (S.stacked && !hiding) on.push("Stack repeats");
    return on;
  }
  const andList = (xs: string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  function stepBody(st: Step, i: number): string {
    const lvl = S.level ?? model.maxLevel;
    const v = getView(lvl, S.concept);
    const lvlLabel = P.levelInfo(lvl).label;
    // Map: what its filters leave drawn (Changed only, Hide others, Stack repeats), for the counts and the step's hints.
    const proj = S.mode === "map" ? mapView(S) : null;
    const leaves = (proj ?? v).leaves;
    const filters = proj ? mapFilterNames() : [];
    const filtersHtml = andList(filters.map((f) => `<b>${esc(f)}</b>`));
    let html = "";
    if (st.type === "overview") {
      const stats = emptyCounts();
      for (const n of leaves) stats[n.status]++;
      const long = pr.summary.length > 320;
      html += `<p class="desc${long ? " long clamp" : ""}" id="ov-sum">${esc(pr.summary)}</p>${long ? `<button class="linkbtn more-sum" type="button" data-more="1">Read more</button>` : ""}`;
      html += `<div class="mini-h">At ${esc(lvlLabel.toLowerCase())} detail${filters.length ? ` · ${esc(filters.join(" · "))}` : ""}</div><div class="chips">${P.STATUS_IDS.filter((s) => stats[s]).map((s) => statusChip(s, stats[s], ST[s].label)).join("")}</div>`;
      if (HIGHLIGHTS.length) html += `<p class="desc" style="font-size:14px;color:var(--muted)">${keyChanges()} follow, each lit up on the ${S.mode === "lanes" ? "board" : "map"}.</p>`;
    } else if (st.type === "highlight") {
      html += `<p class="desc">${esc(st.description)}</p>`;
      // Map: the step's nodes whose boxes Changed only or Hide others removed (their box, stack or folding box is
      // drawn without the filters, not with them). Said first, as the map then lights only what is left.
      let hidden: string[] = [];
      if (proj) {
        const vAll = getView(lvl, S.concept, true, S.stacked);
        hidden = st.nodeIds.filter((id) => {
          const r = vAll.rep(id);
          return !!r && !proj.visible.has(r);
        });
      }
      const hiding = mapFilterNames({ hiding: true });
      if (hidden.length && hiding.length)
        html += `<div class="hint">${UIICON.info}<div>${hidden.length === st.nodeIds.length ? "This step's boxes are" : `${hidden.length} of this step's ${st.nodeIds.length} boxes are`} hidden by ${andList(hiding.map((f) => `<b>${esc(f)}</b>`))}.<br><button class="linkbtn" type="button" data-clear="map">Show ${hidden.length === 1 ? "it" : "them"} →</button></div></div>`;
      html += inferredNote(st.inferred);
      if (st.nodeIds.length) html += `<div class="chips">${st.nodeIds.map((id) => nodeChip(id)).join("")}</div>`;
      if (st.evidence.length) html += `<div class="mini-h">In the code</div>${evidenceList(st.evidence, 5)}`;
      // Nodes drawn inside a box at this level (not those the filters removed: a deeper level would not show them).
      const deep = st.nodeIds.filter((id) => !v.visible.has(id) && !hidden.includes(id));
      const repNow = (id: string): string | null => (proj ?? v).rep(id);
      if (deep.length) {
        const need = Math.min(model.maxLevel, Math.max(...deep.map((id) => model.node(id)!.level)));
        const reps = [...new Set(deep.map(repNow).filter((x): x is string => Boolean(x)))].map((id) => model.node(id)!.label);
        html += `<div class="hint">${UIICON.info}<div>${deep.length === st.nodeIds.length ? "These" : `${deep.length} of these`} sit inside ${reps
          .slice(0, 3)
          .map((l) => `<b>${esc(l)}</b>`)
          .join(", ")}${reps.length > 3 ? ` and ${reps.length - 3} more` : ""} at ${esc(lvlLabel.toLowerCase())} detail.<br><button class="linkbtn" type="button" data-level="${need}">Show at ${esc(P.levelInfo(need).label.toLowerCase())} detail →</button></div></div>`;
      }
      if (S.concept !== "all") {
        const anyMatch = st.nodeIds.some((id) => model.node(id)!.conceptsDeep.has(S.concept));
        if (!anyMatch) {
          const c = model.conceptById.get(S.concept)!;
          html += `<div class="hint">${UIICON.lens}<div>This step sits outside the <b>${esc(c.label)}</b> lens.<br><button class="linkbtn" type="button" data-concept="all">Show all concepts →</button></div></div>`;
        }
      }
    } else {
      const nBoxes = leaves.length;
      const nEdges = (proj ?? v).edges.length;
      html += `<p class="desc">All ${nBoxes} box${nBoxes === 1 ? "" : "es"} and ${nEdges} connection${nEdges === 1 ? "" : "s"} ${filters.length ? "drawn " : ""}at ${esc(lvlLabel.toLowerCase())} detail${filters.length ? `, with ${filtersHtml} on` : ""}. Hover a box to trace its connections; click it to inspect.</p>`;
      if (HIGHLIGHTS.length) {
        html += `<div class="mini-h">Recap</div><ol class="recap">${STEPS.filter((s): s is HighlightStep => s.type === "highlight")
          .map((s) => `<li><button type="button" data-go="${s.n}"><span class="n">${s.n}</span><span>${esc(s.title)}</span></button></li>`)
          .join("")}</ol>`;
      }
      const cc = conceptCounts();
      html += `<div class="mini-h">By concept</div><div class="cchips">${model.concepts
        .slice(1)
        .map((c, j) => `<button class="cchip${S.concept === c.id ? " on" : ""}" type="button" data-concept="${esc(c.id)}">${esc(c.label)}<b>${cc[j + 1]}</b></button>`)
        .join("")}</div>`;
    }
    html += `<div class="step-nav" style="margin-top:14px">${nextButton(i)}</div><div class="autobar"><i></i></div>`;
    return html;
  }
  function updateRail(scroll = true): void {
    const items = document.querySelectorAll<HTMLLIElement>("#steps .step");
    items.forEach((li, i) => {
      li.classList.toggle("active", i === S.step);
      li.classList.toggle("done", i < S.step);
      const body = li.querySelector<HTMLElement>(".step-body")!;
      if (i === S.step) body.innerHTML = stepBody(STEPS[i], i);
      else if (body.innerHTML) body.innerHTML = "";
      li.querySelector(".step-head")!.setAttribute("aria-current", i === S.step ? "step" : "false");
    });
    if (scroll) {
      const act = items[S.step];
      if (act) {
        const box = $("#steps");
        const top = act.offsetTop - box.offsetTop - 8;
        if (top < box.scrollTop || top + Math.min(act.offsetHeight, box.clientHeight - 20) > box.scrollTop + box.clientHeight) box.scrollTo({ top: Math.max(0, top - 40), behavior: reduceMotion ? "auto" : "smooth" });
      }
    }
    restartAutobar();
  }

  // ---------- transport (the rail's header: close, previous, autoplay, next and the step scrubber) ----------
  function renderTransport(): void {
    $("#t-close").innerHTML = UIICON.x;
    $("#t-prev").innerHTML = UIICON.prev;
    $("#t-next").innerHTML = UIICON.next;
    $("#z-in").innerHTML = UIICON.plus;
    $("#z-out").innerHTML = UIICON.minus;
    $("#z-fit").innerHTML = UIICON.fit;
    $("#scrub").innerHTML = STEPS.map((_st, i) => `<span class="seg" data-i="${i}"></span>`).join("");
    $("#scrub").setAttribute("aria-valuemin", "1");
    $("#scrub").setAttribute("aria-valuemax", String(STEPS.length));
  }
  function updateTransport(): void {
    const st = STEPS[S.step];
    document.querySelectorAll("#scrub .seg").forEach((s, i) => {
      s.classList.toggle("done", i < S.step);
      s.classList.toggle("cur", i === S.step);
    });
    $("#scrub").setAttribute("aria-valuenow", String(S.step + 1));
    $("#scrub").setAttribute("aria-valuetext", st.title);
    // A narrow rail shows the short form (see the stylesheet's container query on .rail).
    $("#rail-count").innerHTML =
      st.type === "highlight"
        ? `<b>${st.n}</b><span class="long"> of ${keyChanges()}</span><span class="short">/${HIGHLIGHTS.length}</span>`
        : `<span class="long">${keyChanges()}</span><span class="short">${HIGHLIGHTS.length} change${HIGHLIGHTS.length === 1 ? "" : "s"}</span>`;
    $("#t-prev").setAttribute("aria-disabled", S.step === 0 ? "true" : "false");
    $("#t-next").setAttribute("aria-disabled", S.step === LAST ? "true" : "false");
    $("#t-play").innerHTML = S.playing ? UIICON.pause : UIICON.play;
    $("#t-play").setAttribute("aria-label", S.playing ? "Pause the tour" : "Play the tour");
    document.body.classList.toggle("playing", S.playing);
  }

  // ---------- navigation (while the tour shows) ----------
  function go(i: number, opts: { fromPlay?: boolean } = {}): void {
    i = clamp(i, 0, LAST);
    const changed = i !== S.step;
    S.step = i;
    writeHash();
    restyle();
    updateRail();
    updateTransport();
    frameStep();
    if (changed && S.playing && !opts.fromPlay) schedule();
  }
  const next = (): void => (S.step < LAST ? go(S.step + 1) : frameStep());
  const prev = (): void => (S.step > 0 ? go(S.step - 1) : frameStep());

  // ---------- autoplay ----------
  let playTimer: ReturnType<typeof setTimeout> | undefined;
  function dwell(st: Step): number {
    const len = (st.description || "").length + (st.title || "").length;
    return clamp(4200 + len * 38, 5200, 11000);
  }
  function schedule(): void {
    clearTimeout(playTimer);
    if (!S.playing) return;
    if (S.step >= LAST) {
      setPlaying(false);
      return;
    }
    const ms = dwell(STEPS[S.step]);
    restartAutobar(ms);
    playTimer = setTimeout(() => {
      go(S.step + 1, { fromPlay: true });
      schedule();
    }, ms);
  }
  function restartAutobar(ms?: number): void {
    const bar = document.querySelector<HTMLElement>("#steps .step.active .autobar i");
    if (!bar) return;
    bar.style.transition = "none";
    bar.style.width = "0";
    if (!S.playing) return;
    const dur = ms || dwell(STEPS[S.step]);
    void bar.offsetWidth;
    bar.style.transition = `width ${dur}ms linear`;
    bar.style.width = "100%";
  }
  function setPlaying(on: boolean): void {
    S.playing = on;
    if (on && S.step >= LAST) go(0);
    if (on) schedule();
    else clearTimeout(playTimer);
    updateTransport();
    restartAutobar();
  }

  // ---------- the tour on and off ----------
  /** The rail (body[data-tour]), the View panel's tour switch and the fit button follow the tour and the mode. */
  function updateTourChrome(): void {
    const shown = tourShown();
    if (shown) document.body.dataset.tour = "1";
    else delete document.body.dataset.tour;
    $("#tour-sw").setAttribute("aria-checked", String(shown));
    const fit = shown ? "Frame the current step" : S.mode === "map" ? "Fit the map" : "Fit the width";
    $("#z-fit").title = `${fit} (F)`;
    $("#z-fit").setAttribute("aria-label", fit);
    dock.fit(); // the story rail takes stage width
    rail.fit();
  }
  /** Turn the tour on or off (`opts.step`: at that step). From a view without a diagram, turning it on opens the Map.
   *  The rail's width comes out of the stage: turned on, the camera frames the step; turned off, the view takes the room
   *  back as on any stage resize. */
  function setTour(on: boolean, opts: { step?: number } = {}): void {
    if (opts.step !== undefined) S.step = clamp(opts.step, 0, LAST);
    if (on && isAlt()) {
      S.tour = true;
      setMode("map");
      return;
    }
    if (on === S.tour) {
      if (on) go(S.step);
      return;
    }
    // Focus inside the rail (its ×, a step) or on "Take the tour" would fall to <body> as that control goes away.
    const a = document.activeElement;
    const fromRail = !!a && $("#rail").contains(a);
    const fromCta = !!a && !!a.classList && a.classList.contains("tour-cta");
    S.tour = on;
    if (!on && S.playing) setPlaying(false);
    hideTip();
    writeHash();
    updateTourChrome();
    if (on) {
      updateRail();
      updateTransport();
    }
    restyle();
    renderInspector();
    if (!on && fromRail) $("#tour-sw").focus({ preventScroll: true });
    else if (on && fromCta) (document.querySelector<HTMLElement>("#steps .step.active .step-head") || $("#t-close")).focus({ preventScroll: true });
    if (!scene.layout) return;
    stopCam();
    if (on) frameStep();
    else if (S.mode === "map" && !userCam) mapHome();
    else {
      if (S.mode === "lanes") Object.assign(cam, lanesClamp(cam));
      applyCam();
    }
  }
  /** T, the View panel's switch, the rail's close button and the inspector's "Take the tour". */
  const toggleTour = (): void => setTour(isAlt() || !S.tour);
  /** A "Step n" chip, the rail's next button and recap: that step, on the tour in the current view (from a view
   *  without a diagram, the Map's). */
  function openStep(i: number): void {
    if (tourShown()) go(i);
    else setTour(true, { step: i });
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
      const n = psBlocks(at, S.concept).length;
      $("#lvl-hint").textContent = `${info.hint} · ${n} block${n === 1 ? "" : "s"}`;
    } else $("#lvl-hint").textContent = `${info.hint} · ${getView(S.level, "all", true, S.mode === "map" && S.stacked).leaves.length} boxes`;
  }
  let renderSeq = 0;
  async function setLevel(L: number, opts: { focusId?: string; psAnchor?: PsAnchor | null } = {}): Promise<void> {
    const R = levelRange();
    L = clamp(L, R.min, R.max);
    if (isAlt()) {
      const from = S.level;
      // Pseudocode keeps the block in view (or the one given) across the zoom.
      const anchor = S.mode === "pseudo" && L !== from ? (opts.psAnchor ?? psAnchorNow()) : null;
      S.level = L;
      writeHash();
      updateDetail();
      if (S.mode === "pseudo" && L !== from) {
        renderPseudo({ anchor, dir: Math.sign(L - (from ?? L)) });
        updateDial();
      }
      return;
    }
    if (L === S.level && scene.layout && scene.layout.level === L) return;
    S.level = L;
    S.edgeSel = null;
    writeHash();
    updateDetail();
    const seq = ++renderSeq;
    let lay: AnyLayout;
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
    if (tourShown()) updateRail(false);
    renderInspector();
    // On the tour (past Overview) the camera frames the step, or fits The full picture, at the new level, unless the
    // change was to open a box (focusId).
    if (tourFrames() && !opts.focusId) frameStep({ mode: "ease", duration: MODE_DUR[S.mode] });
    else if (S.mode === "map") {
      // Blueprint refits on every relayout (here at a readable zoom, see mapHome); a double-click deeper reveals the box it opened.
      mapHome();
      if (opts.focusId) {
        const fid = opts.focusId;
        p.then(() => {
          const rep = drawnRep(fid);
          if (rep) revealMap(rep);
        });
      }
    } else {
      // Lanes keeps the scroll position (clamped to the new board) and brings the selection back into view.
      flyTo(lanesClamp({ ...cam }), { mode: "ease", duration: MODE_DUR.lanes });
      const target = opts.focusId || S.selected;
      if (target) p.then(() => scrollToItems(itemsForNode(target)));
    }
    return p;
  }
  /** Lay out the current state again (cached) and restyle; animate when the layout changed. */
  async function relayout(opts: { animate?: boolean; after?: (lay: AnyLayout) => void } = {}): Promise<void> {
    if (isAlt()) return;
    const seq = ++renderSeq;
    let lay: AnyLayout;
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
    desc.innerHTML = `<b>${esc(c.label)}</b> — ${esc(c.description)} <span class="m">${counts[showI]} of ${total} ${S.mode === "pseudo" ? "blocks" : "boxes"}</span>`;
  }
  function setConcept(id: string, opts: { animateKnob?: boolean; focusIds?: string[] } = {}): void {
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
        renderPseudo({ anchor: psAnchorNow() });
      }
      return;
    }
    if (tourShown()) updateRail(false); // the step's lens hint and the overview's counts
    if (S.mode === "map") {
      // The lens only fades boxes; with "Hide others" on, the map is laid out again without them (and, at a story step,
      // the step framed again).
      updateMapTools();
      if (S.hideOthers) relayout({ after: () => ((tourFrames() ? frameStep : mapHome)(), renderInspector(), tourShown() && updateRail(false)) });
      else {
        restyle();
        renderInspector();
      }
    } else {
      // Lanes: the concept is the focused lane (fisheye): it opens, the others fold into strips. At a story step the
      // camera frames the step on the new board.
      relayout({
        after: () => {
          renderInspector();
          if (opts.focusIds) scrollToItems([...new Set(opts.focusIds.flatMap((x) => itemsForNode(x)))]);
          else if (activeStep()) frameStep();
          else if (id !== "all") revealLane(id);
          else flyTo(lanesClamp({ ...cam }), { mode: "ease", duration: MODE_DUR.lanes });
        },
      });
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
  function connRow(e: ModelEdge, dir: "in" | "out", selfId: string): string {
    const otherId = dir === "out" ? e.to : e.from;
    const innerId = dir === "out" ? e.from : e.to;
    const o = model.node(otherId);
    if (!o) return "";
    const kind = edgeKindLabel(e.kind);
    const remote = P.REMOTE_EDGE_KINDS.has(e.kind);
    const via = innerId !== selfId ? ` · via ${esc(model.node(innerId) ? model.node(innerId)!.label : innerId)}` : "";
    const inf = e.inferred ? ` · <span class="kd" title="${esc(`Inferred: ${e.inferred}`)}">inferred</span>` : "";
    return `<li><button type="button" data-jump="${esc(otherId)}" class="st-${e.status}" title="${esc(o.label)}${e.label ? " · " + esc(e.label) : ""}${e.inferred ? ` · inferred: ${esc(e.inferred)}` : ""}">
      <span class="g">${glyph(e.status)}</span>
      <span><span class="who st-${o.status}">${dir === "out" ? "→" : "←"} ${esc(o.label)}</span>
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
    const out: ModelEdge[] = [];
    const inc: ModelEdge[] = [];
    for (const e of model.edges) {
      const a = model.isDescendantOrSelf(e.from, n.id);
      const b = model.isDescendantOrSelf(e.to, n.id);
      if (a && !b) out.push(e);
      else if (b && !a) inc.push(e);
    }
    const crumbs = n.ancestors.map((id) => `<button type="button" data-jump="${esc(id)}">${esc(model.node(id)!.label)}</button>`).join("<span>›</span>");
    const steps = STEPS.filter((st): st is HighlightStep => st.type === "highlight" && st.nodeIds.some((id) => model.isDescendantOrSelf(id, n.id) || n.ancestors.includes(id)));
    const concepts = [...n.conceptsDeep].filter((c) => model.conceptById.has(c));
    let html = `<div class="i-top"><span class="i-kind st-${n.status}"><span class="ib"><svg viewBox="0 0 24 24" class="icon">${icon(n.kind)}</svg></span>${esc(kindLabel(n.kind))}</span>
      <button class="xbtn" type="button" data-close="1" aria-label="Clear selection" title="Clear selection (Esc)">${UIICON.x}</button></div>
      <h2 class="i-title st-${n.status}">${esc(n.label)}</h2>
      ${crumbs ? `<div class="crumbs">${crumbs}</div>` : ""}
      <div class="tagrow">${statusChip(n.status, "", ST[n.status].label).replace("<b></b>", "")}${steps.map((st) => `<button class="cchip" type="button" data-go="${st.n}" title="${esc(st.title)}${tourShown() ? "" : isAlt() ? " (opens the tour on the Map)" : " (opens the tour)"}">Step ${st.n}</button>`).join("")}</div>`;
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
    if (n.code) html += `<div class="i-h">Code excerpt</div><pre class="diff">${P.diffToHtml(n.code)}</pre>`;
    else {
      // A container shows the excerpts of what changed inside it (as Blueprint's inspector did).
      const withCode = model.descendants(n.id).filter((d) => d.code);
      if (withCode.length)
        html += `<div class="i-h"><span>Code excerpts</span><span>${Math.min(3, withCode.length)} of ${withCode.length}</span></div>${withCode
          .slice(0, 3)
          .map((d) => `<div class="excerpt"><div class="xh st-${d.status}"><span class="g">${glyph(d.status)}</span><button class="linkbtn" type="button" data-jump="${esc(d.id)}">${esc(d.label)}</button></div><pre class="diff">${P.diffToHtml(d.code)}</pre></div>`)
          .join("")}`;
    }
    const list = (arr: ModelEdge[], dir: "in" | "out", title: string): string => {
      if (!arr.length) return "";
      const LIM = 24;
      const rows = arr.slice(0, LIM).map((e) => connRow(e, dir, n.id)).join("");
      return `<div class="i-h"><span>${title}</span><span>${arr.length}</span></div><ul class="conn">${rows}</ul>${arr.length > LIM ? `<div class="more">+ ${arr.length - LIM} more</div>` : ""}`;
    };
    html += list(out, "out", "Outgoing");
    html += list(inc, "in", "Incoming");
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
    if ((n.kind === "stack" || n.kind === "stack-group") && !(lay.mode === "map" && lay.stacked))
      return `<div class="hint ins-hint">${UIICON.info}<div>Drawn on the Map with <b>Stack repeats</b> on.<br><button class="linkbtn" type="button" data-stackon="${n.kind === "stack" ? esc(n.id) : ""}">Turn it on →</button></div></div>`;
    const lvlName = P.levelInfo(curLevel).label.toLowerCase();
    const hint = (body: string): string => `<div class="hint ins-hint">${UIICON.info}<div>${body}</div></div>`;
    const deeper = (repId: string): string => {
      const lvl = Math.min(model.maxLevel, n.level);
      return hint(
        `Drawn inside <b>${esc(model.node(repId)!.label)}</b> at ${esc(lvlName)} detail.${lvl > curLevel ? `<br><button class="linkbtn" type="button" data-level="${lvl}" data-focus="${esc(n.id)}">Show at ${esc(P.levelInfo(lvl).label.toLowerCase())} detail →</button>` : ""}`,
      );
    };
    if (lay.mode === "lanes") {
      const items = itemsForNode(n.id, lay);
      if (!items.length || items.includes(n.id)) return "";
      if (items.length === 1 && isMore(items[0])) {
        const m = lay.lg.more.get(items[0])!;
        return hint(
          `Folded into <b>+${m.ids.length}</b> in the collapsed <b>${esc(m.lane.label)}</b> lane.<br><button class="linkbtn" type="button" data-unfold="${esc(items[0])}">${m.lane.concept ? "Open the lane" : "Show every lane"} →</button>`,
        );
      }
      if (items.length === 1) return deeper(items[0]);
      return hint(
        `Shown as its <b>${items.length}</b> visible parts at ${esc(lvlName)} detail.${curLevel > n.level ? `<br><button class="linkbtn" type="button" data-level="${n.level}" data-focus="${esc(n.id)}">Collapse to ${esc(P.levelInfo(n.level).label.toLowerCase())} detail →</button>` : ""}`,
      );
    }
    const rep = drawnRep(n.id);
    if (rep === n.id) return "";
    if (n.level <= curLevel || !rep) return hint(`Hidden by the current filters${rep ? `; it belongs to <b>${esc(model.node(rep)!.label)}</b>` : ""}.`);
    return deeper(rep);
  }
  function emptyInspector(): string {
    const touring = tourShown();
    const fit = touring ? "Frame the current step" : S.mode === "map" ? "Fit the map" : "Fit the width";
    const rows: [string, string][] = {
      map: [[`1–${model.levels.length}`, "Detail level"], ["[ ]", "Previous / next concept"], ["F", fit]] as [string, string][],
      lanes: [[`1–${model.levels.length}`, "Detail level"], ["[ ]", "Focus the previous / next lane"], ["0", "Show every lane"], ["F", fit]] as [string, string][],
      pseudo: [["Click", "Zoom into a block; at Code, open the file's diff"], ["= −", "Zoom in · out (also ⌃ scroll)"], [`1–${PS_LEVELS.length}`, "Detail level"], ["[ ]", "Previous / next concept"]] as [string, string][],
      patterns: [["Click", "A file opens its diff, one-off lines highlighted; a before ↔ after pair, both sides"]] as [string, string][],
      migration: [["Click", "A tool isolates its flows; a package lists its files"]] as [string, string][],
    }[S.mode];
    if (touring) rows.unshift(["→", "Next step (also <kbd>Space</kbd>)"], ["←", "Previous step"], ["P", "Autoplay the tour"]);
    rows.push(["T", touring ? "Close the tour" : isAlt() ? "Take the tour (on the Map)" : "Take the tour"]);
    rows.push([["M L", ...ALT_MODES.map((m) => MODE_INFO[m].key)].join(" "), ["Map · Lanes", ...ALT_MODES.map((m) => MODE_INFO[m].label)].join(" · ")]);
    if (S.mode !== "pseudo") rows.push(["Drag", S.mode === "lanes" ? "Pan · scroll to move · ⌃ scroll to zoom" : "Pan · scroll to zoom"]);
    rows.push(["Esc", `${touring ? "Stop autoplay, then clear" : "Clear"} the selection${S.mode === "lanes" ? ", then the focus" : ""}`]);
    const keys = `<div class="keys">${rows.map(([k, t]) => `<kbd>${k}</kbd><span>${t}</span>`).join("")}</div>`;
    const intro =
      S.mode === "pseudo"
        ? `<p>Each block is the change as a pseudocode diff, or its code. Zoom from the whole PR down to the changed lines; the block you zoom into stays in view, and this panel shows what changed in it.</p>`
        : `<p>Click any box or connection to see what changed in it: summary, lines, code excerpt and every connection.</p>`;
    // Map and Lanes without the tour: one button to take it, over this view.
    const cta =
      !touring && !isAlt()
        ? `<button class="btn tour-cta" type="button" data-tour-toggle="1" aria-label="Take the tour" title="Step through the story over this view (T)">${UIICON.tour}<span class="t">Take the tour</span>${HIGHLIGHTS.length ? `<small>${keyChanges()}</small>` : ""}<kbd aria-hidden="true">T</kbd></button>`
        : "";
    return `<div class="insp-empty">${cta}<div class="kicker">Inspector</div>${intro}${keys}</div>`;
  }
  /** Map and Lanes: a selected connection lists the edges merged into it. */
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
      <div class="tagrow">${statusChip(e.status, "", ST[e.status].label).replace("<b></b>", "")}${inf}</div>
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
    if (S.mode === "pseudo") psMarkSelection();
    document.querySelectorAll<HTMLElement>("#steps .chip").forEach((c) => c.classList.toggle("sel", c.dataset.node === id));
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
  /** Lanes: hovering a box or connection row in the inspector lights it up on the board. */
  function wireInspectorHover(): void {
    const box = $("#insp");
    box.addEventListener("mouseover", (ev) => {
      if (S.mode !== "lanes") return;
      const t = ev.target instanceof Element ? ev.target.closest<HTMLElement>("[data-jump],[data-node]") : null;
      const hover = t ? t.dataset.jump || t.dataset.node || null : null;
      if (hover === S.hover) return;
      S.hover = hover;
      restyle();
    });
    box.addEventListener("mouseleave", () => {
      if (S.mode !== "lanes" || !S.hover) return;
      S.hover = null;
      restyle();
    });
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
  function moreTip(id: string): string {
    const m = scene.layout && scene.layout.lg ? scene.layout.lg.more.get(id) : null;
    if (!m) return "";
    const names = m.ids.slice(0, 6).map((x) => esc(model.node(x)!.label));
    const rest = m.ids.length - names.length;
    return `<b>+${m.ids.length}</b><div class="k">${esc(moreLabel(m))}</div><div>${names.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}</div><div class="k" style="margin-top:4px">Click to ${m.lane.concept ? "open the lane" : "show every lane"}</div>`;
  }
  /** Lanes: open the lane a "+N" marker belongs to and scroll to the boxes it stood for. */
  function unfoldMore(id: string): void {
    const m = scene.layout && scene.layout.lg ? scene.layout.lg.more.get(id) : null;
    if (!m) return;
    hideTip();
    setConcept(m.lane.concept ? m.lane.key : "all", { focusIds: m.ids.slice() });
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
  function idFromTarget(t: EventTarget | null): { id?: string | null; type?: "card" | "frame"; laneFocus?: string; more?: string; edge?: string } {
    if (!(t instanceof Element)) return { id: null };
    const lf = t.closest<HTMLElement | SVGElement>(".lane-focus");
    if (lf) return { laneFocus: lf.dataset.focus };
    const mc = t.closest<SVGElement>(".card.v-more");
    if (mc) return { more: mc.dataset.id };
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
  /** The stage changed size (window resize, a panel dragged): keep each mode's camera sensible. On the tour the step
   *  stays framed until the viewer moves the camera. */
  function onStageResize(): void {
    if (S.mode === "migration" && altKind === "migration") renderMigration();
    if (isAlt()) return;
    if (tourShown() && !userCam) frameStep({ instant: true });
    else if (S.mode === "map" && !userCam) mapHome({ instant: true });
    else if (S.mode === "lanes") {
      Object.assign(cam, lanesClamp(cam));
      applyCam();
    } else applyCam();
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
          if (S.playing) setPlaying(false);
          hideTip();
        }
        if (pan.moved) {
          cam.cx = pan.cx - dx / cam.k;
          cam.cy = pan.cy - dy / cam.k;
          if (S.mode === "lanes") Object.assign(cam, lanesClamp(cam));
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
      if (hit.laneFocus) setConcept(hit.laneFocus);
      else if (hit.more) unfoldMore(hit.more);
      else if (hit.id) select(hit.id, { center: S.mode === "lanes" });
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
        } else if (deeper !== null && deeper > (S.level ?? model.maxLevel)) {
          if (S.mode === "lanes") select(hit.id);
          setLevel(deeper, { focusId: hit.id });
        }
      } else if (!hit.id && !hit.edge && !hit.laneFocus && !hit.more) fitAction();
    });
    svgRoot.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        stopCam();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
        if (S.mode === "lanes" && !(e.ctrlKey || e.metaKey)) {
          // Lanes scrolls like a page; Ctrl/⌘ + wheel zooms.
          const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit;
          const dy = (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * unit;
          Object.assign(cam, lanesClamp({ cx: cam.cx + dx / cam.k, cy: cam.cy + dy / cam.k, k: cam.k }));
          userCam = true;
          applyCam();
          return;
        }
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
        if (S.mode === "lanes") Object.assign(cam, lanesClamp(cam));
        userCam = true;
        applyCam();
      },
      { passive: false },
    );
    svgRoot.addEventListener("pointerover", (e) => {
      if (pan && pan.moved) return;
      const hit = idFromTarget(e.target);
      if (hit.more) {
        setHover(hit.more, null);
        showTip(moreTip(hit.more), e);
      } else if (hit.id) {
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
    // Keyboard: boxes are focusable (as in Map and Lanes); Enter or Space selects the focused box.
    svgRoot.addEventListener("keydown", (e) => {
      if (e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key !== "Enter" && e.key !== " ") return;
      const g = e.target instanceof Element ? e.target.closest<SVGElement>(".card, .frame") : null;
      if (!g || !g.matches(":focus-visible") || !g.dataset.id) return;
      e.preventDefault();
      e.stopPropagation();
      if (isMore(g.dataset.id)) unfoldMore(g.dataset.id);
      else select(g.dataset.id);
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
      rail.fit();
      dock.fit();
      onStageResize();
    });
  }

  // ---------- scrubber ----------
  function wireScrub(): void {
    const scrub = $("#scrub");
    const stip = $("#scrub-tip");
    let scrubbing: number | null = null;
    // The segment under the pointer, else the nearest one (the gaps and the scrubber's padding belong to a neighbour).
    const idxAt = (x: number): number => {
      let best = 0;
      let bd = Infinity;
      scrub.querySelectorAll(".seg").forEach((s, j) => {
        const b = s.getBoundingClientRect();
        const d = x < b.left ? b.left - x : x > b.right ? x - b.right : 0;
        if (d < bd) (bd = d), (best = j);
      });
      return clamp(best, 0, LAST);
    };
    const showFor = (i: number): void => {
      document.querySelectorAll("#scrub .seg").forEach((s, j) => s.classList.toggle("hov", j === i));
      const st = STEPS[i];
      stip.textContent = st.type === "highlight" ? `${st.n}. ${st.title}` : st.type === "overview" ? "Overview" : "The full picture";
      stip.classList.add("on");
    };
    const clear = (): void => {
      document.querySelectorAll("#scrub .seg").forEach((s) => s.classList.remove("hov"));
      stip.classList.remove("on");
    };
    scrub.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      scrubbing = e.pointerId;
      try {
        scrub.setPointerCapture(e.pointerId);
      } catch (_err) {
        /* ignore */
      }
      const i = idxAt(e.clientX);
      showFor(i);
      if (i !== S.step) go(i);
    });
    scrub.addEventListener("pointermove", (e) => {
      const i = idxAt(e.clientX);
      showFor(i);
      if (scrubbing === e.pointerId && i !== S.step) go(i);
    });
    const end = (e: PointerEvent): void => {
      if (scrubbing === e.pointerId) scrubbing = null;
    };
    scrub.addEventListener("pointerup", end);
    scrub.addEventListener("pointercancel", end);
    scrub.addEventListener("pointerleave", () => {
      if (scrubbing === null) clear();
    });
    $("#t-prev").addEventListener("click", prev);
    $("#t-next").addEventListener("click", next);
    $("#t-play").addEventListener("click", () => setPlaying(!S.playing));
  }

  // ---------- delegated buttons (header, rail, inspector) ----------
  function wireDelegates(): void {
    document.addEventListener("click", (e) => {
      const t = e.target instanceof Element ? e.target.closest<HTMLElement>("button, [data-jump]") : null;
      if (!t) return;
      if (t.dataset.mode !== undefined) setMode(t.dataset.mode);
      else if (t.dataset.tourToggle !== undefined) toggleTour();
      else if (t.dataset.step !== undefined) {
        const i = Number(t.dataset.step);
        if (i === S.step) frameStep();
        else go(i);
      } else if (t.dataset.go !== undefined) openStep(clamp(Number(t.dataset.go), 0, LAST));
      else if (t.dataset.node !== undefined) select(t.dataset.node, { center: true });
      else if (t.dataset.jump !== undefined) select(t.dataset.jump, { center: true });
      else if (t.dataset.level !== undefined) setLevel(Number(t.dataset.level), t.dataset.focus ? { focusId: t.dataset.focus } : {});
      else if (t.dataset.concept !== undefined) setConcept(t.dataset.concept);
      else if (t.dataset.unfold !== undefined) unfoldMore(t.dataset.unfold);
      else if (t.dataset.clear !== undefined) clearFilter(t.dataset.clear);
      else if (t.dataset.close !== undefined) select(null);
      else if (t.dataset.more !== undefined) {
        const p = document.getElementById("ov-sum");
        if (p) p.classList.toggle("clamp");
        t.textContent = p && p.classList.contains("clamp") ? "Read more" : "Show less";
      } else if (t.dataset.l !== undefined && t.closest("#stops")) setLevel(Number(t.dataset.l));
    });
  }

  // ---------- keyboard ----------
  // Every mode: M L (D R G) switch mode, T turns the tour on or off (from Pseudocode, Patterns or Migration: on, over the
  // Map), 1–5 detail (Concepts … Symbols; Pseudocode 1–6, PR … Code), [ ] concept, F fit, = − zoom (Pseudocode: one detail
  // level), Esc clear. On the tour (Map or Lanes): → PageDown Space next step, ← PageUp previous, Home End first and last,
  // P autoplay, F frames the step, and Esc stops autoplay before it clears anything (Space presses a button reached
  // with Tab instead). Lanes: 0 shows every lane. Shift+key combinations are left to the browser.
  function wireKeys(): void {
    // Did the focused control get focus from a click (rather than Tab or a script)? Then Space still steps the tour.
    let lastPointer = -Infinity;
    let pointerFocus = false;
    document.addEventListener("pointerdown", () => (lastPointer = performance.now()), true);
    document.addEventListener("focusin", () => (pointerFocus = performance.now() - lastPointer < 800), true);
    window.addEventListener("keydown", (e) => {
      if (e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      // The dial handles (and stops) its own arrows, Home and End; every other shortcut still works while it has focus.
      const k = e.key;
      const kl = k.length === 1 ? k.toLowerCase() : k;
      const touring = tourShown();
      // Space presses a control reached from the keyboard (the Tour switch, a view, Play, a step) instead of stepping.
      const pressable = k === " " && !pointerFocus && t && t.closest("button, a[href], summary, [role=switch], [role=radio], [role=checkbox], [role=tab]");
      if (MODE_BY_KEY[kl]) setMode(MODE_BY_KEY[kl]);
      else if (kl === "t") toggleTour();
      else if (k === "Escape" && closeDrawer()) hideTip();
      else if (/^[1-6]$/.test(k)) {
        const R = levelRange();
        const L = R.min + Number(k) - 1;
        if (L > R.max) return;
        setLevel(L);
      } else if (k === "[") stepConcept(-1);
      else if (k === "]") stepConcept(1);
      else if (kl === "f") fitAction();
      else if (k === "=") zoomBy(1.3);
      else if (k === "-") zoomBy(1 / 1.3);
      else if (k === "Escape") {
        if (S.playing) setPlaying(false);
        else if (S.selected || S.edgeSel) select(null);
        else if (S.mode === "lanes" && S.concept !== "all") setConcept("all");
      } else if (touring && (k === "ArrowRight" || k === "PageDown" || (k === " " && !pressable))) next();
      else if (touring && (k === "ArrowLeft" || k === "PageUp")) prev();
      else if (touring && k === "Home") go(0);
      else if (touring && k === "End") go(LAST);
      else if (touring && kl === "p") setPlaying(!S.playing);
      else if (S.mode === "lanes" && k === "0") setConcept("all");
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
    relayout({
      after: () => {
        (tourFrames() ? frameStep : mapHome)();
        renderInspector();
        if (tourShown()) updateRail(false); // the step's counts and filter hint
      },
    });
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

  // ---------- mode switch ----------
  let modeMarkerPlaced = false; // the first placement does not slide
  function updateModeChrome(): void {
    document.body.dataset.mode = S.mode;
    document.querySelectorAll<HTMLButtonElement>("#modesw button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === S.mode)));
    placeModeMarker(modeMarkerPlaced);
    modeMarkerPlaced = true;
    updateTourChrome(); // the story rail shows in Map and Lanes only
    const pz = S.mode === "pseudo";
    $("#z-in").title = pz ? "More detail (=)" : "Zoom in";
    $("#z-out").title = pz ? "Less detail (−)" : "Zoom out";
    updateMapTools();
    renderDetailStops(); // Pseudocode has its own stops
    updateDetail();
    syncAlt();
  }
  /** Switch layout. Detail, concept, selection, inspector, dial, zoom controls and the tour (with its step) carry over;
   *  the camera frames the story step on the tour, else it brings the selected box into view. A view without a diagram
   *  hides the story rail and stops autoplay; the tour comes back with Map or Lanes. */
  async function setMode(mode: Mode | string): Promise<void> {
    if (!MODES.includes(mode as Mode) || mode === S.mode) return;
    const nextMode = mode as Mode;
    const railFocus = $("#rail").contains(document.activeElement); // the rail hides in Pseudocode, Patterns and Migration
    if (S.playing) setPlaying(false);
    stopCam();
    hideTip();
    S.mode = nextMode;
    if (S.level !== null) S.level = clamp(S.level, levelRange().min, levelRange().max); // Pseudocode's PR and Code levels
    S.hover = null;
    S.hoverEdge = null;
    if (isAlt(nextMode)) S.edgeSel = null;
    updateModeChrome();
    updateDial(); // Pseudocode counts blocks
    writeHash();
    if (isAlt(nextMode)) {
      renderInspector();
      const radio = railFocus ? document.querySelector<HTMLButtonElement>(`#modesw button[data-mode="${nextMode}"]`) : null;
      if (radio) radio.focus({ preventScroll: true });
      return;
    }
    if (tourShown()) {
      updateRail();
      updateTransport();
    }
    const seq = ++renderSeq;
    let lay: AnyLayout;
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
    homeCamera({ instant: true });
    if (S.selected && !activeStep()) bringIntoView(S.selected, { instant: true });
    warm();
  }

  // ---------- URL hash edits (back/forward, pasted links) ----------
  /** Apply a link as one move: every key is read first (app/page/nav.ts), the steps below change the page without
   *  writing the link, and the link is written once at the end, normalized (v=tour becomes v=map&tour=1). */
  function onHashChange(): void {
    const to = readHash(location.hash, NAV);
    if (to.level === null) {
      const R = levelRange(to.mode);
      to.level = clamp(S.level ?? R.min, R.min, R.max);
    }
    const ch = diffNav(navState(), to);
    hashHeld++;
    try {
      if (ch.filters) {
        S.changedOnly = to.changedOnly;
        S.hideOthers = to.hideOthers;
        S.stacked = to.stacked;
        updateMapTools();
        if (S.mode === "map" && to.mode === "map")
          relayout({
            after: () => {
              (tourFrames() ? frameStep : mapHome)();
              if (tourShown()) updateRail(false);
            },
          });
      }
      if (ch.mode) {
        Object.assign(S, { level: to.level, concept: to.concept, selected: to.selected, step: to.step, tour: to.tour });
        updateDetail();
        dialAngle = (conceptIndex(S.concept) * 360) / model.concepts.length;
        setKnobAngle(dialAngle, false);
        updateDial();
        setMode(to.mode);
        return;
      }
      if (ch.concept) setConcept(to.concept);
      if (ch.level) setLevel(to.level);
      if (ch.selected) select(to.selected, { center: true });
      if (ch.tour && !isAlt()) setTour(to.tour, { step: to.step });
      else if (ch.tour) {
        // Pseudocode, Patterns, Migration: the tour is kept (hidden) for when Map or Lanes comes back.
        Object.assign(S, { tour: to.tour, step: to.step });
        updateTourChrome();
      } else if (ch.step) {
        if (tourShown()) go(to.step);
        else S.step = to.step;
      }
    } finally {
      hashHeld--;
      writeHash();
    }
  }

  // =================================================================================================================
  // Change analysis (app/lib/changes.ts): Patterns and Migration modes, the Map's Concepts level, stacked boxes and
  // the diff drawer. Every view here draws into #alt over the stage; the drawer slides over the stage from the right.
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

  // ---------- drawer: a file's diff (one-off lines highlighted), file lists, before/after pairs ----------
  const drawerHist: (() => void)[] = [];
  function showDrawer(render: () => void, { wide = false, push = true }: { wide?: boolean; push?: boolean } = {}): void {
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
      <button type="button" class="xbtn" data-dr="close" aria-label="Close" title="Close (Esc)">${UIICON.x}</button></div>`;
  /** One-off lines and hunk headers stay, with 2 lines of context; runs of 3+ other lines fold into a summary row. */
  function diffHtml(f: AnalyzedFile, collapse: boolean): string {
    const rows = f.lines.map(([s, t, tag]) => {
      if (s === "@") return { kind: "hunk", tag, html: `<div class="dl hunk"><span></span><span></span><span>${esc(t)}</span><span></span></div>` };
      const cls = s === "+" || s === "-" ? lineClass(tag) : null;
      const novel = cls === "novel";
      const color = cls && !novel ? tagColor(tag) : "";
      return {
        kind: !cls ? "ctx" : novel ? "novel" : "repeat",
        tag,
        html: `<div class="dl ${!cls ? "ctx" : novel ? `novel ${s === "+" ? "add" : "rem"}` : "pat"}"${color ? ` style="--pc:${color}"` : ""}><span class="bar"></span><span class="gut">${cls ? s : ""}</span><span>${esc(t) || " "}</span><span class="tag">${cls && !novel && cls !== "trivial" ? esc(tagName(tag)) : ""}</span></div>`,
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
            `Highlighted lines exist in no other file: the deleted custom logic on the left should reappear on the right.`,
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
  let altKind: AltMode | null = null;
  function syncAlt(): void {
    const want: AltMode | null = isAlt() ? (S.mode as AltMode) : null;
    document.body.dataset.alt = want || "";
    if (!want) {
      if (altKind) {
        altBox.hidden = true;
        altBox.textContent = "";
        altKind = null;
        if (scene.layout) document.body.dataset.boxes = String(countBoxes());
      }
      return;
    }
    altBox.hidden = false;
    if (want !== altKind) {
      altKind = want;
      altBox.textContent = "";
      altBox.className = `alt alt-${want}`;
      if (want === "pseudo") renderPseudo();
      else if (want === "patterns") renderPatterns();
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

  // ---------- Pseudocode mode ----------
  // The change as a pseudocode diff at every detail level: one block for the whole PR, then one per concept, service,
  // module and file, and at Code the changed lines themselves. A block shows its scope and its lines and nothing else:
  // no label for the whole PR, a concept's or box's label higher up, a path and line number for files and code. Where the
  // graph has no pseudocode for a box, the boxes inside it stand in, down to a file's code. Clicking a block zooms into
  // it; the Detail slider, = and −, and ⌃/⌘ + scroll zoom too, and the block in view stays in place across the zoom.
  const PS = createPseudocode(model, CH);
  const psBlocks = PS.blocks;
  const psRoots = PS.roots;
  let psShown: PsBlock[] = []; // the blocks on the page, by data-i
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
  function psLabelHtml(b: PsBlock): string {
    if (b.isPr) return psPrHeaderHtml();
    if (!b.label) return "";
    if (b.label.text !== undefined) {
      const n = b.node ? model.node(b.node) : undefined;
      if (n && !n.synthetic && n.level <= 1) {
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
          if (tag) tags.push(`<span class="psb-tag muted">${esc(tag)}</span>`);
          else if (rootSc?.unwired) tags.push(`<span class="psb-tag warn" title="${esc(usageDetail(rootSc, labelOf) ?? "")}">no runtime callers</span>`);
        }
        const fl = P.fmtLines(n.linesTotal);
        const parentHtml = parentRoot ? `<span class="psb-parent">${esc(parentRoot.label)}<span class="sep">›</span></span>` : "";
        const meta = tags.length || fl ? `<span class="psb-meta">${tags.join("")}${fl ? `<span class="psb-lines">${esc(fl)}</span>` : ""}</span>` : "";
        return `<div class="psb-h"><span class="psb-st st-${n.status}" title="${esc(`${ST[n.status].label} ${kindLabel(n.kind)}`)}">${glyph(n.status)}</span>${parentHtml}<span class="psb-t">${esc(b.label.text)}</span>${meta}</div>`;
      }
      if (b.concept) {
        const tag = conceptTag(model.scope.concept(b.concept));
        const meta = tag ? `<span class="psb-meta"><span class="psb-tag${tag.warn ? " warn" : " muted"}">${esc(tag.text)}</span></span>` : "";
        return `<div class="psb-h"><span class="psb-t">${esc(b.label.text)}</span>${meta}</div>`;
      }
      return `<div class="psb-h"><span class="psb-t">${esc(b.label.text)}</span></div>`;
    }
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
  /** Where the reader is: the selected block when it is in view, else the first block in view, and its offset. */
  function psAnchorNow(): PsAnchor | null {
    if (S.mode !== "pseudo" || altBox.hidden) return null;
    const top = altBox.getBoundingClientRect().top;
    const bottom = top + altBox.clientHeight;
    const at = (f: HTMLElement): PsAnchor => ({ id: f.dataset.psn || null, concept: f.dataset.psc || null, y: f.getBoundingClientRect().top - top });
    const sel = altBox.querySelector<HTMLElement>(".psb.sel");
    if (sel) {
      const r = sel.getBoundingClientRect();
      if (r.bottom > top + 24 && r.top < bottom - 24) return at(sel);
    }
    for (const f of altBox.querySelectorAll<HTMLElement>(".psb")) if (f.getBoundingClientRect().bottom > top + 24) return at(f);
    return null;
  }
  /** The block for a box: itself, else the box it sits in (zoomed out), else its first part (zoomed in). */
  function psTarget(id: string | null, concept: string | null): HTMLElement | null {
    const figs = [...altBox.querySelectorAll<HTMLElement>(".psb")];
    const byId = (x: string): HTMLElement | undefined => figs.find((f) => f.dataset.psn === x);
    let t: HTMLElement | undefined = id ? byId(id) : undefined;
    if (!t && id && model.nodes.has(id)) {
      const n = model.node(id)!;
      for (let i = n.ancestors.length - 1; i >= 0 && !t; i--) t = byId(n.ancestors[i]);
      if (!t) t = figs.find((f) => Boolean(f.dataset.psn && model.isDescendantOrSelf(f.dataset.psn, id)));
    }
    if (!t && concept)
      t = figs.find((f) => f.dataset.psc === concept) || figs.find((f) => Boolean(f.dataset.psn && model.nodes.has(f.dataset.psn) && model.node(f.dataset.psn)!.conceptsDeep.has(concept)));
    return t || null;
  }
  function psMarkSelection(): void {
    const sel = S.selected;
    altBox.querySelectorAll<HTMLElement>(".psb").forEach((f) => {
      const id = f.dataset.psn;
      f.classList.toggle("sel", !!id && id === sel);
      f.classList.toggle("insel", !!id && !!sel && id !== sel && model.isDescendantOrSelf(id, sel));
    });
  }
  function psReveal(id: string): void {
    const t = psTarget(id, null);
    if (!t) return;
    const r = t.getBoundingClientRect();
    const box = altBox.getBoundingClientRect();
    if (r.top < box.top || r.top > box.bottom - 60) altBox.scrollTo({ top: altBox.scrollTop + r.top - box.top - 16, behavior: reduceMotion ? "auto" : "smooth" });
  }
  function renderPseudo(opts: { anchor?: PsAnchor | null; dir?: number } = {}): void {
    const hadFocus = altBox.contains(document.activeElement);
    const L = S.level ?? -2;
    const blocks = psBlocks(L, S.concept);
    psShown = blocks;
    const lvl = levelLabel(L, "pseudo").label.toLowerCase();
    const cl = S.concept !== "all" && model.conceptById.has(S.concept) ? model.conceptById.get(S.concept)!.label : null;
    const zoom = (opts.dir ?? 0) > 0 ? " zin" : (opts.dir ?? 0) < 0 ? " zout" : "";
    altBox.innerHTML = blocks.length
      ? `<div class="ps-doc${blocks.length === 1 ? " one" : ""}${zoom}" data-level="${L}">${blocks.map(psBlockHtml).join("")}</div>`
      : `<div class="ps-empty"><p>${cl ? `Nothing at ${esc(lvl)} detail matches <b>${esc(cl)}</b>.` : `Nothing to show at ${esc(lvl)} detail.`}</p>${cl ? `<button type="button" class="linkbtn" data-concept="all">Show every concept</button>` : ""}</div>`;
    document.body.dataset.boxes = String(blocks.length);
    document.body.dataset.psmax = L >= 3 ? "1" : "";
    psMarkSelection();
    // Keep the anchor block where it was; without one, bring the selected box's block into view (a deep link, or
    // switching to Pseudocode with a box selected).
    const a = opts.anchor;
    const t = a ? psTarget(a.id, a.concept) : S.selected ? psTarget(S.selected, null) : null;
    const top = altBox.getBoundingClientRect().top;
    altBox.scrollTop = t ? Math.max(0, altBox.scrollTop + t.getBoundingClientRect().top - top - (a ? Math.max(12, a.y) : 16)) : 0;
    // Rebuilding the blocks drops focus; give it to the block the reader was on.
    if (hadFocus) {
      const f = t || altBox.querySelector<HTMLElement>(".psb");
      if (f) f.focus({ preventScroll: true });
    }
  }
  /** One detail level in or out, keeping `fig` (or the block in view) in place. */
  function psZoom(d: number, fig?: HTMLElement | null): void {
    const R = levelRange();
    const L = clamp((S.level ?? -2) + d, R.min, R.max);
    if (L === S.level) return;
    const top = altBox.getBoundingClientRect().top;
    const anchor = fig ? { id: fig.dataset.psn || null, concept: fig.dataset.psc || null, y: fig.getBoundingClientRect().top - top } : psAnchorNow();
    setLevel(L, { psAnchor: anchor });
  }
  /** Click or Enter on a block: select its box and zoom into it (a concept's block also picks that concept); at the
   *  deepest level, open its file's diff. */
  function psActivate(fig: HTMLElement): void {
    const b = psShown[Number(fig.dataset.i)];
    if (!b) return;
    const anchor = { id: fig.dataset.psn || null, concept: fig.dataset.psc || null, y: fig.getBoundingClientRect().top - altBox.getBoundingClientRect().top };
    if (b.node && b.node !== S.selected) select(b.node);
    const R = levelRange();
    const L = S.level ?? -2;
    if (L >= R.max) {
      if (b.path && CHF.has(b.path)) openDiff(b.path, { all: true });
      return;
    }
    if (b.concept && b.concept !== S.concept) setConcept(b.concept);
    setLevel(L + 1, { psAnchor: anchor });
  }
  function wirePseudo(): void {
    altBox.addEventListener("click", (e) => {
      if (S.mode !== "pseudo" || !(e.target instanceof Element)) return;
      const more = e.target.closest<HTMLElement>("[data-psdiff]");
      if (more && more.dataset.psdiff) return openDiff(more.dataset.psdiff, { all: true });
      const fig = e.target.closest<HTMLElement>(".psb");
      if (!fig || (window.getSelection && String(window.getSelection()).length)) return; // selecting text is not a click
      psActivate(fig);
    });
    altBox.addEventListener("keydown", (e) => {
      if (S.mode !== "pseudo" || e.key !== "Enter" || !(e.target instanceof HTMLElement) || !e.target.classList.contains("psb")) return;
      e.preventDefault();
      psActivate(e.target);
    });
    // ⌃/⌘ + scroll (and trackpad pinch): one level per gesture, around the block under the pointer.
    let acc = 0;
    let last = 0;
    let stepped = 0;
    altBox.addEventListener(
      "wheel",
      (e) => {
        if (S.mode !== "pseudo" || !(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        const now = performance.now();
        if (now - last > 250) acc = 0;
        last = now;
        acc += e.deltaY;
        if (Math.abs(acc) < 40 || now - stepped < 400) return;
        const d = acc < 0 ? 1 : -1;
        acc = 0;
        stepped = now;
        psZoom(d, e.target instanceof Element ? e.target.closest<HTMLElement>(".psb") : null);
      },
      { passive: false },
    );
  }

  // ---------- Patterns mode ----------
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

  // ---------- Migration mode ----------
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
    const out: ModelEdge[] = [];
    const inc: ModelEdge[] = [];
    for (const e of model.edges) {
      const a = inside(e.from);
      const b = inside(e.to);
      if (a && !b) out.push(e);
      else if (b && !a) inc.push(e);
    }
    const pat = n.pattern ? PAT.get(n.pattern) : undefined;
    const rows = members
      .map((m) => {
        const f = m.path ? CHF.get(m.path) : undefined;
        return `<li><button type="button" class="st-${m.status}" data-open="file:${esc(m.path ?? "")}" title="${esc(m.path ?? "")}"><span class="g">${glyph(m.status)}</span><span><span class="who">${esc(m.label)}</span><span class="what">${esc(serviceOf(m) ? serviceOf(m)!.label : "")}${f && f.novel ? ` · <span class="novel-n">${f.novel} one-off</span>` : ""}</span></span></button></li>`;
      })
      .join("");
    const list = (arr: ModelEdge[], dir: "in" | "out", title: string): string =>
      arr.length ? `<div class="i-h"><span>${title}</span><span>${arr.length}</span></div><ul class="conn">${arr.slice(0, 24).map((e) => connRow(e, dir, n.id)).join("")}</ul>` : "";
    return `<div class="i-top"><span class="i-kind st-${n.status}"><span class="ib"><svg viewBox="0 0 24 24" class="icon">${icon(n.kind)}</svg></span>${esc(kindLabel(n.kind))}</span>
      <button class="xbtn" type="button" data-close="1" aria-label="Clear selection" title="Clear selection (Esc)">${UIICON.x}</button></div>
      <h2 class="i-title st-${n.status}">${esc(n.label)}</h2>
      <div class="tagrow">${statusChip(n.status, "", ST[n.status].label).replace("<b></b>", "")}${pat ? verdictChip(pat.verdict) : ""}</div>
      ${placementHint(n)}
      <p class="i-sum">${esc(n.summary)}</p>
      ${pat ? `<p class="i-sum muted">${esc(pat.summary)}</p>` : ""}
      <dl class="facts"><dt>Files</dt><dd>${members.length}</dd>${P.fmtLines(n.linesTotal) ? `<dt>Lines</dt><dd class="lines">${esc(P.fmtLines(n.linesTotal))}</dd>` : ""}</dl>
      ${pat && ALT_MODES.includes("patterns") ? `<button type="button" class="linkbtn" data-patmode="${esc(pat.id)}">Open the pattern →</button>` : ""}
      <div class="i-h"><span>Files in this stack</span><span>${members.length}</span></div><ul class="conn">${rows}</ul>
      ${list(out, "out", "Outgoing")}${list(inc, "in", "Incoming")}`;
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
    const vp = viewport("map", true);
    const fitsAt = (b: Rect): boolean => Math.min(vp.uw / b.w, vp.uh / b.h) >= MAP_READ_K;
    const room = (vp.uw / MAP_READ_K) * (vp.uh / MAP_READ_K);
    const floor = Math.min(1, model.maxLevel);
    let best = floor;
    let fill = 1;
    for (let l = floor; l <= model.maxLevel; l++) {
      const st: LayoutQuery = { ...S, mode: "map", level: l };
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
  /** Can this level of a mode be laid out in the background without holding the main thread for long? */
  function warmable(st: LayoutQuery): boolean {
    if (st.mode === "map") return mapCost(mapView(st)) <= WARM_MAP_BUDGET;
    return true;
  }
  let warmSeq = 0;
  /** Lay out the other levels of the current mode in the background so the slider feels instant. Levels too big to lay
   *  out without stalling the page for long are left to lay out when they are asked for. */
  function warm(): void {
    const my = ++warmSeq;
    if (isAlt()) return;
    const mode = S.mode;
    let L = model.minLevel;
    const step = (): void => {
      if (my !== warmSeq || S.mode !== mode || L > model.maxLevel) return;
      const st: LayoutQuery = { ...S, mode, level: L++ };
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
    dock.restore();
    rail.restore();
    dock.wire();
    rail.wire();
    updateModeChrome();
    renderRail();
    renderTransport();
    renderDetail();
    renderDial();
    wireDial();
    wireCanvas();
    wireScrub();
    wireDelegates();
    wireKeys();
    wireMapTools();
    wireDrawer();
    wireAlt();
    wirePseudo();
    wirePatternLinks();
    wireMinimap();
    wireLaneRail();
    wireInspectorHover();
    if (!elk && S.mode !== "lanes" && !isAlt()) {
      if (S.level === null) S.level = Math.min(1, model.maxLevel);
      updateDetail();
      updateDial();
      failStage(NO_ENGINE);
      window.addEventListener("hashchange", onHashChange);
      return;
    }
    if (isAlt()) {
      // Opened on a mode drawn over the stage: no scene until another mode is chosen. Pseudocode opens on the whole PR.
      if (S.level === null) {
        S.level = S.mode === "pseudo" ? -2 : Math.min(1, model.maxLevel);
        if (S.mode === "pseudo") renderPseudo();
      }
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
    if (S.level === null) S.level = S.mode === "lanes" ? lanesDefaultLevel() : await mapDefaultLevel();
    updateDetail();
    dialAngle = (conceptIndex(S.concept) * 360) / model.concepts.length;
    setKnobAngle(dialAngle, false);
    updateDial();
    updateTransport();
    updateRail();
    const lay = await currentLayout();
    buildScene(lay, false);
    restyle();
    renderInspector();
    homeCamera({ instant: true });
    if (S.selected) {
      if (!activeStep()) bringIntoView(S.selected, { instant: true });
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
