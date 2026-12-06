# PR graph contract

The review page renders one JSON graph that describes a pull request as a hierarchy of boxes plus the connections between them. The page never reads the diff; everything it shows comes from this file. `node scripts/validate.mjs <graph.json> --work W` checks it against GitHub, the diff and the code.

The page tells the viewer what is checked and what is the agent's reading. Files, their statuses and line counts, and code excerpts are checked against GitHub and the diff. Connections and the story are the agent's reading, and each one carries **evidence**: a line of code at the reviewed commit that the validator confirms and the page links to. A claim that the code alone cannot settle is marked **inferred** and says what it depends on.

## Shape

```ts
type Status = "added" | "modified" | "removed" | "unchanged";

interface PrGraph {
  pr: {
    number: number;
    title: string;
    url: string; // https://github.com/<owner>/<repo>/pull/<number>
    author: string; // GitHub login
    state: "OPEN" | "MERGED" | "CLOSED";
    isDraft: boolean;
    mergedAt: string | null; // ISO timestamp
    baseRef: string; // e.g. "master"
    headSha: string; // the commit this review reflects
    baseSha: string; // the merge base: the "before" side of the diff
    additions: number; // whole-PR totals from GitHub
    deletions: number;
    changedFiles: number;
    summary: string; // 2–4 plain sentences: what changed and why, for a reviewer
    pseudocode?: string; // the whole PR as a pseudocode diff; the page has a Pseudocode view only with it (see Pseudocode)
  };
  concepts: Concept[]; // ordered for the concept selector, user-facing first (see order below)
  nodes: Node[];
  edges: Edge[];
  highlights: Highlight[]; // 1–7 ordered key changes, the "story" of the PR
  patterns?: Pattern[]; // optional: edits the PR repeats across files (see Change analysis)
  migration?: Migration; // optional: a tool or library the PR replaces (see Change analysis)
}

interface Pattern {
  id: string; // kebab-case, unique
  label?: string; // ≤ 32 chars, for chips and stack boxes, e.g. "vite.program config"; defaults to name
  name: string; // what the edit is, e.g. "require.main === module → process.argv[1] === __filename"
  verdict: "mechanical" | "check-once" | "port"; // skim it · check one instance and the shared cause · compare deleted logic with its replacement
  summary: string; // 1–2 sentences: what repeats, why, and which instances differ
  files?: string[]; // changed files that ARE the edit (a config added or deleted in every package)
  match?: { line: string; path?: string }[]; // JS regex sources tested against each changed line, "+"/"-" included; path limits a rule to matching file paths
}

interface Migration {
  from: { tool: string; match: string }[]; // old tools; match (JS regex) is tested against removed lines
  to: { tool: string; match: string }[]; // what replaces them; tested against added lines
  leftovers?: { paths?: string[]; match: string }; // `git grep -E` at the head commit: files that still use an old tool
}

interface Evidence {
  path: string; // repo path
  side: "head" | "base"; // head: pr.headSha; base: pr.baseSha (removed code, the old side of a contract)
  line: number; // 1-based line number in that file at that commit
  text: string; // an exact substring of that line (or within 3 lines of it): the call, route, queue name, table…
  // Cite code where it exists; config, workflow and doc lines count when the claim is about what they say.
}

interface Concept {
  id: string; // one of the standard ids below, or a short kebab-case custom id
  label: string; // short, e.g. "UI", "Database", "Service communication"
  description: string; // one sentence, specific to this PR
  pseudocode?: string; // the change seen through this concept, as a pseudocode diff (see Pseudocode)
}

interface Node {
  id: string; // unique, stable, readable; conventions below
  parent: string | null; // id of the containing node; null only for level-0 nodes
  level: 0 | 1 | 2 | 3; // 0 service/system, 1 module/component, 2 file, 3 symbol
  kind: NodeKind; // file kinds (file, test-file, doc, config) at level 2 and only there
  label: string; // short display name (≤ 32 chars), e.g. "OrderErrors", "SQS order-events"; see Labels
  status: Status; // explicit status of THIS node (see status rules)
  concepts: string[]; // concept ids that apply to this node itself (not inherited)
  summary: string; // one sentence: what this is and what the PR did to it (shown in the inspector)
  path?: string; // repo path for files; unique among file nodes
  previousPath?: string; // renamed files: the path before the PR
  language?: string; // "ts", "tsx", "py", "php", "tf", "yaml", "sql", "md", ...
  lines?: { added: number; removed: number }; // non-negative integers; required on changed file nodes (GitHub's counts, or the diff's where GitHub lists +0 −0)
  code?: string; // symbols only, optional: ≤ 20 verbatim lines of this file's diff ("+"/"-"/" " prefixes), each range consecutive lines of one hunk; an "@@" line may separate two ranges, and a range whose text is in more than one hunk starts with its hunk's "@@" header
  pseudocode?: string; // levels 0–2, changed boxes: this box's change as a pseudocode diff (see Pseudocode)
  evidence?: Evidence[]; // optional: where an unchanged context node lives in the code
}

type NodeKind =
  // level 0
  | "service" // deployable app or Lambda group, e.g. Orders API
  | "library" // shared workspace package
  | "database" // Postgres schema, RDS
  | "queue" // SQS/SNS/EventBridge
  | "storage" // S3 bucket
  | "external" // third-party or other-team system, or a tool on the user's machine (Codex, Claude Code, a browser extension)
  | "infra" // Terraform stack, CI/CD pipeline, repo-level config
  | "client" // browser app (an SPA we deploy counts as client), end user
  // level 1
  | "module" // feature folder, package sub-area, Terraform module
  | "component-group"
  // level 2
  | "file"
  | "test-file"
  | "doc"
  | "config"
  // level 3
  | "function"
  | "class"
  | "component" // React component, Twig template block
  | "hook"
  | "type"
  | "route" // HTTP endpoint
  | "table" // DB table or column set
  | "query"
  | "resource" // Terraform resource, workflow job
  | "constant"
  | "test"; // test case or describe block

interface Edge {
  from: string; // node id; use the finest-level nodes that make the relationship true
  to: string;
  kind: EdgeKind;
  status: Status; // added: new dependency; removed: dependency deleted; modified: contract changed
  label?: string; // short, e.g. "POST /orders", "SendMessage", "SELECT order_id"
  concepts: string[];
  evidence: Evidence[]; // at least one: the line that makes this connection true
  inferred?: string; // set when the connection depends on something the code does not settle; says what
}

type EdgeKind =
  | "calls" // in-process function call
  | "imports"
  | "renders" // UI composition
  | "reads-state" // UI/state atoms, stores
  | "http" // network request between services
  | "queue" // publish/consume message
  | "db-read"
  | "db-write"
  | "deploys" // CI/Terraform deploys or configures something
  | "configures" // env vars, secrets, config files
  | "tests"; // test exercises subject

interface Highlight {
  title: string; // ≤ 60 chars, e.g. "Order writes now use a single transaction"
  description: string; // 1–3 sentences
  nodeIds: string[]; // nodes this step is about (any level), 1–8
  evidence: Evidence[]; // at least one line backing the description
  inferred?: string; // set when the step's claim depends on something the code does not settle; says what
}
```

