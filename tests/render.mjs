// Renderer tests only: builds a page from a graph WITHOUT validation, so fixtures that predate the current contract
// (or deliberately broken ones) still render. Never use this for a real review; use scripts/build.mjs.
// With --work, the page also gets the change analysis of that folder's pr.json and pr.diff, as build.mjs adds it.
// Usage: node tests/render.mjs <graph.json> <out.html> [--work <dir>]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { analyzeChanges } from "../scripts/changes.mjs";
import { renderPage } from "../scripts/inline.mjs";
import { loadWork } from "../scripts/validate.mjs";

const usage = "usage: node tests/render.mjs <graph.json> <out.html> [--work <dir>]";
let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, strict: true, options: { work: { type: "string" } } });
  if (parsed.positionals.length !== 2) throw new Error("expected a graph and an output file");
} catch (e) {
  console.error(`${e.message}\n${usage}`);
  process.exit(2);
}
const [graphFile, outFile] = parsed.positionals;
const graph = JSON.parse(readFileSync(graphFile, "utf8"));
const changes = parsed.values.work ? analyzeChanges(graph, loadWork(parsed.values.work)).data : null;
const out = resolve(outFile);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, renderPage(graph, changes));
console.log(`rendered ${out}`);
