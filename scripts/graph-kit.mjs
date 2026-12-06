// Helpers for the generator script that writes graph.json (SKILL.md step 4), and the skeleton builder.
//   import { loadPr, loadSkeleton, prMeta, excerpt, evidence } from "<skill>/scripts/graph-kit.mjs";
//   const { pr, diff } = loadPr(W);                     // W/pr.json and W/pr.diff from fetch.mjs
//   const sk = loadSkeleton(W);                         // W/skeleton.json from skeleton.mjs: pr, concepts, nodes, symbols
//   prMeta(pr, "Two to four sentences …")               // the graph's `pr` object, straight from GitHub
//   excerpt(diff, "src/x.ts", "export const handler")   // verbatim diff lines around the first line containing the anchor
//   evidence(pr, "src/x.ts", "fetch(`${base}/extract`") // { path, side: "head", line, text } for the first matching line
//   evidence(pr, "src/old.ts", "sendMessage(", { side: "base" })   // code the PR removed or changed
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readAt } from "./source.mjs";

export function loadPr(workDir) {
  return {
    pr: JSON.parse(readFileSync(join(workDir, "pr.json"), "utf8")),
    diff: readFileSync(join(workDir, "pr.diff"), "utf8"),
  };
}

export const loadSkeleton = (workDir) => JSON.parse(readFileSync(join(workDir, "skeleton.json"), "utf8"));

export function prMeta(pr, summary) {
  return {
    number: pr.number,
    title: pr.title,
    url: pr.url,
    author: pr.author,
    state: pr.state,
    isDraft: pr.isDraft,
    mergedAt: pr.mergedAt,
    baseRef: pr.baseRefName,
    headSha: pr.headSha,
    baseSha: pr.baseSha,
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changedFiles,
    summary,
  };
}

export function fileLines(pr, path) {
  const f = pr.files.find((x) => x.path === path);
  if (!f) throw new Error(`${path} is not among the PR's changed files`);
  return { added: f.additions, removed: f.deletions };
}

// ---------- diff parsing ----------

/** Git's C-style quoted path ("a/caf\303\251.ts") → string. */
function unquote(s) {
  if (!s.startsWith('"')) return s;
  const bytes = [];
  const esc = { n: 10, t: 9, r: 13, b: 8, f: 12, v: 11, a: 7, '"': 34, "\\": 92 };
  for (let i = 1; i < s.length - 1; i++) {
    const c = s[i];
    if (c !== "\\") {
      bytes.push(...Buffer.from(c, "utf8"));
      continue;
    }
    const n = s[++i];
    if (/[0-7]/.test(n)) {
      bytes.push(parseInt(s.slice(i, i + 3), 8));
      i += 2;
    } else bytes.push(esc[n] ?? n.charCodeAt(0));
  }
  return Buffer.from(bytes).toString("utf8");
}
/** Splits `"a/x" "b/y"` or `a/x b/y` (same path both sides when unquoted and ambiguous). */
function headerPaths(rest) {
  if (rest.startsWith('"')) {
    const end = rest.indexOf('" ', 1);
    return [unquote(rest.slice(0, end + 1)), unquote(rest.slice(end + 2))];
  }
  const L = (rest.length - 5) / 2; // "a/X b/X"
  if (Number.isInteger(L) && rest.slice(2, 2 + L) === rest.slice(5 + L)) return [rest.slice(0, 2 + L), rest.slice(3 + L)];
  const cut = rest.lastIndexOf(" b/");
  return [rest.slice(0, cut), rest.slice(cut + 1)];
}
const strip = (p) => (p === "/dev/null" ? null : p.replace(/^[ab]\//, ""));
// git ends a "---"/"+++" path that contains a space with a tab, so the path's end is unambiguous.
const filePath = (rest) => strip(unquote(rest.replace(/\t$/, "")));

/** Per changed file: { path, oldPath, binary, lines } where lines start at the first hunk header. Keyed by the
 *  new path, or by the old path for deleted files. Handles quoted paths, paths with spaces, renames, binaries and
 *  CRLF. Leaves out git's "\ No newline at end of file" markers: they are not lines of the file. */
export function parseDiff(diff) {
  const files = new Map();
  let cur = null;
  const close = () => {
    if (cur) files.set(cur.path ?? cur.oldPath, cur);
  };
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      close();
      const [a, b] = headerPaths(line.slice(11)).map((p) => strip(unquote(p)));
      cur = { path: b, oldPath: a, binary: false, lines: [], inHunks: false };
      continue;
    }
    if (!cur) continue;
    if (!cur.inHunks) {
      if (line.startsWith("rename from ")) cur.oldPath = unquote(line.slice(12));
      else if (line.startsWith("rename to ")) cur.path = unquote(line.slice(10));
      else if (line.startsWith("--- ")) cur.oldPath = filePath(line.slice(4)) ?? cur.oldPath;
      else if (line.startsWith("+++ ")) cur.path = filePath(line.slice(4));
      else if (line.startsWith("deleted file mode")) cur.path = null;
      else if (line.startsWith("Binary files ")) cur.binary = true;
      else if (line.startsWith("@@")) cur.inHunks = true;
    }
    if (cur.inHunks && !line.startsWith("\\")) cur.lines.push(line);
  }
  close();
  for (const f of files.values()) {
    while (f.lines.length && f.lines[f.lines.length - 1] === "") f.lines.pop();
    delete f.inHunks;
  }
  return files;
}
const parsed = new Map();
const parsedDiff = (diff) => {
  if (!parsed.has(diff)) parsed.set(diff, parseDiff(diff));
  return parsed.get(diff);
};

