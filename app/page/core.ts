/* Core for the interactive PR review. Bundled into the standalone page with app.ts by Vite and inlined by app/build.ts.
 *
 *   const model = createModel(loadData());
 *   const view = model.view({ level: 2, concept: "database" });
 *   view.leaves / view.containers / view.edges / view.state.get(id)
 *   model.view({ level: 2, stacked: true })   // repeated files replaced by their stack boxes (needs change analysis)
 *   model.view({ level: 2, concept: "database", hideOthers: true })  // only the lens's boxes and their context
 *   model.view({ level: -1 })                 // Concepts: one box per concept holding the services whose primary
 *                                             // concept it is (the level every view shows above Services)
 *
 * The data contract is app/pr-graph.ts and SKILL.md.
 */
import { unitOf } from "../lib/change-rules.ts";
import type { ChangeAnalysis } from "../lib/change-types.ts";
import { PR_STATES, STATUSES, type Concept, type EdgeKind, type LineCounts, type PrGraph, type PrState, type Status } from "../pr-graph.ts";
import { createScope, type RuntimeScope } from "./scope.ts";

export interface StatusMeta {
  id: Status;
  label: string;
  glyph: string;
  order: number;
}

export interface LevelInfo {
  level: number;
  label: string;
  hint: string;
}

export type StatusCounts = Record<Status, number>;

export interface CleanEvidence {
  path: string;
  side: "head" | "base" | null;
  line: number | null;
  text: string;
}

export interface CleanPr {
  number: number;
  title: string;
  url: string;
  author: string;
  state: PrState | null;
  isDraft: boolean;
  mergedAt: string | null;
  baseRef: string;
  headSha: string | null;
  baseSha: string | null;
  additions: number;
  deletions: number;
  changedFiles: number;
  summary: string;
  pseudocode?: string;
}

export interface ModelNode {
  id: string;
  parent: string | null;
  level: number;
  kind: string;
  label: string;
  status: Status;
  concepts: string[];
  summary: string;
  path?: string;
  previousPath?: string;
  language?: string;
  lines?: LineCounts;
  code?: string;
  pseudocode?: string;
  evidence: CleanEvidence[];
  synthetic?: boolean;
  members?: string[];
  pattern?: string | null;
  concept?: string | null;
  conceptNode?: string;
  children: ModelNode[];
  ancestors: string[];
  conceptsDeep: Set<string>;
  leafCounts: StatusCounts;
  fileCounts: StatusCounts;
  linesTotal: LineCounts;
  changedDeep: boolean;
  descendantCount: number;
  primaryConcept: string | null;
  allStacked?: boolean;
}

export interface ModelEdge {
  index: number;
  from: string;
  to: string;
  kind: string;
  status: Status;
  label?: string;
  concepts: string[];
  evidence: CleanEvidence[];
  inferred: string | null;
}

export interface ModelHighlight {
  title: string;
  description: string;
  nodeIds: string[];
  evidence: CleanEvidence[];
  inferred: string | null;
}

export interface AggregatedEdge {
  id: string;
  from: string;
  to: string;
  edges: ModelEdge[];
  kinds: string[];
  labels: string[];
  concepts: string[];
  status: Status;
  matched: boolean;
  count: number;
  remote: boolean;
  kind: string;
  inferredCount: number;
}

export type MatchState = "match" | "context" | "none";

export interface ViewOptions {
  level?: number;
  concept?: string;
  includeContext?: boolean;
  stacked?: boolean;
  /** Under a concept lens, drop the boxes outside it (state "none"); containers left without boxes become boxes. */
  hideOthers?: boolean;
}

export interface ViewProjection {
  level: number;
  concept: string;
  includeContext: boolean;
  stacked: boolean;
  /** Whether boxes outside the lens were dropped (hideOthers under a concept other than "all"). */
  hideOthers: boolean;
  /** Visible nodes without visible children (the boxes of a flat diagram). */
  leaves: ModelNode[];
  /** Visible nodes with visible children (the frames of a nested diagram). */
  containers: ModelNode[];
  nodes: ModelNode[];
  edges: AggregatedEdge[];
  visible: Set<string>;
  isContainer: Set<string>;
  /** The nesting: each container's visible children, in data order. */
  kids: Map<string, string[]>;
  /** Visible nodes with no visible ancestor, in data order. */
  roots: string[];
  state: Map<string, MatchState>;
  /** The visible box that stands for a node: itself, else (with repeats stacked) its stack, else its nearest visible
   *  ancestor; null when none is visible. */
  rep: (id: string) => string | null;
  stats: StatusCounts;
}

