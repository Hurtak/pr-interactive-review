// UI & layout TypeScript types for app/page/app.ts.
import type { AnalyzedPattern, ConfigPair } from "../lib/change-types.ts";
import type { Status } from "../pr-graph.ts";
import type {
  AggregatedEdge,
  CleanEvidence,
  ModelNode,
  PRGApi,
  StatusCounts,
  ViewProjection,
} from "./core.ts";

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

export type AltMode = "pseudo" | "patterns" | "migration";
export type Mode = "map" | "lanes" | AltMode;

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
  mode?: "box" | "port" | "chip" | "pip" | "more";
  col?: number;
  guest?: boolean;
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

export interface LayoutQuery {
  mode: Mode;
  level: number;
  concept: string;
  changedOnly: boolean;
  hideOthers: boolean;
  stacked: boolean;
}

export interface AppState {
  mode: Mode;
  level: number | null;
  concept: string;
  selected: string | null;
  edgeSel: string | null;
  tour: boolean;
  step: number;
  playing: boolean;
  hover: string | null;
  hoverEdge: string | null;
  changedOnly: boolean;
  hideOthers: boolean;
  stacked: boolean;
}

export type Step =
  | { type: "overview"; title: string; description?: string }
  | { type: "highlight"; n: number; title: string; description: string; nodeIds: string[]; evidence: CleanEvidence[]; inferred: string | null }
  | { type: "everything"; title: string; description?: string };

export type HighlightStep = Extract<Step, { type: "highlight" }>;

export interface CardDims {
  variant: "std" | "lane" | "port" | "chip" | "pip" | "more";
  w: number;
  h: number;
  big: boolean;
  sig: string;
  home?: LaneDef | null;
  inside?: number;
  more?: MoreMarker;
}

export interface MapProjection {
  st: LayoutQuery;
  v: CachedView;
  visible: Set<string>;
  kids: Map<string, string[]>;
  roots: string[];
  isContainer: Set<string>;
  edges: AggregatedEdge[];
}

export interface LaneDef {
  key: string;
  label: string;
  description: string;
  idx: number;
  concept: boolean;
}

export interface LaneItem {
  id: string;
  node: ModelNode;
  port: boolean;
  lane: number;
  ord: number;
  inside?: number;
}

export interface LaneBaseLane {
  def: LaneDef;
  li: number;
  cells: Map<number, string[]>;
  rows: number;
  counts: StatusCounts;
  n: number;
  related: number;
}

export interface LaneBase {
  items: Map<string, LaneItem>;
  list: LaneItem[];
  edges: AggregatedEdge[];
  back: Set<string>;
  rank: Map<string, number>;
  row: Map<string, number>;
  pos: Map<string, number>;
  cols: number;
  lanes: LaneBaseLane[];
}

export interface MoreMarker {
  id: string;
  ids: string[];
  lane: LaneDef;
  col: number;
}

export interface ChannelBand {
  lane: string;
  type: "border" | "gap" | "bottom";
  i: number;
  y: number;
  half: number;
}

export interface LaneEdgeRoute {
  band: ChannelBand;
  off: number;
  y1: number;
}

export interface LaneEdge {
  e: AggregatedEdge;
  a: LaneItem;
  b: LaneItem;
  vis: boolean;
  muted: boolean;
  fa: number;
  fb: number;
  route: LaneEdgeRoute | null;
}

export interface LaneBand {
  key: string;
  def: LaneDef;
  L: LaneBaseLane;
  cells: Map<number, string[]>;
  rows: number;
  packed: boolean;
  collapsed: boolean;
  focused: boolean;
  y: number;
  h: number;
  rel: number;
  ctx: number;
  guests: number;
}

export interface LaneGeometry {
  lanes: LaneBand[];
  rects: Map<string, LayoutRect>;
  edges: LaneEdge[];
  edgeById: Map<string, LaneEdge>;
  width: number;
  height: number;
  colX: number[];
  active: boolean[];
  more: Map<string, MoreMarker>;
  alias: Map<string, string>;
  at: (id: string) => string;
}

export interface MapStepSets {
  top: string[];
  focus: Set<string>;
  near: Set<string>;
  focusEdges: Set<string>;
  nearEdges: Set<string>;
  frameFocus: Set<string>;
  frameNear: Set<string>;
}

export interface LanesStepSets {
  top: string[];
  focus: Set<string>;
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
  proj: MapProjection;
  variant: number;
  fill: number;
  lanes?: undefined;
  lg?: undefined;
  base?: undefined;
  stepSets?: Map<number, MapStepSets>;
}

export interface LanesLayout extends LayoutBase {
  mode: "lanes";
  concept: string;
  base: LaneBase;
  lg: LaneGeometry;
  lanes: LaneBand[];
  proj?: undefined;
  fill?: undefined;
  stepSets?: Map<number, LanesStepSets>;
}

export type AnyLayout = MapLayout | LanesLayout;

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

export interface SceneLaneEl extends SVGGElement {
  _bg: SVGRectElement;
  _top: SVGPathElement;
  _msg: SVGGElement;
  _s?: AnimBoxState;
}

export interface LaneHeadEl extends HTMLDivElement {
  _lane: LaneBand;
}

export interface DrawerEl extends HTMLElement {
  _render?: () => void;
  _toggle?: () => void;
  _pair?: ConfigPair | null;
}

export interface Scene {
  layout: AnyLayout | null;
  cards: Map<string, SceneCardEl>;
  frames: Map<string, SceneFrameEl>;
  edges: Map<string, SceneEdgeEl>;
  labels: Map<string, SceneLabelEl>;
  lanes: Map<string, SceneLaneEl>;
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

export interface FocusTagItem {
  id: string;
  el: HTMLDivElement;
  rect: LayoutRect;
  frame: boolean;
  w: number;
  h: number;
}

export interface ColoredPattern extends AnalyzedPattern {
  color: string;
}

export interface PsDiffRow {
  gap?: false;
  t: "+" | "-" | " ";
  text: string;
  n?: number | null;
  hunk?: boolean;
  h?: string;
}

export interface PsGapRow {
  gap: true;
  hidden: number;
}

export type PsAnyRow = PsDiffRow | PsGapRow;

export type PsLabel = { text: string; path?: undefined; line?: undefined } | { path: string; line: number | null; text?: undefined };

export interface PsBlock {
  node: string | null;
  concept?: string;
  isPr?: boolean;
  rows: PsAnyRow[];
  code: boolean;
  path: string | null;
  more?: number;
  label: PsLabel | null;
}

export interface PsAnchor {
  id: string | null;
  concept: string | null;
  y: number;
}

export interface KpColors extends Record<Status, string> {
  frame: string;
  accent: string;
}