/** pr.files with line counts the diff confirms. On very large PRs GitHub's file list reports +0 −0 for some text
 *  files that do change; those take their counts from the diff and are marked `countedFromDiff`. */
export function countedFiles(pr, diff) {
  const files = parsedDiff(diff);
  return pr.files.map((f) => {
    if (f.additions || f.deletions || f.countedFromDiff) return f;
    const d = files.get(f.path) ?? (f.previousPath ? files.get(f.previousPath) : null);
    let additions = 0;
    let deletions = 0;
    for (const l of d?.lines ?? []) {
      if (l[0] === "+") additions++;
      else if (l[0] === "-") deletions++;
    }
    return additions || deletions ? { ...f, additions, deletions, countedFromDiff: true } : f;
  });
}

/** Verbatim excerpt (≤ max lines) around the first changed or context line of `path` containing `anchor`. */
export function excerpt(diff, path, anchor, { before = 2, after = 12, max = 20 } = {}) {
  const f = parsedDiff(diff).get(path);
  if (!f) throw new Error(`no diff for ${path}`);
  if (!f.lines.length) throw new Error(`${path} has no text hunks (${f.binary ? "binary" : "rename or mode change only"})`);
  const hit = (l) => (anchor instanceof RegExp ? anchor.test(l) : l.includes(anchor));
  const at = f.lines.findIndex((l) => !l.startsWith("@@") && hit(l));
  if (at === -1) throw new Error(`anchor ${anchor} not found in the diff of ${path}`);
  const start = Math.max(0, at - before);
  return f.lines.slice(start, Math.min(f.lines.length, at + after + 1, start + max)).join("\n");
}

// ---------- evidence ----------

/** { path, side, line, text } for the nth line containing `text` in `path` at the PR's head (or base) commit. */
export function evidence(pr, path, text, { side = "head", nth = 1 } = {}) {
  const src = readAt(pr, side, path);
  if (src === null) throw new Error(`${path} does not exist at the ${side} commit${side === "head" ? "; removed code needs { side: \"base\" }" : ""}`);
  let seen = 0;
  const lines = src.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) if (lines[i].includes(text) && ++seen === nth) return { path, side, line: i + 1, text };
  throw new Error(`"${text}" not found${nth > 1 ? ` ${nth} times` : ""} in ${path} at the ${side} commit`);
}

// ---------- skeleton ----------

