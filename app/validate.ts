// Checks a PR graph against app/pr-graph.ts and SKILL.md and, with --work, against GitHub and the code:
//   - pr fields equal GitHub's (pr.json), including the reviewed head commit and merge base
//   - every changed file appears once, at level 2, with GitHub's status and line counts; no other file claims a change
//   - every code excerpt line occurs in that file's diff (pr.diff)
//   - every evidence line occurs in the cited file at the cited commit
//   - no string looks like a credential
//   - optional patterns and migration (change analysis): well-formed, compiling regexes, files the PR changed
//   - pseudocode (the Pseudocode view): diff-shaped, on the PR, its concepts and every changed service and module
// Usage: node app/validate.ts <graph.json> [--work <dir>]
//   Without --work only the schema is checked, and the output says so. app/build.ts always passes --work.
// Exits 1 on errors. Warnings are printed; the skill expects zero unless each one is explained.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { countedFiles, parseDiff, type PrSnapshot } from "./graph-kit.ts";
import { lineHas, readAt } from "./lib/source.ts";
import { createModel, type PrImpact } from "./page/core.ts";
import {
  EDGE_KINDS,
  FILE_KINDS,
  NODE_KINDS,
  PR_STATES,
  STANDARD_CONCEPTS,
  STATUSES,
  VERDICTS,
  type Concept,
  type Edge,
  type Evidence,
  type Highlight,
  type Migration,
  type Node,
  type Pattern,
  type PrGraph,
  type PrMeta,
  type Status,
} from "./pr-graph.ts";

const STATUS_SET = new Set<string>(STATUSES);
const PR_STATE_SET = new Set<string>(PR_STATES);
const NODE_KIND_SET = new Set<string>(NODE_KINDS);
const FILE_KIND_SET = new Set<string>(FILE_KINDS);
const EDGE_KIND_SET = new Set<string>(EDGE_KINDS);
const STANDARD_CONCEPT_SET = new Set<string>(STANDARD_CONCEPTS);
const VERDICT_SET = new Set<string>(VERDICTS);
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const SHA = /^[0-9a-f]{40}$/;
const GH_STATUS: Record<string, Status> = { added: "added", copied: "added", removed: "removed" };

export interface WorkData {
  pr: PrSnapshot;
  diff: string;
}

export interface ValidationReport {
  errors: string[];
  warnings: string[];
  checked: { files: number; excerpts: number; evidence: number } | null;
  stats?: { nodes: number; edges: number; levels: number[]; concepts: [string, number][] };
  impact?: PrImpact;
}

// Exhaustive key list helper so any field added to app/pr-graph.ts must be added to FIELDS (or tsc errors).
type ExhaustiveKeys<T, K extends readonly (keyof T)[]> = Exclude<keyof T, K[number]> extends never ? K : never;
const keysOf =
  <T>() =>
  <const K extends readonly (keyof T)[]>(keys: ExhaustiveKeys<T, K>): K =>
    keys;

// Fields the page may receive; app/build.ts drops everything else.
const FIELDS = {
  pr: keysOf<PrMeta>()([
    "number",
    "title",
    "url",
    "author",
    "state",
    "isDraft",
    "mergedAt",
    "baseRef",
    "headSha",
    "baseSha",
    "additions",
    "deletions",
    "changedFiles",
    "summary",
    "pseudocode",
  ]),
  concept: keysOf<Concept>()(["id", "label", "description", "pseudocode"]),
  node: keysOf<Node>()([
    "id",
    "parent",
    "level",
    "kind",
    "label",
    "status",
    "concepts",
    "summary",
    "path",
    "previousPath",
    "language",
    "lines",
    "code",
    "pseudocode",
    "evidence",
  ]),
  edge: keysOf<Edge>()(["from", "to", "kind", "status", "label", "concepts", "evidence", "inferred"]),
  highlight: keysOf<Highlight>()(["title", "description", "nodeIds", "evidence", "inferred"]),
  pattern: keysOf<Pattern>()(["id", "label", "name", "verdict", "summary", "files", "match"]),
  migration: keysOf<Migration>()(["from", "to", "leftovers"]),
  evidence: keysOf<Evidence>()(["path", "side", "line", "text"]),
} as const;

type FieldKind = keyof typeof FIELDS;

function pick<T extends object>(o: T, kind: FieldKind): Record<string, unknown> {
  const rec = o as Record<string, unknown>;
  return Object.fromEntries(FIELDS[kind].filter((k) => rec[k] !== undefined).map((k) => [k, rec[k]]));
}

