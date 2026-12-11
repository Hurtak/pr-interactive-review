// Checks a candidate or saved test case and, only after validation passes, publishes output/review.html and
// metadata/{graph.json,changes.json,pseudocode.json}.
//
// The page's PR metadata must match metadata/case.json, the run must have used the case's expected diff source,
// the page must embed both a graph and a change analysis, and the graph must validate against the PR's code.
//
// Usage: node tests/harness/verify-case.ts <case-id> --work <dir> [--review <html path>] [--checkout <repo dir>]
//   --work      the skill's work folder for the run (its pr.json and pr.diff)
//   --review    candidate review HTML to verify and promote into output/review.html (defaults to output/review.html)
//   --checkout  a local clone with the PR's commits; overrides the one recorded in pr.json
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadWork } from "../../app/lib/snapshot.ts";
import { formatReport, validateGraph } from "../../app/validate.ts";
import { formatChangesJson, metadataProblems, normalizeCaseId, pseudocodeOf, readCase } from "./cases.ts";

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: { work: { type: "string" }, review: { type: "string" }, checkout: { type: "string" } },
  });
  if (args.positionals.length !== 1 || !args.values.work) throw new Error("expected one case and --work");
} catch (e) {
  console.error(
    `${(e as Error).message}\nusage: node tests/harness/verify-case.ts <case-id> --work <dir> [--review <html path>] [--checkout <repo dir>]`,
  );
  process.exit(2);
}

const id = normalizeCaseId(args.positionals[0]);
const work = resolve(args.values.work);
const candidateReview = args.values.review ? resolve(args.values.review) : undefined;
function fail(message: string): never {
  console.error(`${id}: ${message}`);
  process.exit(1);
}

const { paths, meta, html, graph, changes } = readCase(id, candidateReview);
const sourcePath = candidateReview ?? paths.reviewPath;
if (!html) fail(`no page at ${sourcePath}`);
if (!graph) fail("the page has no embedded graph");
if (!changes) fail("the page has no embedded change analysis");
const off = metadataProblems(meta, graph);
if (off.length) fail(`page metadata differs from case.json: ${off.join("; ")}`);

const { pr: snapshot, diff } = loadWork(work);
if (snapshot.diffSource !== meta.expectedDiffSource) {
  fail(`diff came from ${snapshot.diffSource}, expected ${meta.expectedDiffSource}`);
}

// Validate the graph as embedded in the page against the run's PR and diff (and --checkout's commits), before touching
// any committed files under tests/cases/<id>/.
const checkout = args.values.checkout ? resolve(args.values.checkout) : snapshot.checkout;
const report = validateGraph(graph, { pr: { ...snapshot, checkout }, diff });
const validation = formatReport("the page's graph", report);
if (report.errors.length) fail(`the page's graph does not validate\n${validation}`);

// Validation passed: publish output/review.html (when verifying a staged candidate) and metadata files together.
const pseudocode = pseudocodeOf(graph);
if (resolve(sourcePath) !== resolve(paths.reviewPath)) {
  mkdirSync(paths.outputDir, { recursive: true });
  writeFileSync(paths.reviewPath, html);
}
mkdirSync(paths.metadataDir, { recursive: true });
writeFileSync(paths.graphPath, JSON.stringify(graph, null, 2) + "\n");
writeFileSync(paths.changesPath, formatChangesJson(changes));
writeFileSync(paths.pseudocodePath, JSON.stringify(pseudocode, null, 2) + "\n");

const levels = [0, 1, 2, 3].map((level) => graph.nodes.filter((node) => node.level === level).length).join("/");
const blocks = (pseudocode.pr ? 1 : 0) + Object.keys(pseudocode.concepts).length + Object.keys(pseudocode.nodes).length;
console.log(
  `${snapshot.diffSource} diff · boxes ${levels} · ${graph.edges.length} edges · ${graph.concepts.length} concepts · ${blocks} pseudocode blocks · ${Math.round(Buffer.byteLength(html) / 1024)} KB`,
);
console.log(validation.trim());
