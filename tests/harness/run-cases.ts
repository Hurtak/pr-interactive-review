// Regenerates the saved PR review test cases with the Claude CLI.
//
// For each tests/cases/<id>/metadata/case.json, Claude (Opus by default) runs the whole skill using
// tests/harness/case-prompt.md and writes a candidate page to <work>/cases/<id>/review.html.
// tests/harness/verify-case.ts then validates that candidate against case.json and the PR's code and,
// only after validation succeeds, publishes output/review.html and metadata/{graph,changes,pseudocode}.json;
// this runner then saves metadata/run.json and metadata/report.md.
//
//   npm run cases                                                                every case
//   npm run cases -- t3code-small-pin-favorite-environments vscode-small-custom-editor-diff-merge
//
// Environment:
//   CASES_JOBS=1                cases run at once
//   CASES_WORK=<dir>            work folders, repo clones and logs
//                               (default: ${TMPDIR:-/tmp}/pr-interactive-review-cases)
//   CASES_MODEL=opus            Claude model for each run
//   CASES_EFFORT=high           low, medium, high, xhigh or max
//   CASES_PERMISSION_MODE=auto  permission mode for unattended runs
//   CASES_MAX_BUDGET_USD=<n>    stop a case's run once it has spent this much (optional)
//   CASES_CLAUDE_BIN=claude     override the Claude CLI binary (useful for dry runs)
// (Not CLAUDE_*: Claude Code sets some of those for the processes it runs.)
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensurePageBundle } from "../../app/lib/inline.ts";
import { gitRepo } from "../../app/lib/snapshot.ts";
import { caseIds, casePaths, normalizeCaseId, type CaseMeta, type RunMetadata } from "./cases.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const promptTemplatePath = join(here, "case-prompt.md");
const verifyScript = join(here, "verify-case.ts");

const workRoot = resolve(process.env.CASES_WORK || join(tmpdir(), "pr-interactive-review-cases"));
const model = process.env.CASES_MODEL || "opus";
const effort = process.env.CASES_EFFORT || "high";
const permissionMode = process.env.CASES_PERMISSION_MODE || "auto";
const maxBudgetUsd = process.env.CASES_MAX_BUDGET_USD || "";
const claudeBin = process.env.CASES_CLAUDE_BIN || "claude";
const jobs = Math.max(1, Number.parseInt(process.env.CASES_JOBS || "1", 10) || 1);

function die(message: string): never {
  console.error(`run-cases: ${message}`);
  process.exit(2);
}

function readCaseMeta(id: string): CaseMeta {
  return JSON.parse(readFileSync(casePaths(id).casePath, "utf8")) as CaseMeta;
}

function cloneDir(repo: string): string {
  return join(workRoot, "repos", `${repo.replace(/\//g, "__")}.git`);
}

function initBareClone(clone: string, repo: string): void {
  mkdirSync(dirname(clone), { recursive: true });
  execFileSync("git", ["init", "--quiet", "--bare", clone], { stdio: "inherit" });
  execFileSync("git", ["-C", clone, "remote", "add", "origin", `https://github.com/${repo}.git`], { stdio: "inherit" });
}

/** Whether a bare clone holds a commit (a fresh adapter each time: fetches add commits between calls). */
const hasCommit = (clone: string, sha: string): boolean => gitRepo({ repo: "", checkout: clone }).hasCommit(sha);

/** Ensures each repository's bare clone holds every needed head and merge-base commit, batching missing SHAs per repo
 *  into one shallow fetch so repeated `--depth=1` fetches cannot collide on `.git/shallow`. */
function prepareClones(metas: CaseMeta[]): void {
  const byRepo = new Map<string, Set<string>>();
  for (const meta of metas) {
    let shas = byRepo.get(meta.repository);
    if (!shas) byRepo.set(meta.repository, (shas = new Set()));
    shas.add(meta.headSha);
    shas.add(meta.mergeBaseSha);
  }
  for (const [repo, shaSet] of byRepo) {
    const clone = cloneDir(repo);
    const allShas = [...shaSet];
    const fresh = !existsSync(clone);
    if (fresh) initBareClone(clone, repo);
    const missing = allShas.filter((sha) => !hasCommit(clone, sha));
    if (!missing.length) continue;
    console.log(`  fetching ${repo}: ${missing.map((s) => s.slice(0, 10)).join(", ")}`);
    try {
      execFileSync("git", ["-C", clone, "fetch", "--quiet", "--no-tags", "--depth=1", "origin", ...missing], { stdio: "inherit" });
    } catch (err) {
      if (fresh) throw err;
      // Updating an existing shallow bare repo can hit Git's "shallow file has changed since we read it"; recreate cleanly.
      console.log(`  retrying ${repo} in a fresh bare clone`);
      rmSync(clone, { recursive: true, force: true });
      initBareClone(clone, repo);
      execFileSync("git", ["-C", clone, "fetch", "--quiet", "--no-tags", "--depth=1", "origin", ...allShas], { stdio: "inherit" });
    }
  }
}

