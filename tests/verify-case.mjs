// Checks a saved test case and writes its pseudocode.json.
//
// The page's PR metadata must match case.json, the run must have used the case's expected diff source, and the
// graph embedded in the page must validate against the PR's code. The case's pseudocode.json is written from
// that graph's pseudocode, so it always matches the page.
//
// Usage: node tests/verify-case.mjs <group>/pr-<number> --work <dir> [--checkout <repo dir>]
//   --work      the skill's work folder for the run (its pr.json and pr.diff)
//   --checkout  a local clone with the PR's commits; overrides the one recorded in pr.json
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { metadataProblems, pseudocodeOf, readCase } from "./cases.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let args;
try {
  args = parseArgs({ allowPositionals: true, options: { work: { type: "string" }, checkout: { type: "string" } } });
  if (args.positionals.length !== 1 || !args.values.work) throw new Error("expected one case and --work");
} catch (e) {
  console.error(`${e.message}\nusage: node tests/verify-case.mjs <group>/pr-<number> --work <dir> [--checkout <repo dir>]`);
  process.exit(2);
}
const id = args.positionals[0].replace(/^tests\/cases\//, "").replace(/\/(case\.json)?$/, "");
const work = resolve(args.values.work);
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const fail = (message) => {
  console.error(`${id}: ${message}`);
  process.exit(1);
};

const { meta, reviewPath, pseudocodePath, html, graph } = readCase(id);
if (!html) fail(`no page at ${reviewPath}`);
if (!graph) fail("the page has no embedded graph");
const off = metadataProblems(meta, graph);
if (off.length) fail(`page metadata differs from case.json: ${off.join("; ")}`);

const snapshot = readJson(join(work, "pr.json"));
if (snapshot.diffSource !== meta.expectedDiffSource) fail(`diff came from ${snapshot.diffSource}, expected ${meta.expectedDiffSource}`);

const pseudocode = pseudocodeOf(graph);
if (pseudocodePath) writeFileSync(pseudocodePath, JSON.stringify(pseudocode, null, 2) + "\n");

// Validate the graph as embedded in the page, in a folder of its own that shares the run's diff.
const verifyDir = join(work, "verify");
mkdirSync(verifyDir, { recursive: true });
writeFileSync(join(verifyDir, "graph.json"), JSON.stringify(graph));
writeFileSync(join(verifyDir, "pr.json"), JSON.stringify({ ...snapshot, checkout: args.values.checkout ? resolve(args.values.checkout) : snapshot.checkout }));
rmSync(join(verifyDir, "pr.diff"), { force: true });
symlinkSync(join(work, "pr.diff"), join(verifyDir, "pr.diff"));
let validation;
try {
  validation = execFileSync(process.execPath, [join(root, "scripts", "validate.mjs"), join(verifyDir, "graph.json"), "--work", verifyDir], {
    encoding: "utf8",
    maxBuffer: 64 << 20,
  });
} catch (e) {
  fail(`the page's graph does not validate\n${e.stdout ?? ""}${e.stderr ?? ""}`);
}

const levels = [0, 1, 2, 3].map((level) => graph.nodes.filter((node) => node.level === level).length).join("/");
const blocks = (pseudocode.pr ? 1 : 0) + Object.keys(pseudocode.concepts).length + Object.keys(pseudocode.nodes).length;
console.log(
  `${snapshot.diffSource} diff · boxes ${levels} · ${graph.edges.length} edges · ${graph.concepts.length} concepts · ${blocks} pseudocode blocks · ${Math.round(Buffer.byteLength(html) / 1024)} KB`,
);
console.log(validation.trim());