const pickEv = (list: Evidence[] | undefined): Evidence[] | undefined =>
  Array.isArray(list) ? list.map((e) => pick(e, "evidence") as unknown as Evidence) : list;

export function projectGraph(g: PrGraph): PrGraph {
  return {
    pr: pick(g.pr, "pr") as unknown as PrGraph["pr"],
    concepts: g.concepts.map((c) => pick(c, "concept") as unknown as PrGraph["concepts"][number]),
    nodes: g.nodes.map((n) => {
      const o = pick(n, "node") as unknown as Node;
      if (o.lines) o.lines = { added: o.lines.added, removed: o.lines.removed };
      if (o.evidence) o.evidence = pickEv(o.evidence);
      return o;
    }),
    edges: g.edges.map((e) => ({ ...(pick(e, "edge") as unknown as Edge), evidence: pickEv(e.evidence) ?? [] })),
    highlights: g.highlights.map((h) => ({ ...(pick(h, "highlight") as unknown as Highlight), evidence: pickEv(h.evidence) ?? [] })),
    ...(Array.isArray(g.patterns) && g.patterns.length ? { patterns: g.patterns.map((p) => pick(p, "pattern") as unknown as Pattern) } : {}),
    ...(g.migration && typeof g.migration === "object" ? { migration: pick(g.migration, "migration") as unknown as Migration } : {}),
  };
}

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, "an AWS access key"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "a GitHub token"],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}/, "a GitHub token"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/, "a Slack token"],
  [/\bsk-(?:ant-|proj-|live_|test_)?[A-Za-z0-9_-]{24,}/, "an API secret key"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, "a Google API key"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "a JWT"],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/"'`]+:[^\s@/"'`$]{3,}@/i, "a URL with a password"],
];
const ASSIGNED = /\b(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|client[_-]?secret|access[_-]?key)\w*["']?\s*[:=]\s*["'`]([^"'`\s]{16,})["'`]/gi;

export function secretIn(text: string): string | null {
  for (const [re, what] of SECRET_PATTERNS) if (re.test(text)) return what;
  for (const m of text.matchAll(ASSIGNED)) {
    const v = m[1];
    const looksLikeName = /^[A-Z0-9_]+$/.test(v) || /process\.env|\$\{|import\.meta|^[\w.-]+\.[a-z]{2,4}$/.test(v);
    if (!looksLikeName && /[0-9]/.test(v) && /[A-Za-z]/.test(v)) return "a hard-coded secret value";
  }
  return null;
}

function scanStrings(value: unknown, where: string, out: string[]): void {
  if (typeof value === "string") {
    const what = secretIn(value);
    if (what) out.push(`${where} looks like it contains ${what}; leave secret values out (redact them as •••)`);
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => scanStrings(v, `${where}[${i}]`, out));
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) scanStrings(v, `${where}.${k}`, out);
  }
}

const isCount = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0;

function checkEvidence(list: unknown, where: string, need: boolean, errors: string[]): void {
  if (list === undefined) {
    if (need) errors.push(`${where}: evidence missing (at least one line of code that shows it)`);
    return;
  }
  if (!Array.isArray(list) || (need && list.length === 0)) {
    errors.push(`${where}: evidence must be a non-empty list`);
    return;
  }
  for (const [i, raw] of list.entries()) {
    const e = raw as Record<string, unknown> | null | undefined;
    const at = `${where} evidence[${i}]`;
    if (!e || typeof e.path !== "string" || !e.path) errors.push(`${at}: path missing`);
    if (e && e.side !== "head" && e.side !== "base") errors.push(`${at}: side must be "head" or "base"`);
    if (e && (typeof e.line !== "number" || !Number.isInteger(e.line) || e.line < 1)) errors.push(`${at}: line must be a positive integer`);
    if (e && (typeof e.text !== "string" || e.text.trim().length < 3)) errors.push(`${at}: text must quote at least 3 characters of the line`);
  }
}

