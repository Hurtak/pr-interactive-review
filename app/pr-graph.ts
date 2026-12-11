// PR graph data contract: shared by SKILL.md, the agent's graph generator, the validator, the build pipeline
// and the browser renderer. Runtime value lists are exported once and the union types derive from them.

export const STATUSES = ["added", "modified", "removed", "unchanged"] as const;
export type Status = (typeof STATUSES)[number];

export const PR_STATES = ["OPEN", "MERGED", "CLOSED"] as const;
export type PrState = (typeof PR_STATES)[number];

export const VERDICTS = ["mechanical", "check-once", "port"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const FILE_KINDS = ["file", "test-file", "doc", "config"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export const NODE_KINDS = [
  // level 0
  "service", // deployable app or Lambda group, e.g. Orders API
  "library", // shared workspace package
  "database", // Postgres schema, RDS
  "queue", // SQS/SNS/EventBridge
  "storage", // S3 bucket
  "external", // third-party or other-team system, or a tool on the user's machine (Codex, Claude Code, a browser extension)
  "infra", // Terraform stack, CI/CD pipeline, repo-level config
  "client", // browser app (an SPA we deploy counts as client), end user
  // level 1
  "module", // feature folder, package sub-area, Terraform module
  "component-group",
  // level 2
  ...FILE_KINDS,
  // level 3
  "function",
  "class",
  "component", // React component, Twig template block
  "hook",
  "type",
  "route", // HTTP endpoint
  "table", // DB table or column set
  "query",
  "resource", // Terraform resource, workflow job
  "constant",
  "test", // test case or describe block
] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export const EDGE_KINDS = [
  "calls", // in-process function call
  "imports",
  "renders", // UI composition
  "reads-state", // UI/state atoms, stores
  "http", // network request between services
  "queue", // publish/consume message
  "db-read",
  "db-write",
  "deploys", // CI/Terraform deploys or configures something
  "configures", // env vars, secrets, config files
  "tests", // test exercises subject
] as const;
export type EdgeKind = (typeof EDGE_KINDS)[number];

export const STANDARD_CONCEPTS = [
  "ui",
  "frontend", // client logic, state
  "api", // HTTP endpoints and contracts
  "backend", // server logic
  "communication", // cross-service calls, queues, events
  "auth",
  "database",
  "observability",
  "infra", // Terraform, CI/CD, deployment, env config
  "tests",
  "docs",
] as const;
export type StandardConcept = (typeof STANDARD_CONCEPTS)[number];

export interface PrMeta {
  number: number;
  title: string;
  url: string; // https://github.com/<owner>/<repo>/pull/<number>
  author: string; // GitHub login
  state: PrState;
  isDraft: boolean;
  mergedAt: string | null; // ISO timestamp
  baseRef: string; // e.g. "master"
  headSha: string; // the commit this review reflects
  baseSha: string; // the merge base: the "before" side of the diff
  additions: number; // whole-PR totals from GitHub
  deletions: number;
  changedFiles: number;
  summary: string; // 2–4 plain sentences: what changed and why, for a reviewer
  pseudocode?: string; // the whole PR as a pseudocode diff; the page has a Pseudocode view only with it (see Pseudocode in SKILL.md)
}

export interface PrGraph {
  pr: PrMeta;
  concepts: Concept[]; // ordered for the concept selector, user-facing first (see Concepts in SKILL.md)
  nodes: Node[];
  edges: Edge[];
  highlights: Highlight[]; // 1–7 ordered key changes, the "story" of the PR
  patterns?: Pattern[]; // optional: edits the PR repeats across files (see Change analysis in SKILL.md)
  migration?: Migration; // optional: a tool or library the PR replaces (see Change analysis in SKILL.md)
}

export interface PatternMatch {
  line: string; // JS regex source tested against each changed line, "+"/"-" included
  path?: string; // optional JS regex source limiting the rule to matching file paths
}

export interface Pattern {
  id: string; // kebab-case, unique, not "t" or "n" (the page's tags for punctuation and one-off lines)
  label?: string; // ≤ 32 chars, for chips and stack boxes, e.g. "vite.program config"; defaults to name
  name: string; // what the edit is, e.g. "require.main === module → process.argv[1] === __filename"
  verdict: Verdict; // mechanical: skim it · check-once: check one instance and the shared cause · port: compare deleted logic with its replacement
  summary: string; // 1–2 sentences: what repeats, why, and which instances differ
  files?: string[]; // changed files that ARE the edit (a config added or deleted in every package)
  match?: PatternMatch[]; // JS regex sources tested against each changed line, "+"/"-" included; path limits a rule to matching file paths
}

export interface MigrationTool {
  tool: string;
  match: string; // JS regex source tested against removed (from) or added (to) lines
}

export interface MigrationLeftovers {
  paths?: string[]; // `git grep -E` pathspecs at the head commit
  match: string; // POSIX extended regex (`git grep -E`)
}

export interface Migration {
  from: MigrationTool[]; // old tools; match (JS regex) is tested against removed lines
  to: MigrationTool[]; // what replaces them; tested against added lines
  leftovers?: MigrationLeftovers; // `git grep -E` at the head commit: files that still use an old tool
}

export interface Evidence {
  path: string; // repo path
  side: "head" | "base"; // head: pr.headSha; base: pr.baseSha (removed code, the old side of a contract)
  line: number; // 1-based line number in that file at that commit
  text: string; // an exact substring of that line (or within 3 lines of it): the call, route, queue name, table…
  // Cite code where it exists; config, workflow and doc lines count when the claim is about what they say.
}

export interface Concept {
  id: string; // one of the standard ids above, or a short kebab-case custom id
  label: string; // short, e.g. "UI", "Database", "Service communication"
  description: string; // one sentence, specific to this PR
  pseudocode?: string; // the change seen through this concept, as a pseudocode diff (see Pseudocode in SKILL.md)
}

export interface LineCounts {
  added: number;
  removed: number;
}

export interface Node {
  id: string; // unique, stable, readable; conventions in SKILL.md
  parent: string | null; // id of the containing node; null only for level-0 nodes
  level: 0 | 1 | 2 | 3; // 0 service/system, 1 module/component, 2 file, 3 symbol
  kind: NodeKind; // file kinds (file, test-file, doc, config) at level 2 and only there
  label: string; // short display name (≤ 32 chars), e.g. "OrderErrors", "SQS order-events"; see Labels in SKILL.md
  status: Status; // explicit status of THIS node (see Status rules in SKILL.md)
  concepts: string[]; // concept ids that apply to this node itself (not inherited)
  summary: string; // one sentence: what this is and what the PR did to it (shown in the inspector)
  path?: string; // repo path for files; unique among file nodes
  previousPath?: string; // renamed files: the path before the PR
  language?: string; // "ts", "tsx", "py", "php", "tf", "yaml", "sql", "md", ...
  lines?: LineCounts; // non-negative integers; required on changed file nodes (GitHub's counts, or the diff's where GitHub lists +0 −0)
  code?: string; // symbols only, optional: ≤ 20 verbatim lines of this file's diff ("+"/"-"/" " prefixes), each range consecutive lines of one hunk; an "@@" line may separate two ranges, and a range whose text is in more than one hunk starts with its hunk's "@@" header
  pseudocode?: string; // levels 0–2, changed boxes: this box's change as a pseudocode diff (see Pseudocode in SKILL.md)
  evidence?: Evidence[]; // optional: where an unchanged context node lives in the code
}

/** Alias for browser modules where DOM's global `Node` is in scope. */
export type GraphNode = Node;

export interface Edge {
  from: string; // node id; use the finest-level nodes that make the relationship true
  to: string;
  kind: EdgeKind;
  status: Status; // added: new dependency; removed: dependency deleted; modified: contract changed
  label?: string; // short, e.g. "POST /orders", "SendMessage", "SELECT order_id"
  concepts: string[];
  evidence: Evidence[]; // at least one: the line that makes this connection true
  inferred?: string; // set when the connection depends on something the code does not settle; says what
}

export interface Highlight {
  title: string; // ≤ 60 chars, e.g. "Order writes now use a single transaction"
  description: string; // 1–3 sentences
  nodeIds: string[]; // nodes this step is about (any level), 1–8
  evidence: Evidence[]; // at least one line backing the description
  inferred?: string; // set when the step's claim depends on something the code does not settle; says what
}
