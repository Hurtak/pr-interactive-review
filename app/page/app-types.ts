// UI & layout TypeScript types for app/page/app.ts.
import type { AnalyzedPattern, ConfigPair } from "../lib/change-types.ts";
import type { Status } from "../pr-graph.ts";
import type { AggregatedEdge, PRGApi, ViewProjection } from "./core.ts";
import type { AltMode, Mode, NavState } from "./nav.ts";

export interface ElkPoint {
  x: number;
  y: number;
}

export interface ElkEdgeSection {
  startPoint: ElkPoint;
  bendPoints?: ElkPoint[];
  endPoint: ElkPoint;
}

export interface ElkEdge {
  id: string;
  sources: string[];
  targets: string[];
  sections?: ElkEdgeSection[];
}

export interface ElkNode {
  id: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  layoutOptions?: Record<string, string>;
  children?: ElkNode[];
  edges?: ElkEdge[];
}

export interface ElkInstance {
  layout(graph: ElkNode): Promise<ElkNode>;
}

declare global {
  const ELK: (new () => ElkInstance) | undefined;
  interface Window {
    PRG: PRGApi;
    __layoutMs?: Record<string, number>;
    __mapLayouts?: Record<string, Record<string, unknown>>;
  }
}

export type { AltMode, Mode };

export interface ModeInfo {
  label: string;
  key: string;
  hint: string;
  short: string;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutRect extends Rect {
  depth?: number;
}

export interface CubicSeg {
  p0: Point;
  c1: Point;
  c2: Point;
  p3: Point;
}

export interface LabelCand {
  x: number;
  y: number;
  base: number;
}

export interface EdgeGeo {
  segs: CubicSeg[];
  tip: Point;
  dir: Point;
  alen: number;
  cands?: LabelCand[];
  lens?: number[];
  total?: number;
}

export interface EdgeLabelInfo {
  gl: string;
  tag: string;
  t: string;
  ct: string;
  glW: number;
  tagW: number;
  tW: number;
  ctW: number;
  inf: boolean;
  infW: number;
  w: number;
  h: number;
  mt: string;
  mtW: number;
  mw: number;
}

export interface CachedView extends ViewProjection {
  emap: Map<string, AggregatedEdge>;
}

/** What a Map layout depends on. */
export interface LayoutQuery {
  level: number;
  concept: string;
  changedOnly: boolean;
  hideOthers: boolean;
  stacked: boolean;
}

/** The page's state: what a link carries (app/page/nav.ts), and what it leaves out. */
export interface AppState extends NavState {
  edgeSel: string | null;
  hover: string | null;
  hoverEdge: string | null;
}

export interface CardDims {
  variant: "std";
  w: number;
  h: number;
  big: boolean;
  sig: string;
}

export interface LayoutBase {
  key: string;
  stacked: boolean;
  level: number;
  view: CachedView;
  rects: Map<string, LayoutRect>;
  dims: Map<string, CardDims>;
  cardIds: string[];
  frameIds: string[];
  frameSet: Set<string>;
  edges: AggregatedEdge[];
  edgeMap: Map<string, AggregatedEdge>;
  labelInfo: Map<string, EdgeLabelInfo>;
  bounds: Rect;
  geo: Map<string, EdgeGeo>;
  liveGeo: ((rectOf: (id: string) => Rect | null | undefined) => Map<string, EdgeGeo>) | null;
  ms: number;
}

export interface MapLayout extends LayoutBase {
  mode: "map";
  variant: number;
  fill: number;
}

export interface AnimCardState {
  x: number;
  y: number;
  s: number;
  o: number;
}

export interface AnimBoxState {
  x: number;
  y: number;
  w: number;
  h: number;
  o: number;
}

export interface SceneCardEl extends SVGGElement {
  _em: SVGElement;
  _w: number;
  _h: number;
  _sig: string;
  _s?: AnimCardState;
  _top?: undefined;
  _topEm?: undefined;
}

export interface SceneFrameEl extends SVGGElement {
  _em: SVGElement;
  _top?: SVGGElement;
  _topEm?: SVGElement;
  _s?: AnimBoxState;
}

export interface SceneEdgeEl extends SVGGElement {
  _em: SVGElement;
  _paths: SVGPathElement[];
  _arr: SVGPathElement;
  _topEm?: undefined;
}

export type LabelState = "" | "prio" | "on" | "amb";

export interface SceneLabelEl extends SVGGElement {
  _state: LabelState;
}

export interface DrawerEl extends HTMLElement {
  _render?: () => void;
  _toggle?: () => void;
  _pair?: ConfigPair | null;
}

export interface Scene {
  layout: MapLayout | null;
  cards: Map<string, SceneCardEl>;
  frames: Map<string, SceneFrameEl>;
  edges: Map<string, SceneEdgeEl>;
  labels: Map<string, SceneLabelEl>;
}

export interface Camera {
  cx: number;
  cy: number;
  k: number;
}

export interface Insets {
  t: number;
  b: number;
  l: number;
  r: number;
}

export interface Viewport {
  w: number;
  h: number;
  uw: number;
  uh: number;
  ox: number;
  oy: number;
  left: number;
  top: number;
  ins: Insets;
}

export interface MapLabelItem {
  id: string;
  el: HTMLDivElement;
  rect: LayoutRect;
  frame: boolean;
  depth: number;
  w: number;
  h: number;
}

export interface ColoredPattern extends AnalyzedPattern {
  color: string;
}

export interface KpColors extends Record<Status, string> {
  frame: string;
  accent: string;
}