export function validateGraph(raw: unknown, work: WorkData | null = null): ValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const need = (cond: unknown, msg: string): void => {
    if (!cond) errors.push(msg);
  };
  const g = raw as Record<string, unknown> | null | undefined;
  need(g && typeof g === "object", "not a JSON object");
  need(g?.pr && typeof g.pr === "object", "pr missing");
  need(Array.isArray(g?.concepts) && g.concepts.length > 0, "concepts empty");
  need(Array.isArray(g?.nodes) && g.nodes.length > 0, "nodes empty");
  need(Array.isArray(g?.edges), "edges missing");
  need(Array.isArray(g?.highlights), "highlights missing");
  if (errors.length) return { errors, warnings, checked: null };

  const graph = g as unknown as PrGraph;

  // pr
  const p = graph.pr as unknown as Record<string, unknown>;
  need(typeof p.number === "number" && Number.isInteger(p.number) && p.number > 0, "pr.number must be a positive integer");
  for (const k of ["title", "author", "baseRef"]) need(typeof p[k] === "string" && (p[k] as string).length > 0, `pr.${k} missing`);
  need(typeof p.summary === "string" && p.summary.trim().length > 0, "pr.summary missing");
  need(typeof p.url === "string" && PR_URL.test(p.url), `pr.url must be a GitHub pull request URL, got ${JSON.stringify(p.url)}`);
  need(typeof p.state === "string" && PR_STATE_SET.has(p.state), "pr.state must be OPEN, MERGED or CLOSED");
  need(typeof p.isDraft === "boolean", "pr.isDraft must be true or false");
  need(p.mergedAt === null || typeof p.mergedAt === "string", "pr.mergedAt must be a timestamp or null");
  need(SHA.test(String(p.headSha ?? "")), "pr.headSha must be a 40-character commit sha");
  need(SHA.test(String(p.baseSha ?? "")), "pr.baseSha must be a 40-character commit sha");
  for (const k of ["additions", "deletions", "changedFiles"]) need(isCount(p[k]), `pr.${k} must be a non-negative integer`);

  // concepts
  const conceptIds = new Set<string>();
  for (const c of graph.concepts) {
    if (conceptIds.has(c.id)) errors.push(`duplicate concept ${c.id}`);
    conceptIds.add(c.id);
    need(typeof c.id === "string" && /^[a-z][a-z0-9-]*$/.test(c.id), `concept id ${JSON.stringify(c.id)} must be kebab-case`);
    need(typeof c.label === "string" && c.label.length > 0, `concept ${c.id}: label missing`);
    need(typeof c.description === "string" && c.description.length > 0, `concept ${c.id}: description missing`);
  }
  if (conceptIds.has("all")) errors.push('concept id "all" is reserved for the page');
  const custom = [...conceptIds].filter((c) => !STANDARD_CONCEPT_SET.has(c));
  if (custom.length > 2) warnings.push(`${custom.length} custom concepts (${custom.join(", ")}); the contract allows two`);
  const conceptUse = new Map<string, number>(graph.concepts.map((c) => [c.id, 0]));

  // nodes
  const byId = new Map<string, Node>();
  for (const n of graph.nodes) {
    if (byId.has(n.id)) errors.push(`duplicate node id ${n.id}`);
    byId.set(n.id, n);
  }
  const childCount = new Map<string, number>();
  const fileByPath = new Map<string, Node>();
  for (const n of graph.nodes) {
    const where = `node ${n.id}`;
    need(typeof n.id === "string" && n.id.length > 0, "node with missing id");
    need([0, 1, 2, 3].includes(n.level), `${where}: bad level ${n.level}`);
    need(NODE_KIND_SET.has(n.kind), `${where}: bad kind ${n.kind}`);
    need(STATUS_SET.has(n.status), `${where}: bad status ${n.status}`);
    need(typeof n.label === "string" && n.label.length > 0, `${where}: label missing`);
    if (n.label?.length > 32) warnings.push(`${where}: label "${n.label}" is longer than 32 chars and will be cut off`);
    need(typeof n.summary === "string" && n.summary.trim().length > 0, `${where}: summary missing`);
    need(Array.isArray(n.concepts), `${where}: concepts missing`);
    for (const c of n.concepts ?? []) {
      if (!conceptIds.has(c)) errors.push(`${where}: unknown concept ${c}`);
      else conceptUse.set(c, (conceptUse.get(c) ?? 0) + 1);
    }
    if (n.parent === null) need(n.level === 0, `${where}: root must be level 0`);
    else {
      const par = byId.get(n.parent);
      if (!par) errors.push(`${where}: unknown parent ${n.parent}`);
      else {
        need(par.level < n.level, `${where}: level ${n.level} not deeper than parent level ${par.level}`);
        childCount.set(par.id, (childCount.get(par.id) ?? 0) + 1);
      }
    }
    const isFile = FILE_KIND_SET.has(n.kind);
    if (isFile !== (n.level === 2)) errors.push(`${where}: file kinds belong at level 2 and only there (kind ${n.kind}, level ${n.level})`);
    if (n.lines !== undefined) need(n.lines && isCount(n.lines.added) && isCount(n.lines.removed), `${where}: lines.added and lines.removed must be non-negative integers`);
    if (isFile && n.status !== "unchanged" && !n.lines) errors.push(`${where}: changed file without lines`);
    if (isFile) {
      need(typeof n.path === "string" && n.path.length > 0, `${where}: file node without path`);
      if (n.path && fileByPath.has(n.path)) errors.push(`${where}: path ${n.path} already belongs to ${fileByPath.get(n.path)!.id}`);
      if (n.path) fileByPath.set(n.path, n);
    }
    if (n.code !== undefined) {
      need(typeof n.code === "string", `${where}: code must be a string`);
      if (typeof n.code === "string" && n.code.split("\n").length > 20) warnings.push(`${where}: code excerpt longer than 20 lines`);
    }
    if (n.evidence !== undefined) checkEvidence(n.evidence, where, false, errors);
  }
  for (const n of graph.nodes) {
    const seen = new Set<string>();
    let cur: Node | undefined = n;
    while (cur && cur.parent) {
      if (seen.has(cur.id)) {
        errors.push(`parent cycle at ${n.id}`);
        break;
      }
      seen.add(cur.id);
      cur = byId.get(cur.parent);
    }
  }
  const isAncestor = (a: string, b: string): boolean => {
    let cur = byId.get(b);
    for (let i = 0; cur && cur.parent && i < 64; i++) {
      if (cur.parent === a) return true;
      cur = byId.get(cur.parent);
    }
    return false;
  };

  // edges
  const edgeKeys = new Set<string>();
  const degree = new Map<string, number>();
  for (const [i, e] of graph.edges.entries()) {
    const where = `edge #${i} ${e.from} -> ${e.to}`;
    need(byId.has(e.from), `${where}: unknown from`);
    need(byId.has(e.to), `${where}: unknown to`);
    need(e.from !== e.to, `${where}: self edge`);
    if (byId.has(e.from) && byId.has(e.to) && (isAncestor(e.from, e.to) || isAncestor(e.to, e.from))) {
      errors.push(`${where}: connects a node to its own ancestor, which no view can draw`);
    }
    need(EDGE_KIND_SET.has(e.kind), `${where}: bad kind ${e.kind}`);
    need(STATUS_SET.has(e.status), `${where}: bad status ${e.status}`);
    need(Array.isArray(e.concepts), `${where}: concepts missing`);
    for (const c of e.concepts ?? []) {
      if (!conceptIds.has(c)) errors.push(`${where}: unknown concept ${c}`);
      else conceptUse.set(c, (conceptUse.get(c) ?? 0) + 1);
    }
    if (e.label !== undefined) need(typeof e.label === "string", `${where}: label must be a string`);
    if (e.inferred !== undefined) need(typeof e.inferred === "string" && e.inferred.trim().length > 0, `${where}: inferred must say what the claim depends on`);
    checkEvidence(e.evidence, where, true, errors);
    const key = `${e.from}|${e.to}|${e.kind}`;
    if (edgeKeys.has(key)) warnings.push(`${where}: duplicate edge`);
    edgeKeys.add(key);
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  }
  for (const [c, uses] of conceptUse) if (uses < 2) warnings.push(`concept ${c} used ${uses} time(s)`);
  for (const n of graph.nodes.filter((x) => x.status === "unchanged" && !childCount.has(x.id))) {
    if (!degree.has(n.id)) warnings.push(`context node ${n.id} has no edges`);
  }
  for (const n of graph.nodes.filter((x) => !childCount.has(x.id) && Array.isArray(x.concepts) && x.concepts.length === 0)) {
    warnings.push(`node ${n.id} has no concept; Lanes puts it in an "Other" lane away from its connections`);
  }
  const unchangedShare = graph.nodes.filter((n) => n.status === "unchanged").length / graph.nodes.length;
  if (unchangedShare > 0.3) warnings.push(`unchanged nodes are ${(unchangedShare * 100).toFixed(0)}% of nodes; keep context to about a quarter`);

  // highlights
  need(graph.highlights.length >= 1, "no highlights: the story needs at least one step");
  if (graph.highlights.length > 7) warnings.push(`${graph.highlights.length} highlights; the contract allows 7`);
  for (const [i, h] of graph.highlights.entries()) {
    const where = `highlight #${i + 1}${h.title ? ` "${h.title}"` : ""}`;
    need(typeof h.title === "string" && h.title.length > 0, `${where}: title missing`);
    if (h.title?.length > 60) warnings.push(`${where}: title longer than 60 chars`);
    need(typeof h.description === "string" && h.description.trim().length > 0, `${where}: description missing`);
    need(Array.isArray(h.nodeIds) && h.nodeIds.length > 0, `${where}: nodeIds empty`);
    if (h.nodeIds?.length > 8) warnings.push(`${where}: ${h.nodeIds.length} nodeIds; the contract allows 8`);
    for (const id of h.nodeIds ?? []) if (!byId.has(id)) errors.push(`${where}: unknown node ${id}`);
    if (h.inferred !== undefined) need(typeof h.inferred === "string" && h.inferred.trim().length > 0, `${where}: inferred must say what the claim depends on`);
    checkEvidence(h.evidence, where, true, errors);
  }

  checkChangeAnalysis(graph, work, errors, warnings);
  checkPseudocode(graph, errors, warnings);
  scanStrings(graph, "graph", errors);

  // against GitHub, the diff and the code
  const checked = { files: 0, excerpts: 0, evidence: 0 };
  if (work) {
    const gh = work.pr;
    const expect: Record<string, unknown> = {
      number: gh.number,
      title: gh.title,
      url: gh.url,
      author: gh.author,
      state: gh.state,
      isDraft: gh.isDraft,
      mergedAt: gh.mergedAt,
      baseRef: gh.baseRefName,
      headSha: gh.headSha,
      baseSha: gh.baseSha,
      additions: gh.additions,
      deletions: gh.deletions,
      changedFiles: gh.changedFiles,
    };
    for (const [k, v] of Object.entries(expect)) {
      if (p[k] !== v) errors.push(`pr.${k} is ${JSON.stringify(p[k])}, GitHub says ${JSON.stringify(v)}`);
    }

    const ghPaths = new Set<string>();
    for (const f of countedFiles(gh, work.diff)) {
      ghPaths.add(f.path);
      const n = fileByPath.get(f.path);
      const want: Status = GH_STATUS[f.status] ?? "modified";
      if (!n) {
        errors.push(`changed file missing from the graph: ${f.path} (${f.status}, +${f.additions} −${f.deletions})`);
        continue;
      }
      checked.files++;
      if (n.status !== want) errors.push(`node ${n.id}: status ${n.status}, GitHub says ${f.status} (→ ${want})`);
      if (n.lines && (n.lines.added !== f.additions || n.lines.removed !== f.deletions)) {
        errors.push(`node ${n.id}: lines +${n.lines.added} −${n.lines.removed}, ${f.countedFromDiff ? "the diff says (GitHub lists +0 −0)" : "GitHub says"} +${f.additions} −${f.deletions}`);
      }
      if ((f.previousPath ?? undefined) !== (n.previousPath ?? undefined)) {
        errors.push(`node ${n.id}: previousPath ${JSON.stringify(n.previousPath)}, GitHub says ${JSON.stringify(f.previousPath)}`);
      }
    }
    for (const [path, n] of fileByPath) {
      if (n.status !== "unchanged" && !ghPaths.has(path)) errors.push(`node ${n.id}: marked ${n.status} but ${path} is not among the PR's changed files`);
    }

    const diffFiles = parseDiff(work.diff);
    const fileOf = (n: Node): string | null => {
      for (let cur: Node | undefined = n; cur; cur = cur.parent ? byId.get(cur.parent) : undefined) {
        if (cur.path && FILE_KIND_SET.has(cur.kind)) return cur.path;
      }
      return null;
    };
    for (const n of graph.nodes) {
      if (typeof n.code !== "string") continue;
      const path = fileOf(n);
      const d = path ? diffFiles.get(path) : undefined;
      if (!d) {
        errors.push(`node ${n.id}: code excerpt but ${path ? `no diff for ${path}` : "no file ancestor to take it from"}`);
        continue;
      }
      const have = new Set(d.lines);
      const bad = n.code.split("\n").filter((l) => l !== "" && !l.startsWith("@@") && !l.startsWith("\\") && !have.has(l));
      const ranges = excerptRanges(n.code);
      const hits = ranges.map((r) => excerptMatches(d.lines, r).length);
      if (bad.length) errors.push(`node ${n.id}: ${bad.length} code line(s) not in the diff of ${path}, e.g. ${JSON.stringify(bad[0].slice(0, 80))}`);
      else if (hits.includes(0)) {
        const r = ranges[hits.indexOf(0)];
        errors.push(
          `node ${n.id}: code lines ${r.header ? `under ${JSON.stringify(r.header.slice(0, 40))} ` : ""}are not consecutive lines of one hunk in the diff of ${path}; copy each range from the diff (excerpt() in graph-kit)`,
        );
      } else {
        const many = hits.find((h) => h > 1);
        if (many) {
          warnings.push(`node ${n.id}: code matches ${many} places in the diff of ${path}; start it with its hunk's "@@" header so the page shows and numbers the right one`);
        }
        checked.excerpts++;
      }
    }

    const all: [Evidence, string][] = [
      ...graph.nodes.flatMap((n) => (n.evidence ?? []).map((e): [Evidence, string] => [e, `node ${n.id}`])),
      ...graph.edges.flatMap((e, i) => (e.evidence ?? []).map((ev): [Evidence, string] => [ev, `edge #${i} ${e.from} -> ${e.to}`])),
      ...graph.highlights.flatMap((h, i) => (h.evidence ?? []).map((ev): [Evidence, string] => [ev, `highlight #${i + 1}`])),
    ];
    for (const [ev, where] of all) {
      if (!ev?.path || !Number.isInteger(ev.line) || typeof ev.text !== "string") continue; // reported above
      const src = readAt(gh, ev.side, ev.path);
      if (src === null) errors.push(`${where}: evidence file ${ev.path} does not exist at the ${ev.side} commit`);
      else if (!lineHas(src, ev.line, ev.text)) {
        errors.push(`${where}: "${ev.text.slice(0, 60)}" is not on or near line ${ev.line} of ${ev.path} at the ${ev.side} commit`);
      } else checked.evidence++;
    }
  }

  const levels = [0, 1, 2, 3].map((l) => graph.nodes.filter((n) => n.level === l).length);
  const impact = errors.length === 0 ? createModel(graph).prImpact() : undefined;
  return { errors, warnings, checked: work ? checked : null, stats: { nodes: graph.nodes.length, edges: graph.edges.length, levels, concepts: [...conceptUse] }, impact };
}

