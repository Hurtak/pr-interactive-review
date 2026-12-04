// Renderer tests only: builds a page from a graph WITHOUT validation, so fixtures that predate the current contract
// (or deliberately broken ones) still render. Never use this for a real review; use scripts/build.mjs.
// Usage: node tests/render.mjs <graph.json> <out.html>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { renderPage } from "../scripts/inline.mjs";

const [graphFile, outFile] = process.argv.slice(2);
if (!graphFile || !outFile) {
  console.error("usage: node tests/render.mjs <graph.json> <out.html>");
  process.exit(2);
}
const out = resolve(outFile);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, renderPage(JSON.parse(readFileSync(graphFile, "utf8"))));
console.log(`rendered ${out}`);
