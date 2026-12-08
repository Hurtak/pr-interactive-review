// Saved PR review test cases under tests/cases/<repository>-<size>-<description>/:
//   output/review.html          the standalone interactive HTML review page
//   metadata/case.json          the PR's pinned metadata, expected diff source and coverage goals
//   metadata/graph.json         the exact projected PrGraph embedded into review.html (#pr-data)
//   metadata/changes.json       the exact ChangeAnalysis embedded into review.html (#pr-changes)
//   metadata/pseudocode.json    extracted pseudocode blocks for quick diff inspection
//   metadata/run.json           (optional) model, effort, cost, turns and summary from the last `npm run cases` run
//   metadata/report.md          (optional) Claude's final report from the last `npm run cases` run
// Shared by selftest.ts, verify-case.ts, run-cases.ts and rebuild-cases.ts.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChangeAnalysis } from "../../app/lib/change-types.ts";
import type { PrGraph } from "../../app/pr-graph.ts";

export interface CaseMeta {
  repository: string;
  number: number;
  url: string;
  title: string;
  headSha: string;
  mergeBaseSha: string;
  additions: number;
  deletions: number;
  state: string;
  changedFiles: number;
  expectedDiffSource: "github" | "git";
  githubPerFileTotals?: {
    additions: number;
    deletions: number;
    filesWithZeroCountsDespiteTextChanges: number;
  };
  coverage: string[];
}

export interface PseudocodeSnapshot {
  pr: string | null;
  concepts: Record<string, string>;
  nodes: Record<string, string>;
}

export interface RunMetadata {
  caseId: string;
  ranAt: string;
  skillCommit: string | null;
  model: string;
  effort: string;
  subtype: string;
  numTurns: number;
  totalCostUsd: number;
  durationSeconds: number;
  verification: string;
}

export interface CasePaths {
  dir: string;
  outputDir: string;
  metadataDir: string;
  reviewPath: string;
  casePath: string;
  graphPath: string;
  changesPath: string;
  pseudocodePath: string;
  runPath: string;
  reportPath: string;
}

export interface CaseRecord {
  id: string;
  paths: CasePaths;
  meta: CaseMeta;
  html: string | null;
  graph: PrGraph | null;
  changes: ChangeAnalysis | null;
}

export const casesDir = join(dirname(fileURLToPath(import.meta.url)), "..", "cases");

/** Normalizes a CLI argument (e.g. "tests/cases/foo/metadata/case.json" or "foo/") to its case folder name. */
export function normalizeCaseId(arg: string): string {
  return arg
    .replace(/^tests\/cases\//, "")
    .replace(/\/(metadata\/case\.json|output\/review\.html)?$/, "")
    .replace(/\/+$/, "");
}

export function casePaths(id: string): CasePaths {
  const dir = join(casesDir, id);
  const outputDir = join(dir, "output");
  const metadataDir = join(dir, "metadata");
  return {
    dir,
    outputDir,
    metadataDir,
    reviewPath: join(outputDir, "review.html"),
    casePath: join(metadataDir, "case.json"),
    graphPath: join(metadataDir, "graph.json"),
    changesPath: join(metadataDir, "changes.json"),
    pseudocodePath: join(metadataDir, "pseudocode.json"),
    runPath: join(metadataDir, "run.json"),
    reportPath: join(metadataDir, "report.md"),
  };
}

/** Every case id ("<repository>-<size>-<description>") that has a metadata/case.json. */
export function caseIds(): string[] {
  if (!existsSync(casesDir)) return [];
  return readdirSync(casesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((id) => existsSync(casePaths(id).casePath))
    .sort();
}

/** Reads a case's metadata, output HTML (or a candidate review HTML path) and its embedded graph & change analysis. */
export function readCase(id: string, reviewPath?: string): CaseRecord {
  const paths = casePaths(id);
  const targetReview = reviewPath ?? paths.reviewPath;
  const meta = JSON.parse(readFileSync(paths.casePath, "utf8")) as CaseMeta;
  const html = existsSync(targetReview) ? readFileSync(targetReview, "utf8") : null;
  const dataMatch = html?.match(/<script type="application\/json" id="pr-data">([\s\S]*?)<\/script>/) ?? null;
  const changesMatch = html?.match(/<script type="application\/json" id="pr-changes">([\s\S]*?)<\/script>/) ?? null;
  return {
    id,
    paths,
    meta,
    html,
    graph: dataMatch ? (JSON.parse(dataMatch[1]) as PrGraph) : null,
    changes: changesMatch ? (JSON.parse(changesMatch[1]) as ChangeAnalysis | null) : null,
  };
}

/** Where the page's PR metadata differs from metadata/case.json. */
export function metadataProblems(meta: CaseMeta, graph: PrGraph): string[] {
  const expected: Record<string, string | number> = {
    number: meta.number,
    url: meta.url,
    headSha: meta.headSha,
    baseSha: meta.mergeBaseSha,
    additions: meta.additions,
    deletions: meta.deletions,
    changedFiles: meta.changedFiles,
  };
  const pr = graph.pr as unknown as Record<string, unknown>;
  return Object.entries(expected)
    .filter(([key, value]) => pr[key] !== value)
    .map(([key, value]) => `${key} is ${String(pr[key])}, expected ${String(value)}`);
}

/** The pseudocode a page's graph carries, as metadata/pseudocode.json holds it. */
export function pseudocodeOf(graph: PrGraph): PseudocodeSnapshot {
  const out: PseudocodeSnapshot = { pr: graph.pr.pseudocode ?? null, concepts: {}, nodes: {} };
  for (const concept of graph.concepts ?? []) if (concept.pseudocode) out.concepts[concept.id] = concept.pseudocode;
  for (const node of graph.nodes ?? []) if (node.pseudocode) out.nodes[node.id] = node.pseudocode;
  return out;
}

/** Pretty-prints ChangeAnalysis JSON with 2-space indent while keeping leaf tuples (diff lines and samples) on
 *  one line each so git diffs remain clear without inflating large PRs by 5x. */
export function formatChangesJson(changes: ChangeAnalysis): string {
  const isTuple = (v: unknown): v is unknown[] =>
    Array.isArray(v) &&
    v.length <= 4 &&
    v.every((x) => x === null || typeof x === "string" || typeof x === "number" || typeof x === "boolean");

  function fmt(val: unknown, indent: string): string {
    if (val === null || typeof val !== "object") return JSON.stringify(val);
    if (Array.isArray(val)) {
      if (val.length === 0) return "[]";
      if (isTuple(val)) return JSON.stringify(val);
      const next = indent + "  ";
      return "[\n" + val.map((item) => next + fmt(item, next)).join(",\n") + "\n" + indent + "]";
    }
    const entries = Object.entries(val).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return "{}";
    const next = indent + "  ";
    return "{\n" + entries.map(([k, v]) => next + JSON.stringify(k) + ": " + fmt(v, next)).join(",\n") + "\n" + indent + "}";
  }

  return fmt(changes, "") + "\n";
}