export interface PrModel {
  data: PrGraph;
  pr: CleanPr;
  highlights: ModelHighlight[];
  nodes: Map<string, ModelNode>;
  roots: ModelNode[];
  edges: ModelEdge[];
  concepts: Concept[];
  conceptById: Map<string, Concept>;
  levels: LevelInfo[];
  minLevel: number;
  conceptNodes: ModelNode[];
  stacks: ModelNode[];
  stackGroup: ModelNode | null;
  stackOf: (id: string) => string | null;
  maxLevel: number;
  totals: { nodes: StatusCounts; files: StatusCounts };
  node: (id: string) => ModelNode | undefined;
  descendants: (id: string) => ModelNode[];
  edgesTouching: (id: string) => ModelEdge[];
  isDescendantOrSelf: (id: string, ancestorId: string) => boolean;
  nodeMatches: (n: ModelNode, concept: string) => boolean;
  edgeMatches: (e: ModelEdge, concept: string) => boolean;
  view: (opts?: ViewOptions) => ViewProjection;
  neighbors: (v: ViewProjection, id: string) => AggregatedEdge[];
  /** Runtime reachability and scope (app/page/scope.ts). */
  scope: RuntimeScope;
}

export const STATUS: Record<Status, StatusMeta> = {
  added: { id: "added", label: "Added", glyph: "+", order: 0 },
  modified: { id: "modified", label: "Modified", glyph: "~", order: 1 },
  removed: { id: "removed", label: "Removed", glyph: "−", order: 2 },
  unchanged: { id: "unchanged", label: "Context", glyph: "·", order: 3 },
};
export const STATUS_IDS: readonly Status[] = STATUSES;

const CONCEPT_LEVEL: LevelInfo = { level: -1, label: "Concepts", hint: "One box per concept, holding the services it is the main concept of" };
export const LEVELS: LevelInfo[] = [
  { level: 0, label: "Services", hint: "Deployables, data stores, queues and infra" },
  { level: 1, label: "Modules", hint: "Feature folders and package areas" },
  { level: 2, label: "Files", hint: "Every changed file" },
  { level: 3, label: "Symbols", hint: "Functions, components, routes, tables" },
];

export const ALL_CONCEPT: Concept = { id: "all", label: "All", description: "Every change in the PR" };
/** Label and hint of a detail level, the Concepts level (-1) included. */
export const levelInfo = (level: number): LevelInfo =>
  level === -1 ? CONCEPT_LEVEL : LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level))];

export const EDGE_KIND_LABEL: Record<EdgeKind, string> = {
  calls: "calls",
  imports: "imports",
  renders: "renders",
  "reads-state": "reads state",
  http: "HTTP",
  queue: "queue",
  "db-read": "reads DB",
  "db-write": "writes DB",
  deploys: "deploys",
  configures: "configures",
  tests: "tests",
};
/** Edge kinds that cross a process boundary. */
export const REMOTE_EDGE_KINDS = new Set<string>(["http", "queue", "db-read", "db-write"]);

export function loadData(elementId = "pr-data"): PrGraph {
  const el = document.getElementById(elementId);
  if (!el) throw new Error(`#${elementId} not found`);
  return JSON.parse(el.textContent ?? "") as PrGraph;
}

/** The change analysis (app/lib/changes.ts), or null when the page was built without one. */
export function loadChanges(elementId = "pr-changes"): ChangeAnalysis | null {
  const el = document.getElementById(elementId);
  if (!el) return null;
  try {
    const c = JSON.parse(el.textContent ?? "null") as ChangeAnalysis | null;
    if (!c || typeof c !== "object" || !Array.isArray(c.files)) return null;
    for (const f of c.files) f.unit ??= unitOf(f); // an analysis saved before files carried their group (tests/cases)
    return c;
  } catch {
    return null;
  }
}

export function combineStatus(statuses: Status[]): Status {
  const set = new Set(statuses);
  if (set.size === 1) return statuses[0];
  if (set.size === 0) return "unchanged";
  return "modified";
}

function emptyCounts(): StatusCounts {
  return { added: 0, modified: 0, removed: 0, unchanged: 0 };
}

// ---------- input hygiene: the page interpolates graph data into HTML and SVG, so every field gets its type here ----------
const num = (x: unknown): number => {
  const v = Number(x);
  return Number.isFinite(v) ? v : 0;
};
/** A non-negative integer (line counts, totals); anything else is 0. */
export const count = (x: unknown): number => Math.max(0, Math.round(num(x)));
const str = (s: unknown): string => (typeof s === "string" ? s : s == null ? "" : String(s));
const statusOf = (s: unknown): Status =>
  typeof s === "string" && Object.prototype.hasOwnProperty.call(STATUS, s) ? (s as Status) : "unchanged";
const strList = (a: unknown): string[] => (Array.isArray(a) ? a.map(str) : []);
/** A claim's dependency, or null. */
const inferredOf = (x: unknown): string | null => (typeof x === "string" && x.trim() ? x.trim() : null);