const compiles = (src: string): boolean => {
  try {
    new RegExp(src);
    return true;
  } catch {
    return false;
  }
};

/** Checks that a pattern compiles as a POSIX extended regular expression (`git grep -E`). Returns an error message or null. */
function posixEreError(src: string): string | null {
  if (!src) return "pattern must not be empty";
  const r = spawnSync("grep", ["-E", src], { input: "", encoding: "utf8" });
  if (r.error) return compiles(src) ? null : "invalid regular expression";
  // GNU grep can warn about unsupported syntax and exit 1, just as it does for a clean no-match.
  const diagnostic = r.stderr.trim().split("\n")[0];
  if (r.status === 2 || diagnostic) return diagnostic || "invalid POSIX ERE";
  return null;
}

/** Optional change analysis: patterns (repeated changes) and migration (tool swaps); see SKILL.md. */
function checkChangeAnalysis(g: PrGraph, work: WorkData | null, errors: string[], warnings: string[]): void {
  const changed = work ? new Set(work.pr.files.map((f) => f.path)) : null;
  if (g.patterns !== undefined) {
    if (!Array.isArray(g.patterns)) errors.push("patterns must be an array");
    else {
      const ids = new Set<string>();
      g.patterns.forEach((p, i) => {
        const where = `pattern #${i + 1}${p?.id ? ` ${p.id}` : ""}`;
        if (!p || typeof p !== "object") {
          errors.push(`${where}: not an object`);
          return;
        }
        if (typeof p.id !== "string" || !/^[a-z][a-z0-9-]*$/.test(p.id)) errors.push(`${where}: id must be kebab-case`);
        else if (ids.has(p.id)) errors.push(`${where}: duplicate id`);
        ids.add(p.id);
        if (typeof p.name !== "string" || !p.name.trim()) errors.push(`${where}: name missing`);
        else if (p.name.length > 90) warnings.push(`${where}: name is longer than 90 chars`);
        if (p.label !== undefined && (typeof p.label !== "string" || !p.label.trim() || p.label.length > 32)) errors.push(`${where}: label must be 1–32 chars`);
        if (!VERDICT_SET.has(p.verdict)) errors.push(`${where}: verdict must be mechanical, check-once or port`);
        if (typeof p.summary !== "string" || !p.summary.trim()) errors.push(`${where}: summary missing`);
        const files = p.files ?? [];
        const match = p.match ?? [];
        if (!Array.isArray(files) || files.some((f) => typeof f !== "string")) errors.push(`${where}: files must be an array of paths`);
        else if (changed) for (const f of files) if (!changed.has(f)) errors.push(`${where}: ${f} is not a file the PR changes`);
        if (!Array.isArray(match)) errors.push(`${where}: match must be an array`);
        else {
          match.forEach((m, j) => {
            if (!m || typeof m.line !== "string" || !compiles(m.line)) errors.push(`${where}: match #${j + 1}.line must be a valid regular expression`);
            if (m?.path !== undefined && (typeof m.path !== "string" || !compiles(m.path))) errors.push(`${where}: match #${j + 1}.path must be a valid regular expression`);
          });
        }
        if (Array.isArray(files) && Array.isArray(match) && !files.length && !match.length) errors.push(`${where}: needs files or match`);
      });
    }
  }
  if (g.migration !== undefined) {
    const m = g.migration;
    if (!m || typeof m !== "object") {
      errors.push("migration must be an object");
      return;
    }
    for (const side of ["from", "to"] as const) {
      const list = m[side];
      if (!Array.isArray(list) || !list.length) errors.push(`migration.${side} must list at least one tool`);
      else {
        list.forEach((t, i) => {
          if (!t || typeof t.tool !== "string" || !t.tool.trim()) errors.push(`migration.${side} #${i + 1}: tool missing`);
          if (!t || typeof t.match !== "string" || !compiles(t.match)) errors.push(`migration.${side} #${i + 1}: match must be a valid regular expression`);
        });
      }
    }
    if (m.leftovers !== undefined) {
      const l = m.leftovers;
      if (!l || typeof l.match !== "string") errors.push("migration.leftovers.match must be a valid POSIX extended regular expression");
      else {
        const ereErr = posixEreError(l.match);
        if (ereErr) errors.push(`migration.leftovers.match must be a valid POSIX extended regular expression (${ereErr})`);
        else if (/(^|[^\\])(\\\\)*\\[bBdDwWsS]/.test(l.match)) {
          warnings.push("migration.leftovers.match uses PCRE escape(s) such as \\b/\\d/\\w/\\s that POSIX ERE (`git grep -E`) does not support portably");
        }
      }
      if (l && l.paths !== undefined && (!Array.isArray(l.paths) || l.paths.some((p) => typeof p !== "string"))) {
        errors.push("migration.leftovers.paths must be an array of pathspecs");
      }
    }
  }
}

