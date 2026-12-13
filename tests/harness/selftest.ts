// Self-test for changes to the skill's scripts or renderer:
//   1. diff parser cases (quoted and non-ASCII paths, " b/" inside a path, git's tab after a path with spaces, CRLF,
//      renames, deletes, binaries, "\ No newline" markers)
//   2. the change analysis and validator on the "code" fixture (line counts GitHub lists as +0 −0, a pattern that
//      claims its files' lines, which files the page embeds first, excerpts out of order or in two hunks), and
//      repository access through an in-memory Repo (evidence, packages, migration leftovers, GitHub statuses), and
//      the change rules the validator, the analysis and the page share (credentials hidden, reserved tags, regexes
//      that do not compile, package groups)
//   3. synthetic graphs, rendered without validation (with their change analysis when they have a diff) and run
//      through app/check.ts (every view and level, dark mode, filters, Pseudocode's code rows, Code beside, switches and
//      links)
//   2b. hunks and excerpts (app/lib/diff-hunks.ts), and the "code" fixture's Pseudocode blocks (app/page/pseudocode.ts)
//      in process: folded imports and file heads, the hunk an excerpt names, no code for a generated file, a change
//      outside the file's symbols
//   2c. diagram projection (Hide others), Map placement with elkjs, and where the Map's camera opens, in process
//   2d. the review page read back as data, the runs app/check.ts plans for it, and why Chrome cannot start (the Codex
//      sandbox), in process
//   4. Pseudocode in Chrome: its rendering (indentation, a block's line label), the view menu, reading down the levels,
//      Code beside, the diff drawer (Escape and a click outside close it), the light / dark theme, and the reachability
//      and scope UI
//   5. every saved case under tests/cases/<id>/{output,metadata}/: its output/review.html matches metadata/case.json,
//      metadata/graph.json, metadata/changes.json and metadata/pseudocode.json
// Usage: node tests/harness/selftest.ts [--only <name substring>]
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { buildSkeleton, countedFiles, evidence, excerpt, parseDiff, symbolCandidates } from "../../app/graph-kit.ts";
import { diffRows, excerptRanges, findRange, splitDiffLines } from "../../app/lib/diff-hunks.ts";
import { loadWork, memoryRepo, statusOf } from "../../app/lib/snapshot.ts";
import { analyzeChanges } from "../../app/lib/changes.ts";
import { compilePatterns, lineClass, redactDiffLine, unitOf } from "../../app/lib/change-rules.ts";
import { chromePreflight, openChromeOrExit } from "../../app/lib/browser.ts";
import { checkReview, planRuns, runLine } from "../../app/check.ts";
import { readPage, renderPage } from "../../app/lib/inline.ts";
import { createModel } from "../../app/page/core.ts";
import { camShowsAll, MAP_READ_K, mapHomeTarget, type MapFrame } from "../../app/page/framing.ts";
import { overlapArea } from "../../app/page/geometry.ts";
import { MAP_ONE_VARIANT, MAP_VARIANT_BUDGET, mapCost, mapVariants, placeMap, variantScore, variantsFor, type MapSizes } from "../../app/page/map-layout.ts";
import { altModes, diffNav, readHash, writeHash, type NavContext } from "../../app/page/nav.ts";
import { createPseudocode, type PsBlock } from "../../app/page/pseudocode.ts";
import { readingPasses } from "../../app/page/guided-scroll.ts";
import { conceptTag, describePr, pathRole, scopeTag, usageDetail, usageTag } from "../../app/page/scope.ts";
import type { Pattern, PrGraph } from "../../app/pr-graph.ts";
import type { Camera, ElkInstance, Rect } from "../../app/page/app-types.ts";
import { validateGraph } from "../../app/validate.ts";
import { caseIds, metadataProblems, pseudocodeOf, readCase } from "./cases.ts";
import { renderUnvalidated } from "./render.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const { values } = parseArgs({ strict: true, options: { only: { type: "string" } } });
let failures = 0;
const expect = (cond: unknown, what: string): void => {
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
  if (!cond) failures++;
};

// 1. diff parser
const diff = [
  "diff --git a/src/plain.ts b/src/plain.ts",
  "index 1..2 100644",
  "--- a/src/plain.ts",
  "+++ b/src/plain.ts",
  "@@ -1,2 +1,2 @@ export function plain() {",
  "-  return 1;",
  "+  return 2;",
  'diff --git "a/src/caf\\303\\251.ts" "b/src/caf\\303\\251.ts"',
  "index 1..2 100644",
  '--- "a/src/caf\\303\\251.ts"',
  '+++ "b/src/caf\\303\\251.ts"',
  "@@ -1 +1 @@",
  "-const cafe = 1;",
  "+const cafe = 2;",
  "diff --git a/docs/a b/note.md b/docs/a b/note.md",
  "--- a/docs/a b/note.md",
  "+++ b/docs/a b/note.md",
  "@@ -1 +1 @@",
  "-old note",
  "+new note",
  "diff --git a/src/old.ts b/src/new.ts",
  "similarity index 100%",
  "rename from src/old.ts",
  "rename to src/new.ts",
  "diff --git a/src/gone.ts b/src/gone.ts",
  "deleted file mode 100644",
  "--- a/src/gone.ts",
  "+++ /dev/null",
  "@@ -1 +0,0 @@",
  "-export const gone = true;",
  "diff --git a/img/logo.png b/img/logo.png",
  "Binary files a/img/logo.png and b/img/logo.png differ",
  "diff --git a/docs/my notes.md b/docs/my notes.md",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/docs/my notes.md\t",
  "@@ -0,0 +1 @@",
  "+hello",
  "diff --git a/src/tail.ts b/src/tail.ts",
  "--- a/src/tail.ts",
  "+++ b/src/tail.ts",
  "@@ -1 +1,2 @@",
  "-const end = 1",
  "\\ No newline at end of file",
  "+const end = 2",
  "+export { end }",
].join("\n");
const files = parseDiff(diff);
expect(files.get("src/plain.ts")?.lines.length === 3, "plain file keeps only its own hunk");
expect(files.get("src/café.ts")?.lines.join("\n").includes("const cafe = 2"), "quoted non-ASCII path is unquoted and keeps its hunk");
expect(files.get("docs/a b/note.md")?.lines.includes("+new note"), 'a path containing " b/" is keyed correctly');
expect(files.get("src/new.ts")?.oldPath === "src/old.ts" && files.get("src/new.ts")?.lines.length === 0, "pure rename has old path and no hunks");
expect(files.get("src/gone.ts")?.lines.includes("-export const gone = true;"), "deleted file is keyed by its old path");
expect(files.get("img/logo.png")?.binary === true, "binary file is marked binary");
expect(parseDiff(diff.replace(/\n/g, "\r\n")).get("src/plain.ts")?.lines.length === 3, "CRLF diff parses the same");
expect(excerpt(diff, "src/plain.ts", "return 2") === "@@ -1,2 +1,2 @@ export function plain() {\n-  return 1;\n+  return 2;", "excerpt is verbatim");
expect(symbolCandidates(files.get("src/plain.ts")!.lines)[0]?.name === "plain", "symbol candidate from the hunk header");
expect(files.get("docs/my notes.md")?.lines.includes("+hello"), "git's tab after a path with spaces is not part of the path");
expect(files.get("src/tail.ts")?.lines.join("\n") === "@@ -1 +1,2 @@\n-const end = 1\n+const end = 2\n+export { end }", '"\\ No newline" markers are not diff lines');