/** Evidence entries with a path; side is "head", "base" or null (unknown: shown, never linked); line is a positive integer or null. */
function cleanEvidence(list: unknown): CleanEvidence[] {
  if (!Array.isArray(list)) return [];
  const out: CleanEvidence[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const ev = raw as Record<string, unknown>;
    const path = typeof ev.path === "string" ? ev.path.trim() : "";
    if (!path) continue;
    const line = Number(ev.line);
    out.push({
      path,
      side: ev.side === "base" ? "base" : ev.side === "head" ? "head" : null,
      line: Number.isInteger(line) && line > 0 ? line : null,
      text: str(ev.text),
    });
  }
  return out;
}

function cleanNode(rawObj: unknown): Omit<
  ModelNode,
  "children" | "ancestors" | "conceptsDeep" | "leafCounts" | "fileCounts" | "linesTotal" | "changedDeep" | "descendantCount" | "primaryConcept"
> {
  const raw = rawObj as Record<string, unknown>;
  const rawLines = raw.lines && typeof raw.lines === "object" ? (raw.lines as Record<string, unknown>) : null;
  const lines = rawLines ? { added: count(rawLines.added), removed: count(rawLines.removed) } : undefined;
  return {
    ...(raw as Record<string, unknown>),
    id: str(raw.id),
    parent: raw.parent == null || raw.parent === "" ? null : str(raw.parent),
    level: Math.max(0, Math.min(3, Math.round(num(raw.level)))),
    kind: str(raw.kind),
    label: str(raw.label),
    status: statusOf(raw.status),
    concepts: strList(raw.concepts),
    summary: str(raw.summary),
    path: typeof raw.path === "string" && raw.path ? raw.path : undefined,
    previousPath: typeof raw.previousPath === "string" && raw.previousPath ? raw.previousPath : undefined,
    language: raw.language == null ? undefined : str(raw.language),
    lines,
    code: raw.code == null || raw.code === "" ? undefined : str(raw.code),
    pseudocode: typeof raw.pseudocode === "string" ? raw.pseudocode : undefined,
    evidence: cleanEvidence(raw.evidence),
  };
}

const PR_STATE_SET = new Set<string>(PR_STATES);

function cleanPr(raw: unknown): CleanPr {
  const pr = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    ...(pr as Record<string, unknown>),
    number: count(pr.number),
    title: str(pr.title),
    url: str(pr.url),
    author: str(pr.author),
    state: typeof pr.state === "string" && PR_STATE_SET.has(pr.state) ? (pr.state as PrState) : null,
    isDraft: pr.isDraft === true,
    mergedAt: typeof pr.mergedAt === "string" && pr.mergedAt ? pr.mergedAt : null,
    baseRef: str(pr.baseRef),
    headSha: isSha(pr.headSha) ? pr.headSha.toLowerCase() : null,
    baseSha: isSha(pr.baseSha) ? pr.baseSha.toLowerCase() : null,
    additions: count(pr.additions),
    deletions: count(pr.deletions),
    changedFiles: count(pr.changedFiles),
    summary: str(pr.summary),
    pseudocode: typeof pr.pseudocode === "string" ? pr.pseudocode : undefined,
  };
}

