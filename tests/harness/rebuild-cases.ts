// Rebuilds every saved case's output/review.html from its metadata/graph.json and metadata/changes.json
// using the current Vite-built browser page bundle. Useful after changing app/page/* without rerunning Claude.
// Usage: node tests/harness/rebuild-cases.ts [case-id ...]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { ChangeAnalysis } from "../../app/lib/change-types.ts";
import { renderPage } from "../../app/lib/inline.ts";
import type { PrGraph } from "../../app/pr-graph.ts";
import { caseIds, casePaths, normalizeCaseId } from "./cases.ts";

const cliArgs = process.argv.slice(2);
const ids = cliArgs.length ? cliArgs.map(normalizeCaseId) : caseIds();
if (ids.length === 0) {
  console.error("no cases found under tests/cases");
  process.exit(1);
}

for (const id of ids) {
  const paths = casePaths(id);
  if (!existsSync(paths.graphPath)) {
    console.error(`${id}: missing ${paths.graphPath}`);
    process.exit(1);
  }
  const graph = JSON.parse(readFileSync(paths.graphPath, "utf8")) as PrGraph;
  const changes = existsSync(paths.changesPath) ? (JSON.parse(readFileSync(paths.changesPath, "utf8")) as ChangeAnalysis) : null;
  const html = renderPage(graph, changes);
  mkdirSync(paths.outputDir, { recursive: true });
  writeFileSync(paths.reviewPath, html);
  console.log(`rebuilt ${id} (${(Buffer.byteLength(html) / 1024).toFixed(0)} KB)`);
}
