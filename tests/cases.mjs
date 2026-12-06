// The saved PR review test cases under tests/cases/<group>/pr-<number>/: case.json (the PR's pinned metadata and
// coverage goals), the review page and its pseudocode.json. Shared by verify-case.mjs and selftest.mjs.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const casesDir = join(dirname(fileURLToPath(import.meta.url)), "cases");

/** Every case id ("group/pr-N") that has a case.json. */
export function caseIds() {
  if (!existsSync(casesDir)) return [];
  return readdirSync(casesDir, { withFileTypes: true })
    .filter((g) => g.isDirectory())
    .flatMap((g) => readdirSync(join(casesDir, g.name)).map((c) => `${g.name}/${c}`))
    .filter((id) => existsSync(join(casesDir, id, "case.json")))
    .sort();
}

/** A case's metadata, the paths of its page and pseudocode file, and the graph its page embeds (null without a page). */
export function readCase(id) {
  const dir = join(casesDir, id);
  const meta = JSON.parse(readFileSync(join(dir, "case.json"), "utf8"));
  const reviewPath = join(dir, meta.review);
  const pseudocodePath = meta.pseudocode ? join(dir, meta.pseudocode) : null;
  const html = existsSync(reviewPath) ? readFileSync(reviewPath, "utf8") : null;
  const data = html && html.match(/<script type="application\/json" id="pr-data">([\s\S]*?)<\/script>/);
  return { dir, meta, reviewPath, pseudocodePath, html, graph: data ? JSON.parse(data[1]) : null };
}

/** Where the page's PR metadata differs from case.json. */
export function metadataProblems(meta, graph) {
  const expected = {
    number: meta.number,
    url: meta.url,
    headSha: meta.headSha,
    baseSha: meta.mergeBaseSha,
    additions: meta.additions,
    deletions: meta.deletions,
    changedFiles: meta.changedFiles,
  };
  return Object.entries(expected)
    .filter(([key, value]) => graph.pr[key] !== value)
    .map(([key, value]) => `${key} is ${graph.pr[key]}, expected ${value}`);
}

/** The pseudocode a page's graph carries, as pseudocode.json holds it. */
export function pseudocodeOf(graph) {
  const out = { pr: graph.pr.pseudocode ?? null, concepts: {}, nodes: {} };
  for (const concept of graph.concepts ?? []) if (concept.pseudocode) out.concepts[concept.id] = concept.pseudocode;
  for (const node of graph.nodes ?? []) if (node.pseudocode) out.nodes[node.id] = node.pseudocode;
  return out;
}
