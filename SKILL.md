---
name: pr-interactive-review
description: Turn one GitHub pull request into a self-contained interactive HTML review with a change map, pseudocode and code evidence.
disable-model-invocation: true
argument-hint: "<PR URL or number> [output .html path]"
---

Turn one GitHub pull request into a self-contained HTML file. The page renders one JSON graph that describes the pull request as a hierarchy of boxes plus the connections between them, together with the change analysis built from the diff. Scripts verify file metadata, line counts and code excerpts against GitHub and the diff. Connections and the story are the agent's reading, and each one carries **evidence**: a line of code at the reviewed commit that the validator confirms and the page links to. Mark claims that the code alone cannot settle as **inferred**.

`SKILL` below stands for the absolute path to this skill folder. `W` is the work folder printed by the fetch script. Save the output as `W/review.html` unless the user provides a path.

When `SKILL/node_modules` is missing, run `npm ci` in `SKILL` to install dependencies and build the browser page bundle (requires Node.js 22.18 or newer). After pulling updates to `SKILL/app/page/`, run `npm run build` in `SKILL` (or let `build.ts` rebuild into a temp directory automatically).

## 1. Fetch the PR

```sh
node SKILL/app/fetch.ts <PR URL or number>
```

Use the full PR URL from any directory. For a PR number, run from a clone with the target GitHub repository as `origin` or pass `--checkout <repo dir>`. The default work folder is `~/pr-reviews/<owner>/<repo>/pr-<number>/`. Override it with `--work <dir>`.

The script writes one snapshot to `W`:
- `pr.json`: metadata, every changed file with GitHub's status and line counts, the head commit and the merge base.
- `pr.diff`: the diff from the merge base to the head.

When a matching checkout is available, the script fetches the PR commits it needs and uses them to diff locally if GitHub cannot serve the diff.

## 2. Build the skeleton

```sh
node SKILL/app/skeleton.ts W
```

It derives the factual part of the graph from `W/pr.json` and `W/pr.diff`, writes `W/skeleton.json` and prints an outline:
- **`pr`**: every field except `summary`.
- **Level 0** (areas): one node per top-level area the PR touches, by path:

  | Path | Node |
  |---|---|
  | `apps/<app>/`, `services/<app>/` (also under `src/`) | `svc:<app>` |
  | `libs/<lib>/`, `packages/<lib>/` (also under `src/`), `src/database/<lib>/` (except Liquibase) | `lib:<name>` |
  | `src/database/liquibase*/` | `db:<name>` |
  | `infra/<x>/` | `infra:<x>` |
  | `.github/` | `infra:github` |
  | anything else | `repo:<top-level dir>` |

- **Level 1** (proposed modules): one per directory directly under the area's root (under its `src/` when there is one).
- **Level 2** (files): one node per changed file, with GitHub's status, line counts (counted from the diff where GitHub lists +0 −0), previous path and language.
- **Default concepts**: `tests` on test files, `docs` on docs, `infra` on infra and CI files.
- **`symbols`**: ranked symbol candidates per file, from the diff's hunk headers and declarations on changed lines.

This is the factual backbone you build on.

## 3. Read the code around the diff

Read code at the PR commits using `headSha` and `baseSha` from `W/pr.json`. In a matching checkout, use `git show "${HEAD_SHA}:path/to/file"` and `git grep -n <pattern> "${HEAD_SHA}" -- <paths>`. With no checkout, read files at those refs through GitHub. Use `baseSha` for removed code and earlier contracts.

For every changed file, answer these four questions:
- Which symbols matter?
- What calls the changed code? Check whether a newly added library, module or API actually has any production callers yet, or is only wired into tests, build/packaging config, or nothing at all.
- What does it reach across a service boundary: HTTP routes, queues, tables, buckets, env vars, secrets, deploy pipelines?
- Does any of it depend on something outside the code, such as config set elsewhere, which deployment runs, or an external system's behaviour?

Done when every connection and every story claim you plan to draw has a line of code you can cite, and you know which claims are inferred and what they depend on.

## 4. Write the graph

