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
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { PrSnapshot } from "../../app/graph-kit.ts";
import { formatChangesJson, metadataProblems, normalizeCaseId, pseudocodeOf, readCase } from "./cases.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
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

const snapshot = JSON.parse(readFileSync(join(work, "pr.json"), "utf8")) as PrSnapshot;
if (snapshot.diffSource !== meta.expectedDiffSource) {
  fail(`diff came from ${snapshot.diffSource}, expected ${meta.expectedDiffSource}`);
}

// Validate the graph as embedded in the page, in a folder of its own that shares the run's diff,
// before touching any committed files under tests/cases/<id>/.
const verifyDir = join(work, "verify");
mkdirSync(verifyDir, { recursive: true });
writeFileSync(join(verifyDir, "graph.json"), JSON.stringify(graph));
writeFileSync(
  join(verifyDir, "pr.json"),
  JSON.stringify({ ...snapshot, checkout: args.values.checkout ? resolve(args.values.checkout) : snapshot.checkout }),
);
rmSync(join(verifyDir, "pr.diff"), { force: true });
symlinkSync(join(work, "pr.diff"), join(verifyDir, "pr.diff"));
let validation: string;
try {
  validation = execFileSync(process.execPath, [join(root, "app", "validate.ts"), join(verifyDir, "graph.json"), "--work", verifyDir], {
    encoding: "utf8",
    maxBuffer: 64 << 20,
  });
} catch (e) {
  const err = e as { stdout?: string; stderr?: string };
  fail(`the page's graph does not validate\n${err.stdout ?? ""}${err.stderr ?? ""}`);
}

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