// Code excerpts: ranges of a file's diff, "@@" hunk headers between them.
interface ExcerptRange {
  header: string | null;
  lines: string[];
}

/** An excerpt's ranges: the lines after each "@@" header (or before the first), with that header. */
function excerptRanges(code: string): ExcerptRange[] {
  const out: ExcerptRange[] = [{ header: null, lines: [] }];
  for (const l of code.replace(/\s+$/, "").split("\n")) {
    if (l.startsWith("@@")) out.push({ header: l, lines: [] });
    else if (!l.startsWith("\\")) out[out.length - 1].lines.push(l);
  }
  return out.filter((r) => r.lines.length);
}

const hunkAt = (header: string | null): string | null => /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(header ?? "")?.slice(1, 3).join(",") ?? null;

/** Where a range occurs in a file's diff lines as consecutive lines of one hunk (the hunk its header names, when it
 *  has one): the index of each occurrence. A blank excerpt line stands for a blank context line. */
function excerptMatches(lines: string[], range: ExcerptRange): number[] {
  const want = hunkAt(range.header);
  const hits: number[] = [];
  let hunk: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith("@@")) {
      hunk = hunkAt(lines[i]);
      continue;
    }
    if (want && hunk !== want) continue;
    let j = 0;
    while (
      j < range.lines.length &&
      i + j < lines.length &&
      !lines[i + j].startsWith("@@") &&
      (lines[i + j] === range.lines[j] || (range.lines[j] === "" && lines[i + j] === " "))
    ) {
      j++;
    }
    if (j === range.lines.length) hits.push(i);
  }
  return hits;
}

