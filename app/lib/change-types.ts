// Pure TypeScript types for the change analysis produced by app/lib/changes.ts and embedded in the review page.
// Kept free of Node imports so browser modules under app/page/ can import these types directly.
import type { Status, Verdict } from "../pr-graph.ts";

/** One line in a file's embedded diff: [sign, text, tag].
 *  sign: "@" (hunk header), "+" (added), "-" (removed), " " (context).
 *  tag: null (hunk/context), "t" (trivial punctuation), "n" (novel/one-off), "~N" (auto repeat), or a pattern id;
 *  lineClass() in app/lib/change-rules.ts reads it. */
export type DiffLineTuple = ["@" | "+" | "-" | " ", string, string | null];

export interface AnalyzedFile {
  path: string;
  node: string | null;
  area: string | null;
  pkg: string | null;
  /** Its package group: pkg, else area, else "(other)" (unitOf in app/lib/change-rules.ts). Migration swaps and the
   *  page's file lists group files by it. */
  unit: string;
  status: Status;
  generated: boolean;
  truncated: boolean;
  cut?: "file" | "page";
  omitted?: number;
  patterns: string[];
  lines: DiffLineTuple[];
  changed: number;
  added: number;
  removed: number;
  novel: number;
  trivial: number;
}

export interface AnalyzedPattern {
  id: string;
  label: string;
  name: string;
  verdict: Verdict;
  summary: string;
  byFile: boolean;
  files: string[];
  lines: number;
  sample: [string, string, number][];
  variants: string[];
}

export interface AutoRepeat {
  id: string;
  shape: string;
  files: string[];
  lines: number;
}

export interface ConfigPair {
  before: string;
  after: string[];
}

export interface StackEntry {
  id: string;
  title: string;
  pattern: string | null;
  summary: string;
  members: string[];
}

export interface AnalyzedUnit {
  id: string;
  area: string | null;
}

export interface MigrationSwap {
  unit: string;
  side: "old" | "new";
  tool: string;
  n: number;
  files: string[];
}

export interface MigrationLeftoverRef {
  line: number;
  text: string;
  tools: string[];
}

export interface MigrationLeftover {
  path: string;
  refs: MigrationLeftoverRef[];
}

export interface AnalyzedMigration {
  from: string[];
  to: string[];
  swaps: MigrationSwap[];
  leftovers: MigrationLeftover[];
  leftoversNote?: string;
}

export interface ChangeTotals {
  files: number;
  changed: number;
  novel: number;
  named: number;
  auto: number;
  trivial: number;
  generated: number;
}

export interface ChangeAnalysis {
  files: AnalyzedFile[];
  patterns: AnalyzedPattern[];
  autos: AutoRepeat[];
  pairs: ConfigPair[];
  stacks: StackEntry[];
  units: AnalyzedUnit[];
  migration: AnalyzedMigration | null;
  totals: ChangeTotals;
}