export function createModel(data: PrGraph, changes: ChangeAnalysis | null = null): PrModel {
  const order = new Map<string, number>();
  const nodes = new Map<string, ModelNode>();
  (Array.isArray(data.nodes) ? data.nodes : [])
    .filter((n) => n && typeof n === "object")
    .forEach((raw0, i) => {
      const raw = cleanNode(raw0);
      order.set(raw.id, i);
      nodes.set(raw.id, {
        ...raw,
        children: [],
        ancestors: [],
        conceptsDeep: new Set<string>(),
        leafCounts: emptyCounts(),
        fileCounts: emptyCounts(),
        linesTotal: { added: 0, removed: 0 },
        changedDeep: false,
        descendantCount: 0,
        primaryConcept: null,
      });
    });
  // Break any parent cycles before wiring children/ancestors so malformed graphs never loop in rollups.
  for (const n of nodes.values()) {
    const seen = new Set<string>([n.id]);
    let p = n.parent ? nodes.get(n.parent) ?? null : null;
    while (p && !seen.has(p.id)) {
      seen.add(p.id);
      p = p.parent ? nodes.get(p.parent) ?? null : null;
    }
    if (p) n.parent = null;
  }
  for (const n of nodes.values()) {
    if (n.parent && nodes.has(n.parent)) nodes.get(n.parent)!.children.push(n);
  }
  const roots = [...nodes.values()].filter((n) => !n.parent || !nodes.has(n.parent));
  for (const n of nodes.values()) {
    let p = n.parent ? nodes.get(n.parent) ?? null : null;
    while (p) {
      n.ancestors.unshift(p.id);
      p = p.parent ? nodes.get(p.parent) ?? null : null;
    }
  }

  // Post-order rollups: concepts, leaf/file status counts, lines.
  function roll(n: ModelNode): void {
    n.conceptsDeep = new Set(n.concepts || []);
    n.leafCounts = emptyCounts();
    n.fileCounts = emptyCounts();
    let added = 0;
    let removed = 0;
    for (const c of n.children) {
      roll(c);
      c.conceptsDeep.forEach((x) => n.conceptsDeep.add(x));
      for (const s of STATUS_IDS) {
        n.leafCounts[s] += c.leafCounts[s];
        n.fileCounts[s] += c.fileCounts[s];
      }
      added += c.linesTotal.added;
      removed += c.linesTotal.removed;
    }
    if (n.children.length === 0) n.leafCounts[n.status] += 1;
    if (n.level === 2) n.fileCounts[n.status] += 1;
    n.linesTotal = n.lines ? { added: n.lines.added, removed: n.lines.removed } : { added, removed };
    n.changedDeep = n.status !== "unchanged" || n.children.some((c) => c.changedDeep);
    n.descendantCount = n.children.reduce((sum, c) => sum + 1 + c.descendantCount, 0);
  }
  roots.forEach(roll);

  // Primary concept: own first concept, else the most common among descendants (data order breaks ties).
  const dataConcepts: Concept[] = (Array.isArray(data.concepts) ? data.concepts : [])
    .filter((c) => c && typeof c === "object")
    .map((c) => ({ ...c, id: str(c.id), label: str(c.label), description: str(c.description) }));
  const conceptOrder = new Map<string, number>(dataConcepts.map((c, i) => [c.id, i]));
  function tally(n: ModelNode, acc: Map<string, number>): Map<string, number> {
    for (const c of n.concepts || []) acc.set(c, (acc.get(c) || 0) + 1);
    n.children.forEach((ch) => tally(ch, acc));
    return acc;
  }
  for (const n of nodes.values()) {
    if (n.concepts && n.concepts.length) n.primaryConcept = n.concepts[0];
    else {
      const acc = tally(n, new Map());
      let best: [string, number] | null = null;
      for (const [c, cnt] of acc) {
        if (
          !best ||
          cnt > best[1] ||
          (cnt === best[1] && (conceptOrder.get(c) ?? 99) < (conceptOrder.get(best[0]) ?? 99))
        ) {
          best = [c, cnt];
        }
      }
      n.primaryConcept = best ? best[0] : null;
    }
  }

  // ---------- stacks: repeated files grouped into one box each (Map's "Stack repeats"), under a synthetic root ----------
  // Synthetic nodes live in `nodes` (the inspector and edges find them) but outside `roots` and the totals; only a
  // stacked view shows them, and it hides their member files instead.
  const memberStack = new Map<string, string>(); // file node id -> stack id
  const stackList: ModelNode[] = [];
  let stackGroup: ModelNode | null = null;
  const byPath = new Map<string, ModelNode>(
    [...nodes.values()].filter((n): n is ModelNode & { path: string } => n.level === 2 && Boolean(n.path)).map((n) => [n.path, n]),
  );
  for (const raw of changes && Array.isArray(changes.stacks) ? changes.stacks : []) {
    const members = strList(raw && raw.members)
      .map((p) => byPath.get(p))
      .filter((m): m is ModelNode => Boolean(m && !memberStack.has(m.id)));
    const id = str(raw && raw.id);
    if (members.length < 2 || !id || nodes.has(id)) continue;
    if (!stackGroup) {
      stackGroup = {
        id: "stacks",
        parent: null,
        level: 0,
        kind: "stack-group",
        label: "Repeated changes",
        status: "modified",
        concepts: [],
        summary: "Files whose change repeats one done elsewhere, one box per file name or pattern.",
        evidence: [],
        synthetic: true,
        children: [],
        ancestors: [],
        conceptsDeep: new Set<string>(),
        leafCounts: emptyCounts(),
        fileCounts: emptyCounts(),
        linesTotal: { added: 0, removed: 0 },
        changedDeep: true,
        descendantCount: 0,
        primaryConcept: null,
      };
      if (nodes.has(stackGroup.id)) stackGroup.id = "stacks~";
      nodes.set(stackGroup.id, stackGroup);
      order.set(stackGroup.id, order.size);
    }
    const counts = emptyCounts();
    members.forEach((m) => (counts[m.status] += 1));
    const concepts = [...new Set(members.flatMap((m) => m.concepts || []))].sort((a, b) => (conceptOrder.get(a) ?? 99) - (conceptOrder.get(b) ?? 99));
    const prim = new Map<string, number>();
    members.forEach((m) => {
      if (m.primaryConcept) prim.set(m.primaryConcept, (prim.get(m.primaryConcept) || 0) + 1);
    });
    const combinedStatus = combineStatus(members.map((m) => m.status));
    const st: ModelNode = {
      id,
      parent: stackGroup.id,
      level: 2,
      kind: "stack",
      label: str(raw.title),
      status: combinedStatus,
      concepts,
      summary: str(raw.summary),
      evidence: [],
      synthetic: true,
      children: [],
      ancestors: [stackGroup.id],
      members: members.map((m) => m.id),
      pattern: raw.pattern ? str(raw.pattern) : null,
      conceptsDeep: new Set(members.flatMap((m) => [...m.conceptsDeep])),
      leafCounts: { ...emptyCounts(), [combinedStatus]: 1 },
      fileCounts: counts,
      linesTotal: { added: members.reduce((a, m) => a + m.linesTotal.added, 0), removed: members.reduce((a, m) => a + m.linesTotal.removed, 0) },
      changedDeep: true,
      descendantCount: 0,
      primaryConcept: [...prim].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    };
    nodes.set(id, st);
    order.set(id, order.size);
    stackGroup.children.push(st);
    stackList.push(st);
    members.forEach((m) => memberStack.set(m.id, id));
  }
  if (stackGroup) {
    const g = stackGroup;
    g.status = combineStatus(g.children.map((c) => c.status));
    g.conceptsDeep = new Set(g.children.flatMap((c) => [...c.conceptsDeep]));
    g.leafCounts = emptyCounts();
    g.fileCounts = emptyCounts();
    for (const c of g.children) {
      for (const k of STATUS_IDS) {
        g.leafCounts[k] += c.leafCounts[k];
        g.fileCounts[k] += c.fileCounts[k];
      }
    }
    g.linesTotal = { added: g.children.reduce((a, c) => a + c.linesTotal.added, 0), removed: g.children.reduce((a, c) => a + c.linesTotal.removed, 0) };
    g.changedDeep = true;
    g.descendantCount = g.children.length;
    const prim = new Map<string, number>();
    g.children.forEach((c) => {
      if (c.primaryConcept) prim.set(c.primaryConcept, (prim.get(c.primaryConcept) || 0) + 1);
    });
    g.primaryConcept = [...prim].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }

  // ---------- concepts: the level above services ----------
  // One synthetic box per concept (data order), holding the top-level nodes whose primary concept it is; nodes without
  // one go to "Other". Concepts are the top ancestors of everything below them, so lifting, selection and the level
  // animation (boxes grow out of their concept) work as for any container. Like stacks, they stay out of the totals.
  const conceptNodes: ModelNode[] = [];
  {
    const groups = new Map<string | null, ModelNode[]>();
    for (const r of roots) {
      const cid = r.primaryConcept && conceptOrder.has(r.primaryConcept) ? r.primaryConcept : null;
      let list = groups.get(cid);
      if (!list) groups.set(cid, (list = []));
      list.push(r);
    }
    const ids: (string | null)[] = [...dataConcepts.map((c) => c.id).filter((c) => groups.has(c)), ...(groups.has(null) ? [null] : [])];
    for (const cid of ids) {
      const members = groups.get(cid)!;
      let id = cid === null ? "concept:~other" : `concept:${cid}`;
      while (nodes.has(id)) id += "~";
      const meta = cid === null ? null : dataConcepts.find((c) => c.id === cid) ?? null;
      const leafCounts = emptyCounts();
      const fileCounts = emptyCounts();
      for (const m of members) {
        for (const k of STATUS_IDS) {
          leafCounts[k] += m.leafCounts[k];
          fileCounts[k] += m.fileCounts[k];
        }
      }
      const cn: ModelNode = {
        id,
        parent: null,
        level: -1,
        kind: "concept",
        label: meta ? meta.label : "Other",
        status: combineStatus(members.map((m) => m.status)),
        concepts: cid ? [cid] : [],
        summary: meta ? meta.description : "Boxes without a concept.",
        evidence: [],
        synthetic: true,
        concept: cid,
        children: members,
        ancestors: [],
        conceptsDeep: new Set(cid ? [cid] : []),
        primaryConcept: cid,
        leafCounts,
        fileCounts,
        linesTotal: { added: members.reduce((a, m) => a + m.linesTotal.added, 0), removed: members.reduce((a, m) => a + m.linesTotal.removed, 0) },
        changedDeep: members.some((m) => m.changedDeep),
        descendantCount: members.reduce((a, m) => a + 1 + m.descendantCount, 0),
      };
      nodes.set(id, cn);
      order.set(id, order.size);
      conceptNodes.push(cn);
      for (const m of members) {
        m.conceptNode = id;
        const mark = (n: ModelNode): void => {
          n.ancestors.unshift(id);
          n.children.forEach(mark);
        };
        mark(m);
      }
    }
  }

  // A container whose every child is stacked (or such a container) disappears from a stacked view.
  function markStacked(n: ModelNode): void {
    n.children.forEach(markStacked);
    n.allStacked = n.children.length > 0 && n.children.every((c) => memberStack.has(c.id) || Boolean(c.allStacked));
  }
  roots.forEach(markStacked);

  /** The stack a node belongs to (itself or an ancestor is a stacked file), or null. */
  function stackOf(id: string): string | null {
    const n = nodes.get(id);
    if (!n) return null;
    if (memberStack.has(n.id)) return memberStack.get(n.id) ?? null;
    for (const a of n.ancestors) if (memberStack.has(a)) return memberStack.get(a) ?? null;
    return null;
  }

  const edges: ModelEdge[] = (Array.isArray(data.edges) ? data.edges : [])
    .filter((e) => e && typeof e === "object")
    .map((e, i) => ({
      ...e,
      index: i,
      from: str(e.from),
      to: str(e.to),
      kind: str(e.kind),
      status: statusOf(e.status),
      label: e.label == null || e.label === "" ? undefined : str(e.label),
      concepts: strList(e.concepts),
      evidence: cleanEvidence(e.evidence),
      inferred: inferredOf(e.inferred),
    }));
  const concepts: Concept[] = [ALL_CONCEPT, ...dataConcepts];
  const maxLevel = Math.max(0, ...[...nodes.values()].map((n) => n.level));
  const minLevel = conceptNodes.length ? -1 : 0;
  const highlights: ModelHighlight[] = (Array.isArray(data.highlights) ? data.highlights : [])
    .filter((h) => h && typeof h === "object")
    .map((h) => ({
      ...h,
      title: str(h.title),
      description: str(h.description),
      nodeIds: strList(h.nodeIds),
      evidence: cleanEvidence(h.evidence),
      inferred: inferredOf(h.inferred),
    }));

  const byOrder = (a: ModelNode, b: ModelNode): number => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);

  function node(id: string): ModelNode | undefined {
    return nodes.get(id);
  }

  function isDescendantOrSelf(id: string, ancestorId: string): boolean {
    if (id === ancestorId) return true;
    const n = nodes.get(id);
    return !!n && n.ancestors.includes(ancestorId);
  }

  function descendants(id: string): ModelNode[] {
    const out: ModelNode[] = [];
    const start = nodes.get(id);
    if (!start) return out;
    const walk = (n: ModelNode): void => {
      n.children.forEach((c) => {
        out.push(c);
        walk(c);
      });
    };
    walk(start);
    return out;
  }

  /** Original edges with at least one endpoint inside the subtree of `id`. */
  function edgesTouching(id: string): ModelEdge[] {
    return edges.filter((e) => isDescendantOrSelf(e.from, id) || isDescendantOrSelf(e.to, id));
  }

  function nodeMatches(n: ModelNode, concept: string): boolean {
    return concept === "all" || n.conceptsDeep.has(concept);
  }

  function edgeMatches(e: ModelEdge, concept: string): boolean {
    if (concept === "all") return true;
    if (e.concepts.includes(concept)) return true;
    const a = nodes.get(e.from);
    const b = nodes.get(e.to);
    return !!a && !!b && a.conceptsDeep.has(concept) && b.conceptsDeep.has(concept);
  }

  /**
   * Project the hierarchy to a detail level and a concept lens.
   * - leaves: visible nodes without visible children (the boxes of a flat diagram)
   * - containers: visible nodes with visible children (the frames of a nested diagram), with kids and roots
   * - edges: original edges lifted to their nearest visible endpoints and merged
   * - state: id -> "match" | "context" | "none" for every visible node
   * Options: includeContext=false drops unchanged nodes and every edge with an unchanged endpoint, so a hidden
   * context node never reaches the picture through an edge lifted onto its changed parent. hideOthers (under a lens)
   * then drops the boxes in state "none" and the connections that touch them; what stays keeps its state.
   */
  function view({ level, concept = "all", includeContext = true, stacked = false, hideOthers = false }: ViewOptions = {}): ViewProjection {
    const L = Math.max(minLevel, Math.min(maxLevel, level ?? maxLevel));
    const useStacks = !!(stacked && stackGroup) && L >= 0;
    const hide = hideOthers && concept !== "all";
    const walked: ModelNode[] = [];
    const visible = new Set<string>();
    function walk(n: ModelNode): void {
      if (n.level > L) return;
      if (useStacks && (memberStack.has(n.id) || n.allStacked)) return;
      if (!includeContext && !n.changedDeep) return;
      visible.add(n.id);
      walked.push(n);
      n.children.filter((c) => c.level <= L && (includeContext || c.changedDeep)).forEach(walk);
    }
    (L < 0 ? conceptNodes : useStacks && stackGroup ? [...roots, stackGroup] : roots).slice().sort(byOrder).forEach(walk);

    /** The box among `shown` that stands for a node (see ViewProjection.rep). A stacked file's stack is not among its
     *  ancestors, so it is tried first; concepts are every node's top ancestors. */
    const repIn = (shown: Set<string>, id: string): string | null => {
      const climb = (x: string | null): string | null => {
        let n = x ? nodes.get(x) ?? null : null;
        while (n && !shown.has(n.id)) n = n.parent ? nodes.get(n.parent) ?? null : n.conceptNode ? nodes.get(n.conceptNode) ?? null : null;
        return n ? n.id : null;
      };
      if (!nodes.has(id)) return null;
      const s = useStacks ? stackOf(id) : null;
      return (s && climb(s)) || climb(id);
    };
    const rep = (id: string): string | null => repIn(visible, id); // hideOthers below narrows `visible` in place

    const agg = new Map<string, AggregatedEdge>();
    for (const e of edges) {
      if (!includeContext) {
        const a = nodes.get(e.from);
        const b = nodes.get(e.to);
        if (!a || !b || !a.changedDeep || !b.changedDeep) continue;
      }
      const from = rep(e.from);
      const to = rep(e.to);
      if (!from || !to || from === to) continue;
      // An edge that only exists inside a box at this level is hidden; an edge from a container to its own
      // descendant is also dropped (it reads as a self-loop).
      if (isDescendantOrSelf(to, from) || isDescendantOrSelf(from, to)) continue;
      const key = `${from}→${to}`;
      let a = agg.get(key);
      if (!a) {
        a = { id: key, from, to, edges: [], kinds: [], labels: [], concepts: [], status: "unchanged", matched: false, count: 0, remote: false, kind: "", inferredCount: 0 };
        agg.set(key, a);
      }
      a.edges.push(e);
      if (!a.kinds.includes(e.kind)) a.kinds.push(e.kind);
      if (e.label && !a.labels.includes(e.label)) a.labels.push(e.label);
      for (const c of e.concepts) if (!a.concepts.includes(c)) a.concepts.push(c);
      if (edgeMatches(e, concept)) a.matched = true;
    }
    let aggEdges = [...agg.values()];
    for (const a of aggEdges) {
      a.status = combineStatus(a.edges.map((e) => e.status));
      a.count = a.edges.length;
      a.remote = a.kinds.some((k) => REMOTE_EDGE_KINDS.has(k));
      a.kind = a.kinds[0];
      // Underlying edges whose claim depends on something the code does not settle.
      a.inferredCount = a.edges.filter((e) => e.inferred).length;
    }

    const state = new Map<string, MatchState>();
    for (const id of visible) state.set(id, nodeMatches(nodes.get(id)!, concept) ? "match" : "none");
    for (const a of aggEdges) {
      if (!a.matched) continue;
      for (const id of [a.from, a.to]) if (state.get(id) === "none") state.set(id, "context");
    }
    // Containers of a matched or context node are at least context, so frames stay visible around them.
    for (const id of visible) {
      if (state.get(id) === "none") continue;
      for (const anc of nodes.get(id)!.ancestors) if (state.get(anc) === "none") state.set(anc, "context");
    }

    // Hide others: only the lens's boxes and their context stay, with the connections among them.
    let shownNodes = walked;
    if (hide) {
      shownNodes = walked.filter((n) => state.get(n.id) !== "none");
      for (const n of walked) if (state.get(n.id) === "none") {
        visible.delete(n.id);
        state.delete(n.id);
      }
      aggEdges = aggEdges.filter((e) => visible.has(e.from) && visible.has(e.to));
    }

    // The nesting: each visible node under its nearest visible ancestor (a stack's is the stack group).
    const kids = new Map<string, string[]>();
    const top: string[] = [];
    const sorted = shownNodes.slice().sort(byOrder);
    for (const n of sorted) {
      let p: string | null = null;
      for (let i = n.ancestors.length - 1; i >= 0 && !p; i--) if (visible.has(n.ancestors[i])) p = n.ancestors[i];
      if (!p) top.push(n.id);
      else {
        let list = kids.get(p);
        if (!list) kids.set(p, (list = []));
        list.push(n.id);
      }
    }
    const containers = shownNodes.filter((n) => kids.has(n.id));
    const leaves = shownNodes.filter((n) => !kids.has(n.id));

    return {
      level: L,
      concept,
      includeContext,
      stacked: useStacks,
      hideOthers: hide,
      leaves,
      containers,
      nodes: sorted,
      edges: aggEdges,
      visible,
      isContainer: new Set(kids.keys()),
      kids,
      roots: top,
      state,
      rep,
      stats: viewStats(leaves),
    };
  }

  function viewStats(list: ModelNode[]): StatusCounts {
    const counts = emptyCounts();
    list.forEach((n) => (counts[n.status] += 1));
    return counts;
  }

  /** Visible-level neighbours of a node: edges whose lifted endpoint is the node. */
  function neighbors(v: ViewProjection, id: string): AggregatedEdge[] {
    return v.edges.filter((e) => e.from === id || e.to === id);
  }

  const scope = createScope({ nodes, roots, edges });

  const totals = { nodes: emptyCounts(), files: emptyCounts() };
  for (const n of nodes.values()) {
    if (n.synthetic) continue;
    totals.nodes[n.status] += 1;
    if (n.level === 2) totals.files[n.status] += 1;
  }

  return {
    data,
    pr: cleanPr(data.pr),
    highlights,
    nodes,
    roots,
    edges,
    concepts,
    conceptById: new Map(concepts.map((c) => [c.id, c])),
    levels: [...(minLevel < 0 ? [CONCEPT_LEVEL] : []), ...LEVELS.filter((l) => l.level <= maxLevel)],
    minLevel,
    conceptNodes,
    stacks: stackList,
    stackGroup,
    stackOf,
    maxLevel,
    totals,
    node,
    descendants,
    edgesTouching,
    isDescendantOrSelf,
    nodeMatches,
    edgeMatches,
    view,
    neighbors,
    scope,
  };
}