// Pseudocode: a diff of pseudocode per scope (see Pseudocode in SKILL.md). The page shows it with nothing around it.
const PSEUDO_MAX = { pr: 24, concept: 16, node: 16 }; // lines
const PSEUDO_WIDTH = { pr: 80, concept: 64, node: 64 }; // characters: the PR's block is one wide column, the rest two abreast

function checkPseudoText(text: unknown, where: string, max: number, errors: string[], warnings: string[], width = PSEUDO_WIDTH.node): void {
  if (typeof text !== "string" || !text.trim()) {
    errors.push(`${where}: pseudocode must be a non-empty string`);
    return;
  }
  const lines = text.replace(/\s+$/, "").split("\n");
  const bad = lines.filter((l) => !/^[-+ ]/.test(l));
  if (bad.length) {
    errors.push(`${where}: every pseudocode line starts with "+", "-" or " ", a blank line too (${bad.length} do not, e.g. ${JSON.stringify(bad[0].slice(0, 60))})`);
  }
  const tabs = lines.filter((l) => l.includes("\t")).length;
  if (tabs) errors.push(`${where}: ${tabs} pseudocode line(s) contain a tab; indent with spaces`);
  if (!lines.some((l) => l[0] === "+" || l[0] === "-")) warnings.push(`${where}: pseudocode has no "+" or "-" line, so it shows no change`);
  if (lines.length > max) warnings.push(`${where}: pseudocode has ${lines.length} lines; keep it to ${max}`);
  const long = lines.filter((l) => l.length > width).length;
  if (long) warnings.push(`${where}: ${long} pseudocode line(s) longer than ${width} characters (the marker included) wrap on the page`);
}

