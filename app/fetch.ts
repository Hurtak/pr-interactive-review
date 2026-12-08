// Fetches one PR into the work folder as a consistent snapshot: W/pr.json (metadata, every changed file with
// GitHub's status, the merge base) and W/pr.diff (the diff from the merge base to the head commit).
// Usage: node app/fetch.ts <PR URL or number> [--work <dir>] [--checkout <repo dir>]
//   --work      default ~/pr-reviews/<owner>/<repo>/pr-<number>
//   --checkout  a local clone of the repo, used to read code at the PR's commits and to diff PRs GitHub won't
//               (over 300 files); default: the current directory's repo when its origin is the PR's repo
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { countedFiles, type PrFileSnapshot, type PrSnapshot } from "./graph-kit.ts";
import type { PrState } from "./pr-graph.ts";

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  strict: true,
  options: { work: { type: "string" }, checkout: { type: "string" } },
});
if (positionals.length !== 1) {
  console.error("usage: node app/fetch.ts <PR URL or number> [--work <dir>] [--checkout <repo dir>]");
  process.exit(2);
}
const arg = positionals[0];
const url = arg.match(/^https:\/\/github\.com\/([\w-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#]|$)/i);
const number = Number(url?.[2] ?? arg);
if ((!url && !/^\d+$/.test(arg)) || !Number.isSafeInteger(number) || number <= 0) {
  console.error(`not a valid PR URL or number: ${arg}`);
  process.exit(2);
}

const run = (cmd: string, args: string[], opts: Partial<ExecFileSyncOptionsWithStringEncoding> = {}): string =>
  execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 512 << 20, stdio: ["ignore", "pipe", "pipe"], ...opts });
const tryRun = (cmd: string, args: string[], opts?: Partial<ExecFileSyncOptionsWithStringEncoding>): string | null => {
  try {
    return run(cmd, args, opts);
  } catch {
    return null;
  }
};

const dir = opt.checkout ? resolve(opt.checkout) : tryRun("git", ["rev-parse", "--show-toplevel"])?.trim() ?? null;
const origin = dir ? tryRun("git", ["-C", dir, "remote", "get-url", "origin"])?.trim() ?? null : null;
const originRepo =
  origin
    ?.match(/^(?:https?:\/\/(?:[^/@]+@)?github\.com\/|ssh:\/\/(?:[^/@]+@)?github\.com\/|git@github\.com:)([\w-]+\/[\w.-]+)\/?$/i)?.[1]
    ?.replace(/\.git$/i, "") ?? null;
const repo = url?.[1] ?? originRepo;
if (!repo || /\/(?:\.|\.\.)$/.test(repo)) {
  console.error("Use a full GitHub PR URL or run from a checkout with a github.com origin.");
  process.exit(2);
}
const checkout = originRepo?.toLowerCase() === repo.toLowerCase() ? dir : null;
if (opt.checkout && !checkout) throw new Error(`${dir}: expected a checkout with origin ${repo}`);
const W = resolve(opt.work ?? join(homedir(), "pr-reviews", repo.toLowerCase(), `pr-${number}`));
const hasCommit = (d: string, sha: string): boolean => tryRun("git", ["-C", d, "cat-file", "-e", `${sha}^{commit}`]) !== null;

interface GhPrView {
  number: number;
  title: string;
  url: string;
  author?: { login?: string } | string | null;
  state: PrState;
  isDraft?: boolean;
  mergedAt?: string | null;
  baseRefName: string;
  baseRefOid: string;
  headRefName: string;
  headRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  body?: string | null;
}

const META = "number,title,url,author,state,isDraft,mergedAt,baseRefName,baseRefOid,headRefName,headRefOid,additions,deletions,changedFiles,body";
const meta = (): GhPrView => JSON.parse(run("gh", ["pr", "view", String(number), "--repo", repo, "--json", META])) as GhPrView;

function files(): PrFileSnapshot[] {
  const out = run("gh", [
    "api",
    "--paginate",
    `repos/${repo}/pulls/${number}/files?per_page=100`,
    "--jq",
    ".[] | [.filename, .previous_filename, .status, .additions, .deletions] | @json",
  ]);
  return out
    .split("\n")
    .filter(Boolean)
    .map((l): PrFileSnapshot => {
      const [path, previousPath, status, additions, deletions] = JSON.parse(l) as [string, string | null, string, number, number];
      return { path, ...(previousPath ? { previousPath } : {}), status, additions, deletions };
    });
}

let snapshot: { pr: GhPrView; list: PrFileSnapshot[]; baseSha: string; diff: string; diffSource: "github" | "git" } | null = null;
for (let attempt = 1; attempt <= 3 && !snapshot; attempt++) {
  const pr = meta();
  const list = files();
  if (list.length < pr.changedFiles) {
    throw new Error(`GitHub listed ${list.length} of ${pr.changedFiles} changed files (its file list stops at 3,000); this PR is too large to review this way`);
  }
  const baseSha = run("gh", ["api", `repos/${repo}/compare/${pr.baseRefOid}...${pr.headRefOid}`, "--jq", ".merge_base_commit.sha"]).trim();

  if (checkout) {
    if (!hasCommit(checkout, pr.headRefOid)) tryRun("git", ["-C", checkout, "fetch", "--quiet", "origin", `pull/${number}/head`]);
    if (!hasCommit(checkout, baseSha)) tryRun("git", ["-C", checkout, "fetch", "--quiet", "origin", baseSha]);
  }
  let diff = tryRun("gh", ["pr", "diff", String(number), "--repo", repo]);
  let diffSource: "github" | "git" = "github";
  if (diff === null) {
    // GitHub refuses diffs over 300 files or about 20,000 lines; diff the same commits locally instead.
    if (!checkout || !hasCommit(checkout, pr.headRefOid) || !hasCommit(checkout, baseSha)) {
      throw new Error("GitHub will not serve this diff and no local checkout has both commits. Rerun from a clone of the PR repository or pass --checkout.");
    }
    diff = run("git", ["-C", checkout, "diff", "--no-color", "--no-ext-diff", "--find-renames", baseSha, pr.headRefOid]);
    diffSource = "git";
  }
  if (meta().headRefOid !== pr.headRefOid) {
    console.error(`the PR moved while fetching (attempt ${attempt}); fetching again`);
    continue;
  }
  snapshot = { pr, list, baseSha, diff, diffSource };
}
if (!snapshot) throw new Error("the PR kept changing while fetching; try again later");

const { pr, baseSha, diff, diffSource } = snapshot;
// GitHub's file list reports +0 −0 for some text files of very large PRs; their counts come from the diff.
const list = countedFiles({ files: snapshot.list }, diff);
const recounted = list.filter((f) => f.countedFromDiff).length;
const out: PrSnapshot = {
  repo,
  number: pr.number,
  title: pr.title,
  url: pr.url,
  author: typeof pr.author === "object" && pr.author !== null ? (pr.author.login ?? "") : String(pr.author ?? ""),
  state: pr.state,
  isDraft: Boolean(pr.isDraft),
  mergedAt: pr.mergedAt || null,
  baseRefName: pr.baseRefName,
  headRefName: pr.headRefName,
  baseRefOid: pr.baseRefOid,
  headSha: pr.headRefOid,
  baseSha,
  additions: pr.additions,
  deletions: pr.deletions,
  changedFiles: pr.changedFiles,
  body: pr.body ?? "",
  files: list,
  diffSource,
  checkout: checkout && hasCommit(checkout, pr.headRefOid) && hasCommit(checkout, baseSha) ? checkout : null,
  fetchedAt: new Date().toISOString(),
};
mkdirSync(W, { recursive: true });
writeFileSync(join(W, "pr.json"), JSON.stringify(out, null, 2) + "\n");
writeFileSync(join(W, "pr.diff"), diff);

const byStatus: Record<string, number> = {};
for (const f of list) byStatus[f.status] = (byStatus[f.status] ?? 0) + 1;
console.log(`#${out.number} ${out.title}`);
console.log(`  ${out.state}${out.isDraft ? " (draft)" : ""} · head ${out.headSha.slice(0, 10)} · merge base ${baseSha.slice(0, 10)}`);
console.log(`  ${list.length} files (${Object.entries(byStatus).map(([s, n]) => `${n} ${s}`).join(", ")}) · +${out.additions} −${out.deletions}`);
console.log(`  diff from ${diffSource}: ${diff.split("\n").length} lines`);
if (recounted) console.log(`  GitHub lists +0 −0 for ${recounted} file(s) the diff changes; their line counts come from the diff`);
console.log(`  code is read from ${out.checkout ? `the checkout at ${out.checkout}` : "GitHub's API (no local checkout with both commits)"}`);
console.log(`  wrote ${join(W, "pr.json")} and ${join(W, "pr.diff")}`);
