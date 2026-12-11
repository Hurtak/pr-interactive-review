/* Navigation: which views a review page offers, each view's detail range, and the page state a link carries in its
 * hash, so a link reopens the same view. One parser and one writer for every key, used by the page (app/page/app.ts)
 * and by the browser check (app/check.ts), so both agree on which views exist and which links are valid.
 *
 *   v       view: map | lanes | pseudo | patterns | migration   (v=tour, from before the tour moved into the views,
 *                                                                 opens the Map with the tour on)
 *   d       detail level (Pseudocode -2 … 3; else Concepts -1 or Services 0 … the graph's deepest level)
 *   c       concept lens (a concept id; "all" for none)          s       selected box (a node id)
 *   tour    1 when the story rail is on                          step    the tour's step (0 = Overview)
 *   changed 1: Map's "Changed only"                              hide    1: Map's "Hide others" (with a concept)
 *   stack   1: Map's "Stack repeats" (with a change analysis)    z       retired: z=concepts is d=-1
 *
 * Pure: the caller hands in the hash and writes the result back. */
import type { ChangeAnalysis } from "../lib/change-types.ts";

export type AltMode = "pseudo" | "patterns" | "migration";
export type Mode = "map" | "lanes" | AltMode;

/** The page state a link carries. */
export interface NavState {
  mode: Mode;
  /** Null before the first layout picks a level (a link without one). */
  level: number | null;
  concept: string;
  selected: string | null;
  tour: boolean;
  step: number;
  changedOnly: boolean;
  hideOthers: boolean;
  stacked: boolean;
}

/** What links are checked against: the views the data offers and the ids it has. */
export interface NavContext {
  modes: readonly Mode[];
  /** Concepts (-1) when the graph has concept boxes, else Services (0); and the graph's deepest level. */
  minLevel: number;
  maxLevel: number;
  hasConcept: (id: string) => boolean;
  hasNode: (id: string) => boolean;
  /** The tour's last step (the full picture). */
  lastStep: number;
  hasStacks: boolean;
}

/** Pseudocode zooms one step further out (the whole PR) and always reaches the code, whatever the graph's depth. */
export const PSEUDO_RANGE = { min: -2, max: 3 } as const;

/** The views drawn over the stage that the data supports: Pseudocode with pr.pseudocode; with a change analysis,
 *  Patterns (named patterns, or deleted configs beside their replacements) and Migration (tool swaps). */
export function altModes(graph: { pr?: { pseudocode?: unknown } | null }, changes: ChangeAnalysis | null): AltMode[] {
  const ps = graph.pr?.pseudocode;
  return [
    ...(typeof ps === "string" && ps.trim() ? (["pseudo"] as const) : []),
    ...(changes && (changes.patterns.length || changes.pairs.length) ? (["patterns"] as const) : []),
    ...(changes && changes.migration && changes.migration.swaps.length ? (["migration"] as const) : []),
  ];
}

export const isAltMode = (m: Mode): m is AltMode => m !== "map" && m !== "lanes";

/** A view's detail levels: Pseudocode from the whole PR to the code, the diagrams from Concepts to the graph's deepest. */
export function levelRange(mode: Mode, ctx: Pick<NavContext, "minLevel" | "maxLevel">): { min: number; max: number } {
  return mode === "pseudo" ? { ...PSEUDO_RANGE } : { min: ctx.minLevel, max: ctx.maxLevel };
}

const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));

/** The state a hash asks for, every key checked against the data; a missing or invalid detail level falls back to
 *  `fallbackLevel` (clamped to the view's range), or null. */
export function readHash(hash: string, ctx: NavContext, fallbackLevel: number | null = null): NavState {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const v = p.get("v") ?? "";
  const mode: Mode = (ctx.modes as readonly string[]).includes(v) ? (v as Mode) : "map"; // v=tour too
  const R = levelRange(mode, ctx);
  const d = p.get("d") ?? "";
  const asked = /^-?\d+$/.test(d) ? Number(d) : null;
  const level =
    asked !== null && asked >= R.min && asked <= R.max ? asked : p.get("z") === "concepts" ? ctx.minLevel : fallbackLevel === null ? null : clamp(fallbackLevel, R.min, R.max);
  const c = p.get("c");
  const s = p.get("s");
  return {
    mode,
    level,
    concept: c && ctx.hasConcept(c) ? c : "all",
    selected: s && ctx.hasNode(s) ? s : null,
    tour: p.get("tour") === "1" || v === "tour",
    step: clamp(parseInt(p.get("step") ?? "", 10) || 0, 0, ctx.lastStep),
    changedOnly: p.get("changed") === "1",
    hideOthers: p.get("hide") === "1",
    stacked: p.get("stack") === "1" && ctx.hasStacks,
  };
}

/** The hash for a state, written over `current` so keys the page does not own survive; the legacy z key goes. */
export function writeHash(state: NavState, current = ""): string {
  const p = new URLSearchParams(current.replace(/^#/, ""));
  const set = (k: string, v: string | number | null): void => {
    if (v === null || v === "") p.delete(k);
    else p.set(k, String(v));
  };
  set("v", state.mode);
  set("d", state.level);
  set("c", state.concept);
  set("s", state.selected);
  set("tour", state.tour ? 1 : null);
  set("step", state.step);
  set("changed", state.changedOnly ? 1 : null);
  set("hide", state.hideOthers ? 1 : null);
  set("stack", state.stacked ? 1 : null);
  p.delete("z");
  return p.toString();
}

/** What a move from one state to another changes, in the order the page applies it: Map's filters relayout first,
 *  then the view (which carries everything else with it), else the lens, the level, the selection and the tour. */
export interface NavChange {
  filters: boolean;
  mode: boolean;
  concept: boolean;
  level: boolean;
  selected: boolean;
  tour: boolean;
  step: boolean;
}

export function diffNav(from: NavState, to: NavState): NavChange {
  return {
    filters: from.changedOnly !== to.changedOnly || from.hideOthers !== to.hideOthers || from.stacked !== to.stacked,
    mode: from.mode !== to.mode,
    concept: from.concept !== to.concept,
    level: from.level !== to.level,
    selected: from.selected !== to.selected,
    tour: from.tour !== to.tour,
    step: from.step !== to.step,
  };
}