function renderPrompt(vars: Record<string, string | number>): string {
  const tpl = readFileSync(promptTemplatePath, "utf8");
  return tpl.replace(/\{\{([A-Z0-9_]+)\}\}/g, (_, key: string) => {
    if (!(key in vars)) throw new Error(`unknown prompt placeholder: {{${key}}}`);
    return String(vars[key]);
  });
}

function currentSkillCommit(): string | null {
  try {
    const sha = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const dirty = execFileSync("git", ["-C", root, "status", "--porcelain"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().length > 0;
    return dirty ? `${sha}-dirty` : sha;
  } catch {
    return null;
  }
}

interface ClaudeResultEvent {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  num_turns?: number;
  total_cost_usd?: number;
}

/** Spawns a child process streaming stdout/stderr directly to disk (so `tail -f` and crash logs work) and safely
 *  ignoring stdin EPIPE when a child exits before reading the full prompt. */
function runCommandAsync(
  cmd: string,
  args: string[],
  opts: { cwd: string; stdinText?: string; stdoutPath: string; stderrPath: string },
): Promise<number> {
  return new Promise((resolveExit, reject) => {
    let outFd: number | null = null;
    let errFd: number | null = null;
    const closeFds = (): void => {
      if (outFd !== null) {
        try {
          closeSync(outFd);
        } catch {
          /* ignore */
        }
        outFd = null;
      }
      if (errFd !== null) {
        try {
          closeSync(errFd);
        } catch {
          /* ignore */
        }
        errFd = null;
      }
    };
    try {
      outFd = openSync(opts.stdoutPath, "w");
      errFd = openSync(opts.stderrPath, "w");
    } catch (err) {
      closeFds();
      reject(err);
      return;
    }

    const child = spawn(cmd, args, { cwd: opts.cwd, stdio: ["pipe", outFd, errFd] });
    // Avoid unhandled EPIPE crashes if the child exits before consuming stdin.
    child.stdin?.on("error", () => {});
    child.on("error", (err) => {
      closeFds();
      reject(err);
    });
    child.on("close", (code) => {
      closeFds();
      resolveExit(code ?? 1);
    });
    if (opts.stdinText !== undefined) child.stdin?.end(opts.stdinText);
    else child.stdin?.end();
  });
}

async function runOneCase(id: string, skillCommit: string | null): Promise<{ id: string; ok: boolean; status: string }> {
  const paths = casePaths(id);
  const meta = readCaseMeta(id);
  const work = join(workRoot, "cases", id);
  const candidateReview = join(work, "review.html");
  const clone = cloneDir(meta.repository);

  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });

  const prompt = renderPrompt({
    URL: meta.url,
    TITLE: meta.title,
    ADDITIONS: meta.additions,
    DELETIONS: meta.deletions,
    FILES: meta.changedFiles,
    ROOT: root,
    CASE_JSON: paths.casePath,
    WORK: work,
    CLONE: clone,
    EXPECTED_DIFF_SOURCE: meta.expectedDiffSource,
    REVIEW_OUT: candidateReview,
  });
  writeFileSync(join(work, "prompt.md"), prompt);

  const claudeArgs = [
    "-p",
    "--model",
    model,
    "--effort",
    effort,
    "--permission-mode",
    permissionMode,
    "--output-format",
    "stream-json",
    "--verbose",
    ...(maxBudgetUsd ? ["--max-budget-usd", maxBudgetUsd] : []),
    "--add-dir",
    work,
    clone,
  ];

  console.log(`▶ ${id}: Claude (${model}, ${effort}) is reviewing ${meta.url}`);
  const startedMs = Date.now();
  const jsonlPath = join(work, "claude.jsonl");
  const stderrPath = join(work, "claude.stderr");
  const statusPath = join(work, "status");
  const workReportPath = join(work, "report.md");

  const exitCode = await runCommandAsync(claudeBin, claudeArgs, {
    cwd: root,
    stdinText: prompt,
    stdoutPath: jsonlPath,
    stderrPath,
  });
  const durationSeconds = Math.round((Date.now() - startedMs) / 1000);
  const minutes = Math.floor(durationSeconds / 60);

  const rawJsonl = existsSync(jsonlPath) ? readFileSync(jsonlPath, "utf8") : "";
  const lines = rawJsonl.trim().split("\n").filter(Boolean);
  const end = lines
    .map((l): ClaudeResultEvent | null => {
      try {
        return JSON.parse(l) as ClaudeResultEvent;
      } catch {
        return null;
      }
    })
    .filter((e): e is ClaudeResultEvent => e?.type === "result")
    .pop();

  const stderrText = existsSync(stderrPath) ? readFileSync(stderrPath, "utf8").trim() : "";
  const reportBody = end?.result?.trim() || stderrText || "(no final report)";
  const reportText = reportBody + "\n";
  writeFileSync(workReportPath, reportText);
  if (end) {
    console.log(`  ${id}: ${end.subtype ?? "done"}, ${end.num_turns ?? 0} turns, $${(end.total_cost_usd ?? 0).toFixed(2)}`);
  }
  if (exitCode !== 0 || !end || end.is_error) {
    const oneLine = (end?.result?.trim() || stderrText || "").split("\n").find((l) => l.trim())?.trim().slice(0, 140);
    const logHint = end?.result?.trim() ? workReportPath : stderrText ? stderrPath : jsonlPath;
    const status = oneLine ? `failed: ${oneLine}` : `failed: claude exited with code ${exitCode} (see ${logHint})`;
    writeFileSync(statusPath, status + "\n");
    console.log(`✗ ${id}: ${oneLine ? `${oneLine} (${minutes} min)` : `claude failed after ${minutes} min`}; see ${logHint}`);
    return { id, ok: false, status };
  }

  const verifyLogPath = join(work, "verify.log");
  const verifyErrPath = join(work, "verify.stderr");
  const verifyCode = await runCommandAsync(
    process.execPath,
    [verifyScript, id, "--work", work, "--review", candidateReview, "--checkout", clone],
    {
      cwd: root,
      stdoutPath: verifyLogPath,
      stderrPath: verifyErrPath,
    },
  );
  const verifyOut = (readFileSync(verifyLogPath, "utf8") + readFileSync(verifyErrPath, "utf8")).trim();
  writeFileSync(verifyLogPath, verifyOut + "\n");

  if (verifyCode !== 0) {
    const status = "failed: verification (see verify.log)";
    writeFileSync(statusPath, status + "\n");
    console.log(`✗ ${id}: verification failed; see ${verifyLogPath}`);
    for (const line of verifyOut.split("\n").slice(-15)) console.log(`    ${line}`);
    return { id, ok: false, status };
  }

  const firstLine = verifyOut.split("\n")[0] ?? "ok";
  const runMeta: RunMetadata = {
    caseId: id,
    ranAt: new Date().toISOString(),
    skillCommit,
    model,
    effort,
    subtype: end.subtype ?? "success",
    numTurns: end.num_turns ?? 0,
    totalCostUsd: Number((end.total_cost_usd ?? 0).toFixed(4)),
    durationSeconds,
    verification: firstLine,
  };
  mkdirSync(paths.metadataDir, { recursive: true });
  writeFileSync(paths.runPath, JSON.stringify(runMeta, null, 2) + "\n");
  writeFileSync(paths.reportPath, reportText);
  writeFileSync(statusPath, "ok\n");
  console.log(`✓ ${id} in ${minutes} min: ${firstLine}`);
  return { id, ok: true, status: "ok" };
}

