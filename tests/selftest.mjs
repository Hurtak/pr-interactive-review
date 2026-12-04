// Self-test for changes to the skill's scripts or renderer:
//   1. diff parser cases (quoted and non-ASCII paths, " b/" inside a path, CRLF, renames, deletes, binaries)
//   2. synthetic graphs, rendered without validation and run through
//      scripts/check.mjs (all views, levels, dark mode, filters, the Tour walk)
// Usage: node tests/selftest.mjs [--only <name substring>]
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { excerpt, parseDiff, symbolCandidates } from "../scripts/graph-kit.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({ strict: true, options: { only: { type: "string" } } });
let failures = 0;
const expect = (cond, what) => {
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
].join("\n");
const files = parseDiff(diff);
expect(files.get("src/plain.ts")?.lines.length === 3, "plain file keeps only its own hunk");
expect(files.get("src/café.ts")?.lines.join("\n").includes("const cafe = 2"), "quoted non-ASCII path is unquoted and keeps its hunk");
expect(files.get("docs/a b/note.md")?.lines.includes("+new note"), 'a path containing " b/" is keyed correctly');
expect(files.get("src/new.ts")?.oldPath === "src/old.ts" && files.get("src/new.ts").lines.length === 0, "pure rename has old path and no hunks");
expect(files.get("src/gone.ts")?.lines.includes("-export const gone = true;"), "deleted file is keyed by its old path");
expect(files.get("img/logo.png")?.binary === true, "binary file is marked binary");
expect(parseDiff(diff.replace(/\n/g, "\r\n")).get("src/plain.ts")?.lines.length === 3, "CRLF diff parses the same");
expect(excerpt(diff, "src/plain.ts", "return 2") === "@@ -1,2 +1,2 @@ export function plain() {\n-  return 1;\n+  return 2;", "excerpt is verbatim");
expect(symbolCandidates(files.get("src/plain.ts").lines)[0]?.name === "plain", "symbol candidate from the hunk header");

// 2. renderer over fixtures
const work = mkdtempSync(join(tmpdir(), "review-selftest-"));
execFileSync("node", [join(here, "make-synthetic.mjs"), work]);
const graphs = [
  ...readdirSync(work).filter((f) => f.endsWith(".json")).map((f) => join(work, f)),
].filter((g) => !values.only || g.includes(values.only));
for (const g of graphs) {
  const name = g.split("/").pop().replace(/\.json$/, "");
  const page = join(work, `${name}.html`);
  execFileSync("node", [join(here, "render.mjs"), g, page]);
  try {
    const out = execFileSync("node", [join(here, "..", "scripts", "check.mjs"), page, "--shots", join(work, `${name}-shots`)], { encoding: "utf8" });
    expect(true, `${name}: ${out.trim().split("\n").pop()}`);
  } catch (e) {
    const out = String(e.stdout ?? "");
    expect(false, `${name}:\n${out.split("\n").filter((l) => !l.startsWith("ok")).join("\n")}`);
  }
}
console.log(`\n${failures ? `${failures} failure(s)` : "all passed"} · pages and screenshots in ${work}`);
process.exit(failures ? 1 : 0);
