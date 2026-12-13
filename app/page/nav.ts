/* Navigation: which views a review page offers, each view's detail range, and the page state a link carries in its
 * hash, so a link reopens the same view. One parser and one writer for every key, used by the page (app/page/app.ts)
 * and by the browser check (app/check.ts), so both agree on which views exist and which links are valid.
 *
 *   v       view: map | pseudo | patterns | migration
 *   d       detail level (Pseudocode -2 … 2; the Map Concepts -1 or Services 0 … the graph's deepest level)
 *   at      Pseudocode: the block within the current detail level
 *   beside  1: Pseudocode's "Code beside" (with Pseudocode)
 *   c       concept lens (a concept id; "all" for none)          s       selected box (a node id)
 *   changed 1: Map's "Changed only"                              hide    1: Map's "Hide others" (with a concept)
 *   stack   1: Map's "Stack repeats" (with a change analysis)
 *
 * Links from before still open: the Walkthrough and Pinned logic (v=walk, v=pinned) open Pseudocode with the code
 * beside it, as does v=scroll unless its read=pseudo; Pseudocode's d=3, its retired Code level, is Files; z=concepts
 * is d=-1; any other unknown view (v=lanes, v=tour) opens the Map. Writing a link drops the retired keys (read, tour,
 * step, z).
 *
 * Pure: the caller hands in the hash and writes the result back. */
import type { ChangeAnalysis } from "../lib/change-types.ts";

/** The views drawn over the stage: Pseudocode, one scroll surface (app/page/guided-scroll.ts) that visits every block
 *  of a level before the next, from the whole PR down to each file; Patterns; and Migration. */
export type AltMode = "pseudo" | "patterns" | "migration";
export type Mode = "map" | AltMode;

/** The page state a link carries. */
export interface NavState {
  mode: Mode;
  /** Null before the first layout picks a level (a link without one). */
  level: number | null;
  /** Pseudocode: the block within the current detail level, or null when no block is given. */
  at: number | null;
  /** Pseudocode: each block's code beside its pseudocode. Kept while another view is open. */
  beside: boolean;
  concept: string;
  selected: string | null;
  changedOnly: boolean;
  hideOthers: boolean;
  stacked: boolean;
}

/** What links are checked against: the views the data offers and the ids it has. */
export interface NavContext {
  modes: readonly Mode[];
  /** The configured opening view when the link has no v parameter. */
  startView?: string;
  /** Concepts (-1) when the graph has concept boxes, else Services (0); and the graph's deepest level. */
  minLevel: number;
  maxLevel: number;
  hasConcept: (id: string) => boolean;
  hasNode: (id: string) => boolean;
  hasStacks: boolean;
}

/** Pseudocode zooms one step further out (the whole PR) and stops at Files, whatever the graph's depth: the code
 *  itself shows with each block (Code beside, See actual code) and in the diff drawer. */
export const PSEUDO_RANGE = { min: -2, max: 2 } as const;
/** Pseudocode's retired Code level: a link to it opens Files. */
const RETIRED_CODE_LEVEL = 3;

/** The views drawn over the stage that the data supports: Pseudocode with pr.pseudocode; with a change analysis,
 *  Patterns (named patterns, or deleted configs beside their replacements) and Migration (tool swaps). */
export function altModes(graph: { pr?: { pseudocode?: unknown } | null }, changes: ChangeAnalysis | null): AltMode[] {
  const ps = graph.pr?.pseudocode;
  const hasPseudo = typeof ps === "string" && ps.trim();
  return [
    ...(hasPseudo ? (["pseudo"] as const) : []),
    ...(changes && (changes.patterns.length || changes.pairs.length) ? (["patterns"] as const) : []),
    ...(changes && changes.migration && changes.migration.swaps.length ? (["migration"] as const) : []),
  ];
}

export const isAltMode = (m: Mode): m is AltMode => m !== "map";

/** A view's detail levels: Pseudocode from the whole PR to Files, the Map from Concepts to the graph's deepest. */
export function levelRange(mode: Mode, ctx: Pick<NavContext, "minLevel" | "maxLevel">): { min: number; max: number } {
  return mode === "pseudo" ? { ...PSEUDO_RANGE } : { min: ctx.minLevel, max: ctx.maxLevel };
}

