// Self-test for changes to the skill's scripts or renderer:
//   1. diff parser cases (quoted and non-ASCII paths, " b/" inside a path, git's tab after a path with spaces, CRLF,
//      renames, deletes, binaries, "\ No newline" markers)
//   2. the change analysis and validator on the "code" fixture (line counts GitHub lists as +0 −0, a pattern that
//      claims its files' lines, which files the page embeds first, excerpts out of order or in two hunks)
//   3. synthetic graphs, rendered without validation (with their change analysis when they have a diff) and run
//      through app/check.ts (all views, levels, dark mode, filters, the tour walk in Map and Lanes,
//      Pseudocode's code rows)
//   4. the "code" fixture's Pseudocode blocks in Chrome: folded imports and file heads, the hunk an excerpt names,
//      no code for a generated file, a change outside the file's symbols
//   5. every saved case under tests/cases/<id>/{output,metadata}/: its output/review.html matches metadata/case.json,
//      metadata/graph.json, metadata/changes.json and metadata/pseudocode.json
// Usage: node tests/harness/selftest.ts [--only <name substring>]
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { countedFiles, excerpt, parseDiff, symbolCandidates } from "../../app/graph-kit.ts";
import { analyzeChanges } from "../../app/lib/changes.ts";
import { requireChromeLaunchAccess } from "../../app/lib/chrome-launch.ts";
import { createModel } from "../../app/page/core.ts";
import type { Pattern, PrGraph } from "../../app/pr-graph.ts";
import { loadWork, validateGraph } from "../../app/validate.ts";
import { caseIds, metadataProblems, pseudocodeOf, readCase } from "./cases.ts";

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
  expect(unwiredModel.nodeUsage("lib:new").unwired && unwiredModel.nodeUsage("lib:helper").unwired, "added library chain with only test/config callers is marked unwired");
  expect(
    unwiredModel.nodeUsage("lib:helper").runtimeCallers.length === 0 && unwiredModel.nodeUsage("lib:helper").unwiredCallers.includes("New Lib"),
    "unwired library callers stay out of runtimeCallers and are tracked in unwiredCallers",
  );
  expect(unwiredModel.nodeUsage("svc:api").scopeTag === "tests & config only", "service with only test and config changes gets tests & config only tag");
  expect(unwiredModel.prImpact().kind === "unwired-library" && unwiredModel.prImpact().headline === "No existing runtime paths changed", "PR adding only unwired libraries reports no existing runtime paths changed");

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
  const wiredUsage = wiredModel.nodeUsage("lib:new");
  expect(
    !wiredUsage.unwired && wiredUsage.usageTag === "used by API" && isDeepStrictEqual(wiredUsage.runtimeCallers, ["API"]) && isDeepStrictEqual(wiredUsage.unwiredCallers, ["Dead Lib"]),
    "added library imported by runtime service code is wired and excludes unwired libraries from runtimeCallers",
  );
  expect(wiredModel.prImpact().kind === "runtime", "PR with runtime service caller reports normal runtime impact");

  const docsOnlyModel = createModel(
    mk(
      [
        { id: "svc:api", parent: null, level: 0, kind: "service", label: "API", status: "modified", concepts: ["backend"], summary: "s" },
        { id: "file:doc", parent: "svc:api", level: 2, kind: "doc", label: "README.md", status: "modified", concepts: ["backend"], summary: "s", path: "apps/api/README.md" },
      ],
      [],
    ),
  );
  expect(docsOnlyModel.prImpact().kind === "non-runtime" && docsOnlyModel.prImpact().detail === "Only docs changed in this PR.", "PR changing only docs reports non-runtime impact with clean grammar");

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
    documentedLibrary.nodeUsage("lib:new").usageDetail === "Referenced only by docs (Handbook)." &&
      documentedLibrary.prImpact().detail === "Adds new library New Lib with no runtime callers; referenced only by docs (Handbook).",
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
    infraConfigOnlyModel.prImpact().kind === "non-runtime" && infraConfigOnlyModel.prImpact().detail === "Only config changed in this PR.",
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
  expect(storagePlusTestModel.prImpact().kind === "runtime", "file-less modified storage root is treated as a changed runtime root");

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

// 3. renderer over fixtures
const graphs = readdirSync(work)
  .filter((f) => f.endsWith(".json"))
  .map((f) => join(work, f))
  .filter((g) => !values.only || g.includes(values.only));
const checkCode = !values.only || "code".includes(values.only);
const checkUnwiredDom = !values.only || "unwired".includes(values.only) || "pseudo".includes(values.only);
if (graphs.length > 0 || checkCode || checkUnwiredDom) requireChromeLaunchAccess();
for (const g of graphs) {
  const name = g.split("/").pop()!.replace(/\.json$/, "");
  const page = join(work, `${name}.html`);
  const diffDir = join(work, `${name}.work`);
  execFileSync(process.execPath, [join(here, "render.ts"), g, page, ...(existsSync(diffDir) ? ["--work", diffDir] : [])]);
  try {
    const out = execFileSync(process.execPath, [join(root, "app", "check.ts"), page, "--shots", join(work, `${name}-shots`)], { encoding: "utf8" });
    expect(true, `${name}: ${out.trim().split("\n").pop()}`);
  } catch (e) {
    const out = String((e as { stdout?: string }).stdout ?? "");
    expect(false, `${name}:\n${out.split("\n").filter((l) => !l.startsWith("ok")).join("\n")}`);
  }
}

// 4. browser DOM assertions for Pseudocode (code fixture + unwired-library reachability UI)
if (checkCode || checkUnwiredDom) {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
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
      const text = (b?: { line: string; rows: string[] }[]): string => (b ?? []).flatMap((x) => x.rows).join("\n");
      const filesRes = await at("v=pseudo&d=2");
      const app = text(filesRes.blocks["file:app"]);
      expect(app.includes("|fold ⋯6 changed lines folded") && !app.includes("|  c,"), "Files: imports spread over lines without semicolons fold, and the fold counts them");
      expect(text(filesRes.blocks["file:tool"]).startsWith("|fold ⋯4 changed lines folded\n5|def main():") && filesRes.blocks["file:tool"][0].line === ":5", "Files: an added Python file starts at its first code, its head folded");
      expect(text(filesRes.blocks["file:notes"]).startsWith("1|# Notes"), 'Files: a Markdown title is text, not a "#" comment');
      expect(filesRes.indented === 0, "Files: indentation is padding, not leading spaces");
      const code = await at("v=pseudo&d=3");
      expect(code.blocks["sym:dup#two"]?.[0].line === ":41" && text(code.blocks["sym:dup#two"]).includes("41|return value + 1;"), "Code: an excerpt found in two hunks shows the one its header names");
      const limit = text(code.blocks["sym:app#limit"]);
      expect(limit.includes("|const LIMIT = 10") && limit.includes("27|const LIMIT = 20") && !/No newline/.test(limit), 'Code: an excerpt with a "\\ No newline" marker is found');
      expect(text(code.blocks["file:app"]).includes("28|export { LIMIT }"), "Code: a change outside the file's symbols shows under the file");
      expect(!code.blocks["sym:lock#leftpad"] && !code.blocks["file:lock"], "Code: a generated file shows no code, its symbols' excerpts included");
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
      execFileSync(process.execPath, [join(here, "render.ts"), unwiredGraphPath, unwiredPagePath]);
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
          [...document.querySelectorAll<HTMLElement>(".psb[data-psc]")].map((el) => [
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
          [...document.querySelectorAll<HTMLElement>(".psb[data-psn]")].map((el) => [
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
    await browser.close();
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
