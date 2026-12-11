// A pull request as one snapshot, and the repository its code is read from.
//   - the work folder app/fetch.ts writes: W/pr.json (metadata, every changed file with GitHub's status, the merge
//     base, the checkout) and W/pr.diff; loadWork() and saveWork() are its only reader and writer
//   - GitHub's file statuses as graph statuses (statusOf), for the skeleton, the validator and the change analysis
//   - the repository behind a Repo port: file text at a commit, the paths at a commit, `git grep`, whether a commit is
//     at hand. Two adapters: gitRepo() reads a local checkout with git and falls back to GitHub's API through gh (the
//     tools); memoryRepo() holds files in memory (tests). Each adapter caches what it reads, per repository.
// Used by graph-kit (evidence), validate (evidence checks), changes (workspace packages, migration leftovers), fetch,
// skeleton, build and the test harness.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PrState, Status } from "../pr-graph.ts";

export interface PrFileSnapshot {
  path: string;
  previousPath?: string;
  status: string;
  additions: number;
  deletions: number;
  countedFromDiff?: boolean;
}

/** Where a PR's code lives: its GitHub repository, the two commits it is reviewed between, and a local clone (null when
 *  none had both commits). */
export interface PrSourceRef {
  repo: string;
  headSha: string;
  baseSha: string;
  checkout: string | null;
}

export interface PrSnapshot extends PrSourceRef {
  number: number;
  title: string;
  url: string;
  author: string;
  state: PrState;
  isDraft: boolean;
  mergedAt: string | null;
  baseRefName: string;
  headRefName: string;
  baseRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  body: string;
  files: PrFileSnapshot[];
  diffSource: "github" | "git";
  fetchedAt: string;
}

/** A fetched PR: pr.json and pr.diff, and optionally the repository to read its code from (else repoOf(pr)). */
export interface WorkData {
  pr: PrSnapshot;
  diff: string;
  repo?: Repo;
}

/** W/pr.json and W/pr.diff, as app/fetch.ts writes them. */
export function loadWork(dir: string): WorkData {
  return {
    pr: JSON.parse(readFileSync(join(dir, "pr.json"), "utf8")) as PrSnapshot,
    diff: readFileSync(join(dir, "pr.diff"), "utf8"),
  };
}

export function saveWork(dir: string, { pr, diff }: WorkData): { prPath: string; diffPath: string } {
  mkdirSync(dir, { recursive: true });
  const prPath = join(dir, "pr.json");
  const diffPath = join(dir, "pr.diff");
  writeFileSync(prPath, JSON.stringify(pr, null, 2) + "\n");
  writeFileSync(diffPath, diff);
  return { prPath, diffPath };
}

/** GitHub's file status as a graph status: added and copied files are new, removed ones gone, the rest (modified,
 *  renamed, changed) modified. */
export function statusOf(githubStatus: string): Status {
  return githubStatus === "added" || githubStatus === "copied" ? "added" : githubStatus === "removed" ? "removed" : "modified";
}

// ---------- the repository ----------

export interface GrepHit {
  path: string;
  line: number;
  text: string;
}

/** A `git grep` that ran (its hits, none when nothing matched), could not run here (no checkout), or failed. */
export type GrepResult = { hits: GrepHit[] } | { unavailable: true } | { error: string };

export interface Repo {
  /** File text at a commit, or null when the file does not exist there (or cannot be read). */
  read(sha: string, path: string): string | null;
  /** Every path at a commit, or null when the commit's tree is not at hand. */
  paths(sha: string): Set<string> | null;
  /** Lines at a commit matching a POSIX extended regular expression, in the given pathspecs (all files when none). */
  grep(sha: string, pattern: string, pathspecs?: string[]): GrepResult;
  hasCommit(sha: string): boolean;
}

/** File text at the PR's head or base commit, or null when the file does not exist there. */
export function readAt(repo: Repo, pr: Pick<PrSourceRef, "headSha" | "baseSha">, side: "head" | "base", path: string): string | null {
  const sha = side === "base" ? pr.baseSha : pr.headSha;
  if (!sha) throw new Error(`pr.json has no ${side === "base" ? "baseSha" : "headSha"}; run app/fetch.ts`);
  return repo.read(sha, path);
}

/** Does `text` occur on line `line` of the file, or within `slack` lines of it? */
export function lineHas(fileText: string, line: number, text: string, slack = 3): boolean {
  const lines = fileText.split(/\r?\n/);
  for (let i = Math.max(0, line - 1 - slack); i <= Math.min(lines.length - 1, line - 1 + slack); i++) {
    if (lines[i].includes(text)) return true;
  }
  return false;
}

/** `path:line:text` rows of `git grep -n <sha>` without the leading "<sha>:". */
function grepHits(out: string, sha: string): GrepHit[] {
  const hits: GrepHit[] = [];
  for (const row of out.split("\n").filter(Boolean)) {
    const rest = row.startsWith(`${sha}:`) ? row.slice(sha.length + 1) : row.slice(row.indexOf(":") + 1);
    const m = /^(.*?):(\d+):(.*)$/.exec(rest);
    if (m) hits.push({ path: m[1], line: Number(m[2]), text: m[3] });
  }
  return hits;
}