Read [the graph types](app/pr-graph.ts) and the [Graph rules](#graph-rules) below for the schema, hierarchy, evidence, pseudocode and change analysis.

Write a generator `W/graph.mts` that writes `W/graph.json`, run with `node W/graph.mts` (using `.mts` keeps ES module resolution even if `W` is inside a `"type": "commonjs"` package; plain `W/graph.mjs` also works). Node 22.18+ runs `.mts` with erasable type stripping only, so use `import type` for type-only imports (`import type { PrGraph } from "<SKILL>/app/pr-graph.ts"`) and avoid `enum`, `namespace` or constructor parameter properties. It starts from the skeleton through `loadSkeleton(W)` in `SKILL/app/graph-kit.ts`. Import modules by absolute path, since `~` does not resolve in ES module imports. The header of `graph-kit.ts` lists its helpers:
- `evidence(pr, path, text)` finds a cited line and returns the evidence object. Pass `{ side: "base" }` for removed code.
- `excerpt(diff, path, anchor)` cuts verbatim code excerpts out of the diff, starting with the hunk's `@@` header when the same lines occur in another hunk too.
- `prMeta` fills the graph's `pr` object.

From the skeleton:
- **Keep as generated:** file ids, statuses and line counts.
- **Rewrite:** area and module labels, area kinds, the summaries of files that matter, and the concept descriptions.
- **Use as given:** the proposed areas and modules (each file's parent); regroup only where one directory mixes unrelated changes.
- **Choose symbols** from the candidates, strongest first, unless reading the code shows a better one.

Add context nodes, edges (each with evidence), concepts and highlights (each with evidence).

Write the pseudocode for the Pseudocode view (see [Pseudocode](#pseudocode) below): `pr.pseudocode`, one per concept, one per changed service and module, and one per file that matters. It is a diff of pseudocode written from the code you read in step 3; the page shows nothing around it.

- `pr.summary` and the highlights are written for a reviewer: what changed, why, and what to look at. When a PR adds a standalone library or scaffolding with no production callers yet (or changes only tests, config or infra), say so upfront.
- State as fact only what the cited code shows. Mark the rest `inferred`, saying what it depends on, or leave it out.
- Name env vars and secrets; leave their values out.

When the PR repeats one edit across many files, as a refactor, rename or migration does, add `patterns`, and `migration` when it replaces a tool (see [Change analysis](#change-analysis-optional-patterns-and-migration) below). They give the page its Patterns and Migration modes and the Map's Stack repeats. List specific patterns before general ones: a line counts under the first pattern whose `match` rule matches it, and a pattern's `files` claim the rest of those files' changed lines.

## 5. Validate and build

```sh
node SKILL/app/validate.ts W/graph.json --work W
node SKILL/app/build.ts W/graph.json <output.html> --work W
```

The validator checks:
- the schema (`app/pr-graph.ts`)
- the `pr` fields against GitHub
- every changed file against GitHub: present once, at level 2, with GitHub's status and line counts (the diff's, where GitHub lists +0 −0)
- every code excerpt against the diff: each range consecutive lines of one hunk, with its hunk's `@@` header when the same text is in more than one
- every evidence line against the code at its commit
- every string, for anything that looks like a credential
- `patterns` and `migration`, when present: unique ids, compiling regexes, files the PR changes

The build runs the same checks and refuses on any error. It then analyses the diff and prints one line: one-off lines, lines per pattern, auto-detected repeats, stacks and, with `migration`, tool swaps and files still on old tools. A pattern that matches nothing is a warning to fix. On a PR whose diff is larger than the page holds, the build warns which file diffs it cut; report that one. Done when there are 0 errors and 0 warnings, or each remaining warning has a reason you will report.

## 6. Check the page

```sh
node SKILL/app/check.ts <output.html> --shots W/shots
```

On macOS 26 or later, if `CODEX_SANDBOX=seatbelt`, request per-command approval to run this check outside the sandbox before the first attempt. Chrome aborts during startup even in headless mode. If approval is unavailable, report the browser check as pending and give the command to run in macOS Terminal.

This loads the page in headless Chrome: the Map at every detail level (the Concepts level included), in dark mode and with its filters; with a change analysis, Stack repeats, Patterns (with a diff open) and Migration; and Pseudocode at each of its levels, with stepping in by click and keys, Code beside, switching views, and links. It fails on errors, on requests that leave the file, on views that draw nothing without saying why, and on code rows that do not match the diff.

Then open the screenshots in `W/shots`: `map-default`, `map-dark` and `map-concepts`, plus `patterns`, `map-stacked-files` and `migration` when the page has them, the Pseudocode levels `pseudo-pr` through `pseudo-files`, and `beside-pr`, `beside-concepts` and `beside-modules` (Code beside). Check that labels read cleanly and the boxes sit where the architecture says they should. In Pseudocode, check that each level reads as code at its own grain, from the whole PR down to each file; in `beside-pr`, that each highlight shows the lines that prove it. When something is off, fix the graph (see [Labels and kinds](#labels-and-kinds) and [Edges and evidence](#edges-and-evidence)) and rebuild.

Done when every run is clean and the screenshots look right.

## 7. Deliver

Report:
- the absolute path to the HTML file
- the PR state, the reviewed commit, the totals, and the box and edge counts
- with patterns: how many changed lines are one-off code, and in how many files, against those the patterns explain
- the inferred claims, each with what it depends on
- any warnings you kept, each with its reason
- anything notable you found while reading the code, such as a bug, a risk, or a gap between the PR description and the diff

Link to the HTML file so the user can open it in a browser. If the user asks for an in-chat preview and the host supports local HTML previews, pass the file path.

---

## Graph rules

The full TypeScript shape and allowed value lists live in [app/pr-graph.ts](app/pr-graph.ts).

### Levels and hierarchy

Every view also has a **Concepts** level above Services, built by the page: one box per concept holding the level-0 boxes whose primary concept it is (their first concept, or the most common one below them), and "Other" for boxes without one. Connections between concepts are the merged connections of what they hold. It needs no data beyond good concepts on the boxes; a box tagged with the wrong first concept lands in the wrong concept.

The detail slider shows levels 0 → 3. At level `L`, a renderer shows every node whose `level ≤ L`; nodes without children at that depth appear as leaf boxes. Children must have a higher level than their parent, normally `parent.level + 1`. Skipping a level is allowed when an intermediate grouping would be artificial (a database `level 0` holding tables at `level 3`).

- Level 0, services and systems: the skeleton's areas, plus every data store, queue, external system or infra stack that changed code connects to.
- Level 1, modules: the skeleton's proposed modules.
- Level 2, files: every changed file, exactly as the skeleton has it. Unchanged files appear only as context.
- Level 3, symbols: the 1–6 strongest candidates per changed source file, by changed lines, plus tables, queues' messages or routes that the change is about.

### Labels and kinds

Map wraps labels onto two lines and cuts a label that still does not fit, so put the distinguishing word first. Use the names people use in the project's README, docs or code.

A node's `kind` picks its icon and wording in the page; placement comes from the hierarchy and the edges. A file's kind (`file`, `test-file`, `config`, `doc`) also decides whether it is runtime code in the page's reachability and scope tags; a `file` whose path is a tooling dotfile (`.prettierrc.mjs`), a build config (`vite.config.ts`, `tsconfig.json`), a manifest, a Dockerfile or a Makefile counts as config either way.

### Status rules

- `added`: did not exist before the PR. `removed`: deleted by the PR. `modified`: existed before and after, with a changed body or contract. `unchanged`: context only.
- File statuses come from GitHub: `added` and `copied` → `added`, `removed` → `removed`, anything else → `modified`. The skeleton already applies this.
- A container's status describes the container itself: a service that gained one file is `modified`; a module whose every file is new is `added`.
- Context nodes (`unchanged`) show what changed code connects to: a caller, a table, a queue, a downstream service. Keep them to about a quarter of the nodes (the validator warns above 30%). Each one is an endpoint of an evidenced edge, or sits inside a node that is.

### Edges and evidence

Draw each edge between the finest nodes that make it true (symbol → symbol, symbol → table, function → queue). Renderers lift edges to coarser levels automatically, so do not repeat an edge at several levels. An edge between a node and its own ancestor is never drawn, so the validator rejects it. An edge that ends on a container (say, a pipeline that `deploys` a whole service) is drawn to the whole container; keep those for relationships that really are with the whole thing. Cross-service edges (`http`, `queue`, `db-*`) matter most; include in-process `calls`/`renders`/`imports` only where they explain the change. Tests: one `tests` edge from a test file or test node to its main subject is enough.

Every edge carries evidence: the line where the connection happens, such as the call, the `fetch` URL, the queue URL env var, the SQL table name, or the workflow step. Use `side: "base"` for a connection the PR removes. For an `http` or `queue` edge, cite the sending side; add the receiving side's route or consumer when it is in the repo.

Mark an edge or highlight `inferred` when its claim depends on something the code does not settle: an env var or config value set outside the repo, which deployment runs, how an external system behaves, or a runtime condition. State the dependency in a few words ("only if REACT_APP_MCP_INSTALL_PROMPT is unset in that environment"). The page shows inferred claims as such. A claim with no evidence at all stays out of the graph.

Pick the closest kind when none fits exactly: navigation and links between pages are `renders`. A README or doc page needs no edge; tag it with the concepts it documents.

Layout follows the edges: a box with no path to its neighbours drifts away from them in Map. When a box sits far from what it belongs with, add the true edge that is missing or move it under a better parent.

### Change analysis (optional): patterns and migration

Large refactors and migrations repeat one edit across many files. The page then draws too many boxes for what is really a few changes. The build always analyses the diff (`app/lib/changes.ts`) and embeds the result: every changed line is tagged with the pattern that explains it, an **auto-detected repeat** (a line shape found in 3+ files), punctuation, or **one-off code** that appears in no other file. The page uses it in four places:

- **Patterns** mode (when the PR has a named pattern or a deleted config with its replacement): one card per pattern with a sample of the edit and its instances, and deleted configs beside their replacements. Any file opens its diff with the one-off lines shown and the repeated ones folded; a repeated line names its pattern.
- **Stack repeats** on the Map: files with at most 3 one-off lines collapse into one stacked box per pattern or file name, under "Repeated changes", and their connections merge.
- **Migration** mode, with `migration`: old tool → package → new mechanism as flows, and the files that still use an old tool at the head commit.

Add `patterns` when the PR repeats an edit in several files (renames, API migrations, config moves, dependency swaps). Name each edit once:

- `files` for edits that are whole files (a config added to or deleted from every package); compute the list from `pr.files` in the generator. The pattern claims every changed line of those files that no `match` rule names.
- `match` for edits inside files. A line counts under the **first** pattern whose rule matches it, so list specific patterns before general ones (a `script` entry before "every script that mentions vite"). Match rules come before `files`: a line a rule matches counts under that rule's pattern even in another pattern's file.
- Pick the `verdict` for the reviewer: `mechanical` (skim), `check-once` (one shared cause, such as a catalog bump), `port` (deleted logic that must reappear elsewhere).

Add `migration` when the PR replaces a tool or library. `leftovers.match` runs as `git grep -E` (POSIX extended, so no `\b`) over `leftovers.paths` pathspecs at the head commit; exclude vendored folders with `:(exclude)dir/**`.

The validator checks that ids are unique and not `t` or `n` (the page's tags for punctuation and one-off lines), regexes compile and `files` are files the PR changes; the build warns about a pattern that matches nothing. Diff lines that look like a credential are hidden on the page, and lockfiles count as generated.

The analysis tags and counts every changed line, but the page embeds at most 100,000 diff lines, 4,000 per file. Every file gets its first 120 lines; the rest goes first to files the graph names (with pseudocode, symbols or highlights), then other code, smaller files first, and data files such as catalogs, fixtures and snapshots last. The build warns when it cuts a file, and the page says how many changed lines a cut file leaves out and links to the file on GitHub.

### Pseudocode

The Pseudocode view shows the PR as a diff of pseudocode, read by scrolling down through its levels: **PR** (one block for the whole PR, with a scope strip of changed areas and a notice when no existing runtime paths changed) → **Concepts** → **Services** → **Modules** → **Files**. The Detail slider follows the scroll and jumps between levels; clicking a block jumps to its parts one level down. At **Services** and **Modules**, each block's heading carries its parent service (for modules), line counts, and graph-derived caller or scope tags (such as `new library · no runtime callers` or `tests & config only`); **Files** show the path and first changed line, and a file without pseudocode shows its real code there, numbered from the diff. Where a box has no pseudocode, the boxes inside it stand in, down to a file's code; a box with nothing inside it (an external package, a database) keeps its pseudocode at every deeper level. Pseudocode on an unchanged box is ignored. Generated files such as lockfiles show no code. A file's code folds its import changes when it has others, and an added or deleted file's head (license, comments, imports); each fold says how many changed lines it holds and opens the file's diff.

**Code beside**, a switch over the reader, keeps each block's pseudocode next to its code: at **PR** each highlight with its story and the lines it cites, below that the `code` excerpts of the symbols in the block's scope, or a file's numbered diff when none has one. Without it, **See actual code** under a block shows the same code on demand.

Each line starts with `+` (behaviour the PR adds), `-` (behaviour it removes) or a space (context), as in a unified diff; indent with spaces after the marker. A blank line is a single space, and tabs are not allowed.

```
 on prepare-rename request
-  ask the TS 6 tsserver plugin
+  if useTsgo is off: ask the TS 6 plugin
+  else if ts7 context is enabled: ask the native TS 7 service
+  else: return no rename
```

For a PR that adds a standalone library or scaffolding with no production callers yet, state that explicitly and separate it from tests and build wiring instead of stitching them into a fake runtime flow:

```
+new library @scope/analysis-model (no runtime callers yet)
+  FactKey(fact, subject, period, observedTime, args)
+  WireKey: decode("v2|…" ? v2 : legacy), encode → v2
 TS API runtime: unchanged
+  test: assert parity(WireKey, legacyCodec)
 workspace / Docker:
+  register libs/analysis-model; COPY into tsapi image
```

- Write code, not prose: calls, conditions, loops, data shapes, routes, tables, settings. Use the names in the code you read, and shorten a body to the line that matters.
- A changed behaviour is a `-` line and the `+` line that replaces it. Keep only the context lines that place them. Code that moves and keeps its behaviour is context; mark only what changed.
- Never fabricate a runtime flow when no runtime path changed. If a new library or module has no production callers yet, lead with `+new library <name> (no runtime callers yet)` (or `(tests & build only)`). If a modified service or module has no changed production source files (only tests, manifests, translations/config, or docs — not production code such as migrations or init logic), lead with ` runtime: unchanged` before those lines. Keep definitions, test assertions and build/deploy steps in separate sections.
- A repeated mechanical edit is one representative `-`/`+` pair, not a line per file.
- Put no commentary, explanations or file names as labels in the lines, except brief scope/wiring headers like `+new library <name> (no runtime callers yet)` or ` <service> runtime: unchanged` needed to make reachability clear. Paths that are code, such as an import specifier or a runtime path, stay.
- Each level states the change at its own grain: the PR's block names the flows (or standalone additions and whether runtime paths changed), a module's block its functions and their conditions. Do not repeat a coarser block line for line.
- Length: `pr.pseudocode` 5–15 lines (at most 24) of at most 80 characters; every other block 3–12 lines (at most 16) of at most 64 characters, since Code beside sets those blocks next to their code. The marker counts toward the width. A longer line wraps under its own indent.

Where to write it:

- `pr.pseudocode`: the whole PR — its changed runtime entry points and main flow before → after, or, when no existing runtime path changed, the standalone library/scaffolding added (stating that it has no runtime callers yet) separated from test and build wiring.
- Every concept: the change seen through it (for "UI", what a person sees and does).
- Every changed level-0 and level-1 box: the change inside it (stating ` runtime: unchanged` only when no production source files changed in that box, and `(no runtime callers yet)` on a new unused library).
- Level-2 files a reviewer must read, when their code is long or does not explain itself. Other files show their code at Files. Skip short or mechanical files, and a file that is its module's only file: the module's block already says it.
- Never level 3: Code shows each symbol's `code` excerpt, so give the symbols that matter one.

The validator checks every block's shape and warns about concepts and changed services and modules without pseudocode.

### Highlights

Pseudocode's **PR** level shows the highlights, in this order, each with the lines it cites (beside the whole PR's pseudocode with Code beside, under **See actual code** without). Order the story the way the change flows: the user-facing or entry-point change first, then the path the data or request takes through the system, then infra and deployment, then tests. Each step points at the boxes it is about and cites at least one line that shows its claim.

### Concepts

Concepts are lenses for the concept selector. Use only those that apply to the PR, each tagging at least two nodes or edges (drop one that would tag fewer, and tag those boxes with another concept), ordered user-facing → infrastructure. Standard ids, in this order:

`ui`, `frontend` (client logic, state), `api` (HTTP endpoints and contracts), `backend` (server logic), `communication` (cross-service calls, queues, events), `auth`, `database`, `observability`, `infra` (Terraform, CI/CD, deployment, env config), `tests`, `docs`.

`all` is reserved: the page adds it. Add at most two custom concepts (for example `feeds`, `ocr`), and only when one names the PR's domain better than any standard concept; place it where it fits in that order. Tag a node with the concepts of the node itself; a renderer treats a container as matching when any descendant matches. Give every leaf box at least one concept, external systems included: no concept lens shows a box without one, and at the Concepts level a service or external system without one sits in "Other".

### Secrets

Name env vars and secrets; leave their values out. Code excerpts are verbatim, so pick ranges without credentials; the validator rejects strings that look like keys, tokens, private keys or URLs with passwords.

### Ids

Use readable, stable IDs such as `svc:api`, `mod:api/orders`, `file:src/apps/api/src/orders.ts`, `sym:src/apps/api/src/orders.ts#createOrder`, `db:commerce`, `tbl:commerce.orders`, `q:order-events` and `ext:payments`.
