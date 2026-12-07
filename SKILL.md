---
name: pr-interactive-review
description: Turn one GitHub pull request into a self-contained interactive HTML review with a change map, walkthrough and code evidence.
disable-model-invocation: true
argument-hint: "<PR URL or number> [output .html path]"
---

Turn one GitHub pull request into a self-contained HTML file. Scripts verify file metadata, line counts and code excerpts against the PR. Cite code at the reviewed commit for every connection and story step. Mark claims that the code alone cannot settle as **inferred**.

`SKILL` below stands for the absolute path to this skill folder. `W` is the work folder printed by the fetch script. Save the output as `W/review.html` unless the user provides a path.

When `SKILL/node_modules` is missing, run `npm ci` in `SKILL` to install the layout engine and the browser driver.

## 1. Fetch the PR

```sh
node SKILL/scripts/fetch.mjs <PR URL or number>
```

Use the full PR URL from any directory. For a PR number, run from a clone with the target GitHub repository as `origin` or pass `--checkout <repo dir>`. The default work folder is `~/pr-reviews/<owner>/<repo>/pr-<number>/`. Override it with `--work <dir>`.

The script writes one snapshot to `W`:
- `pr.json`: metadata, every changed file with GitHub's status and line counts, the head commit and the merge base.
- `pr.diff`: the diff from the merge base to the head.

When a matching checkout is available, the script fetches the PR commits it needs and uses them to diff locally if GitHub cannot serve the diff.

## 2. Build the skeleton

```sh
node SKILL/scripts/skeleton.mjs W
```

It writes `W/skeleton.json` and prints an outline:
- the areas the PR touches (level 0)
- proposed modules (level 1)
- every changed file (level 2)
- ranked symbol candidates per file

This is the factual backbone you build on.

## 3. Read the code around the diff

Read code at the PR commits using `headSha` and `baseSha` from `W/pr.json`. In a matching checkout, use `git show "${HEAD_SHA}:path/to/file"` and `git grep -n <pattern> "${HEAD_SHA}" -- <paths>`. With no checkout, read files at those refs through GitHub. Use `baseSha` for removed code and earlier contracts.

For every changed file, answer these four questions:
- Which symbols matter?
- What calls the changed code?
- What does it reach across a service boundary: HTTP routes, queues, tables, buckets, env vars, secrets, deploy pipelines?
- Does any of it depend on something outside the code, such as config set elsewhere, which deployment runs, or an external system's behaviour?

Done when every connection and every story claim you plan to draw has a line of code you can cite, and you know which claims are inferred and what they depend on.

## 4. Write the graph

Read [the graph schema](references/graph-schema.md) for node hierarchy, evidence and change analysis.

Write a generator `W/graph.mjs` that writes `W/graph.json`. It starts from the skeleton, through `loadSkeleton(W)` in `SKILL/scripts/graph-kit.mjs`. Import the module by its absolute path, since `~` doesn't resolve in ES module imports. The module's header shows its helpers:
- `evidence(pr, path, text)` finds a cited line and returns the evidence object. Pass `{ side: "base" }` for removed code.
- `excerpt(diff, path, anchor)` cuts verbatim code excerpts out of the diff.
- `prMeta` fills the graph's `pr` object.

From the skeleton:
- **Keep as generated:** file ids, statuses and line counts.
- **Rewrite:** area and module labels, area kinds, the summaries of files that matter, and the concept descriptions.
- **Use as given:** the proposed areas and modules (each file's parent); regroup only where one directory mixes unrelated changes.
- **Choose symbols** from the candidates, strongest first, unless reading the code shows a better one.

Add context nodes, edges (each with evidence), concepts and highlights (each with evidence).

Write the pseudocode for the Pseudocode view (the schema's Pseudocode section): `pr.pseudocode`, one per concept, one per changed service and module, and one per file that matters. It is a diff of pseudocode, written from the code you read in step 3; the page shows nothing around it.

- `pr.summary` and the highlights are written for a reviewer: what changed, why, and what to look at.
- State as fact only what the cited code shows. Mark the rest `inferred`, saying what it depends on, or leave it out.
- Name env vars and secrets; leave their values out.

When the PR repeats one edit across many files, as a refactor, rename or migration does, add `patterns`, and `migration` when it replaces a tool (the schema's Change analysis section). They give the page its Patterns and Migration modes and the Map's Stack repeats. List specific patterns before general ones: a line counts under the first pattern whose `match` rule matches it, and a pattern's `files` claim the rest of those files' changed lines.

## 5. Validate and build

```sh
node SKILL/scripts/validate.mjs W/graph.json --work W
node SKILL/scripts/build.mjs W/graph.json <output.html> --work W
```

The validator checks:
- the schema
- the `pr` fields against GitHub
- every changed file against GitHub: present once, at level 2, with GitHub's status and line counts (the diff's, where GitHub lists +0 −0)
- every code excerpt against the diff: each range consecutive lines of one hunk, with its hunk's `@@` header when the same text is in more than one
- every evidence line against the code at its commit
- every string, for anything that looks like a credential
- `patterns` and `migration`, when present: unique ids, compiling regexes, files the PR changes

The build runs the same checks and refuses on any error. It then analyses the diff and prints one line: one-off lines, lines per pattern, auto-detected repeats, stacks and, with `migration`, tool swaps and files still on old tools. A pattern that matches nothing is a warning to fix. On a PR whose diff is larger than the page holds, the build warns which file diffs it cut; report that one. Done when there are 0 errors and 0 warnings, or each remaining warning has a reason you will report.

## 6. Check the page

```sh
node SKILL/scripts/check.mjs <output.html> --shots W/shots
```

This loads the page in headless Chrome: every view at every detail level, dark mode, the filters, the tour on Map and Lanes with a walk through every step, the Concepts level of each view, the Pseudocode view at each of its levels with zooming by click and keys and, with a change analysis, Stack repeats, Patterns (with a diff open) and Migration. It fails on errors, on requests that leave the file, on views that draw nothing without saying why, and on a tour step whose boxes are not lit, not in view or under the Map's Overview minimap.

Then open the screenshots in `W/shots`: `map-default`, `map-dark`, `lanes-fit` (the whole Lanes board), `map-concepts`, `lanes-concepts`, and the tour's `map-tour`, `map-tour-step1`, `lanes-tour-step1` and `map-tour-concepts`, plus `patterns`, `map-stacked-files`, `map-stacked-tour` and `migration` when the page has them, and the Pseudocode levels `pseudo-pr` through `pseudo-code`. Check that labels read cleanly, the boxes sit where the architecture says they should, and the first highlight frames the boxes it describes in both Map and Lanes. In Pseudocode, check that each level reads as code at its own grain, from the whole PR down to the changed lines. When something is off, fix the graph (the schema's Labels and Edges sections name the levers) and rebuild.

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
