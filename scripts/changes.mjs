// Change analysis embedded in the review page beside the graph (build.mjs runs it after validation):
//   - every changed line is tagged with the graph pattern that explains it (graph.patterns), an auto-detected repeat
//     (a line shape found in 3+ files, instance-specific words masked), punctuation, or one-off code
//   - removed build configs are paired with the configs that replaced them in the same directory
//   - files whose change is a repeat (at most 3 one-off lines) are grouped into stacks for the Map's "Stack repeats"
//   - with graph.migration: the old and new tools each package's changed lines mention, and the package manifests that
//     still mention an old tool at the head commit
// Lines that look like a credential are hidden, and very large diffs are cut, with a warning for each.
import { execFileSync } from "node:child_process";
import { posix } from "node:path";
import { parseDiff } from "./graph-kit.mjs";
import { secretIn } from "./validate.mjs";

const GENERATED = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|npm-shrinkwrap\.json|poetry\.lock|uv\.lock|Pipfile\.lock|Cargo\.lock|composer\.lock|Gemfile\.lock|go\.sum)$/;
/** Build and tool configs: a removed one is paired with what replaced it in the same directory. */
const CONFIGISH = /(^|\/)(esbuild|vite|vitest|webpack|rollup|rolldown|tsup|babel|jest|eslint|prettier|oxlint|serverless|tsconfig)[\w.-]*\.(c|m)?(js|ts|json|ya?ml)$/;
const MAX_FILE_LINES = 4000;
const MAX_TOTAL_LINES = 60000;
const NOVEL_STACK_LIMIT = 3; // a file with more one-off lines than this keeps its own box
const trivial = (l) => /^[-+]\s*[{}()[\];,]*\s*$/.test(l);
const combine = (statuses) => (new Set(statuses).size === 1 ? statuses[0] : "modified");

function compile(src, where, warnings) {
  try {
    return new RegExp(src);
  } catch (e) {
    warnings.push(`${where}: invalid regular expression (${e.message})`);
    return null;
  }
}

/**
 * @param graph the validated graph (patterns and migration are optional)
 * @param work { pr, diff } from validate.loadWork
 * @returns {{ data: object, warnings: string[] }}
 */