## The skeleton

`node scripts/skeleton.mjs W` derives the factual part of the graph from GitHub and the diff, and the generator starts from it (`loadSkeleton` in `graph-kit.mjs`):

- **`pr`**: every field except `summary`.
- **Level 0**: one node per top-level area the PR touches, by path:

  | Path | Node |
  |---|---|
  | `apps/<app>/`, `services/<app>/` (also under `src/`) | `svc:<app>` |
  | `libs/<lib>/`, `packages/<lib>/` (also under `src/`), `src/database/<lib>/` (except Liquibase) | `lib:<name>` |
  | `src/database/liquibase*/` | `db:<name>` |
  | `infra/<x>/` | `infra:<x>` |
  | `.github/` | `infra:github` |
  | anything else | `repo:<top-level dir>` |

- **Level 1**: proposed modules, one per directory directly under the area's root (under its `src/` when there is one).
- **Level 2**: one node per changed file, with GitHub's status, line counts, previous path and language.
- **Default concepts**: `tests` on test files, `docs` on docs, `infra` on infra and CI files.
- **`symbols`**: symbol candidates per file, from the diff's hunk headers and the declarations on changed lines, ranked by how many changed lines fall inside each.

Keep its file ids, statuses and line counts (counted from the diff for files GitHub lists as +0 −0, as it does in some very large PRs). Give level-0 and module nodes the labels and kinds people use, add context nodes, and regroup modules (moving files to other parents) only where a directory mixes unrelated changes.

## Levels and hierarchy

Every view also has a **Concepts** level above Services, built by the page: one box per concept holding the level-0 boxes whose primary concept it is (their first concept, or the most common one below them), and "Other" for boxes without one. Connections between concepts are the merged connections of what they hold. It needs no data beyond good concepts on the boxes; a box tagged with the wrong first concept lands in the wrong concept.

The detail slider shows levels 0 → 3. At level `L`, a renderer shows every node whose `level ≤ L`; nodes without children at that depth appear as leaf boxes. Children must have a higher level than their parent, normally `parent.level + 1`. Skipping a level is allowed when an intermediate grouping would be artificial (a database `level 0` holding tables at `level 3`).