function checkPseudocode(g: PrGraph, errors: string[], warnings: string[]): void {
  const has = (x: unknown): boolean => x !== undefined;
  if (has(g.pr.pseudocode)) checkPseudoText(g.pr.pseudocode, "pr", PSEUDO_MAX.pr, errors, warnings, PSEUDO_WIDTH.pr);
  for (const c of g.concepts) if (has(c.pseudocode)) checkPseudoText(c.pseudocode, `concept ${c.id}`, PSEUDO_MAX.concept, errors, warnings);
  for (const n of g.nodes) {
    if (!has(n.pseudocode)) continue;
    checkPseudoText(n.pseudocode, `node ${n.id}`, PSEUDO_MAX.node, errors, warnings);
    if (n.status === "unchanged") warnings.push(`node ${n.id}: pseudocode on an unchanged box; the Pseudocode view ignores it and shows changed boxes only`);
    else if (n.level === 3) warnings.push(`node ${n.id}: pseudocode on a symbol; the Code level shows its code instead`);
  }
  const any = has(g.pr.pseudocode) || g.concepts.some((c) => has(c.pseudocode)) || g.nodes.some((n) => has(n.pseudocode));
  if (!has(g.pr.pseudocode)) {
    warnings.push(any ? "pr.pseudocode missing: the page shows the Pseudocode view only with it" : "no pseudocode: the page has no Pseudocode view (see Pseudocode in SKILL.md)");
    return;
  }
  const list = (xs: string[]): string => `${xs.slice(0, 4).join(", ")}${xs.length > 4 ? `, … (${xs.length - 4} more)` : ""}`;
  const concepts = g.concepts.filter((c) => !has(c.pseudocode)).map((c) => c.id);
  if (concepts.length) warnings.push(`pseudocode missing on ${concepts.length} concept(s): ${list(concepts)}; the Concepts level shows their services instead`);
  const boxes = g.nodes.filter((n) => n.level <= 1 && n.status !== "unchanged" && !has(n.pseudocode)).map((n) => n.id);
  if (boxes.length) warnings.push(`pseudocode missing on ${boxes.length} changed service or module box(es): ${list(boxes)}; the Pseudocode view shows what is inside them instead`);
}

