// Builds the single-file interactive review. Validates the graph against GitHub, the diff and the code (the same
// checks as validate.mjs --work), refuses on any error, keeps only the fields the page uses, analyses the diff (patterns,
// repeats, stacks, migration: changes.mjs), and inlines both with the renderer into one HTML file that needs no network.
// Usage: node build.mjs <graph.json> <out.html> --work <dir>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { analyzeChanges } from "./changes.mjs";
import { renderPage } from "./inline.mjs";
import { loadWork, printReport, projectGraph, validateGraph } from "./validate.mjs";

const usage = "usage: node build.mjs <graph.json> <out.html> --work <dir>";
let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, strict: true, options: { work: { type: "string" } } });
} catch (e) {
  console.error(`${e.message}\n${usage}`);
  process.exit(2);
}
const { values, positionals } = parsed;
if (positionals.length !== 2 || !values.work) {
  console.error(usage);
  process.exit(2);
}
const [graphFile, outFile] = positionals;
const graph = JSON.parse(readFileSync(graphFile, "utf8"));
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
const html = renderPage(page, changes);
writeFileSync(out, html);
console.log(`built ${out} (${(html.length / 1024).toFixed(0)} KB)`);