// ---------- main ----------

try {
  execFileSync(claudeBin, ["--version"], { stdio: "ignore" });
} catch {
  die(`the Claude CLI (${claudeBin}) is not runnable on PATH`);
}
if (!existsSync(join(root, "node_modules"))) die("dependencies are missing; run `npm ci` first");

const cliArgs = process.argv.slice(2);
let ids: string[];
if (cliArgs.length > 0) {
  ids = cliArgs.map((arg) => {
    const id = normalizeCaseId(arg);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) die(`not a valid case name: ${arg} (expected <repository>-<size>-<description>)`);
    if (!existsSync(casePaths(id).casePath)) die(`no case at tests/cases/${id}/metadata/case.json`);
    return id;
  });
} else {
  ids = caseIds();
}
if (ids.length === 0) die("no cases under tests/cases");

console.log(`${ids.length} case(s), ${jobs} at a time · work in ${workRoot}`);
// Ensure the browser page bundle is built once before workers start so parallel builds never race
// and Claude runs stay read-only inside the skill repo.
ensurePageBundle();
console.log("preparing clones");
prepareClones(ids.map(readCaseMeta));

const skillCommit = currentSkillCommit();
const queue = [...ids];
const results = new Map<string, { ok: boolean; status: string }>();

async function worker(): Promise<void> {
  while (queue.length > 0) {
    const nextId = queue.shift();
    if (!nextId) break;
    try {
      const res = await runOneCase(nextId, skillCommit);
      results.set(res.id, { ok: res.ok, status: res.status });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = `failed: ${msg}`;
      try {
        const work = join(workRoot, "cases", nextId);
        mkdirSync(work, { recursive: true });
        writeFileSync(join(work, "status"), status + "\n");
      } catch {
        /* ignore */
      }
      console.error(`✗ ${nextId}: ${msg}`);
      results.set(nextId, { ok: false, status });
    }
  }
}

await Promise.all(Array.from({ length: Math.min(jobs, ids.length) }, () => worker()));

console.log("\nsummary");
let failed = 0;
for (const id of ids) {
  const r = results.get(id) ?? { ok: false, status: "not run" };
  if (!r.ok) failed++;
  console.log(`  ${id.padEnd(44)} ${r.status}`);
}
process.exit(failed ? 1 : 0);
