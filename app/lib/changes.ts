// Change analysis embedded in the review page beside the graph (app/build.ts runs it after validation):
//   - every changed line is tagged with the graph pattern that explains it (graph.patterns), an auto-detected repeat
//     (a line shape found in 3+ files, instance-specific words masked), punctuation, or one-off code
//   - removed build configs are paired with the configs that replaced them in the same directory
//   - files whose change is a repeat (at most 3 one-off lines) are grouped into stacks for the Map's "Stack repeats"
//   - with graph.migration: the old and new tools each package's changed lines mention, and the package manifests that
//     still mention an old tool at the head commit
// Every changed line is tagged and counted. The page embeds at most MAX_TOTAL_LINES diff lines (MAX_FILE_LINES per
// file): first FIRST_LOOK lines of every file, then the rest of each as room allows, files the graph names first (their
// pseudocode, symbols or highlights), data files such as catalogs last, smaller files before larger ones. Lines that look like a credential are
// hidden. Each gets a warning.
import { execFileSync } from "node:child_process";
import { posix } from "node:path";
import { countedFiles, parseDiff, type PrFileSnapshot } from "../graph-kit.ts";
import type { Node, Pattern, PrGraph, Status } from "../pr-graph.ts";
import { secretIn } from "../validate.ts";
import type {
  AnalyzedFile,
  AnalyzedMigration,
  AnalyzedPattern,
  AutoRepeat,
  ChangeAnalysis,
  ChangeTotals,
  ConfigPair,
  DiffLineTuple,
  MigrationLeftover,
  MigrationSwap,
  StackEntry,
} from "./change-types.ts";

export type { ChangeAnalysis };

const GENERATED = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|npm-shrinkwrap\.json|poetry\.lock|uv\.lock|Pipfile\.lock|Cargo\.lock|composer\.lock|Gemfile\.lock|go\.sum)$/;
/** Build and tool configs: a removed one is paired with what replaced it in the same directory. */
const CONFIGISH = /(^|\/)(esbuild|vite|vitest|webpack|rollup|rolldown|tsup|babel|jest|eslint|prettier|oxlint|serverless|tsconfig)[\w.-]*\.(c|m)?(js|ts|json|ya?ml)$/;
/** Data rather than code: catalogs, fixtures, snapshots, images as text. They get what is left of the page's room. */
const DATA = /\.(json|jsonc|json5|ya?ml|toml|lock|snap|svg|csv|tsv|xml|plist|strings|stringsdict|po|pot|xliff|xlf|resx|arb|properties)$/i;
const MAX_FILE_LINES = 4000; // diff lines the page embeds per file
const MAX_TOTAL_LINES = 100000; // and in all (about 8 MB of page)
const FIRST_LOOK = 120; // lines every file gets before any file gets more
const NOVEL_STACK_LIMIT = 3; // a file with more one-off lines than this keeps its own box
const trivial = (l: string): boolean => /^[-+]\s*[{}()[\];,]*\s*$/.test(l);

function compile(src: string, where: string, warnings: string[]): RegExp | null {
  try {
    return new RegExp(src);
  } catch (e) {
    warnings.push(`${where}: invalid regular expression (${(e as Error).message})`);
    return null;
  }
}

export interface AnalyzeWorkInput {
  pr: {
    files: PrFileSnapshot[];
    checkout: string | null;
    headSha?: string;
    baseSha?: string;
  };
  diff: string;
}

interface CompiledPattern extends Pattern {
  order: number;
  fileSet: Set<string>;
  rules: { line: RegExp; path: RegExp | null }[];
}

interface WorkingFile extends AnalyzedFile {
  raw?: string[];
}