/** The production adapter: a local checkout through git when there is one, else GitHub's API through gh (file reads
 *  only: without a checkout there is no tree to list or search). */
export function gitRepo({ repo, checkout }: { repo: string; checkout: string | null }): Repo {
  const files = new Map<string, string | null>();
  const trees = new Map<string, Set<string> | null>();
  const commits = new Set<string>();
  const git = (args: string[]): string =>
    execFileSync("git", ["-C", checkout!, ...args], { encoding: "utf8", maxBuffer: 256 << 20, stdio: ["ignore", "pipe", "pipe"] });
  return {
    read(sha, path) {
      const key = `${sha}:${path}`;
      if (files.has(key)) return files.get(key) ?? null;
      let text: string | null = null;
      if (checkout) {
        try {
          text = git(["show", `${sha}:${path}`]);
        } catch {
          text = null; // missing locally or missing at that commit; GitHub decides below
        }
      }
      if (text === null && repo) {
        const encoded = path.split("/").map(encodeURIComponent).join("/");
        try {
          text = execFileSync("gh", ["api", `repos/${repo}/contents/${encoded}?ref=${sha}`, "-H", "Accept: application/vnd.github.raw"], {
            encoding: "utf8",
            maxBuffer: 64 << 20,
            stdio: ["ignore", "pipe", "pipe"],
          });
        } catch {
          text = null;
        }
      }
      files.set(key, text);
      return text;
    },
    paths(sha) {
      if (!checkout) return null;
      if (!trees.has(sha)) {
        try {
          trees.set(sha, new Set(git(["ls-tree", "-r", "--name-only", sha]).split("\n").filter(Boolean)));
        } catch {
          trees.set(sha, null);
        }
      }
      return trees.get(sha) ?? null;
    },
    grep(sha, pattern, pathspecs = []) {
      if (!checkout) return { unavailable: true };
      try {
        return { hits: grepHits(git(["grep", "-n", "-E", pattern, sha, "--", ...(pathspecs.length ? pathspecs : ["."])]), sha) };
      } catch (err) {
        const e = err as { status?: number; stderr?: string | Buffer; message?: string };
        if (e.status === 1) return { hits: [] }; // git grep exits 1 when nothing matches
        const raw = typeof e.stderr === "string" ? e.stderr : e.stderr?.toString("utf8") || e.message || "unknown error";
        return { error: raw.trim().split("\n")[0] || "unknown error" };
      }
    },
    hasCommit(sha) {
      if (!checkout) return false;
      if (commits.has(sha)) return true; // only presence is cached: a fetch can add the commit later
      try {
        git(["cat-file", "-e", `${sha}^{commit}`]);
        commits.add(sha);
        return true;
      } catch {
        return false;
      }
    },
  };
}

const adapters = new Map<string, Repo>();
/** The production repository for a PR (one adapter, and so one cache, per repository and checkout). */
export function repoOf(pr: Pick<PrSourceRef, "repo" | "checkout">): Repo {
  const key = `${pr.repo}\u0000${pr.checkout ?? ""}`;
  let r = adapters.get(key);
  if (!r) adapters.set(key, (r = gitRepo({ repo: pr.repo, checkout: pr.checkout })));
  return r;
}

/** The test adapter: files per commit, { [sha]: { [path]: text } }. grep reads its pattern as a JavaScript regular
 *  expression, which agrees with POSIX ERE on the plain patterns tests use. `searchable: false` acts like a PR with no
 *  checkout: files read, but no tree to list or search. */
export function memoryRepo(commits: Record<string, Record<string, string>>, { searchable = true }: { searchable?: boolean } = {}): Repo {
  const at = (sha: string): Record<string, string> | undefined => (Object.prototype.hasOwnProperty.call(commits, sha) ? commits[sha] : undefined);
  return {
    read: (sha, path) => {
      const files = at(sha);
      return files && Object.prototype.hasOwnProperty.call(files, path) ? files[path] : null;
    },
    paths: (sha) => (searchable && at(sha) ? new Set(Object.keys(at(sha)!)) : null),
    grep(sha, pattern, pathspecs = []) {
      if (!searchable) return { unavailable: true };
      const files = at(sha);
      if (!files) return { error: `bad object ${sha}` };
      let re: RegExp;
      try {
        re = new RegExp(pattern);
      } catch (e) {
        return { error: (e as Error).message };
      }
      const within = (p: string): boolean => !pathspecs.length || pathspecs.some((s) => s === "." || p === s || p.startsWith(`${s.replace(/\/$/, "")}/`));
      const hits: GrepHit[] = [];
      for (const [path, text] of Object.entries(files)) {
        if (!within(path)) continue;
        text.split(/\r?\n/).forEach((l, i) => {
          if (re.test(l)) hits.push({ path, line: i + 1, text: l });
        });
      }
      return { hits };
    },
    hasCommit: (sha) => Boolean(at(sha)),
  };
}