const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));

/** The view a link asks for, and whether with the code beside: the retired reading views (v=walk, v=pinned, and
 *  v=scroll from before them unless its read=pseudo) are Pseudocode with the code beside it. */
function viewOf(p: URLSearchParams, startView: string): { view: string; beside: boolean } {
  const v = p.get("v") ?? startView;
  if (v === "walk" || v === "pinned" || (v === "scroll" && p.get("read") !== "pseudo")) return { view: "pseudo", beside: true };
  return { view: v === "scroll" ? "pseudo" : v, beside: p.get("beside") === "1" };
}

/** The state a hash asks for, every key checked against the data; a missing or invalid detail level falls back to
 *  `fallbackLevel` (clamped to the view's range), or null. */
export function readHash(hash: string, ctx: NavContext, fallbackLevel: number | null = null): NavState {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const { view: v, beside } = viewOf(p, ctx.startView ?? "map");
  const mode: Mode = (ctx.modes as readonly string[]).includes(v) ? (v as Mode) : "map";
  const R = levelRange(mode, ctx);
  const d = p.get("d") ?? "";
  const n = /^-?\d+$/.test(d) ? Number(d) : null;
  const retired = mode === "pseudo" && n === RETIRED_CODE_LEVEL; // and its block index counted Code's blocks
  const asked = retired ? PSEUDO_RANGE.max : n;
  const level =
    asked !== null && asked >= R.min && asked <= R.max ? asked : p.get("z") === "concepts" ? ctx.minLevel : fallbackLevel === null ? null : clamp(fallbackLevel, R.min, R.max);
  const c = p.get("c");
  const s = p.get("s");
  const block = p.get("at")?.trim();
  const at = block ? Number(block) : null;
  return {
    mode,
    level,
    at: mode === "pseudo" && !retired && at !== null && Number.isSafeInteger(at) && at >= 0 ? at : null,
    beside: beside && ctx.modes.includes("pseudo"),
    concept: c && ctx.hasConcept(c) ? c : "all",
    selected: s && ctx.hasNode(s) ? s : null,
    changedOnly: p.get("changed") === "1",
    hideOthers: p.get("hide") === "1",
    stacked: p.get("stack") === "1" && ctx.hasStacks,
  };
}

/** The hash for a state, written over `current` so keys the page does not own survive; the retired keys go. */
export function writeHash(state: NavState, current = ""): string {
  const p = new URLSearchParams(current.replace(/^#/, ""));
  const set = (k: string, v: string | number | null): void => {
    if (v === null || v === "") p.delete(k);
    else p.set(k, String(v));
  };
  set("v", state.mode);
  set("d", state.level);
  set("at", state.mode === "pseudo" ? state.at : null);
  set("beside", state.beside ? 1 : null);
  set("c", state.concept);
  set("s", state.selected);
  set("changed", state.changedOnly ? 1 : null);
  set("hide", state.hideOthers ? 1 : null);
  set("stack", state.stacked ? 1 : null);
  for (const k of ["read", "tour", "step", "z"]) p.delete(k);
  return p.toString();
}

/** What a move from one state to another changes, in the order the page applies it: Map's filters relayout first,
 *  Code beside is set, then the view (which carries everything else with it), else the lens, the level and block (and
 *  Code beside, which redraws Pseudocode at its block), and the selection. */
export interface NavChange {
  filters: boolean;
  beside: boolean;
  mode: boolean;
  concept: boolean;
  level: boolean;
  at: boolean;
  selected: boolean;
}

export function diffNav(from: NavState, to: NavState): NavChange {
  return {
    filters: from.changedOnly !== to.changedOnly || from.hideOthers !== to.hideOthers || from.stacked !== to.stacked,
    beside: from.beside !== to.beside,
    mode: from.mode !== to.mode,
    concept: from.concept !== to.concept,
    level: from.level !== to.level,
    at: from.at !== to.at,
    selected: from.selected !== to.selected,
  };
}