// ---------- small helpers ----------
const HTML_ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (ch) => HTML_ESC[ch]);
}

export function fmtLines(lines?: LineCounts | null): string {
  if (!lines) return "";
  const added = count(lines.added);
  const removed = count(lines.removed);
  const parts: string[] = [];
  if (added) parts.push(`+${added}`);
  if (removed) parts.push(`−${removed}`);
  return parts.join(" ");
}

/** Unified-diff excerpt -> HTML lines with classes diff-add / diff-del / diff-ctx / diff-hunk. */
export function diffToHtml(code?: string | null): string {
  if (!code) return "";
  return str(code)
    .split("\n")
    .map((line) => {
      const cls = line.startsWith("@@")
        ? "diff-hunk"
        : line.startsWith("+")
          ? "diff-add"
          : line.startsWith("-")
            ? "diff-del"
            : "diff-ctx";
      return `<span class="${cls}">${esc(line) || " "}</span>`;
    })
    .join("\n");
}

let measureCtx: CanvasRenderingContext2D | null = null;
/** Width in px of `text` rendered in CSS font shorthand `font`. */
export function measureText(text: unknown, font = "12px system-ui"): number {
  if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d");
  if (!measureCtx) return String(text).length * 7;
  measureCtx.font = font;
  return measureCtx.measureText(String(text)).width;
}

