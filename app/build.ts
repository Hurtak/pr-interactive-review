// Builds the single-file interactive review. Validates the graph against GitHub, the diff and the code (the same
// checks as app/validate.ts --work), refuses on any error, keeps only the fields the page uses, analyses the diff
// (patterns, repeats, stacks, migration: app/lib/changes.ts), and inlines both with the Vite-built renderer into
// one HTML file that needs no network.
// Usage: node app/build.ts <graph.json> <out.html> --work <dir> [--start <view>]
//   --start: the view the page opens on when its link names none: map (the default), pseudo, patterns or migration
//   (Pseudocode needs pr.pseudocode; Patterns and Migration a change analysis that finds them)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { analyzeChanges } from "./lib/changes.ts";
import { renderPage } from "./lib/inline.ts";
import type { Mode } from "./page/nav.ts";
import type { PrGraph } from "./pr-graph.ts";
import { loadWork } from "./lib/snapshot.ts";
import { printReport, projectGraph, validateGraph } from "./validate.ts";

const VIEWS: readonly Mode[] = ["map", "pseudo", "patterns", "migration"];
const usage = `usage: node app/build.ts <graph.json> <out.html> --work <dir> [--start ${VIEWS.join("|")}]`;
let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, strict: true, options: { work: { type: "string" }, start: { type: "string" } } });
} catch (e) {
  console.error(`${(e as Error).message}\n${usage}`);
  process.exit(2);
}
const { values, positionals } = parsed;
if (positionals.length !== 2 || !values.work) {
  console.error(usage);
  process.exit(2);
}
const start = (values.start ?? "map") as Mode;
if (!VIEWS.includes(start)) {
  console.error(`--start: no view "${values.start}"\n${usage}`);
  process.exit(2);
}
const [graphFile, outFile] = positionals;
const graph = JSON.parse(readFileSync(graphFile, "utf8")) as PrGraph;
const work = loadWork(values.work);
const report = validateGraph(graph, work);
printReport(graphFile, report);
if (report.errors.length) {
  console.error("not built: fix the errors above");
  process.exit(1);
}
const out = resolve(outFile);
mkdirSync(dirname(out), { recursive: true });
const page = projectGraph(graph);
const { data: changes, warnings } = analyzeChanges(page, work);
const t = changes.totals;
console.log(
  `  change analysis: ${t.changed} changed lines (${t.novel} one-off, ${t.named} in ${changes.patterns.length} patterns, ${t.auto} auto-detected repeats, ${t.trivial} punctuation; ${t.generated} generated) · ${changes.stacks.length} stacks · ${changes.pairs.length} before/after pairs${changes.migration ? ` · migration: ${changes.migration.swaps.length} tool swaps, ${changes.migration.leftovers.length} manifests still on old tools` : ""}`,
);
for (const w of warnings) console.log(`  warn  ${w}`);
let html: string;
try {
  html = renderPage(page, changes, start);
} catch (e) {
  console.error(`not built: --start ${start}: ${(e as Error).message}`);
  process.exit(1);
}
writeFileSync(out, html);
console.log(`built ${out} (${(html.length / 1024).toFixed(0)} KB)`);
