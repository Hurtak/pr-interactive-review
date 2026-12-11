// Renderer tests only: builds a page from a graph WITHOUT validation, so fixtures that predate the current contract
// (or deliberately broken ones) still render. Never use this for a real review; use app/build.ts.
// With --work, the page also gets the change analysis of that folder's pr.json and pr.diff, as build.ts adds it.
// Usage: node tests/harness/render.ts <graph.json> <out.html> [--work <dir>]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { analyzeChanges } from "../../app/lib/changes.ts";
import { renderPage } from "../../app/lib/inline.ts";
import type { PrGraph } from "../../app/pr-graph.ts";
import { loadWork } from "../../app/lib/snapshot.ts";

/** The page for a graph, unvalidated, with the change analysis of a work folder (its pr.json and pr.diff) when given. */
export function renderUnvalidated(graph: PrGraph, work: string | null = null): string {
  return renderPage(graph, work ? analyzeChanges(graph, loadWork(work)).data : null);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const usage = "usage: node tests/harness/render.ts <graph.json> <out.html> [--work <dir>]";
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, strict: true, options: { work: { type: "string" } } });
    if (parsed.positionals.length !== 2) throw new Error("expected a graph and an output file");
  } catch (e) {
    console.error(`${(e as Error).message}\n${usage}`);
    process.exit(2);
  }
  const [graphFile, outFile] = parsed.positionals;
  const out = resolve(outFile);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, renderUnvalidated(JSON.parse(readFileSync(graphFile, "utf8")) as PrGraph, parsed.values.work ?? null));
  console.log(`rendered ${out}`);
}