- Level 0, services and systems: the skeleton's areas, plus every data store, queue, external system or infra stack that changed code connects to.
- Level 1, modules: the skeleton's proposed modules.
- Level 2, files: every changed file, exactly as the skeleton has it. Unchanged files appear only as context.
- Level 3, symbols: the 1–6 strongest candidates per changed source file, by changed lines, plus tables, queues' messages or routes that the change is about.

## Labels and kinds

Map and Tour wrap labels onto two lines. Lanes shows service and module labels on one line and cuts them after about 20 characters, so put the distinguishing word first. Use the names people use in the project's README, docs or code.

A node's `kind` picks its icon and wording in the page; placement comes from the hierarchy and the edges.

## Status rules

- `added`: did not exist before the PR. `removed`: deleted by the PR. `modified`: existed before and after, with a changed body or contract. `unchanged`: context only.
- File statuses come from GitHub: added → `added`, removed → `removed`, anything else → `modified`. The skeleton already applies this.
- A container's status describes the container itself: a service that gained one file is `modified`; a module whose every file is new is `added`.
- Context nodes (`unchanged`) show what changed code connects to: a caller, a table, a queue, a downstream service. Keep them to about a quarter of the nodes (the validator warns above 30%). Each one is an endpoint of an evidenced edge, or sits inside a node that is.

## Edges and evidence

Draw each edge between the finest nodes that make it true (symbol → symbol, symbol → table, function → queue). Renderers lift edges to coarser levels automatically, so do not repeat an edge at several levels. An edge between a node and its own ancestor is never drawn, so the validator rejects it. An edge that ends on a container (say, a pipeline that `deploys` a whole service) is drawn in Lanes as a dashed "group" box standing in for that container; keep those for relationships that really are with the whole thing. Cross-service edges (`http`, `queue`, `db-*`) matter most; include in-process `calls`/`renders`/`imports` only where they explain the change. Tests: one `tests` edge from a test file or test node to its main subject is enough.

Every edge carries evidence: the line where the connection happens, such as the call, the `fetch` URL, the queue URL env var, the SQL table name, or the workflow step. Use `side: "base"` for a connection the PR removes. For an `http` or `queue` edge, cite the sending side; add the receiving side's route or consumer when it is in the repo.

Mark an edge or highlight `inferred` when its claim depends on something the code does not settle: an env var or config value set outside the repo, which deployment runs, how an external system behaves, or a runtime condition. State the dependency in a few words ("only if REACT_APP_MCP_INSTALL_PROMPT is unset in that environment"). The page shows inferred claims as such. A claim with no evidence at all stays out of the graph.

Pick the closest kind when none fits exactly: navigation and links between pages are `renders`. A README or doc page needs no edge; tag it with the concepts it documents.

Layout follows the edges: a box with no path to its neighbours drifts away from them in Map and Tour. When a box sits far from what it belongs with, add the true edge that is missing or move it under a better parent.

## Change analysis (optional): patterns and migration

Large refactors and migrations repeat one edit across many files. The page then draws too many boxes for what is really a few changes. The build always analyses the diff (`scripts/changes.mjs`) and embeds the result: every changed line is tagged with the pattern that explains it, an **auto-detected repeat** (a line shape found in 3+ files), punctuation, or **one-off code** that appears in no other file. The page uses it in four places:

- **Patterns** mode: one card per pattern with a sample of the edit and its instances, the auto-detected repeats, deleted configs beside their replacements, and the files ranked by one-off lines. Any file opens its diff with pattern lines muted and one-off lines highlighted.
- **Stack repeats** on the Map: files with at most 3 one-off lines collapse into one stacked box per pattern or file name, under "Repeated changes", and their connections merge.
- **Migration** mode, with `migration`: old tool → package → new mechanism as flows, and the files that still use an old tool at the head commit.

Add `patterns` when the PR repeats an edit in several files (renames, API migrations, config moves, dependency swaps). Name each edit once:

- `files` for edits that are whole files (a config added to or deleted from every package); compute the list from `pr.files` in the generator. The pattern claims every changed line of those files that no `match` rule names.
- `match` for edits inside files. A line counts under the **first** pattern whose rule matches it, so list specific patterns before general ones (a `script` entry before "every script that mentions vite"). Match rules come before `files`: a line a rule matches counts under that rule's pattern even in another pattern's file.
- Pick the `verdict` for the reviewer: `mechanical` (skim), `check-once` (one shared cause, such as a catalog bump), `port` (deleted logic that must reappear elsewhere).

Add `migration` when the PR replaces a tool or library. `leftovers.match` runs as `git grep -E` (POSIX extended, so no `\b`) over `leftovers.paths` pathspecs at the head commit; exclude vendored folders with `:(exclude)dir/**`.

The validator checks that ids are unique, regexes compile and `files` are files the PR changes; the build warns about a pattern that matches nothing. Diff lines that look like a credential are hidden on the page, and lockfiles count as generated.