const DECLS = [
  // JS/TS functions and variables count only at the top level; indented ones are locals of the enclosing symbol.
  // A ":" is enough after a const name, because git cuts long hunk headers before the "=".
  [/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, 1],
  [/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*[:=]/, 1],
  [/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, 1],
  [/^\s*(?:export\s+)?(?:declare\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/, 1],
  [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/, 1],
  [/^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?([A-Za-z_]\w*)/, 1],
  [/^\s*(resource|data|module|variable|output)\s+"([^"]+)"(?:\s+"([^"]+)")?/, (m) => [m[1], m[2], m[3]].filter(Boolean).join(".")],
  [/^\s*(?:describe|it|test)(?:\.\w+)?\(\s*(["'`])(.{1,60}?)\1/, (m) => m[2]],
  [/^\s+(?:(?:public|private|protected|static|async|readonly|override|get|set)\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^{]+)?\{\s*$/, 1],
];
const NOT_NAMES = new Set(["if", "for", "while", "switch", "catch", "return", "function", "else", "do", "try", "with"]);
function declName(text) {
  for (const [re, pick] of DECLS) {
    const m = text.match(re);
    if (!m) continue;
    const name = typeof pick === "function" ? pick(m) : m[pick];
    if (name && !NOT_NAMES.has(name)) return name;
  }
  return null;
}

/** Symbol candidates in one file's hunks: each changed line counts toward the nearest declaration above it. */
export function symbolCandidates(lines) {
  const counts = new Map();
  let current = null;
  for (const l of lines) {
    if (l.startsWith("@@")) {
      const ctx = l.replace(/^@@[^@]*@@\s?/, "");
      // git's hunk header is the nearest unindented line above, which inside a template literal or object is not a
      // declaration; then the hunk most likely continues the symbol the previous hunk was in.
      current = declName(ctx) ?? current;
      continue;
    }
    const sign = l[0];
    const name = declName(l.slice(1));
    if (name) current = name;
    if ((sign === "+" || sign === "-") && current) counts.set(current, (counts.get(current) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([name, changed]) => ({ name, changed }));
}

function areaOf(path) {
  let m;
  // Apps and services, and libraries and packages, each make an area of their own, as in most monorepos.
  if ((m = path.match(/^((?:src\/)?(?:apps|services))\/([^/]+)\//))) return { id: `svc:${m[2]}`, key: m[2], kind: "service", label: m[2], root: `${m[1]}/${m[2]}` };
  if ((m = path.match(/^((?:src\/)?(?:libs|packages))\/([^/]+)\//))) return { id: `lib:${m[2]}`, key: m[2], kind: "library", label: m[2], root: `${m[1]}/${m[2]}` };
  if ((m = path.match(/^src\/database\/(liquibase(?:-([^/]+))?)\//))) {
    const key = m[2] ?? "liquibase";
    return { id: `db:${key}`, key: `db-${key}`, kind: "database", label: `${key} database`, root: `src/database/${m[1]}` };
  }
  if ((m = path.match(/^src\/database\/([^/]+)\//))) return { id: `lib:${m[1]}`, key: m[1], kind: "library", label: m[1], root: `src/database/${m[1]}` };
  if ((m = path.match(/^infra\/([^/]+)\//))) return { id: `infra:${m[1]}`, key: `infra-${m[1]}`, kind: "infra", label: `infra/${m[1]}`, root: `infra/${m[1]}` };
  if (path.startsWith(".github/")) return { id: "infra:github", key: "github", kind: "infra", label: "GitHub Actions", root: ".github" };
  const top = path.includes("/") ? path.split("/")[0] : "(root)";
  return { id: `repo:${top}`, key: `repo-${top}`, kind: "infra", label: top === "(root)" ? "Repository root" : `${top}/`, root: top === "(root)" ? "" : top };
}
const relPath = (path, area) => {
  const rel = area.root ? path.slice(area.root.length + 1) : path;
  return rel.startsWith("src/") ? rel.slice(4) : rel;
};
const dirOf = (rel) => rel.split("/").slice(0, -1);
/** Proposed modules for one area: group by the first directory under the area's root (or its src/); split a group of
 *  4+ files that spans several subdirectories by its second directory; name each module after the deepest directory
 *  all its files share. */
function proposeModules(area, paths) {
  const groups = new Map();
  for (const p of paths) {
    const d = dirOf(relPath(p, area));
    const key = d.length ? d[0] : "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const final = [];
  for (const [key, ps] of groups) {
    const subdirs = new Set(ps.map((p) => dirOf(relPath(p, area))[1]).filter(Boolean));
    if (key && ps.length >= 4 && subdirs.size >= 2) {
      const sub = new Map();
      for (const p of ps) {
        const k2 = dirOf(relPath(p, area))[1] ?? "";
        if (!sub.has(k2)) sub.set(k2, []);
        sub.get(k2).push(p);
      }
      for (const [k2, ps2] of sub) final.push({ base: k2 ? [key, k2] : [key], paths: ps2 });
    } else final.push({ base: key ? [key] : [], paths: ps });
  }
  const out = new Map();
  for (const g of final) {
    let common = dirOf(relPath(g.paths[0], area));
    for (const p of g.paths.slice(1)) {
      const d = dirOf(relPath(p, area));
      let i = 0;
      while (i < common.length && i < d.length && common[i] === d[i]) i++;
      common = common.slice(0, i);
    }
    if (common.length < g.base.length) common = g.base;
    const dir = common.join("/");
    const mod = { id: `mod:${area.key}/${dir || "(top level)"}`, label: dir ? common[common.length - 1] : "(top level)" };
    for (const p of g.paths) out.set(p, mod);
  }
  return out;
}
const LANG = { ts: "ts", tsx: "tsx", js: "js", jsx: "jsx", mjs: "js", cjs: "js", py: "py", php: "php", twig: "twig", tf: "tf", yml: "yaml", yaml: "yaml", json: "json", sql: "sql", md: "md", mdx: "md", sh: "sh", css: "css", scss: "css", html: "html", toml: "toml", xml: "xml" };
function fileKind(path) {
  if (/(^|\/)(__tests__|tests?)\/|[._-](test|spec)\.[^/]+$/.test(path)) return "test-file";
  if (/\.(md|mdx|rst|txt)$/i.test(path)) return "doc";
  if (/(^|\/)(Dockerfile[^/]*|\.env[^/]*|[^/]+\.(json|ya?ml|toml|ini|cfg|lock)|pnpm-lock\.yaml)$/.test(path)) return "config";
  return "file";
}
const isInfraPath = (path) => /^(infra\/|\.github\/)|(^|\/)(Dockerfile[^/]*|serverless\.ya?ml|docker-compose[^/]*\.ya?ml)$|\.tf$/.test(path);
const STATUS = { added: "added", copied: "added", removed: "removed" };
const combine = (statuses) => (statuses.every((s) => s === "added") ? "added" : statuses.every((s) => s === "removed") ? "removed" : "modified");
const linesText = (l) => [l.added ? `+${l.added}` : "", l.removed ? `−${l.removed}` : ""].filter(Boolean).join(" ") || "no line changes";

export function buildSkeleton(pr, diff) {
  const files = parseDiff(diff);
  pr = { ...pr, files: countedFiles(pr, diff) };
  const areas = new Map();
  const modules = new Map();
  const fileNodes = [];
  const symbols = {};
  const used = new Set();
  const byArea = new Map();
  for (const f of pr.files) {
    const a = areaOf(f.path);
    if (!byArea.has(a.id)) byArea.set(a.id, { area: a, paths: [] });
    byArea.get(a.id).paths.push(f.path);
  }
  const modOf = new Map();
  for (const { area, paths } of byArea.values()) for (const [p, m] of proposeModules(area, paths)) modOf.set(p, m);
  for (const f of pr.files) {
    const area = areaOf(f.path);
    const mod = modOf.get(f.path);
    if (!areas.has(area.id)) areas.set(area.id, { ...area, statuses: [], count: 0 });
    if (!modules.has(mod.id)) modules.set(mod.id, { ...mod, parent: area.id, statuses: [], count: 0 });
    const status = STATUS[f.status] ?? "modified";
    const kind = fileKind(f.path);
    const lines = { added: f.additions, removed: f.deletions };
    const concepts = [];
    if (kind === "test-file") concepts.push("tests");
    if (kind === "doc") concepts.push("docs");
    if (isInfraPath(f.path)) concepts.push("infra");
    concepts.forEach((c) => used.add(c));
    const ext = (f.path.match(/\.([^./]+)$/) || [])[1]?.toLowerCase();
    const verb = { added: "Added", removed: "Removed", modified: f.previousPath ? `Renamed from ${f.previousPath} and modified` : "Modified" }[status];
    fileNodes.push({
      id: `file:${f.path}`,
      parent: mod.id,
      level: 2,
      kind,
      label: f.path.split("/").pop(),
      status,
      concepts,
      summary: `${verb} (${linesText(lines)}${f.countedFromDiff ? ", counted from the diff: GitHub lists +0 −0" : ""}).`,
      path: f.path,
      ...(f.previousPath ? { previousPath: f.previousPath } : {}),
      ...(LANG[ext] ? { language: LANG[ext] } : {}),
      lines,
    });
    for (const s of [areas.get(area.id), modules.get(mod.id)]) {
      s.statuses.push(status);
      s.count++;
    }
    const d = files.get(f.path);
    const cands = d ? symbolCandidates(d.lines) : [];
    if (cands.length) symbols[f.path] = cands.slice(0, 10);
  }
  const containerSummary = (c) => `${c.count} changed file${c.count === 1 ? "" : "s"}.`;
  const nodes = [
    ...[...areas.values()].map((a) => ({ id: a.id, parent: null, level: 0, kind: a.kind, label: a.label, status: combine(a.statuses), concepts: [], summary: containerSummary(a) })),
    ...[...modules.values()].map((m) => ({ id: m.id, parent: m.parent, level: 1, kind: "module", label: m.label, status: combine(m.statuses), concepts: [], summary: containerSummary(m) })),
    ...fileNodes,
  ];
  const CONCEPTS = { infra: "Terraform, CI/CD, deployment and environment config", tests: "Tests the PR adds or changes", docs: "Documentation the PR changes" };
  const concepts = ["infra", "tests", "docs"].filter((c) => used.has(c)).map((id) => ({ id, label: { infra: "Infra", tests: "Tests", docs: "Docs" }[id], description: CONCEPTS[id] }));
  return { pr: prMeta(pr, ""), concepts, nodes, symbols };
}