// 2. change analysis and validator on the code fixture
const work = mkdtempSync(join(tmpdir(), "review-selftest-"));
execFileSync(process.execPath, [join(here, "make-synthetic.ts"), work]);
const codeWork = loadWork(join(work, "code.work"));
const codeGraph = JSON.parse(readFileSync(join(work, "code.json"), "utf8")) as PrGraph;
const notes = countedFiles(codeWork.pr, codeWork.diff).find((f) => f.path === "docs/my notes.md");
expect(notes?.additions === 3 && notes.countedFromDiff, "a file GitHub lists as +0 −0 is counted from the diff");
{
  const pattern: Pattern = { id: "sum", name: "sum", label: "Sum the inputs", verdict: "mechanical", summary: "s", files: ["src/app.ts"] };
  const { data } = analyzeChanges({ ...codeGraph, patterns: [pattern] }, codeWork);
  const app = data.files.find((f) => f.path === "src/app.ts")!;
  const changed = app.lines.filter((x) => x[0] === "+" || x[0] === "-");
  expect(changed.length > 0 && changed.every((x) => x[2] === "sum" || x[2] === "t"), "a pattern's files claim every changed line in them");
  expect(data.patterns[0]?.lines === changed.filter((x) => x[2] === "sum").length, "a files pattern counts the lines it claims");
}
{
  // 30 catalogs of 4,000 lines are more than the page holds: the file the graph names keeps all its lines, every file
  // keeps at least its first lines, and the catalogs are cut last.
  const big = Array.from({ length: 30 }, (_, i) =>
    [
      `diff --git a/i18n/${i}.json b/i18n/${i}.json`,
      `--- a/i18n/${i}.json`,
      `+++ b/i18n/${i}.json`,
      "@@ -0,0 +1,4000 @@",
      ...Array.from({ length: 4000 }, (_, j) => `+  "k${j}": "v${j}",`),
    ].join("\n"),
  );
  const named = [
    "diff --git a/src/main.ts b/src/main.ts",
    "--- a/src/main.ts",
    "+++ b/src/main.ts",
    "@@ -0,0 +1,300 @@",
    ...Array.from({ length: 300 }, (_, j) => `+export const v${j} = ${j};`),
  ].join("\n");
  const diffText = [...big, named].join("\n");
  const prFiles = [
    ...Array.from({ length: 30 }, (_, i) => ({ path: `i18n/${i}.json`, status: "added", additions: 4000, deletions: 0 })),
    { path: "src/main.ts", status: "added", additions: 300, deletions: 0 },
  ];
  const graph = {
    pr: { number: 1 },
    nodes: [
      { id: "file:main", parent: null, level: 2 as const, kind: "file" as const, label: "main.ts", status: "added" as const, concepts: [], summary: "s", path: "src/main.ts", pseudocode: "+export values" },
    ],
    highlights: [],
  };
  const { data, warnings } = analyzeChanges(graph, { pr: { files: prFiles, checkout: null }, diff: diffText });
  const main = data.files.find((f) => f.path === "src/main.ts")!;
  const cats = data.files.filter((f) => f.path.startsWith("i18n/"));
  const embedded = data.files.reduce((n, f) => n + f.lines.length, 0);
  expect(!main.truncated && main.changed === 300, "the file the graph names keeps all its lines");
  expect(cats.every((f) => f.lines.length >= 120) && cats.some((f) => f.truncated && f.cut === "page" && (f.omitted ?? 0) > 0), "every file keeps its first lines; the rest are cut to fit, with a count of what is left out");
  expect(embedded <= 100000 && cats.every((f) => f.changed === 4000), "the page embeds at most 100,000 lines and still counts every line");
  expect(warnings.some((w) => /cut to fit the page/.test(w)), "cutting files is reported");
}
{
  const g = structuredClone(codeGraph);
  g.nodes.find((n) => n.id === "sym:app#handle")!.code = "+  return a + b + c + d;\n-  return 1;";
  g.nodes.find((n) => n.id === "sym:dup#two")!.code = "-  return value;\n+  return value + 1;";
  const { errors, warnings } = validateGraph(g, codeWork);
  expect(errors.some((e) => e.startsWith("node sym:app#handle: code lines are not consecutive")), "an excerpt with its lines out of order is an error");
  expect(warnings.some((w) => w.startsWith("node sym:dup#two: code matches 2 places")), "an excerpt found in two hunks asks for its hunk header");
  const ok = validateGraph(codeGraph, codeWork);
  expect(![...ok.errors, ...ok.warnings].some((m) => /^node sym:(app|dup)#/.test(m)), "excerpts with a hunk header, a no-newline marker or a blank line validate");
}
{
  // Repository access (app/lib/snapshot.ts): evidence lookup, the validator's evidence check, the package lookup and the
  // migration leftover search all read one Repo; memoryRepo stands in for git and GitHub.
  const ref = { repo: "example/widgets", headSha: "H", baseSha: "B", checkout: null };
  const files = {
    H: {
      "pkgs/a/package.json": "{}\n",
      "pkgs/a/src/x.ts": 'import neu from "new-lib";\nexport const x = neu();\n',
      "pkgs/a/src/copy.ts": 'import neu from "new-lib";\n',
      "pkgs/b/package.json": "{}\n",
      "pkgs/b/y.ts": 'import old from "old-lib";\nconst token = "ghp_' + "a".repeat(36) + '"; // old-lib\nexport const y = old();\n',
      "docs/old.md": "We used old-lib.\n",
    },
    B: { "pkgs/a/package.json": "{}\n", "pkgs/a/src/x.ts": 'import old from "old-lib";\nexport const x = old();\n' },
  };
  const repo = memoryRepo(files);
  const ev = evidence(ref, "pkgs/a/src/x.ts", "export const x", { repo });
  expect(ev.line === 2 && ev.side === "head", "evidence() finds a line through the repository it is given");
  expect(evidence(ref, "pkgs/a/src/x.ts", "old-lib", { side: "base", repo }).line === 1, "evidence() reads the base commit");
  let missing = "";
  try {
    evidence(ref, "pkgs/b/y.ts", "old", { side: "base", repo });
  } catch (e) {
    missing = String(e);
  }
  expect(/pkgs\/b\/y\.ts does not exist at the base commit/.test(missing), "evidence() names a file missing at a commit");

  const head = codeWork.pr.headSha;
  const base = codeWork.pr.baseSha;
  const g = structuredClone(codeGraph);
  g.nodes.find((n) => n.id === "sym:app#handle")!.evidence = [
    { path: "src/app.ts", side: "head", line: 2, text: "return a + b" },
    { path: "src/app.ts", side: "head", line: 9, text: "return a + b" },
    { path: "src/app.ts", side: "base", line: 1, text: "handle" },
  ];
  const fake = memoryRepo({ [head]: { "src/app.ts": "export function handle(a, b) {\n  return a + b;\n}\n" }, [base]: {} });
  const r = validateGraph(g, { ...codeWork, repo: fake });
  expect(r.checked?.evidence === 1, "the validator confirms evidence through the work's repository");
  expect(r.errors.includes('node sym:app#handle: "return a + b" is not on or near line 9 of src/app.ts at the head commit'), "evidence on the wrong line is an error");
  expect(r.errors.includes("node sym:app#handle: evidence file src/app.ts does not exist at the base commit"), "evidence in a file missing at its commit is an error");

  expect(statusOf("copied") === "added" && statusOf("removed") === "removed" && statusOf("renamed") === "modified", "GitHub file statuses map to the graph's");
  const diffText = [
    "diff --git a/pkgs/a/src/x.ts b/pkgs/a/src/x.ts",
    "--- a/pkgs/a/src/x.ts",
    "+++ b/pkgs/a/src/x.ts",
    "@@ -1,2 +1,2 @@",
    '-import old from "old-lib";',
    "-export const x = old();",
    '+import neu from "new-lib";',
    "+export const x = neu();",
    "diff --git a/pkgs/a/src/copy.ts b/pkgs/a/src/copy.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/pkgs/a/src/copy.ts",
    "@@ -0,0 +1 @@",
    '+import neu from "new-lib";',
  ].join("\n");
  const migration = {
    from: [{ tool: "old-lib", match: "old-lib" }],
    to: [{ tool: "new-lib", match: "new-lib" }],
    leftovers: { match: "old-lib", paths: ["pkgs"] },
  };
  const pr = {
    ...ref,
    files: [
      { path: "pkgs/a/src/x.ts", status: "modified", additions: 2, deletions: 2 },
      { path: "pkgs/a/src/copy.ts", status: "copied", additions: 1, deletions: 0 },
    ],
  };
  const graph = { nodes: [], highlights: [], migration };
  const { data } = analyzeChanges(graph, { pr, diff: diffText, repo });
  const x = data.files.find((f) => f.path === "pkgs/a/src/x.ts");
  expect(x?.pkg === "pkgs/a" && x.unit === "pkgs/a", "a file's package is the nearest directory with a package.json in the repository's trees");
  expect(data.files.find((f) => f.path === "pkgs/a/src/copy.ts")?.status === "added", "a file GitHub lists as copied is added");
  const left = data.migration?.leftovers ?? [];
  expect(
    left.length === 1 && left[0].path === "pkgs/b/y.ts" && left[0].refs.map((l) => l.line).join() === "1",
    "leftovers are searched at the head commit within their paths, skipping lines with secrets",
  );
  const blind = analyzeChanges(graph, { pr, diff: diffText, repo: memoryRepo(files, { searchable: false }) });
  expect(blind.data.files.every((f) => f.pkg === null), "without trees to list there are no packages");
  expect(
    blind.data.files.every((f) => f.unit === "(other)") && (blind.data.migration?.swaps ?? []).every((s) => s.unit === "(other)"),
    'a file with no package and no top-level box is in the "(other)" group, in migration swaps too',
  );
  expect(
    /No local checkout/.test(blind.data.migration?.leftoversNote ?? "") && blind.warnings.some((w) => w.startsWith("migration.leftovers: skipped")),
    "without a searchable repository the leftover search is skipped and said so",
  );
  const broken = analyzeChanges({ ...graph, migration: { ...migration, leftovers: { match: "(" } } }, { pr, diff: diffText, repo });
  expect(
    /^The leftover search failed \(/.test(broken.data.migration?.leftoversNote ?? "") && broken.warnings.some((w) => w.startsWith("migration.leftovers: git grep -E failed (")),
    "a failed leftover search is reported",
  );
}
{
  // Change rules (app/lib/change-rules.ts): what the validator, the change analysis and the page agree on.
  const token = `ghp_${"a".repeat(36)}`;
  const hidden = redactDiffLine(`+const t = "${token}";`);
  expect(hidden.hidden && hidden.line === "+••• line hidden: it looks like a credential", "a diff line with a credential is hidden, keeping its sign");
  expect(!redactDiffLine(`@@ -1 +1 @@ ${token}`).hidden && !redactDiffLine("+const t = process.env.TOKEN;").hidden, "hunk headers and lines without a credential stay");
  const secretDiff = ["diff --git a/src/k.ts b/src/k.ts", "--- a/src/k.ts", "+++ b/src/k.ts", "@@ -1 +1 @@", "-const t = 1;", `+const t = "${token}";`].join("\n");
  const secret = analyzeChanges({ nodes: [], highlights: [] }, { pr: { files: [{ path: "src/k.ts", status: "modified", additions: 1, deletions: 1 }], checkout: null }, diff: secretDiff });
  expect(
    !JSON.stringify(secret.data).includes(token) && secret.warnings.includes("1 diff line(s) looked like a credential and are hidden on the page"),
    "the change analysis embeds no credential and says how many lines it hid",
  );
  const bad: Pattern = { id: "bad", name: "bad", verdict: "mechanical", summary: "s", match: [{ line: "(" }, { line: "x", path: "[" }, { line: "y", path: "" }] };
  const compiled = compilePatterns([bad]);
  expect(
    compiled.patterns[0].rules.length === 1 && compiled.patterns[0].rules[0].path === null && compiled.problems.map((x) => `${x.rule}.${x.field}`).join() === "0.line,1.path",
    "a match rule with a regular expression that does not compile is left out and named; an empty path matches every file",
  );
  const warned = analyzeChanges({ ...codeGraph, patterns: [bad] }, codeWork).warnings;
  expect(warned.some((w) => w.startsWith("pattern bad match #1 line: invalid regular expression (")) && warned.some((w) => w.startsWith("pattern bad match #2 path: invalid regular expression (")), "the change analysis warns about rules it leaves out");
  const g = structuredClone(codeGraph);
  g.patterns = [{ ...bad, id: "n" }, bad];
  g.migration = { from: [{ tool: "old", match: "(" }], to: [{ tool: "new", match: "new" }] };
  const { errors } = validateGraph(g, codeWork);
  expect(errors.includes('pattern #1 n: id "n" is reserved (the page tags punctuation and one-off lines with it)'), "a pattern may not take a tag the page reserves");
  expect(
    errors.includes("pattern #2 bad: match #1.line must be a valid regular expression") &&
      errors.includes("pattern #2 bad: match #2.path must be a valid regular expression") &&
      !errors.some((e) => e.startsWith("pattern #2 bad: match #3")) &&
      errors.includes("migration.from #1: match must be a valid regular expression"),
    "the validator rejects the rules the change analysis would leave out",
  );
  expect([null, "t", "n", "~3", "sum"].map(lineClass).join() === ",trivial,novel,auto,pattern", "a line's tag says punctuation, one-off code, an auto-detected repeat or a pattern");
  expect(unitOf({ pkg: "pkgs/a", area: "area:x" }) === "pkgs/a" && unitOf({ pkg: null, area: "area:x" }) === "area:x" && unitOf({ pkg: null, area: null }) === "(other)", "a file's group is its package, else its top-level box, else (other)");
}
{
  // Hunks and excerpts (app/lib/diff-hunks.ts): one numbering and one matcher for graph-kit, the validator, the page and
  // app/check.ts.
  const dupRows = diffRows(splitDiffLines(parseDiff(codeWork.diff).get("src/dup.ts")!.lines));
  const two = excerptRanges("@@ -40,3 +40,3 @@ function two() {\n-  return value;\n+  return value + 1;")[0];
  const at = findRange(dupRows, two);
  expect(at.length === 1 && dupRows[at[0] + 1].n === 41 && dupRows[at[0] + 1].h === "40,40", "an excerpt's hunk header picks its hunk, numbered from the header");
  expect(findRange(dupRows, { ...two, header: null, key: null }).length === 2, "the same lines without a header match both hunks");
  const authored = excerpt(codeWork.diff, "src/dup.ts", "return value + 1", { before: 1, after: 1 });
  expect(authored === "@@ -1,3 +1,3 @@ function one() {\n-  return value;\n+  return value + 1;\n }", "excerpt() starts lines found in two hunks with their hunk header");
  const g = structuredClone(codeGraph);
  g.nodes.find((n) => n.id === "sym:dup#two")!.code = authored;
  const { errors, warnings } = validateGraph(g, codeWork);
  expect(![...errors, ...warnings].some((m) => m.startsWith("node sym:dup#two")), "an excerpt from excerpt() validates without asking for its hunk header");
  const removed = diffRows([["@", "@@ -3,2 +0,0 @@"], ["-", "a"], ["-", "b"]], { removed: true });
  expect(removed.map((r) => r.n).join(",") === "3,4", "a deleted file's rows keep their old line numbers");
}
{
  // Pseudocode blocks (app/page/pseudocode.ts) on the code fixture, in process.
  const { data } = analyzeChanges(codeGraph, codeWork);
  const ps = createPseudocode(createModel(codeGraph, data), data);
  const of = (level: number, id: string): PsBlock[] => ps.blocks(level, "all").filter((b) => b.node === id);
  const rows = (bs: PsBlock[]): string[] => bs.flatMap((b) => b.rows.map((r) => (r.gap ? `⋯${r.hidden}` : `${r.n ?? ""}|${r.t}${r.text}`)));
  const app = rows(of(2, "file:app"));
  expect(app.includes("⋯6") && !app.some((r) => r.endsWith("|+  c,")), "Files: imports spread over lines without semicolons fold, and the fold counts them");
  const tool = of(2, "file:tool");
  expect(rows(tool)[0] === "⋯4" && rows(tool)[1] === "5|+def main():" && tool[0].label?.line === 5, "Files: an added Python file starts at its first code, its head folded");
  expect(rows(of(2, "file:notes"))[0] === "1|+# Notes", 'Files: a Markdown title is text, not a "#" comment');
  const dup = of(3, "sym:dup#two");
  expect(dup[0]?.label?.line === 41 && rows(dup).includes("41|+  return value + 1;"), "Code: an excerpt found in two hunks shows the one its header names");
  const limit = rows(of(3, "sym:app#limit"));
  expect(limit.includes("|-const LIMIT = 10") && limit.includes("27|+const LIMIT = 20") && !limit.some((r) => /No newline/.test(r)), 'Code: an excerpt with a "\\ No newline" marker is found');
  expect(rows(of(3, "file:app")).includes("28|+export { LIMIT }"), "Code: a change outside the file's symbols shows under the file");
  expect(!of(3, "sym:lock#leftpad").length && !of(3, "file:lock").length, "Code: a generated file shows no code, its symbols' excerpts included");
  expect(ps.blocks(-2, "all").length === 1 && ps.blocks(-2, "all")[0].isPr === true, "PR: one block for the whole PR");
  const passes = readingPasses(createModel(codeGraph, data), ps, "all");
  expect(passes.length === 5 && passes.every((pass, i) => pass.length === ps.blocks(i - 2, "all").length), "Pseudocode visits every block by level, from the whole PR to Files");
  expect(passes[0][0].examples[0]?.node === "sym:app#handle" && passes[0][0].highlights?.length === 2, "The whole PR's code is each supported highlight's");
  expect(passes[1].some(s => s.examples.some(b => b.node === "sym:dup#two" && b.label?.line === 41)), "Concepts show numbered symbol excerpts as their code");
  expect(!passes.flat().some(stop => stop.examples.some(b => b.node === "sym:lock#leftpad")), "Pseudocode does not surface generated code as evidence");
}
{
  // Links (app/page/nav.ts): every hash key read and written in one place, checked against the data.
  const ctx: NavContext = {
    modes: ["map", "pseudo"],
    minLevel: -1,
    maxLevel: 2,
    hasConcept: (id) => id === "all" || id === "backend",
    hasNode: (id) => id === "svc:a",
    hasStacks: false,
  };
  const st = readHash("#v=map&d=1&c=backend&s=svc:a&changed=1&hide=1&stack=1", ctx);
  expect(
    isDeepStrictEqual(st, { mode: "map", level: 1, at: null, beside: false, concept: "backend", selected: "svc:a", changedOnly: true, hideOthers: true, stacked: false }),
    "a link's keys are read together; stack needs stacks",
  );
  expect(
    new URLSearchParams(writeHash(st, "#keep=me&z=concepts&tour=1&step=2&read=pinned")).toString() === "keep=me&v=map&d=1&c=backend&s=svc%3Aa&changed=1&hide=1",
    "writing a link keeps foreign keys and drops the retired ones (z, tour, step, read)",
  );
  const legacy = readHash("v=tour&step=9&z=concepts", ctx);
  expect(legacy.mode === "map" && legacy.level === -1 && readHash("v=lanes&d=1", ctx).mode === "map", "old Tour and Lanes links open the Map; z=concepts is the Concepts level");
  const bad = readHash("v=patterns&d=7&c=nope&s=gone", ctx, 5);
  expect(bad.mode === "map" && bad.level === 2 && bad.concept === "all" && bad.selected === null, "an unknown view, concept or box is dropped; a bad level falls back within range");
  const startsInPseudo = { ...ctx, startView: "pseudo" };
  const partial = readHash("#c=backend&s=svc:a", startsInPseudo);
  expect(
    partial.mode === "pseudo" && partial.concept === "backend" && partial.selected === "svc:a" &&
      readHash("v=map&c=backend", startsInPseudo).mode === "map" && readHash("v=tour", startsInPseudo).mode === "map",
    "the configured opening view fills a missing view and keeps the link's other settings",
  );
  expect(readHash("v=pseudo&d=-2", ctx).level === -2 && readHash("v=map&d=-2", ctx).level === null && readHash("v=map&d=", ctx).level === null, "detail levels are checked against each view's range");
  expect(
    isDeepStrictEqual(altModes({ pr: { pseudocode: "+x" } }, null), ["pseudo"]) && altModes({ pr: {} }, null).length === 0,
    "Pseudocode needs pr.pseudocode",
  );
  const read = readHash("v=pseudo&at=2&d=2&beside=1", ctx);
  expect(
    read.mode === "pseudo" && read.level === 2 && read.at === 2 && read.beside && isDeepStrictEqual(readHash(writeHash(read), ctx), read),
    "Pseudocode keeps its level, block and Code beside in links",
  );
  const retired = readHash("v=pseudo&at=4&d=3", ctx);
  expect(
    retired.mode === "pseudo" && retired.level === 2 && retired.at === null && readHash("v=pseudo&d=4", ctx).level === null && readHash("v=map&d=3", { ...ctx, maxLevel: 3 }).level === 3,
    "a link to Pseudocode's retired Code level opens Files and discards the old block index",
  );
  const selectionOnly = readHash("v=pseudo&d=2&s=svc:a", ctx);
  const firstBlock = { ...selectionOnly, at: 0 };
  const firstBlockHash = writeHash(firstBlock);
  expect(
    selectionOnly.at === null && new URLSearchParams(firstBlockHash).get("at") === "0" && isDeepStrictEqual(readHash(firstBlockHash, ctx), firstBlock),
    "the first Pseudocode block round-trips separately from a link with only a selection",
  );
  expect(
    readHash("v=pseudo&at=-1", ctx).at === null && readHash("v=pseudo&at=", ctx).at === null &&
      readHash("v=map&at=2", ctx).at === null && !new URLSearchParams(writeHash({ ...st, at: 2 })).has("at"),
    "a block is read and written only for Pseudocode, and never below 0",
  );
  expect(
    readHash("v=map&beside=1", ctx).beside && !readHash("v=pseudo&beside=1", { ...ctx, modes: ["map"] }).beside,
    "Code beside stays in the link while another view is open, and only on a page with Pseudocode",
  );
  const old = (q: string): string => {
    const s = readHash(q, ctx);
    return `${s.mode}${s.beside ? "+beside" : ""}`;
  };
  expect(
    old("v=walk") === "pseudo+beside" && old("v=pinned&d=-1") === "pseudo+beside" && old("v=scroll&read=split") === "pseudo+beside" && old("v=scroll") === "pseudo+beside" && old("v=scroll&read=pseudo") === "pseudo",
    "old Walkthrough, Pinned logic and v=scroll links open Pseudocode, with the code beside unless they read Pseudocode",
  );
  const ch = diffNav(st, { ...st, mode: "pseudo", at: 1 });
  expect(ch.mode && ch.at && !ch.level && !ch.concept && !ch.selected && !ch.filters && !ch.beside, "a move lists exactly what it changes");
  expect(diffNav(st, { ...st, beside: true }).beside, "turning Code beside on is a move of its own");
}
{
  const g = structuredClone(codeGraph);
  g.migration = { from: [{ tool: "old", match: "old" }], to: [{ tool: "new", match: "new" }], leftovers: { match: "(?=old)" } };
  const bad = validateGraph(g, codeWork);
  expect(bad.errors.some((e) => e.includes("migration.leftovers.match")), "JS-only lookahead in migration.leftovers.match fails POSIX ERE validation");
  g.migration.leftovers = { match: "\\bold\\b" };
  const pcre = validateGraph(g, codeWork);
  expect(pcre.warnings.some((w) => w.includes("PCRE escape")), "PCRE escape in migration.leftovers.match triggers a POSIX ERE warning");
  const { data, warnings } = analyzeChanges(
    { ...codeGraph, migration: { from: [{ tool: "old", match: "old" }], to: [{ tool: "new", match: "new" }], leftovers: { match: "old" } } },
    { pr: { files: codeWork.pr.files, checkout: null, headSha: codeWork.pr.headSha }, diff: codeWork.diff },
  );
  expect(Boolean(data.migration?.leftoversNote) && warnings.some((w) => w.includes("migration.leftovers: skipped")), "missing checkout surfaces leftoversNote and warns instead of reporting zero leftovers");
}
{
  // Reachability & scope analysis for unwired new libraries, transitive library chains, wired libraries, and non-runtime PRs.
  const basePr: PrGraph["pr"] = {
    number: 1,
    title: "t",
    url: "https://github.com/o/r/pull/1",
    author: "a",
    state: "OPEN",
    isDraft: false,
    mergedAt: null,
    baseRef: "main",
    headSha: "a".repeat(40),
    baseSha: "b".repeat(40),
    additions: 10,
    deletions: 0,
    changedFiles: 2,
    summary: "s",
    pseudocode: "+new lib",
  };
  const mk = (nodes: PrGraph["nodes"], edges: PrGraph["edges"]): PrGraph => ({
    pr: basePr,
    concepts: [{ id: "backend", label: "Backend", description: "d" }],
    nodes,
    edges,
    highlights: [],
  });
  const unwiredModel = createModel(
    mk(
      [
        { id: "lib:new", parent: null, level: 0, kind: "library", label: "New Lib", status: "added", concepts: ["backend"], summary: "s" },
        { id: "file:lib", parent: "lib:new", level: 2, kind: "file", label: "index.ts", status: "added", concepts: ["backend"], summary: "s", path: "libs/new/index.ts" },
        { id: "lib:helper", parent: null, level: 0, kind: "library", label: "Helper Lib", status: "added", concepts: ["backend"], summary: "s" },
        { id: "file:helper", parent: "lib:helper", level: 2, kind: "file", label: "h.ts", status: "added", concepts: ["backend"], summary: "s", path: "libs/helper/h.ts" },
        { id: "svc:api", parent: null, level: 0, kind: "service", label: "API", status: "modified", concepts: ["backend"], summary: "s" },
        { id: "file:test", parent: "svc:api", level: 2, kind: "test-file", label: "parity.test.ts", status: "added", concepts: ["backend"], summary: "s", path: "apps/api/parity.test.ts" },
        { id: "file:pkg", parent: "svc:api", level: 2, kind: "config", label: "package.json", status: "modified", concepts: ["backend"], summary: "s", path: "apps/api/package.json" },
      ],
      [
        { from: "file:lib", to: "file:helper", kind: "imports", status: "added", concepts: ["backend"], evidence: [] },
        { from: "file:test", to: "file:lib", kind: "tests", status: "added", concepts: ["backend"], evidence: [] },
        { from: "file:pkg", to: "lib:new", kind: "configures", status: "added", concepts: ["backend"], evidence: [] },
      ],
    ),
  );
  const S = unwiredModel.scope;
  const label = (m: typeof unwiredModel) => (id: string) => m.node(id)?.label ?? id;
  expect(S.box("lib:new").unwired && S.box("lib:helper").unwired, "added library chain with only test/config callers is marked unwired");
  expect(
    S.box("lib:helper").callers?.runtime.length === 0 && isDeepStrictEqual(S.box("lib:helper").callers?.unwired, ["lib:new"]),
    "unwired library callers stay out of runtime callers and are tracked as unwired callers",
  );
  expect(isDeepStrictEqual(S.box("svc:api").only, ["tests", "config"]) && scopeTag(S.box("svc:api")) === "tests & config only", "service with only test and config changes gets tests & config only tag");
  expect(
    S.pr().kind === "unwired-library" && describePr(S.pr(), label(unwiredModel)).headline === "No existing runtime paths changed",
    "PR adding only unwired libraries reports no existing runtime paths changed",
  );

  const wiredModel = createModel(
    mk(
      [
        { id: "lib:new", parent: null, level: 0, kind: "library", label: "New Lib", status: "added", concepts: ["backend"], summary: "s" },
        { id: "file:lib", parent: "lib:new", level: 2, kind: "file", label: "index.ts", status: "added", concepts: ["backend"], summary: "s", path: "libs/new/index.ts" },
        { id: "lib:dead", parent: null, level: 0, kind: "library", label: "Dead Lib", status: "added", concepts: ["backend"], summary: "s" },
        { id: "file:dead", parent: "lib:dead", level: 2, kind: "file", label: "d.ts", status: "added", concepts: ["backend"], summary: "s", path: "libs/dead/d.ts" },
        { id: "svc:api", parent: null, level: 0, kind: "service", label: "API", status: "modified", concepts: ["backend"], summary: "s" },
        { id: "file:route", parent: "svc:api", level: 2, kind: "file", label: "route.ts", status: "modified", concepts: ["backend"], summary: "s", path: "apps/api/route.ts" },
      ],
      [
        { from: "file:route", to: "file:lib", kind: "imports", status: "added", concepts: ["backend"], evidence: [] },
        { from: "file:dead", to: "file:lib", kind: "imports", status: "added", concepts: ["backend"], evidence: [] },
      ],
    ),
  );
  const wired = wiredModel.scope.box("lib:new");
  expect(
    !wired.unwired && usageTag(wired, label(wiredModel)) === "used by API" && isDeepStrictEqual(wired.callers?.runtime, ["svc:api"]) && isDeepStrictEqual(wired.callers?.unwired, ["lib:dead"]),
    "added library imported by runtime service code is wired and excludes unwired libraries from runtime callers",
  );
  expect(wiredModel.scope.pr().kind === "runtime" && describePr(wiredModel.scope.pr(), label(wiredModel)).headline === null, "PR with runtime service caller reports normal runtime impact");

  const docsOnlyModel = createModel(
    mk(
      [
        { id: "svc:api", parent: null, level: 0, kind: "service", label: "API", status: "modified", concepts: ["backend"], summary: "s" },
        { id: "file:doc", parent: "svc:api", level: 2, kind: "doc", label: "README.md", status: "modified", concepts: ["backend"], summary: "s", path: "apps/api/README.md" },
      ],
      [],
    ),
  );
  expect(
    docsOnlyModel.scope.pr().kind === "non-runtime" && describePr(docsOnlyModel.scope.pr(), label(docsOnlyModel)).detail === "Only docs changed in this PR.",
    "PR changing only docs reports non-runtime impact with clean grammar",
  );

  const documentedLibrary = createModel(
    mk(
      [
        { id: "lib:new", parent: null, level: 0, kind: "library", label: "New Lib", status: "added", concepts: ["backend"], summary: "s" },
        { id: "file:lib", parent: "lib:new", level: 2, kind: "file", label: "index.ts", status: "added", concepts: ["backend"], summary: "s", path: "libs/new/index.ts" },
        { id: "infra:docs", parent: null, level: 0, kind: "infra", label: "Handbook", status: "modified", concepts: ["backend"], summary: "s" },
        { id: "file:guide", parent: "infra:docs", level: 2, kind: "doc", label: "guide.md", status: "modified", concepts: ["backend"], summary: "s", path: "docs/guide.md" },
      ],
      [{ from: "file:guide", to: "file:lib", kind: "imports", status: "added", concepts: ["backend"], evidence: [] }],
    ),
  );
  expect(
    usageDetail(documentedLibrary.scope.box("lib:new"), label(documentedLibrary)) === "Referenced only by docs (Handbook)." &&
      describePr(documentedLibrary.scope.pr(), label(documentedLibrary)).detail === "Adds new library New Lib with no runtime callers; referenced only by docs (Handbook).",
    "documentation references to an unwired library are labeled docs in usage and PR impact",
  );

  const infraConfigOnlyModel = createModel(
    mk(
      [
        { id: "infra:root", parent: null, level: 0, kind: "infra", label: "Root", status: "modified", concepts: ["backend"], summary: "s" },
        { id: "file:lock", parent: "infra:root", level: 2, kind: "config", label: "pnpm-lock.yaml", status: "modified", concepts: ["backend"], summary: "s", path: "pnpm-lock.yaml" },
      ],
      [],
    ),
  );
  expect(
    infraConfigOnlyModel.scope.pr().kind === "non-runtime" && describePr(infraConfigOnlyModel.scope.pr(), label(infraConfigOnlyModel)).detail === "Only config changed in this PR.",
    "config-only infra root does not redundantly add infra/build to impact detail",
  );

  const storagePlusTestModel = createModel(
    mk(
      [
        { id: "store:catalog", parent: null, level: 0, kind: "storage", label: "Catalog", status: "modified", concepts: ["backend"], summary: "s" },
        { id: "svc:api", parent: null, level: 0, kind: "service", label: "API", status: "modified", concepts: ["backend"], summary: "s" },
        { id: "file:test", parent: "svc:api", level: 2, kind: "test-file", label: "t.test.ts", status: "modified", concepts: ["backend"], summary: "s", path: "apps/api/t.test.ts" },
      ],
      [],
    ),
  );
  expect(storagePlusTestModel.scope.pr().kind === "runtime", "file-less modified storage root is treated as a changed runtime root");

  // File roles are one rule everywhere: a tooling dotfile or build config the graph marks "file" is config, in the
  // skeleton, in a service's scope and in a concept's.
  expect(
    pathRole("libs/a/.prettierrc.mjs") === "config" && pathRole("apps/web/vite.config.ts") === "config" && pathRole("Makefile") === "config" && pathRole("src/app.ts") === "code",
    "tooling dotfiles, x.config.ts and Makefiles are config by path",
  );
  const sk = buildSkeleton(
    { ...codeWork.pr, files: [{ path: "libs/a/.prettierrc.mjs", status: "added", additions: 1, deletions: 0 }, { path: "libs/a/src/a.ts", status: "added", additions: 1, deletions: 0 }] },
    "",
  );
  expect(sk.nodes.find((n) => n.path === "libs/a/.prettierrc.mjs")?.kind === "config" && sk.nodes.find((n) => n.path === "libs/a/src/a.ts")?.kind === "file", "the skeleton gives a tooling dotfile kind config");
  const dotfileModel = createModel(
    mk(
      [
        { id: "svc:api", parent: null, level: 0, kind: "service", label: "API", status: "modified", concepts: ["backend"], summary: "s" },
        { id: "file:fmt", parent: "svc:api", level: 2, kind: "file", label: ".prettierrc.mjs", status: "modified", concepts: ["backend"], summary: "s", path: "apps/api/.prettierrc.mjs" },
        { id: "file:test", parent: "svc:api", level: 2, kind: "test-file", label: "a.test.ts", status: "modified", concepts: ["backend"], summary: "s", path: "apps/api/a.test.ts" },
      ],
      [],
    ),
  );
  expect(
    dotfileModel.scope.box("svc:api").files.code === 0 && scopeTag(dotfileModel.scope.box("svc:api")) === "tests & config only" && dotfileModel.scope.pr().kind === "non-runtime",
    'a dotfile marked kind "file" in a live service is config, not runtime code',
  );
  expect(isDeepStrictEqual(conceptTag(dotfileModel.scope.concept("backend")), { text: "tests & config only", warn: false }), "a concept with only tests and a tooling dotfile is tagged tests & config only");

  // Parent cycle must report a validation error instead of hanging in createModel().
  const cyclic = mk(
    [
      { id: "svc:a", parent: "svc:b", level: 0, kind: "service", label: "A", status: "modified", concepts: ["backend"], summary: "s" },
      { id: "svc:b", parent: "svc:a", level: 0, kind: "service", label: "B", status: "modified", concepts: ["backend"], summary: "s" },
    ],
    [],
  );
  const cyclicRes = validateGraph(cyclic);
  expect(cyclicRes.errors.some((e) => e.includes("parent cycle")) && cyclicRes.impact === undefined, "validateGraph reports parent cycle errors without hanging");
  const cyclicModel = createModel(cyclic);
  expect(cyclicModel.roots.length === 1 && Boolean(cyclicModel.node("svc:a")) && Boolean(cyclicModel.node("svc:b")), "createModel breaks parent cycles and terminates cleanly");
}

{
  // Diagram projection, layouts and framing in process (core.ts view, lanes-layout.ts, map-layout.ts with elkjs,
  // framing.ts): what each view draws under its filters, Lanes' folding without overlaps, ELK placement, the tour camera.
  const synth = (name: string): PrGraph => JSON.parse(readFileSync(join(work, `${name}.json`), "utf8")) as PrGraph;
  const big = createModel(synth("dense400"));
  // Hide others: only the lens's boxes and their context, nested under their nearest drawn ancestor.
  let hideOk = true;
  for (let level = big.minLevel; level <= big.maxLevel; level++) {
    for (const c of big.concepts.slice(1)) {
      const all = big.view({ level, concept: c.id });
      const v = big.view({ level, concept: c.id, hideOthers: true });
      const kept = [...all.visible].filter((id) => all.state.get(id) !== "none");
      const nested = [...v.kids.values()].flat();
      hideOk &&=
        v.hideOthers &&
        kept.length === v.visible.size &&
        kept.every((id) => v.visible.has(id) && v.state.get(id) === all.state.get(id)) &&
        v.edges.every((e) => v.visible.has(e.from) && v.visible.has(e.to)) &&
        nested.length + v.roots.length === v.visible.size &&
        v.leaves.length + v.containers.length === v.visible.size &&
        v.containers.every((n) => v.kids.has(n.id)) &&
        [...all.visible].every((id) => v.visible.has(id) || v.rep(id) === null || (v.visible.has(v.rep(id)!) && big.isDescendantOrSelf(id, v.rep(id)!)));
    }
  }
  expect(hideOk, "Hide others keeps the lens's boxes and context, their connections and nesting, and maps the rest to a drawn ancestor");
  expect(!big.view({ level: 1, hideOthers: true }).hideOthers, "Hide others does nothing without a concept lens");

  // Map: ELK places every box inside its frame and no two siblings on each other; a big graph tries fewer option sets.
  const ELK = createRequire(join(root, "package.json"))("elkjs/lib/elk.bundled.js") as new () => ElkInstance;
  const mm = createModel(synth("big400"));
  const sizes: MapSizes = {
    card: (n) => ({ variant: "std", w: Math.max(156, Math.min(272, n.label.length * 8 + 92)), h: n.level === 0 ? 66 : 56, big: n.level === 0, sig: "" }),
    text: (text) => text.length * 8,
  };
  for (const level of [0, 1]) {
    const v = mm.view({ level });
    const placed = await placeMap(v, { elk: new ELK(), stage: { uw: 1200, uh: 700 }, sizes, node: (id) => mm.node(id) });
    let inside = true;
    for (const [frame, kids] of v.kids) {
      const f = placed.rects.get(frame)!;
      for (const k of kids) {
        const r = placed.rects.get(k)!;
        inside &&= r.x >= f.x - 0.5 && r.y >= f.y - 0.5 && r.x + r.w <= f.x + f.w + 0.5 && r.y + r.h <= f.y + f.h + 0.5;
      }
    }
    let apart = true;
    for (const sib of [v.roots, ...v.kids.values()])
      for (let i = 0; i < sib.length; i++) for (let j = i + 1; j < sib.length; j++) if (overlapArea(placed.rects.get(sib[i])!, placed.rects.get(sib[j])!) > 0) apart = false;
    const tries = variantsFor(mapCost(v), mapVariants(1).length);
    expect(
      placed.rects.size === v.visible.size && inside && apart && placed.unrouted.length === 0 && placed.fitK.length === tries && placed.variant >= 0,
      `Map at level ${level} (cost ${mapCost(v)}, ${tries} option set${tries === 1 ? "" : "s"}): every box placed inside its frame, siblings apart, every connection routed`,
    );
  }
  expect(variantsFor(MAP_ONE_VARIANT + 1, 5) === 1 && variantsFor(MAP_VARIANT_BUDGET + 1, 5) === 2 && variantsFor(10, 5) === 5, "a big Map tries fewer ELK option sets");
  expect(variantScore(1, 0) > variantScore(1.04, 3) && variantScore(1, 0) < variantScore(1.06, 3), "left-to-right is kept unless another option set fits 5% larger");

  // Where the Map opens, on a 1000×700 stage with the Map's insets.
  const ins = { t: 70, b: 28, l: 24, r: 64 };
  const vp = { w: 1000, h: 700, uw: 1000 - ins.l - ins.r, uh: 700 - ins.t - ins.b, ox: ins.l + (1000 - ins.l - ins.r) / 2, oy: ins.t + (700 - ins.t - ins.b) / 2, left: 0, top: 0, ins };
  const frameOf = (rects: [string, Rect][], bounds: Rect): MapFrame => ({ rects: new Map(rects), bounds, cardIds: rects.map(([id]) => id) });
  // Where a box of the map lands on the stage under a camera, and whether it lands inside the framing area.
  const onStage = (r: Rect, c: Camera): Rect => ({ x: vp.ox + (r.x - c.cx) * c.k, y: vp.oy + (r.y - c.cy) * c.k, w: r.w * c.k, h: r.h * c.k });
  const inArea = (r: Rect, c: Camera): boolean => {
    const b = onStage(r, c);
    return b.x >= ins.l - 0.5 && b.y >= ins.t - 0.5 && b.x + b.w <= ins.l + vp.uw + 0.5 && b.y + b.h <= ins.t + vp.uh + 0.5;
  };
  const whole = frameOf([["a", { x: 0, y: 0, w: 300, h: 200 }]], { x: 0, y: 0, w: 300, h: 200 });
  const fit = mapHomeTarget(vp, whole, () => true);
  expect(fit.k >= MAP_READ_K && camShowsAll(vp, fit, whole.bounds), "a map that fits at a readable zoom opens whole");
  // A big map: two boxes in its bottom-left corner, and the one changed box far off in its top-right corner.
  const lay = frameOf(
    [["a", { x: 0, y: 3880, w: 200, h: 56 }], ["b", { x: 260, y: 3900, w: 200, h: 56 }], ["far", { x: 5800, y: 0, w: 200, h: 56 }]],
    { x: 0, y: 0, w: 6000, h: 4000 },
  );
  const home = mapHomeTarget(vp, lay, (id) => id === "far");
  expect(home.k === MAP_READ_K && inArea(lay.rects.get("far")!, home) && !camShowsAll(vp, home, lay.bounds), "a big map opens at the readable floor over its changed boxes");
}

{
  // The review page as data (app/lib/inline.ts readPage) and the runs app/check.ts gives it, in process; and why
  // Chrome cannot start, known before trying (app/lib/browser.ts).
  const page = readPage(renderUnvalidated(codeGraph, join(work, "code.work")));
  expect(isDeepStrictEqual(page.graph, codeGraph) && page.changes?.files.some((f) => f.path === "src/app.ts"), "a rendered page reads back as its graph and its change analysis");
  const names = planRuns(page.graph!, page.changes).map((r) => r.name);
  expect(
    ["map-default", "map-hide-others", "pseudo-files", "beside-concepts", "beside-switch", "map-to-beside", "legacy-walk", "legacy-pinned", "legacy-code"].every((n) => names.includes(n)) &&
      !names.some((n) => /^(walk|pinned)-/.test(n) || n === "pseudo-code"),
    "the browser check plans the Map and its filters, Pseudocode with and without the code beside, the switches and old links",
  );
  expect(chromePreflight({ CODEX_SANDBOX: "seatbelt" }, "darwin", "25.0.0")?.kind === "sandbox", "Chrome is known not to start inside the Codex sandbox on macOS 26");
  expect(
    chromePreflight({}, "darwin", "25.0.0") === null && chromePreflight({ CODEX_SANDBOX: "seatbelt" }, "darwin", "24.6.0") === null && chromePreflight({ CODEX_SANDBOX: "seatbelt" }, "linux", "25.0.0") === null,
    "outside that sandbox, or on older macOS, Chrome is tried",
  );
}

// 3. renderer over fixtures
const graphs = readdirSync(work)
  .filter((f) => f.endsWith(".json"))
  .map((f) => join(work, f))
  .filter((g) => !values.only || g.includes(values.only));
const checkCode = !values.only || "code".includes(values.only);
const checkUnwiredDom = !values.only || "unwired".includes(values.only) || "pseudo".includes(values.only);
for (const g of graphs) {
  const name = g.split("/").pop()!.replace(/\.json$/, "");
  const page = join(work, `${name}.html`);
  const diffDir = join(work, `${name}.work`);
  writeFileSync(page, renderUnvalidated(JSON.parse(readFileSync(g, "utf8")) as PrGraph, existsSync(diffDir) ? diffDir : null));
  // A Chrome of its own for each page, as app/check.ts runs it (one browser kept through every page once hung on close).
  const chrome = await openChromeOrExit();
  const report = await checkReview(page, { shots: join(work, `${name}-shots`), chrome }).finally(() => chrome.close());
  const bad = report.runs.filter((r) => r.problems.length);
  const summary = `${report.runs.length - report.failed}/${report.runs.length} clean · screenshots in ${report.shots}`;
  expect(!bad.length, bad.length ? `${name}:\n${[...bad.map(runLine), summary].join("\n")}` : `${name}: ${summary}`);
}

// 4. browser DOM assertions for the reading views (code fixture + unwired-library reachability UI)
if (checkCode || checkUnwiredDom) {
  const chrome = await openChromeOrExit();
  const { page, close } = await chrome.page();
  try {
    if (checkCode) {
      const at = async (hash: string) => {
        await page.goto(`${pathToFileURL(join(work, "code.html")).href}#${hash}`);
        await page.waitForFunction(() => document.body.dataset.ready);
        return page.evaluate(() => {
          const blocks: Record<string, { line: string; rows: string[] }[]> = {};
          for (const f of document.querySelectorAll<HTMLElement>(".psb[data-psn]")) {
            const key = f.dataset.psn!;
            (blocks[key] ??= []).push({
              line: f.querySelector(".psb-ln")?.textContent ?? "",
              rows: [...f.querySelectorAll(".pr")].map(
                (r) => `${r.querySelector(".pn")?.textContent ?? ""}|${r.classList.contains("fold") ? "fold " : ""}${r.querySelector(".pt")?.textContent ?? r.textContent?.trim() ?? ""}`,
              ),
            });
          }
          const indented = [...document.querySelectorAll(".pt")].filter((el) => /^\s+\S/.test(el.textContent ?? "")).length;
          return { blocks, indented };
        });
      };
      const filesRes = await at("v=pseudo&d=2");
      expect(filesRes.indented === 0, "Files: indentation is padding, not leading spaces");
      expect(filesRes.blocks["file:tool"]?.[0].line === ":5", "Files: a code block's label shows the line its first code row is on");
      const views = await page.locator("#modesw [data-mode]").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.mode ?? ""));
      expect(
        views[0] === "map" &&
          views.includes("pseudo") &&
          !views.some((m) => ["walk", "pinned", "lanes", "tour", "scroll"].includes(m)) &&
          !(await page.locator("[data-reading]").count()),
        `the view menu lists the Map and Pseudocode, and none of the retired views (${views.join(", ")})`,
      );
      const link = () => new URLSearchParams(new URL(page.url()).hash.slice(1));
      const laterFile = page.locator('.gs-pass[data-pass="2"] .gs-item[data-psn]').last();
      const selectedFile = await laterFile.getAttribute("data-psn");
      await laterFile.locator("[data-gs-inspect]").click();
      await page.locator('.gs-bar [data-gs-pass="4"]').click();
      const savedFirstBlock = link().get("at");
      await page.reload();
      await page.waitForFunction(() => document.body.dataset.ready === "1");
      expect(
        Number(await laterFile.getAttribute("data-stop")) > 0 && savedFirstBlock === "0" && link().get("at") === "0" && link().get("s") === selectedFile,
        "reopening a link keeps the first Files block and the later file's selection",
      );
      await at("v=pseudo");
      const beside = page.locator(".gs-bar [data-gs-beside]");
      expect((await beside.getAttribute("aria-checked")) === "false" && !(await page.locator(".gs-beside").count()), "Pseudocode opens in one column, Code beside off");
      const modules = page.locator('.gs-pass[data-pass="1"]');
      expect(isDeepStrictEqual(await modules.locator(".gs-transition > *").allTextContents(), ["Services", "↓", "Modules"]), "a level's divider names the level before it and its own");
      await modules.evaluate((el) => el.scrollIntoView());
      await page.waitForFunction(() => document.querySelector<HTMLInputElement>("#lvl")?.value === "1");
      expect(link().get("d") === "1", "scrolling across a divider moves the detail slider and the link");
      await beside.click();
      await page.waitForSelector(".gs-beside");
      expect(
        link().get("beside") === "1" && link().get("d") === "1" && (await beside.getAttribute("aria-checked")) === "true",
        "the Code beside switch keeps the level and puts itself in the link",
      );
      expect((await modules.locator(".gs-source .psb.code").count()) > 0, "with Code beside the modules show their implementations");
      await page.click(".gs-source .psb.code");
      await page.waitForSelector("#drawer.open");
      await page.keyboard.press("Escape");
      expect(
        await page.waitForFunction(() => !document.querySelector("#drawer.open"), null, { timeout: 3000 }).then(() => true, () => false),
        "a code sample opens its diff, and Escape closes it",
      );
      const firstConcept = page.locator('.gs-pass[data-pass="-1"] article').first();
      expect(
        (await firstConcept.locator(".gs-intent .psb").count()) === 1 && (await firstConcept.locator(".gs-sample").count()) > 1,
        "Code beside shows a concept's excerpts next to its one pseudocode block",
      );
      const whole = page.locator('.gs-pass[data-pass="-2"]');
      expect(
        (await whole.locator(".gs-sample").count()) === 2 && (await whole.locator(".gs-sample .gs-description").count()) === 2 && !(await page.locator("[data-gs-example]").count()),
        "Code beside shows both highlights, each with its story and lines, next to the whole PR's pseudocode",
      );
      await page.keyboard.press("p");
      await page.waitForFunction(() => !document.querySelector(".gs-beside"));
      expect(link().get("v") === "pseudo" && !link().has("beside") && (await beside.getAttribute("aria-checked")) === "false", "P turns Code beside off again");
      expect((await page.locator(".gs-pass[data-pass='-2'] .psb:not(.code)").count()) === 1, "Pseudocode begins with the whole PR's pseudocode");
      const optional = firstConcept.locator("details.gs-optional");
      await optional.locator("summary").click();
      await optional.locator(".psb.code").first().waitFor();
      expect((await optional.locator(".gs-sample").count()) > 1, "Pseudocode shows a concept's source on demand, without leaving its level");
      // The diff drawer stays open on a click inside it, shows other code's file on a click on that code (as a new
      // drawer, with no way back), and closes on a click anywhere else.
      const samples = optional.locator(".gs-sample .psb");
      await samples.first().click();
      await page.waitForSelector("#drawer.open");
      await page.click("#drawer .dr-sub");
      await page.waitForTimeout(150);
      const keptOpen = (await page.locator("#drawer.open").count()) === 1;
      await page.locator("#drawer .dr-h").evaluate((el) => el.setAttribute("data-was", ""));
      const swapped = await samples
        .nth(1)
        .click({ position: { x: 24, y: 24 }, timeout: 5000 })
        .then(() => page.waitForTimeout(150))
        .then(async () => (await page.locator("#drawer.open").count()) === 1 && !(await page.locator("#drawer [data-was], #drawer [data-dr='back']").count()))
        .catch(() => false);
      await page.click("#lens .kicker");
      const closed = await page.waitForFunction(() => !document.querySelector("#drawer.open"), null, { timeout: 3000 }).then(() => true, () => false);
      expect(
        keptOpen && swapped && closed,
        `the diff drawer stays open on a click inside it (${keptOpen}), shows other code's file afresh (${swapped}) and closes on a click outside it (${closed})`,
      );
      // A level's divider takes the theme's ink on a band of its own; the header's button switches the theme, the
      // choice outlasts a reload, and picking the system's theme again forgets it.
      const band = () =>
        page.locator('.gs-pass[data-pass="-1"] .gs-divider').evaluate((el) => {
          const probe = document.createElement("div");
          probe.style.color = "var(--ink)";
          document.body.append(probe);
          const ink = getComputedStyle(probe).color;
          probe.remove();
          return { inked: getComputedStyle(el).color === ink, bg: getComputedStyle(el).backgroundColor, theme: document.documentElement.dataset.theme };
        });
      const light = await band();
      await page.click("#theme-btn");
      const dark = await band();
      const pressed = await page.locator("#theme-btn").getAttribute("aria-pressed");
      await page.reload();
      await page.waitForFunction(() => document.body.dataset.mode === "pseudo");
      const kept = await page.evaluate(() => document.documentElement.dataset.theme);
      await page.click("#theme-btn");
      const forgot = await page.evaluate(() => [document.documentElement.dataset.theme, localStorage.getItem("pr-review-theme")]);
      expect(
        light.theme === "light" && light.inked && dark.theme === "dark" && dark.inked && dark.bg !== light.bg && pressed === "true" && kept === "dark" && forgot[0] === "light" && forgot[1] === null,
        `level dividers follow the theme, and the header's button switches it and keeps the choice (${JSON.stringify({ light, dark, pressed, kept, forgot })})`,
      );
      const startPage = join(work, "code-start.html");
      const startConcept = codeGraph.concepts[0].id;
      writeFileSync(startPage, renderPage(codeGraph, analyzeChanges(codeGraph, codeWork).data, "pseudo"));
      await page.goto(`${pathToFileURL(startPage).href}#c=${encodeURIComponent(startConcept)}`);
      await page.waitForFunction(() => document.body.dataset.ready === "1");
      expect(
        (await page.locator("body").getAttribute("data-mode")) === "pseudo" && link().get("c") === startConcept,
        "a partial link opens in the configured start view with its concept filter",
      );
    }
    if (checkUnwiredDom) {
      const unwiredGraphPath = join(work, "unwired-dom.json");
      const unwiredPagePath = join(work, "unwired-dom.html");
      const unwiredGraph: PrGraph = {
        pr: {
          number: 6014,
          title: "Add standalone analysis model",
          url: "https://github.com/o/r/pull/6014",
          author: "a",
          state: "OPEN",
          isDraft: false,
          mergedAt: null,
          baseRef: "main",
          headSha: "a".repeat(40),
          baseSha: "b".repeat(40),
          additions: 120,
          deletions: 0,
          changedFiles: 4,
          summary: "Adds Analysis Model library without wiring production callers yet.",
          pseudocode: "+new library Analysis Model (no runtime callers yet)\n+  FactKey(fact, subject)\n TS API runtime: unchanged\n+  test: assert parity",
        },
        concepts: [
          { id: "backend", label: "Backend", description: "Analysis model", pseudocode: "+new library Analysis Model\n+  FactKey" },
          { id: "tooling", label: "Tooling", description: "Package tooling", pseudocode: "+.prettierrc.mjs\n+package.json workspace entry" },
        ],
        nodes: [
          { id: "lib:analysis", parent: null, level: 0, kind: "library", label: "Analysis Model", status: "added", concepts: ["backend"], summary: "Standalone library.", pseudocode: "+new library Analysis Model (no runtime callers yet)\n+  FactKey" },
          { id: "file:src", parent: "lib:analysis", level: 2, kind: "file", label: "factKey.ts", status: "added", concepts: ["backend"], summary: "Key type.", path: "libs/analysis/src/factKey.ts", lines: { added: 80, removed: 0 } },
          { id: "file:prettier", parent: "lib:analysis", level: 2, kind: "file", label: ".prettierrc.mjs", status: "added", concepts: ["tooling"], summary: "Formatter config.", path: "libs/analysis/.prettierrc.mjs", lines: { added: 10, removed: 0 } },
          { id: "svc:api", parent: null, level: 0, kind: "service", label: "TS API", status: "modified", concepts: ["backend", "tooling"], summary: "Parity test and manifest only.", pseudocode: " runtime: unchanged\n+parity test + package.json" },
          { id: "file:test", parent: "svc:api", level: 2, kind: "test-file", label: "parity.test.ts", status: "added", concepts: ["backend"], summary: "Parity test.", path: "apps/api/parity.test.ts", lines: { added: 25, removed: 0 } },
          { id: "file:pkg", parent: "svc:api", level: 2, kind: "config", label: "package.json", status: "modified", concepts: ["tooling"], summary: "Workspace dep.", path: "apps/api/package.json", lines: { added: 5, removed: 0 } },
        ],
        edges: [
          { from: "file:test", to: "file:src", kind: "tests", status: "added", concepts: ["backend"], evidence: [] },
          { from: "file:pkg", to: "lib:analysis", kind: "configures", status: "added", concepts: ["tooling"], evidence: [] },
        ],
        highlights: [{ title: "Standalone library", description: "No runtime callers yet.", nodeIds: ["lib:analysis"], evidence: [] }],
      };
      writeFileSync(unwiredGraphPath, JSON.stringify(unwiredGraph));
      writeFileSync(unwiredPagePath, renderUnvalidated(unwiredGraph));
      const openAt = async (hash: string) => {
        await page.goto(`${pathToFileURL(unwiredPagePath).href}#${hash}`);
        await page.waitForFunction(() => document.body.dataset.ready);
      };

      await openAt("v=pseudo&d=-2");
      const prDom = await page.evaluate(() => ({
        impact: document.querySelector(".psb-impact")?.textContent?.trim() ?? "",
        pills: [...document.querySelectorAll<HTMLElement>(".psb-scope .ps-pill")].map((el) => ({
          warn: el.classList.contains("warn"),
          text: el.textContent?.trim() ?? "",
        })),
      }));
      expect(
        prDom.impact.includes("No existing runtime paths changed") && prDom.impact.includes("Analysis Model"),
        "Pseudocode PR DOM: renders amber impact callout for unwired-library PR",
      );
      expect(
        prDom.pills.some((p) => p.warn && p.text.includes("Analysis Model") && p.text.includes("new library · no runtime callers")) &&
          prDom.pills.some((p) => !p.warn && p.text.includes("TS API") && p.text.includes("tests & config only")),
        "Pseudocode PR DOM: renders scope pills distinguishing unwired library from tests & config only service",
      );

      await openAt("v=pseudo&d=-1");
      const conceptTags = await page.evaluate(() =>
        Object.fromEntries(
          [...document.querySelectorAll<HTMLElement>('.gs-pass[data-pass="-1"] .gs-item[data-psc]')].map((el) => [
            el.dataset.psc!,
            {
              warn: Boolean(el.querySelector(".psb-tag.warn")),
              tag: el.querySelector(".psb-tag")?.textContent?.trim() ?? "",
            },
          ]),
        ),
      );
      expect(
        conceptTags.backend?.warn === true && conceptTags.backend?.tag === "new library · no runtime callers",
        "Pseudocode Concepts DOM: tags unwired-library concept with warning badge",
      );
      expect(
        conceptTags.tooling?.warn === false && conceptTags.tooling?.tag === "config only",
        "Pseudocode Concepts DOM: custom tooling concept with dotfile gets config only badge without false unwired warning",
      );

      await openAt("v=pseudo&d=0&s=lib:analysis");
      const libDom = await page.evaluate(() => ({
        tags: Object.fromEntries(
          [...document.querySelectorAll<HTMLElement>('.gs-pass[data-pass="0"] .gs-item[data-psn]')].map((el) => [
            el.dataset.psn!,
            {
              warn: Boolean(el.querySelector(".psb-tag.warn")),
              tag: el.querySelector(".psb-tag")?.textContent?.trim() ?? "",
            },
          ]),
        ),
        hint: document.querySelector(".ins-hint")?.textContent?.trim() ?? "",
      }));
      expect(
        libDom.tags["lib:analysis"]?.warn === true &&
          libDom.tags["lib:analysis"]?.tag === "new library · no runtime callers" &&
          libDom.tags["svc:api"]?.warn === false &&
          libDom.tags["svc:api"]?.tag === "tests & config only",
        "Pseudocode Services DOM: renders unwired and tests & config only header badges",
      );
      expect(
        libDom.hint.includes("New library with no runtime callers.") && libDom.hint.includes("tests (TS API)") && libDom.hint.includes("build/config (TS API)"),
        "Inspector DOM: explains unwired new library and its non-runtime references",
      );

      await openAt("v=pseudo&d=0&s=svc:api");
      const svcHint = await page.evaluate(() => document.querySelector(".ins-hint")?.textContent?.trim() ?? "");
      expect(svcHint.includes("Only tests & config changed"), "Inspector DOM: explains tests & config only service");
    }
  } finally {
    await close();
    await chrome.close();
  }
}

// 5. saved cases
if (!values.only || "cases".includes(values.only)) {
  const ids = caseIds();
  expect(ids.length > 0, `found ${ids.length} saved case(s) under tests/cases/`);
  for (const id of ids) {
    const { paths, meta, graph, changes } = readCase(id);
    if (!graph) {
      expect(false, `case ${id}: no page with an embedded graph at ${paths.reviewPath}`);
      continue;
    }
    const off = metadataProblems(meta, graph);
    expect(!off.length, `case ${id}: output/review.html metadata matches metadata/case.json${off.length ? ` (${off.join("; ")})` : ""}`);
    expect(
      existsSync(paths.graphPath) && isDeepStrictEqual(JSON.parse(readFileSync(paths.graphPath, "utf8")), graph),
      `case ${id}: metadata/graph.json matches output/review.html`,
    );
    expect(
      existsSync(paths.changesPath) && isDeepStrictEqual(JSON.parse(readFileSync(paths.changesPath, "utf8")), changes),
      `case ${id}: metadata/changes.json matches output/review.html`,
    );
    expect(
      existsSync(paths.pseudocodePath) && isDeepStrictEqual(JSON.parse(readFileSync(paths.pseudocodePath, "utf8")), pseudocodeOf(graph)),
      `case ${id}: metadata/pseudocode.json matches output/review.html`,
    );
  }
}

console.log(`\n${failures ? `${failures} failure(s)` : "all passed"} · pages and screenshots in ${work}`);
process.exit(failures ? 1 : 0);