export function printReport(file: string, { errors, warnings, stats, checked, impact }: ValidationReport): void {
  console.log(`${file}: ${errors.length} error(s), ${warnings.length} warning(s)`);
  if (stats) console.log(`  nodes ${stats.nodes} (levels 0/1/2/3: ${stats.levels.join("/")}), edges ${stats.edges}, concepts ${stats.concepts.map(([c, n]) => `${c}:${n}`).join(" ")}`);
  if (impact?.headline) console.log(`  impact: ${impact.headline} — ${impact.detail}`);
  if (checked) console.log(`  checked against GitHub and the code: ${checked.files} files, ${checked.excerpts} code excerpts, ${checked.evidence} evidence lines`);
  else console.log("  NOT checked against GitHub or the code (no --work)");
  for (const e of errors) console.log(`  ERROR ${e}`);
  for (const w of warnings) console.log(`  warn  ${w}`);
}

export function loadWork(dir: string): WorkData {
  return {
    pr: JSON.parse(readFileSync(join(dir, "pr.json"), "utf8")) as PrSnapshot,
    diff: readFileSync(join(dir, "pr.diff"), "utf8"),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, strict: true, options: { work: { type: "string" } } });
  } catch (e) {
    console.error(`${(e as Error).message}\nusage: node app/validate.ts <graph.json> [--work <dir>]`);
    process.exit(2);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) {
    console.error("usage: node app/validate.ts <graph.json> [--work <dir>]");
    process.exit(2);
  }
  let g: unknown;
  try {
    g = JSON.parse(readFileSync(positionals[0], "utf8"));
  } catch (e) {
    console.log(`${positionals[0]}: cannot read: ${(e as Error).message}`);
    process.exit(1);
  }
  const report = validateGraph(g, values.work ? loadWork(values.work) : null);
  printReport(positionals[0], report);
  process.exit(report.errors.length ? 1 : 0);
}