The analysis tags and counts every changed line, but the page embeds at most 100,000 diff lines, 4,000 per file. Every file gets its first 120 lines; the rest goes first to files the graph names (with pseudocode, symbols or highlights), then other code, smaller files first, and data files such as catalogs, fixtures and snapshots last. The build warns when it cuts a file, and the page says how many changed lines a cut file leaves out and links to the file on GitHub.

## Pseudocode

The Pseudocode view shows the PR as a diff of pseudocode, and its Detail slider zooms it: **PR** (one block for the whole PR) → **Concepts** → **Services** → **Modules** → **Files** → **Code**. A block is its lines and one label, nothing else: no label for the whole PR, the concept's or box's label above that, the path and first changed line for a file. At **Code** the page shows real code, numbered from the diff: a file's changed lines, cut where its symbols begin and end, so each changed symbol's `code` excerpt shows under the symbol's label and the changes between symbols under the file's. Where a box has no pseudocode, the boxes inside it stand in, down to a file's code; a box with nothing inside it (an external package, a database) keeps its pseudocode at every deeper level. Pseudocode on an unchanged box is ignored. Generated files such as lockfiles show no code. A file's code folds its import changes when it has others, and an added or deleted file's head (license, comments, imports); each fold says how many changed lines it holds and opens the file's diff.

Each line starts with `+` (behaviour the PR adds), `-` (behaviour it removes) or a space (context), as in a unified diff; indent with spaces after the marker. A blank line is a single space, and tabs are not allowed.

```
 on prepare-rename request
-  ask the TS 6 tsserver plugin
+  if useTsgo is off: ask the TS 6 plugin
+  else if ts7 context is enabled: ask the native TS 7 service
+  else: return no rename
```

- Write code, not prose: calls, conditions, loops, data shapes, routes, tables, settings. Use the names in the code you read, and shorten a body to the line that matters.
- A changed behaviour is a `-` line and the `+` line that replaces it. Keep only the context lines that place them. Code that moves and keeps its behaviour is context; mark only what changed.
- A repeated mechanical edit is one representative `-`/`+` pair, not a line per file.
- Put no commentary, explanations or file names as labels in the lines: the block shows nothing else, and its label says where it is. Paths that are code, such as an import specifier or a runtime path, stay.
- Each level states the change at its own grain: the PR's block names the flows, a module's block its functions and their conditions. Do not repeat a coarser block line for line.
- Length: `pr.pseudocode` 5–15 lines (at most 24) of at most 80 characters; every other block 3–12 lines (at most 16) of at most 64 characters, since the page sets those blocks two abreast. The marker counts toward the width. A longer line wraps under its own indent.

Where to write it:

- `pr.pseudocode`: the whole PR, its entry points and main flow before → after.
- Every concept: the change seen through it (for "UI", what a person sees and does).
- Every changed level-0 and level-1 box: the change inside it.
- Level-2 files a reviewer must read, when their code is long or does not explain itself. Other files show their code at Files. Skip short or mechanical files, and a file that is its module's only file: the module's block already says it.
- Never level 3: Code shows each symbol's `code` excerpt, so give the symbols that matter one.

The validator checks every block's shape and warns about concepts and changed services and modules without pseudocode.

## Highlights

Order the story the way the change flows: the user-facing or entry-point change first, then the path the data or request takes through the system, then infra and deployment, then tests. Each step points at the boxes it is about and cites at least one line that shows its claim.

## Concepts

Concepts are lenses for the concept selector. Use only those that apply to the PR, each tagging at least two nodes or edges (drop one that would tag fewer, and tag those boxes with another concept), ordered user-facing → infrastructure. Standard ids, in this order:

`ui`, `frontend` (client logic, state), `api` (HTTP endpoints and contracts), `backend` (server logic), `communication` (cross-service calls, queues, events), `auth`, `database`, `observability`, `infra` (Terraform, CI/CD, deployment, env config), `tests`, `docs`.

`all` is reserved: the page adds it. Add at most two custom concepts (for example `feeds`, `ocr`), and only when one names the PR's domain better than any standard concept; place it where it fits in that order. Tag a node with the concepts of the node itself; a renderer treats a container as matching when any descendant matches. Give every leaf box at least one concept, external systems included: Lanes places a box by its first concept, and puts boxes without one in an "Other" lane away from their connections.

## Secrets

Name env vars and secrets; leave their values out. Code excerpts are verbatim, so pick ranges without credentials; the validator rejects strings that look like keys, tokens, private keys or URLs with passwords.

## Ids

Use readable, stable IDs such as `svc:api`, `mod:api/orders`, `file:src/apps/api/src/orders.ts`, `sym:src/apps/api/src/orders.ts#createOrder`, `db:commerce`, `tbl:commerce.orders`, `q:order-events` and `ext:payments`.