export function shortPath(path?: string | null, keep = 3): string {
  if (!path) return "";
  const parts = path.split("/");
  return parts.length <= keep ? path : `…/${parts.slice(-keep).join("/")}`;
}

// ---------- GitHub links: built only from a PR url of the expected shape and hex SHAs ----------
const PR_URL = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)$/;
export function isSha(s: unknown): s is string {
  return typeof s === "string" && /^[0-9a-f]{7,64}$/i.test(s);
}
/** "https://github.com/<owner>/<repo>" when pr.url is a GitHub pull request URL, else null. */
export function githubRepo(pr: Pick<CleanPr, "url"> | null | undefined): string | null {
  const m = pr && typeof pr.url === "string" ? PR_URL.exec(pr.url) : null;
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}
export function prUrl(pr: Pick<CleanPr, "url"> | null | undefined): string | null {
  return pr && githubRepo(pr) ? pr.url : null;
}
export function commitUrl(pr: Pick<CleanPr, "url"> | null | undefined, sha: string | null | undefined): string | null {
  const repo = githubRepo(pr);
  return repo && isSha(sha) ? `${repo}/commit/${sha}` : null;
}
/** A file at the PR's head ("head") or merge base ("base") commit, optionally at a line; null when it cannot be linked. */
export function blobUrl(
  pr: Pick<CleanPr, "url" | "headSha" | "baseSha"> | null | undefined,
  side: "head" | "base" | null,
  path: string | null | undefined,
  line?: number | null,
): string | null {
  const repo = githubRepo(pr);
  const sha = side === "base" ? pr?.baseSha : side === "head" ? pr?.headSha : null;
  if (!repo || !isSha(sha) || typeof path !== "string") return null;
  const segs = path.split("/").filter((s) => s !== "");
  if (!segs.length || segs.some((s) => s === "." || s === "..")) return null;
  const anchor = typeof line === "number" && Number.isInteger(line) && line > 0 ? `#L${line}` : "";
  return `${repo}/blob/${sha}/${segs.map(encodeURIComponent).join("/")}${anchor}`;
}
export function shortSha(sha: string | null | undefined): string {
  return isSha(sha) ? sha.slice(0, 7) : "";
}

export const PRG = {
  STATUS,
  STATUS_IDS,
  LEVELS,
  levelInfo,
  ALL_CONCEPT,
  EDGE_KIND_LABEL,
  REMOTE_EDGE_KINDS,
  loadData,
  createModel,
  combineStatus,
  loadChanges,
  esc,
  fmtLines,
  diffToHtml,
  measureText,
  shortPath,
  count,
  isSha,
  githubRepo,
  prUrl,
  commitUrl,
  blobUrl,
  shortSha,
};

export type PRGApi = typeof PRG;