export function analyzeChanges(graph, work) {
  const warnings = [];
  const { pr } = work;
  const parsed = parseDiff(work.diff);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const fileNode = new Map(graph.nodes.filter((n) => n.level === 2 && n.path).map((n) => [n.path, n]));
  const areaOf = (n) => {
    while (n && n.level > 0) n = byId.get(n.parent);
    return n ? n.id : null;
  };

  // Workspace packages, when the checkout is at hand: the nearest directory with a package.json at either commit.
  let tree = null;
  const git = (...args) => execFileSync("git", ["-C", pr.checkout, ...args], { encoding: "utf8", maxBuffer: 256 << 20, stdio: ["ignore", "pipe", "ignore"] });
  if (pr.checkout) {
    try {
      tree = new Set([...git("ls-tree", "-r", "--name-only", pr.headSha).split("\n"), ...git("ls-tree", "-r", "--name-only", pr.baseSha).split("\n")]);
    } catch {
      tree = null;
    }
  }
  const pkgOf = (path) => {
    if (tree) for (let d = posix.dirname(path); d && d !== "."; d = posix.dirname(d)) if (tree.has(`${d}/package.json`)) return d;
    return null;
  };

  // ---------- patterns from the graph ----------
  const patterns = (graph.patterns ?? []).map((p, i) => ({
    ...p,
    order: i,
    fileSet: new Set(p.files ?? []),
    rules: (p.match ?? [])
      .map((m, j) => ({ line: compile(m.line, `pattern ${p.id} match #${j + 1} line`, warnings), path: m.path ? compile(m.path, `pattern ${p.id} match #${j + 1} path`, warnings) : null }))
      .filter((r) => r.line),
  }));
  const patternIds = new Set(patterns.map((p) => p.id));

  // ---------- files and their changed lines ----------
  let budget = MAX_TOTAL_LINES;
  let hidden = 0;
  const files = pr.files.map((gf) => {
    const d = parsed.get(gf.path) ?? (gf.previousPath && parsed.get(gf.previousPath)) ?? null;
    const node = fileNode.get(gf.path);
    const generated = GENERATED.test(gf.path);
    let raw = generated || !d ? [] : d.lines;
    let truncated = false;
    if (raw.length > MAX_FILE_LINES || raw.length > budget) {
      raw = [];
      truncated = true;
    }
    budget -= raw.length;
    return {
      path: gf.path,
      node: node?.id ?? null,
      area: node ? areaOf(node) : null,
      pkg: pkgOf(gf.path),
      status: node?.status ?? (gf.status === "added" ? "added" : gf.status === "removed" ? "removed" : "modified"),
      generated,
      truncated,
      raw: raw.map((l) => {
        if (!/^[-+ ]/.test(l) || !secretIn(l)) return l;
        hidden++;
        return `${l[0]}••• line hidden: it looks like a credential`;
      }),
    };
  });
  if (hidden) warnings.push(`${hidden} diff line(s) looked like a credential and are hidden on the page`);
  const cut = files.filter((f) => f.truncated);
  if (cut.length) warnings.push(`${cut.length} file diff(s) too large to embed (${cut.slice(0, 3).map((f) => f.path).join(", ")}${cut.length > 3 ? ", …" : ""}); the page lists them without lines`);

  // Auto-detected repeats: changed lines whose shape occurs in 3+ files, words found in fewer than 3 files masked.
  const tok = (s) => s.match(/[A-Za-z0-9_@./$:-]+|\s+|./g) ?? [];
  const changedOf = (f) => f.raw.filter((l) => /^[-+]/.test(l) && !trivial(l));
  const df = new Map();
  for (const f of files) for (const t of new Set(changedOf(f).flatMap((l) => tok(l.slice(1))))) df.set(t, (df.get(t) ?? 0) + 1);
  const shape = (l) => l[0] + tok(l.slice(1).trim()).map((t) => (/\w/.test(t) && df.get(t) < 3 ? "‹…›" : t.replace(/\s+/g, " "))).join("");
  const shapeFiles = new Map();
  for (const f of files)
    for (const l of changedOf(f)) {
      const k = shape(l);
      if (!shapeFiles.has(k)) shapeFiles.set(k, new Set());
      shapeFiles.get(k).add(f.path);
    }

  const autoIds = new Map();
  for (const f of files) {
    f.patterns = patterns.filter((p) => p.fileSet.has(f.path)).map((p) => p.id);
    f.lines = f.raw.map((l) => {
      if (l.startsWith("@@")) return ["@", l, null];
      const s = l[0];
      if (s !== "+" && s !== "-") return [" ", l.slice(1), null];
      if (trivial(l)) return [s, l.slice(1), "t"];
      const named = patterns.find((p) => p.rules.some((r) => (!r.path || r.path.test(f.path)) && r.line.test(l)));
      if (named) return [s, l.slice(1), named.id];
      const k = shape(l);
      if (shapeFiles.get(k).size >= 3) {
        if (!autoIds.has(k)) autoIds.set(k, `~${autoIds.size + 1}`);
        return [s, l.slice(1), autoIds.get(k)];
      }
      return [s, l.slice(1), "n"];
    });
    delete f.raw;
    const ch = f.lines.filter((x) => x[0] === "+" || x[0] === "-");
    f.changed = ch.length;
    f.novel = ch.filter((x) => x[2] === "n").length;
    f.trivial = ch.filter((x) => x[2] === "t").length;
    for (const x of ch) if (patternIds.has(x[2]) && !f.patterns.includes(x[2])) f.patterns.push(x[2]);
  }
  const autos = [...autoIds].map(([k, id]) => ({ id, shape: k, files: [...shapeFiles.get(k)], lines: files.reduce((n, f) => n + f.lines.filter((x) => x[2] === id).length, 0) }));

  const outPatterns = patterns
    .map((p) => {
      const members = files.filter((f) => f.patterns.includes(p.id));
      const byFile = p.fileSet.size > 0;
      let lines = 0;
      const shapes = new Map();
      for (const f of members)
        for (const x of f.lines) {
          // A file pattern covers its members' changed lines; a line pattern only the lines it explains.
          const counts = (x[0] === "+" || x[0] === "-") && (x[2] === p.id || (p.fileSet.has(f.path) && x[2] !== "t"));
          if (!counts) continue;
          lines++;
          const k = `${x[0]}${x[1].trim()}`;
          shapes.set(k, (shapes.get(k) ?? 0) + 1);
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
        sample: [...shapes].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => [k[0], k.slice(1), n]),
        variants: members.filter((f) => f.novel > 0).map((f) => f.path),
      };
    })
    .filter((p) => p.files.length);
  for (const p of patterns) if (!outPatterns.some((o) => o.id === p.id)) warnings.push(`pattern ${p.id} matches no changed file or line`);

  // ---------- before/after pairs ----------
  const pairs = [];
  for (const r of files.filter((f) => f.status === "removed" && CONFIGISH.test(f.path))) {
    const dir = posix.dirname(r.path);
    const after = files.filter((f) => f.status === "added" && CONFIGISH.test(f.path) && posix.dirname(f.path) === dir && f.changed > 2);
    if (after.length) pairs.push({ before: r.path, after: after.map((f) => f.path) });
  }

  // ---------- stacks: repeated files collapse into one box per file name or pattern ----------
  const baseCount = new Map();
  for (const f of files) baseCount.set(posix.basename(f.path), (baseCount.get(posix.basename(f.path)) ?? 0) + 1);
  const dominant = (f) => {
    const counts = new Map();
    for (const x of f.lines) if (patternIds.has(x[2])) counts.set(x[2], (counts.get(x[2]) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const stackKey = (f) => {
    if (!f.node || f.generated || f.truncated || f.novel > NOVEL_STACK_LIMIT || f.changed === 0) return null;
    const filePattern = f.patterns.find((id) => patterns.find((p) => p.id === id)?.fileSet.has(f.path));
    if (filePattern) return `pat:${filePattern}`;
    if (baseCount.get(posix.basename(f.path)) >= 3) return `base:${posix.basename(f.path)}`;
    const d = dominant(f);
    return d ? `pat:${d}` : null;
  };
  const groups = new Map();
  for (const f of files) {
    const k = stackKey(f);
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  }
  const stacks = [];
  for (const [k, fs] of groups) {
    if (fs.length < 2) continue;
    const [how, key] = [k.slice(0, k.indexOf(":")), k.slice(k.indexOf(":") + 1)];
    const pat = how === "pat" ? outPatterns.find((p) => p.id === key) : null;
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
  let migration = null;
  const mg = graph.migration;
  if (mg) {
    const from = (mg.from ?? []).map((t, i) => ({ tool: t.tool, re: compile(t.match, `migration.from #${i + 1}`, warnings) })).filter((t) => t.re);
    const to = (mg.to ?? []).map((t, i) => ({ tool: t.tool, re: compile(t.match, `migration.to #${i + 1}`, warnings) })).filter((t) => t.re);
    const swaps = [];
    const bump = (unit, side, tool, path) => {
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
    const leftovers = [];
    if (mg.leftovers && pr.checkout) {
      const re = compile(mg.leftovers.match, "migration.leftovers.match", warnings);
      if (re) {
        let out = "";
        try {
          out = git("grep", "-n", "-E", mg.leftovers.match, pr.headSha, "--", ...(mg.leftovers.paths?.length ? mg.leftovers.paths : ["."]));
        } catch {
          out = ""; // git grep exits 1 when nothing matches
        }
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
    migration = { from: from.map((t) => t.tool), to: to.map((t) => t.tool), swaps, leftovers };
  }

  const units = [...new Set(files.map((f) => f.pkg).filter(Boolean))].map((d) => ({ id: d, area: files.find((f) => f.pkg === d)?.area ?? null }));
  const totals = { files: files.length, changed: 0, novel: 0, named: 0, auto: 0, trivial: 0, generated: 0 };
  for (const f of files) {
    if (f.generated) totals.generated += (pr.files.find((x) => x.path === f.path)?.additions ?? 0) + (pr.files.find((x) => x.path === f.path)?.deletions ?? 0);
    for (const x of f.lines) {
      if (x[0] !== "+" && x[0] !== "-") continue;
      totals.changed++;
      if (x[2] === "n") totals.novel++;
      else if (x[2] === "t") totals.trivial++;
      else if (x[2]?.startsWith("~")) totals.auto++;
      else totals.named++;
    }
  }
  return {
    data: { files, patterns: outPatterns, autos, pairs, stacks, units, migration, totals },
    warnings,
  };
}