export function analyzeChanges(
  graph: Pick<PrGraph, "nodes" | "highlights" | "patterns" | "migration"> & { pr?: Partial<PrGraph["pr"]> },
  work: AnalyzeWorkInput,
): { data: ChangeAnalysis; warnings: string[] } {
  const warnings: string[] = [];
  const pr = { ...work.pr, files: countedFiles(work.pr, work.diff) };
  const parsed = parseDiff(work.diff);
  const byId = new Map<string, Node>(graph.nodes.map((n) => [n.id, n]));
  const fileNode = new Map<string, Node>(graph.nodes.filter((n): n is Node & { path: string } => n.level === 2 && Boolean(n.path)).map((n) => [n.path, n]));
  const areaOf = (n: Node | undefined): string | null => {
    let cur = n;
    while (cur && cur.level > 0) cur = cur.parent ? byId.get(cur.parent) : undefined;
    return cur ? cur.id : null;
  };

  // Workspace packages, when the checkout is at hand: the nearest directory with a package.json at either commit.
  let tree: Set<string> | null = null;
  const git = (...args: string[]): string =>
    execFileSync("git", ["-C", pr.checkout!, ...args], { encoding: "utf8", maxBuffer: 256 << 20, stdio: ["ignore", "pipe", "ignore"] });
  if (pr.checkout && pr.headSha && pr.baseSha) {
    try {
      tree = new Set([...git("ls-tree", "-r", "--name-only", pr.headSha).split("\n"), ...git("ls-tree", "-r", "--name-only", pr.baseSha).split("\n")]);
    } catch {
      tree = null;
    }
  }
  const pkgOf = (path: string): string | null => {
    if (tree) for (let d = posix.dirname(path); d && d !== "."; d = posix.dirname(d)) if (tree.has(`${d}/package.json`)) return d;
    return null;
  };

  // ---------- patterns from the graph ----------
  const patterns: CompiledPattern[] = (graph.patterns ?? []).map((p, i) => ({
    ...p,
    order: i,
    fileSet: new Set(p.files ?? []),
    rules: (p.match ?? [])
      .map((m, j) => ({
        line: compile(m.line, `pattern ${p.id} match #${j + 1} line`, warnings),
        path: m.path ? compile(m.path, `pattern ${p.id} match #${j + 1} path`, warnings) : null,
      }))
      .filter((r): r is { line: RegExp; path: RegExp | null } => r.line !== null),
  }));
  const patternIds = new Set(patterns.map((p) => p.id));

  // ---------- files and their changed lines (all of them; what the page embeds is chosen at the end) ----------
  let hidden = 0;
  const files: WorkingFile[] = pr.files.map((gf) => {
    const d = parsed.get(gf.path) ?? (gf.previousPath ? parsed.get(gf.previousPath) : null) ?? null;
    const node = fileNode.get(gf.path);
    const generated = GENERATED.test(gf.path);
    const raw = generated || !d ? [] : d.lines;
    const status: Status = node?.status ?? (gf.status === "added" ? "added" : gf.status === "removed" ? "removed" : "modified");
    return {
      path: gf.path,
      node: node?.id ?? null,
      area: node ? areaOf(node) : null,
      pkg: pkgOf(gf.path),
      status,
      generated,
      truncated: false,
      patterns: [],
      lines: [],
      changed: 0,
      added: 0,
      removed: 0,
      novel: 0,
      trivial: 0,
      raw: raw.map((l) => {
        if (!/^[-+ ]/.test(l) || !secretIn(l)) return l;
        hidden++;
        return `${l[0]}••• line hidden: it looks like a credential`;
      }),
    };
  });
  if (hidden) warnings.push(`${hidden} diff line(s) looked like a credential and are hidden on the page`);

  // Auto-detected repeats: changed lines whose shape occurs in 3+ files, words found in fewer than 3 files masked.
  const tok = (s: string): string[] => s.match(/[A-Za-z0-9_@./$:-]+|\s+|./g) ?? [];
  const changedOf = (f: WorkingFile): string[] => (f.raw ?? []).filter((l) => /^[-+]/.test(l) && !trivial(l));
  const df = new Map<string, number>();
  for (const f of files) {
    for (const t of new Set(changedOf(f).flatMap((l) => tok(l.slice(1))))) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const shape = (l: string): string =>
    l[0] +
    tok(l.slice(1).trim())
      .map((t) => (/\w/.test(t) && (df.get(t) ?? 0) < 3 ? "‹…›" : t.replace(/\s+/g, " ")))
      .join("");
  const shapeFiles = new Map<string, Set<string>>();
  for (const f of files) {
    for (const l of changedOf(f)) {
      const k = shape(l);
      let set = shapeFiles.get(k);
      if (!set) shapeFiles.set(k, (set = new Set()));
      set.add(f.path);
    }
  }

  const autoIds = new Map<string, string>();
  for (const f of files) {
    f.patterns = patterns.filter((p) => p.fileSet.has(f.path)).map((p) => p.id);
    f.lines = (f.raw ?? []).map((l): DiffLineTuple => {
      if (l.startsWith("@@")) return ["@", l, null];
      const s = l[0];
      if (s !== "+" && s !== "-") return [" ", l.slice(1), null];
      if (trivial(l)) return [s, l.slice(1), "t"];
      // A match rule names the line; failing that, a pattern whose `files` hold the file claims all its lines.
      const named =
        patterns.find((p) => p.rules.some((r) => (!r.path || r.path.test(f.path)) && r.line.test(l))) ??
        patterns.find((p) => p.fileSet.has(f.path));
      if (named) return [s, l.slice(1), named.id];
      const k = shape(l);
      if ((shapeFiles.get(k)?.size ?? 0) >= 3) {
        let aid = autoIds.get(k);
        if (!aid) {
          aid = `~${autoIds.size + 1}`;
          autoIds.set(k, aid);
        }
        return [s, l.slice(1), aid];
      }
      return [s, l.slice(1), "n"];
    });
    delete f.raw;
    const ch = f.lines.filter((x) => x[0] === "+" || x[0] === "-");
    f.changed = ch.length;
    f.added = ch.filter((x) => x[0] === "+").length;
    f.removed = ch.length - f.added;
    f.novel = ch.filter((x) => x[2] === "n").length;
    f.trivial = ch.filter((x) => x[2] === "t").length;
    for (const x of ch) if (x[2] && patternIds.has(x[2]) && !f.patterns.includes(x[2])) f.patterns.push(x[2]);
  }
  const autos: AutoRepeat[] = [...autoIds].map(([k, id]) => ({
    id,
    shape: k,
    files: [...(shapeFiles.get(k) ?? [])],
    lines: files.reduce((n, f) => n + f.lines.filter((x) => x[2] === id).length, 0),
  }));

  const outPatterns: AnalyzedPattern[] = patterns
    .map((p): AnalyzedPattern => {
      const members = files.filter((f) => f.patterns.includes(p.id));
      const byFile = p.fileSet.size > 0;
      let lines = 0;
      const shapes = new Map<string, number>();
      for (const f of members) {
        for (const x of f.lines) {
          if ((x[0] !== "+" && x[0] !== "-") || x[2] !== p.id) continue;
          lines++;
          const k = `${x[0]}${x[1].trim()}`;
          shapes.set(k, (shapes.get(k) ?? 0) + 1);
        }
      }
      return {
        id: p.id,
        label: p.label ?? p.name,
        name: p.name,
        verdict: p.verdict,
        summary: p.summary,
        byFile,
        files: members.map((f) => f.path),
        lines,
        sample: [...shapes]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([k, n]): [string, string, number] => [k[0], k.slice(1), n]),
        variants: members.filter((f) => f.novel > 0).map((f) => f.path),
      };
    })
    .filter((p) => p.files.length > 0);
  for (const p of patterns) if (!outPatterns.some((o) => o.id === p.id)) warnings.push(`pattern ${p.id} matches no changed file or line`);

  // ---------- before/after pairs ----------
  const pairs: ConfigPair[] = [];
  for (const r of files.filter((f) => f.status === "removed" && CONFIGISH.test(f.path))) {
    const dir = posix.dirname(r.path);
    const after = files.filter((f) => f.status === "added" && CONFIGISH.test(f.path) && posix.dirname(f.path) === dir && f.changed > 2);
    if (after.length) pairs.push({ before: r.path, after: after.map((f) => f.path) });
  }

  // ---------- stacks: repeated files collapse into one box per file name or pattern ----------
  const baseCount = new Map<string, number>();
  for (const f of files) baseCount.set(posix.basename(f.path), (baseCount.get(posix.basename(f.path)) ?? 0) + 1);
  const dominant = (f: AnalyzedFile): string | null => {
    const counts = new Map<string, number>();
    for (const x of f.lines) if (x[2] && patternIds.has(x[2])) counts.set(x[2], (counts.get(x[2]) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const stackKey = (f: AnalyzedFile): string | null => {
    if (!f.node || f.generated || f.novel > NOVEL_STACK_LIMIT || f.changed === 0) return null;
    const filePattern = f.patterns.find((id) => patterns.find((p) => p.id === id)?.fileSet.has(f.path));
    if (filePattern) return `pat:${filePattern}`;
    if ((baseCount.get(posix.basename(f.path)) ?? 0) >= 3) return `base:${posix.basename(f.path)}`;
    const d = dominant(f);
    return d ? `pat:${d}` : null;
  };
  const groups = new Map<string, AnalyzedFile[]>();
  for (const f of files) {
    const k = stackKey(f);
    if (!k) continue;
    let list = groups.get(k);
    if (!list) groups.set(k, (list = []));
    list.push(f);
  }
  const stacks: StackEntry[] = [];
  for (const [k, fs] of groups) {
    if (fs.length < 2) continue;
    const [how, key] = [k.slice(0, k.indexOf(":")), k.slice(k.indexOf(":") + 1)];
    const pat = how === "pat" ? outPatterns.find((p) => p.id === key) ?? null : null;
    const dev = fs.filter((f) => f.novel).length;
    stacks.push({
      id: `stack:${k}`,
      title: `${how === "base" ? key : pat?.label ?? key} ×${fs.length}`,
      pattern: pat?.id ?? null,
      summary: `${fs.length} files whose change is a repeat${pat ? ` of “${pat.name}”` : ` (each named ${key})`}; ${dev ? `${dev} carry 1–${NOVEL_STACK_LIMIT} one-off lines` : "no one-off lines"}.`,
      members: fs.map((f) => f.path),
    });
  }

  // ---------- migration: old and new tools per package, and what still uses the old tools ----------
  let migration: AnalyzedMigration | null = null;
  const mg = graph.migration;
  if (mg) {
    const from = (mg.from ?? [])
      .map((t, i) => ({ tool: t.tool, re: compile(t.match, `migration.from #${i + 1}`, warnings) }))
      .filter((t): t is { tool: string; re: RegExp } => t.re !== null);
    const to = (mg.to ?? [])
      .map((t, i) => ({ tool: t.tool, re: compile(t.match, `migration.to #${i + 1}`, warnings) }))
      .filter((t): t is { tool: string; re: RegExp } => t.re !== null);
    const swaps: MigrationSwap[] = [];
    const bump = (unit: string, side: "old" | "new", tool: string, path: string): void => {
      let s = swaps.find((x) => x.unit === unit && x.side === side && x.tool === tool);
      if (!s) swaps.push((s = { unit, side, tool, n: 0, files: [] }));
      s.n++;
      if (!s.files.includes(path)) s.files.push(path);
    };
    for (const f of files) {
      if (f.generated) continue;
      const unit = f.pkg ?? f.area ?? "(other)";
      for (const x of f.lines) {
        if (x[0] === "-") for (const t of from) if (t.re.test(x[1])) bump(unit, "old", t.tool, f.path);
        if (x[0] === "+") for (const t of to) if (t.re.test(x[1])) bump(unit, "new", t.tool, f.path);
      }
    }
    const leftovers: MigrationLeftover[] = [];
    let leftoversNote: string | undefined;
    if (!mg.leftovers) {
      leftoversNote = "No leftover search pattern was configured for this migration.";
    } else if (!pr.checkout || !pr.headSha) {
      leftoversNote = "No local checkout was available when building this page, so head-commit leftover files could not be searched.";
      warnings.push("migration.leftovers: skipped (no local checkout available to run git grep)");
    } else {
      let out = "";
      let grepOk = true;
      try {
        out = git("grep", "-n", "-E", mg.leftovers.match, pr.headSha, "--", ...(mg.leftovers.paths?.length ? mg.leftovers.paths : ["."]));
      } catch (err) {
        const e = err as { status?: number; stderr?: string | Buffer; message?: string };
        if (e.status === 1) {
          out = ""; // git grep exits 1 when nothing matches
        } else {
          grepOk = false;
          const raw = typeof e.stderr === "string" ? e.stderr : e.stderr?.toString("utf8") || e.message || "unknown error";
          const detail = raw.trim().split("\n")[0] || "unknown error";
          leftoversNote = `The leftover search failed (${detail}).`;
          warnings.push(`migration.leftovers: git grep -E failed (${detail})`);
        }
      }
      if (grepOk) {
        for (const row of out.split("\n").filter(Boolean)) {
          const [, path, line, ...rest] = row.split(":");
          const text = rest.join(":").trim();
          const tools = from.filter((t) => t.re.test(text)).map((t) => t.tool);
          if (!tools.length || secretIn(text)) continue;
          let l = leftovers.find((x) => x.path === path);
          if (!l) leftovers.push((l = { path, refs: [] }));
          if (l.refs.length < 12) l.refs.push({ line: Number(line), text: text.slice(0, 200), tools });
        }
      }
    }
    migration = {
      from: from.map((t) => t.tool),
      to: to.map((t) => t.tool),
      swaps,
      leftovers,
      ...(leftoversNote ? { leftoversNote } : {}),
    };
  }

  const units = [...new Set(files.map((f) => f.pkg).filter((p): p is string => Boolean(p)))].map((d) => ({
    id: d,
    area: files.find((f) => f.pkg === d)?.area ?? null,
  }));
  const totals: ChangeTotals = { files: files.length, changed: 0, novel: 0, named: 0, auto: 0, trivial: 0, generated: 0 };
  for (const f of files) {
    if (f.generated) {
      const pf = pr.files.find((x) => x.path === f.path);
      totals.generated += (pf?.additions ?? 0) + (pf?.deletions ?? 0);
    }
    for (const x of f.lines) {
      if (x[0] !== "+" && x[0] !== "-") continue;
      totals.changed++;
      if (x[2] === "n") totals.novel++;
      else if (x[2] === "t") totals.trivial++;
      else if (x[2]?.startsWith("~")) totals.auto++;
      else totals.named++;
    }
  }

  // ---------- what the page embeds ----------
  const fileOfNode = (n: Node | undefined): string | null => {
    let cur = n;
    while (cur && !(cur.level === 2 && cur.path)) cur = cur.parent ? byId.get(cur.parent) : undefined;
    return cur?.path ?? null;
  };
  const named = new Set<string>();
  for (const n of graph.nodes) {
    if ((n.level === 2 && n.path && n.pseudocode) || n.level === 3) {
      const p = fileOfNode(n);
      if (p) named.add(p);
    }
  }
  for (const h of graph.highlights ?? []) {
    for (const id of h.nodeIds ?? []) {
      const p = fileOfNode(byId.get(id));
      if (p) named.add(p);
    }
  }
  const tier = (f: AnalyzedFile): number => (named.has(f.path) ? 0 : DATA.test(f.path) ? 2 : 1);
  const order = files.filter((f) => f.lines.length).sort((a, b) => tier(a) - tier(b) || a.lines.length - b.lines.length);
  // A first look at every file, then the rest of each as far as the room goes.
  let room = MAX_TOTAL_LINES;
  const kept = new Map<AnalyzedFile, number>();
  for (const f of order) {
    const k = Math.min(f.lines.length, FIRST_LOOK, room);
    kept.set(f, k);
    room -= k;
  }
  for (const f of order) {
    const cur = kept.get(f) ?? 0;
    const k = Math.min(f.lines.length, MAX_FILE_LINES, cur + room);
    room -= k - cur;
    kept.set(f, k);
  }
  for (const f of order) {
    const keep = kept.get(f) ?? 0;
    if (keep === f.lines.length) continue;
    f.truncated = true;
    f.cut = keep === MAX_FILE_LINES ? "file" : "page"; // longer than a file may embed, or no room left on the page
    f.omitted = f.lines.slice(keep).filter((x) => x[0] === "+" || x[0] === "-").length;
    f.lines = f.lines.slice(0, keep);
  }
  const cut = files.filter((f) => f.truncated);
  if (cut.length) {
    const none = cut.filter((f) => !f.lines.length).length;
    warnings.push(
      `${cut.length} file diff(s) cut to fit the page, which embeds ${MAX_TOTAL_LINES.toLocaleString("en-US")} diff lines (${MAX_FILE_LINES.toLocaleString("en-US")} per file): ${none} without lines, ${cut.length - none} shortened (${cut.slice(0, 3).map((f) => f.path).join(", ")}${cut.length > 3 ? ", …" : ""}). The analysis still counts all their lines.`,
    );
  }
  return {
    data: { files, patterns: outPatterns, autos, pairs, stacks, units, migration, totals },
    warnings,
  };
}
