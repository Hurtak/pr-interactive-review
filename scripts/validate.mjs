// Checks a PR graph against references/graph-schema.md and, with --work, against GitHub and the code:
//   - pr fields equal GitHub's (pr.json), including the reviewed head commit and merge base
//   - every changed file appears once, at level 2, with GitHub's status and line counts; no other file claims a change
//   - every code excerpt line occurs in that file's diff (pr.diff)
//   - every evidence line occurs in the cited file at the cited commit
//   - no string looks like a credential
//   - optional patterns and migration (change analysis): well-formed, compiling regexes, files the PR changed
//   - pseudocode (the Pseudocode view): diff-shaped, on the PR, its concepts and every changed service and module
// Usage: node validate.mjs <graph.json> [--work <dir>]
//   Without --work only the schema is checked, and the output says so. build.mjs always passes --work.
// Exits 1 on errors. Warnings are printed; the skill expects zero unless each one is explained.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { countedFiles, parseDiff } from "./graph-kit.mjs";
import { lineHas, readAt } from "./source.mjs";

const STATUSES = new Set(["added", "modified", "removed", "unchanged"]);
const NODE_KINDS = new Set(
  "service library database queue storage external infra client module component-group file test-file doc config function class component hook type route table query resource constant test".split(" "),
);
const FILE_KINDS = new Set(["file", "test-file", "doc", "config"]);
const EDGE_KINDS = new Set("calls imports renders reads-state http queue db-read db-write deploys configures tests".split(" "));
const STANDARD_CONCEPTS = new Set("ui frontend api backend communication auth database observability infra tests docs".split(" "));
const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const SHA = /^[0-9a-f]{40}$/;
const GH_STATUS = { added: "added", copied: "added", removed: "removed" };

// Fields the page may receive; build.mjs drops everything else.
const FIELDS = {
  pr: "number title url author state isDraft mergedAt baseRef headSha baseSha additions deletions changedFiles summary pseudocode",
  concept: "id label description pseudocode",
  node: "id parent level kind label status concepts summary path previousPath language lines code pseudocode evidence",
  edge: "from to kind status label concepts evidence inferred",
  highlight: "title description nodeIds evidence inferred",
  pattern: "id label name verdict summary files match",
  migration: "from to leftovers",
  evidence: "path side line text",
};
const pick = (o, kind) => Object.fromEntries(FIELDS[kind].split(" ").filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const pickEv = (list) => (Array.isArray(list) ? list.map((e) => pick(e, "evidence")) : list);
export function projectGraph(g) {
  return {
    pr: pick(g.pr, "pr"),
    concepts: g.concepts.map((c) => pick(c, "concept")),
    nodes: g.nodes.map((n) => {
      const o = pick(n, "node");
      if (o.lines) o.lines = { added: o.lines.added, removed: o.lines.removed };
      if (o.evidence) o.evidence = pickEv(o.evidence);
      return o;
    }),
    edges: g.edges.map((e) => ({ ...pick(e, "edge"), evidence: pickEv(e.evidence) })),
    highlights: g.highlights.map((h) => ({ ...pick(h, "highlight"), evidence: pickEv(h.evidence) })),
    ...(Array.isArray(g.patterns) && g.patterns.length ? { patterns: g.patterns.map((p) => pick(p, "pattern")) } : {}),
    ...(g.migration && typeof g.migration === "object" ? { migration: pick(g.migration, "migration") } : {}),
  };
}

const SECRET_PATTERNS = [
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, "an AWS access key"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "a GitHub token"],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}/, "a GitHub token"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/, "a Slack token"],
  [/\bsk-(?:ant-|proj-|live_|test_)?[A-Za-z0-9_-]{24,}/, "an API secret key"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, "a Google API key"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "a JWT"],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/"'`]+:[^\s@/"'`$]{3,}@/i, "a URL with a password"],
];
const ASSIGNED = /\b(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|client[_-]?secret|access[_-]?key)\w*["']?\s*[:=]\s*["'`]([^"'`\s]{16,})["'`]/gi;
export function secretIn(text) {
  for (const [re, what] of SECRET_PATTERNS) if (re.test(text)) return what;
  for (const m of text.matchAll(ASSIGNED)) {
    const v = m[1];
    const looksLikeName = /^[A-Z0-9_]+$/.test(v) || /process\.env|\$\{|import\.meta|^[\w.-]+\.[a-z]{2,4}$/.test(v);
    if (!looksLikeName && /[0-9]/.test(v) && /[A-Za-z]/.test(v)) return "a hard-coded secret value";
  }
  return null;
}
function scanStrings(value, where, out) {
  if (typeof value === "string") {
    const what = secretIn(value);
    if (what) out.push(`${where} looks like it contains ${what}; leave secret values out (redact them as •••)`);
  } else if (Array.isArray(value)) value.forEach((v, i) => scanStrings(v, `${where}[${i}]`, out));
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) scanStrings(v, `${where}.${k}`, out);
}

const isCount = (x) => Number.isInteger(x) && x >= 0;

function checkEvidence(list, where, need, errors) {
  if (list === undefined) {
    if (need) errors.push(`${where}: evidence missing (at least one line of code that shows it)`);
    return;
  }
  if (!Array.isArray(list) || (need && list.length === 0)) {
    errors.push(`${where}: evidence must be a non-empty list`);
    return;
  }
  for (const [i, e] of list.entries()) {
    const at = `${where} evidence[${i}]`;
    if (!e || typeof e.path !== "string" || !e.path) errors.push(`${at}: path missing`);
    if (e && e.side !== "head" && e.side !== "base") errors.push(`${at}: side must be "head" or "base"`);
    if (e && (!Number.isInteger(e.line) || e.line < 1)) errors.push(`${at}: line must be a positive integer`);
    if (e && (typeof e.text !== "string" || e.text.trim().length < 3)) errors.push(`${at}: text must quote at least 3 characters of the line`);
  }
}

export function validateGraph(g, work = null) {
  const errors = [];
  const warnings = [];
  const need = (cond, msg) => cond || errors.push(msg);
  need(g && typeof g === "object", "not a JSON object");
  need(g?.pr && typeof g.pr === "object", "pr missing");
  need(Array.isArray(g?.concepts) && g.concepts.length > 0, "concepts empty");
  need(Array.isArray(g?.nodes) && g.nodes.length > 0, "nodes empty");
  need(Array.isArray(g?.edges), "edges missing");
  need(Array.isArray(g?.highlights), "highlights missing");
  if (errors.length) return { errors, warnings };

  // pr
  const p = g.pr;
  need(Number.isInteger(p.number) && p.number > 0, "pr.number must be a positive integer");
  for (const k of ["title", "author", "baseRef"]) need(typeof p[k] === "string" && p[k].length > 0, `pr.${k} missing`);
  need(typeof p.summary === "string" && p.summary.trim().length > 0, "pr.summary missing");
  need(typeof p.url === "string" && PR_URL.test(p.url), `pr.url must be a GitHub pull request URL, got ${JSON.stringify(p.url)}`);
  need(["OPEN", "MERGED", "CLOSED"].includes(p.state), `pr.state must be OPEN, MERGED or CLOSED`);
  need(typeof p.isDraft === "boolean", "pr.isDraft must be true or false");
  need(p.mergedAt === null || typeof p.mergedAt === "string", "pr.mergedAt must be a timestamp or null");
  need(SHA.test(p.headSha ?? ""), "pr.headSha must be a 40-character commit sha");
  need(SHA.test(p.baseSha ?? ""), "pr.baseSha must be a 40-character commit sha");
  for (const k of ["additions", "deletions", "changedFiles"]) need(isCount(p[k]), `pr.${k} must be a non-negative integer`);

  // concepts
  const conceptIds = new Set();
  for (const c of g.concepts) {
    if (conceptIds.has(c.id)) errors.push(`duplicate concept ${c.id}`);
    conceptIds.add(c.id);
    need(typeof c.id === "string" && /^[a-z][a-z0-9-]*$/.test(c.id), `concept id ${JSON.stringify(c.id)} must be kebab-case`);
    need(typeof c.label === "string" && c.label.length > 0, `concept ${c.id}: label missing`);
    need(typeof c.description === "string" && c.description.length > 0, `concept ${c.id}: description missing`);
  }
  if (conceptIds.has("all")) errors.push(`concept id "all" is reserved for the page`);
  const custom = [...conceptIds].filter((c) => !STANDARD_CONCEPTS.has(c));
  if (custom.length > 2) warnings.push(`${custom.length} custom concepts (${custom.join(", ")}); the contract allows two`);
  const conceptUse = new Map(g.concepts.map((c) => [c.id, 0]));

  // nodes
  const byId = new Map();
  for (const n of g.nodes) {
    if (byId.has(n.id)) errors.push(`duplicate node id ${n.id}`);
    byId.set(n.id, n);
  }
  const childCount = new Map();
  const fileByPath = new Map();
  for (const n of g.nodes) {
    const where = `node ${n.id}`;
    need(typeof n.id === "string" && n.id.length > 0, `node with missing id`);
    need([0, 1, 2, 3].includes(n.level), `${where}: bad level ${n.level}`);
    need(NODE_KINDS.has(n.kind), `${where}: bad kind ${n.kind}`);
    need(STATUSES.has(n.status), `${where}: bad status ${n.status}`);
    need(typeof n.label === "string" && n.label.length > 0, `${where}: label missing`);
    if (n.label?.length > 32) warnings.push(`${where}: label "${n.label}" is longer than 32 chars and will be cut off`);
    need(typeof n.summary === "string" && n.summary.trim().length > 0, `${where}: summary missing`);
    need(Array.isArray(n.concepts), `${where}: concepts missing`);
    for (const c of n.concepts ?? []) {
      if (!conceptIds.has(c)) errors.push(`${where}: unknown concept ${c}`);
      else conceptUse.set(c, conceptUse.get(c) + 1);
    }
    if (n.parent === null) need(n.level === 0, `${where}: root must be level 0`);
    else {
      const par = byId.get(n.parent);
      if (!par) errors.push(`${where}: unknown parent ${n.parent}`);
      else {
        need(par.level < n.level, `${where}: level ${n.level} not deeper than parent level ${par.level}`);
        childCount.set(par.id, (childCount.get(par.id) ?? 0) + 1);
      }
    }
    const isFile = FILE_KINDS.has(n.kind);
    if (isFile !== (n.level === 2)) errors.push(`${where}: file kinds belong at level 2 and only there (kind ${n.kind}, level ${n.level})`);
    if (n.lines !== undefined) need(n.lines && isCount(n.lines.added) && isCount(n.lines.removed), `${where}: lines.added and lines.removed must be non-negative integers`);
    if (isFile && n.status !== "unchanged" && !n.lines) errors.push(`${where}: changed file without lines`);
    if (isFile) {
      need(typeof n.path === "string" && n.path.length > 0, `${where}: file node without path`);
      if (n.path && fileByPath.has(n.path)) errors.push(`${where}: path ${n.path} already belongs to ${fileByPath.get(n.path).id}`);
      if (n.path) fileByPath.set(n.path, n);
    }
    if (n.code !== undefined) {
      need(typeof n.code === "string", `${where}: code must be a string`);
      if (typeof n.code === "string" && n.code.split("\n").length > 20) warnings.push(`${where}: code excerpt longer than 20 lines`);
    }
    if (n.evidence !== undefined) checkEvidence(n.evidence, where, false, errors);
  }
  for (const n of g.nodes) {
    const seen = new Set();
    let cur = n;
    while (cur && cur.parent) {
      if (seen.has(cur.id)) {
        errors.push(`parent cycle at ${n.id}`);
        break;
      }
      seen.add(cur.id);
      cur = byId.get(cur.parent);
    }
  }
  const isAncestor = (a, b) => {
    let cur = byId.get(b);
    for (let i = 0; cur && cur.parent && i < 64; i++) {
      if (cur.parent === a) return true;
      cur = byId.get(cur.parent);
    }
    return false;
  };

  // edges
  const edgeKeys = new Set();
  const degree = new Map();
  for (const [i, e] of g.edges.entries()) {
    const where = `edge #${i} ${e.from} -> ${e.to}`;
    need(byId.has(e.from), `${where}: unknown from`);
    need(byId.has(e.to), `${where}: unknown to`);
    need(e.from !== e.to, `${where}: self edge`);
    if (byId.has(e.from) && byId.has(e.to) && (isAncestor(e.from, e.to) || isAncestor(e.to, e.from)))
      errors.push(`${where}: connects a node to its own ancestor, which no view can draw`);
    need(EDGE_KINDS.has(e.kind), `${where}: bad kind ${e.kind}`);
    need(STATUSES.has(e.status), `${where}: bad status ${e.status}`);
    need(Array.isArray(e.concepts), `${where}: concepts missing`);
    for (const c of e.concepts ?? []) {
      if (!conceptIds.has(c)) errors.push(`${where}: unknown concept ${c}`);
      else conceptUse.set(c, conceptUse.get(c) + 1);
    }
    if (e.label !== undefined) need(typeof e.label === "string", `${where}: label must be a string`);
    if (e.inferred !== undefined) need(typeof e.inferred === "string" && e.inferred.trim().length > 0, `${where}: inferred must say what the claim depends on`);
    checkEvidence(e.evidence, where, true, errors);
    const key = `${e.from}|${e.to}|${e.kind}`;
    if (edgeKeys.has(key)) warnings.push(`${where}: duplicate edge`);
    edgeKeys.add(key);
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  }
  for (const [c, uses] of conceptUse) if (uses < 2) warnings.push(`concept ${c} used ${uses} time(s)`);
  for (const n of g.nodes.filter((x) => x.status === "unchanged" && !childCount.has(x.id)))
    if (!degree.has(n.id)) warnings.push(`context node ${n.id} has no edges`);
  for (const n of g.nodes.filter((x) => !childCount.has(x.id) && Array.isArray(x.concepts) && x.concepts.length === 0))
    warnings.push(`node ${n.id} has no concept; Lanes puts it in an "Other" lane away from its connections`);
  const unchangedShare = g.nodes.filter((n) => n.status === "unchanged").length / g.nodes.length;
  if (unchangedShare > 0.3) warnings.push(`unchanged nodes are ${(unchangedShare * 100).toFixed(0)}% of nodes; keep context to about a quarter`);

  // highlights
  need(g.highlights.length >= 1, "no highlights: the story needs at least one step");
  if (g.highlights.length > 7) warnings.push(`${g.highlights.length} highlights; the contract allows 7`);
  for (const [i, h] of g.highlights.entries()) {
    const where = `highlight #${i + 1}${h.title ? ` "${h.title}"` : ""}`;
    need(typeof h.title === "string" && h.title.length > 0, `${where}: title missing`);
    if (h.title?.length > 60) warnings.push(`${where}: title longer than 60 chars`);
    need(typeof h.description === "string" && h.description.trim().length > 0, `${where}: description missing`);
    need(Array.isArray(h.nodeIds) && h.nodeIds.length > 0, `${where}: nodeIds empty`);
    if (h.nodeIds?.length > 8) warnings.push(`${where}: ${h.nodeIds.length} nodeIds; the contract allows 8`);
    for (const id of h.nodeIds ?? []) if (!byId.has(id)) errors.push(`${where}: unknown node ${id}`);
    if (h.inferred !== undefined) need(typeof h.inferred === "string" && h.inferred.trim().length > 0, `${where}: inferred must say what the claim depends on`);
    checkEvidence(h.evidence, where, true, errors);
  }

  checkChangeAnalysis(g, work, errors, warnings);
  checkPseudocode(g, errors, warnings);
  scanStrings(g, "graph", errors);

  // against GitHub, the diff and the code
  const checked = { files: 0, excerpts: 0, evidence: 0 };
  if (work) {
    const gh = work.pr;
    const expect = {
      number: gh.number,
      title: gh.title,
      url: gh.url,
      author: gh.author,
      state: gh.state,
      isDraft: gh.isDraft,
      mergedAt: gh.mergedAt,
      baseRef: gh.baseRefName,
      headSha: gh.headSha,
      baseSha: gh.baseSha,
      additions: gh.additions,
      deletions: gh.deletions,
      changedFiles: gh.changedFiles,
    };
    for (const [k, v] of Object.entries(expect)) if (p[k] !== v) errors.push(`pr.${k} is ${JSON.stringify(p[k])}, GitHub says ${JSON.stringify(v)}`);

    const ghPaths = new Set();
    for (const f of countedFiles(gh, work.diff)) {
      ghPaths.add(f.path);
      const n = fileByPath.get(f.path);
      const want = GH_STATUS[f.status] ?? "modified";
      if (!n) {
        errors.push(`changed file missing from the graph: ${f.path} (${f.status}, +${f.additions} −${f.deletions})`);
        continue;
      }
      checked.files++;
      if (n.status !== want) errors.push(`node ${n.id}: status ${n.status}, GitHub says ${f.status} (→ ${want})`);
      if (n.lines && (n.lines.added !== f.additions || n.lines.removed !== f.deletions))
        errors.push(`node ${n.id}: lines +${n.lines.added} −${n.lines.removed}, ${f.countedFromDiff ? "the diff says (GitHub lists +0 −0)" : "GitHub says"} +${f.additions} −${f.deletions}`);
      if ((f.previousPath ?? undefined) !== (n.previousPath ?? undefined))
        errors.push(`node ${n.id}: previousPath ${JSON.stringify(n.previousPath)}, GitHub says ${JSON.stringify(f.previousPath)}`);
    }
    for (const [path, n] of fileByPath)
      if (n.status !== "unchanged" && !ghPaths.has(path)) errors.push(`node ${n.id}: marked ${n.status} but ${path} is not among the PR's changed files`);

    const diffFiles = parseDiff(work.diff);
    const fileOf = (n) => {
      for (let cur = n; cur; cur = cur.parent ? byId.get(cur.parent) : null) if (cur.path && FILE_KINDS.has(cur.kind)) return cur.path;
      return null;
    };
    for (const n of g.nodes) {
      if (typeof n.code !== "string") continue;
      const path = fileOf(n);
      const d = path && diffFiles.get(path);
      if (!d) {
        errors.push(`node ${n.id}: code excerpt but ${path ? `no diff for ${path}` : "no file ancestor to take it from"}`);
        continue;
      }
      const have = new Set(d.lines);
      const bad = n.code.split("\n").filter((l) => l !== "" && !l.startsWith("@@") && !l.startsWith("\\") && !have.has(l));
      const ranges = excerptRanges(n.code);
      const hits = ranges.map((r) => excerptMatches(d.lines, r).length);
      if (bad.length) errors.push(`node ${n.id}: ${bad.length} code line(s) not in the diff of ${path}, e.g. ${JSON.stringify(bad[0].slice(0, 80))}`);
      else if (hits.includes(0)) {
        const r = ranges[hits.indexOf(0)];
        errors.push(`node ${n.id}: code lines ${r.header ? `under ${JSON.stringify(r.header.slice(0, 40))} ` : ""}are not consecutive lines of one hunk in the diff of ${path}; copy each range from the diff (excerpt() in graph-kit)`);
      } else {
        const many = hits.find((h) => h > 1);
        if (many) warnings.push(`node ${n.id}: code matches ${many} places in the diff of ${path}; start it with its hunk's "@@" header so the page shows and numbers the right one`);
        checked.excerpts++;
      }
    }

    const all = [
      ...g.nodes.flatMap((n) => (n.evidence ?? []).map((e) => [e, `node ${n.id}`])),
      ...g.edges.flatMap((e, i) => (e.evidence ?? []).map((ev) => [ev, `edge #${i} ${e.from} -> ${e.to}`])),
      ...g.highlights.flatMap((h, i) => (h.evidence ?? []).map((ev) => [ev, `highlight #${i + 1}`])),
    ];
    for (const [ev, where] of all) {
      if (!ev?.path || !Number.isInteger(ev.line) || typeof ev.text !== "string") continue; // reported above
      const src = readAt(gh, ev.side, ev.path);
      if (src === null) errors.push(`${where}: evidence file ${ev.path} does not exist at the ${ev.side} commit`);
      else if (!lineHas(src, ev.line, ev.text)) errors.push(`${where}: "${ev.text.slice(0, 60)}" is not on or near line ${ev.line} of ${ev.path} at the ${ev.side} commit`);
      else checked.evidence++;
    }
  }

  const levels = [0, 1, 2, 3].map((l) => g.nodes.filter((n) => n.level === l).length);
  return { errors, warnings, checked: work ? checked : null, stats: { nodes: g.nodes.length, edges: g.edges.length, levels, concepts: [...conceptUse] } };
}

const VERDICTS = new Set(["mechanical", "check-once", "port"]);
const compiles = (src) => {
  try {
    new RegExp(src);
    return true;
  } catch {
    return false;
  }
};
/** Optional change analysis: patterns (repeated changes) and migration (tool swaps); see the schema's sections. */
function checkChangeAnalysis(g, work, errors, warnings) {
  const changed = work ? new Set(work.pr.files.map((f) => f.path)) : null;
  if (g.patterns !== undefined) {
    if (!Array.isArray(g.patterns)) errors.push("patterns must be an array");
    else {
      const ids = new Set();
      g.patterns.forEach((p, i) => {
        const where = `pattern #${i + 1}${p?.id ? ` ${p.id}` : ""}`;
        if (!p || typeof p !== "object") return errors.push(`${where}: not an object`);
        if (typeof p.id !== "string" || !/^[a-z][a-z0-9-]*$/.test(p.id)) errors.push(`${where}: id must be kebab-case`);
        else if (ids.has(p.id)) errors.push(`${where}: duplicate id`);
        ids.add(p.id);
        if (typeof p.name !== "string" || !p.name.trim()) errors.push(`${where}: name missing`);
        else if (p.name.length > 90) warnings.push(`${where}: name is longer than 90 chars`);
        if (p.label !== undefined && (typeof p.label !== "string" || !p.label.trim() || p.label.length > 32)) errors.push(`${where}: label must be 1–32 chars`);
        if (!VERDICTS.has(p.verdict)) errors.push(`${where}: verdict must be mechanical, check-once or port`);
        if (typeof p.summary !== "string" || !p.summary.trim()) errors.push(`${where}: summary missing`);
        const files = p.files ?? [];
        const match = p.match ?? [];
        if (!Array.isArray(files) || files.some((f) => typeof f !== "string")) errors.push(`${where}: files must be an array of paths`);
        else if (changed) for (const f of files) if (!changed.has(f)) errors.push(`${where}: ${f} is not a file the PR changes`);
        if (!Array.isArray(match)) errors.push(`${where}: match must be an array`);
        else
          match.forEach((m, j) => {
            if (!m || typeof m.line !== "string" || !compiles(m.line)) errors.push(`${where}: match #${j + 1}.line must be a valid regular expression`);
            if (m?.path !== undefined && (typeof m.path !== "string" || !compiles(m.path))) errors.push(`${where}: match #${j + 1}.path must be a valid regular expression`);
          });
        if (Array.isArray(files) && Array.isArray(match) && !files.length && !match.length) errors.push(`${where}: needs files or match`);
      });
    }
  }
  if (g.migration !== undefined) {
    const m = g.migration;
    if (!m || typeof m !== "object") return errors.push("migration must be an object");
    for (const side of ["from", "to"]) {
      if (!Array.isArray(m[side]) || !m[side].length) errors.push(`migration.${side} must list at least one tool`);
      else
        m[side].forEach((t, i) => {
          if (!t || typeof t.tool !== "string" || !t.tool.trim()) errors.push(`migration.${side} #${i + 1}: tool missing`);
          if (!t || typeof t.match !== "string" || !compiles(t.match)) errors.push(`migration.${side} #${i + 1}: match must be a valid regular expression`);
        });
    }
    if (m.leftovers !== undefined) {
      const l = m.leftovers;
      if (!l || typeof l.match !== "string" || !compiles(l.match)) errors.push("migration.leftovers.match must be a valid regular expression");
      if (l && l.paths !== undefined && (!Array.isArray(l.paths) || l.paths.some((p) => typeof p !== "string"))) errors.push("migration.leftovers.paths must be an array of pathspecs");
    }
  }
}

// Code excerpts: ranges of a file's diff, "@@" hunk headers between them.
/** An excerpt's ranges: the lines after each "@@" header (or before the first), with that header. */
function excerptRanges(code) {
  const out = [{ header: null, lines: [] }];
  for (const l of code.replace(/\s+$/, "").split("\n")) {
    if (l.startsWith("@@")) out.push({ header: l, lines: [] });
    else if (!l.startsWith("\\")) out[out.length - 1].lines.push(l);
  }
  return out.filter((r) => r.lines.length);
}
const hunkAt = (header) => /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(header ?? "")?.slice(1, 3).join(",") ?? null;
/** Where a range occurs in a file's diff lines as consecutive lines of one hunk (the hunk its header names, when it
 *  has one): the index of each occurrence. A blank excerpt line stands for a blank context line. */
function excerptMatches(lines, range) {
  const want = hunkAt(range.header);
  const hits = [];
  let hunk = null;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith("@@")) {
      hunk = hunkAt(lines[i]);
      continue;
    }
    if (want && hunk !== want) continue;
    let j = 0;
    while (j < range.lines.length && i + j < lines.length && !lines[i + j].startsWith("@@") && (lines[i + j] === range.lines[j] || (range.lines[j] === "" && lines[i + j] === " "))) j++;
    if (j === range.lines.length) hits.push(i);
  }
  return hits;
}

// Pseudocode: a diff of pseudocode per scope (the schema's Pseudocode section). The page shows it with nothing around it.
const PSEUDO_MAX = { pr: 24, concept: 16, node: 16 }; // lines
const PSEUDO_WIDTH = { pr: 80, concept: 64, node: 64 }; // characters: the PR's block is one wide column, the rest two abreast
function checkPseudoText(text, where, max, errors, warnings, width = PSEUDO_WIDTH.node) {
  if (typeof text !== "string" || !text.trim()) return errors.push(`${where}: pseudocode must be a non-empty string`);
  const lines = text.replace(/\s+$/, "").split("\n");
  const bad = lines.filter((l) => !/^[-+ ]/.test(l));
  if (bad.length) errors.push(`${where}: every pseudocode line starts with "+", "-" or " ", a blank line too (${bad.length} do not, e.g. ${JSON.stringify(bad[0].slice(0, 60))})`);
  const tabs = lines.filter((l) => l.includes("\t")).length;
  if (tabs) errors.push(`${where}: ${tabs} pseudocode line(s) contain a tab; indent with spaces`);
  if (!lines.some((l) => l[0] === "+" || l[0] === "-")) warnings.push(`${where}: pseudocode has no "+" or "-" line, so it shows no change`);
  if (lines.length > max) warnings.push(`${where}: pseudocode has ${lines.length} lines; keep it to ${max}`);
  const long = lines.filter((l) => l.length > width).length;
  if (long) warnings.push(`${where}: ${long} pseudocode line(s) longer than ${width} characters (the marker included) wrap on the page`);
}
function checkPseudocode(g, errors, warnings) {
  const has = (x) => x !== undefined;
  if (has(g.pr.pseudocode)) checkPseudoText(g.pr.pseudocode, "pr", PSEUDO_MAX.pr, errors, warnings, PSEUDO_WIDTH.pr);
  for (const c of g.concepts) if (has(c.pseudocode)) checkPseudoText(c.pseudocode, `concept ${c.id}`, PSEUDO_MAX.concept, errors, warnings);
  for (const n of g.nodes) {
    if (!has(n.pseudocode)) continue;
    checkPseudoText(n.pseudocode, `node ${n.id}`, PSEUDO_MAX.node, errors, warnings);
    if (n.status === "unchanged") warnings.push(`node ${n.id}: pseudocode on an unchanged box; the Pseudocode view ignores it and shows changed boxes only`);
    else if (n.level === 3) warnings.push(`node ${n.id}: pseudocode on a symbol; the Code level shows its code instead`);
  }
  const any = has(g.pr.pseudocode) || g.concepts.some((c) => has(c.pseudocode)) || g.nodes.some((n) => has(n.pseudocode));
  if (!has(g.pr.pseudocode)) {
    warnings.push(any ? "pr.pseudocode missing: the page shows the Pseudocode view only with it" : "no pseudocode: the page has no Pseudocode view (the schema's Pseudocode section)");
    return;
  }
  const list = (xs) => `${xs.slice(0, 4).join(", ")}${xs.length > 4 ? `, … (${xs.length - 4} more)` : ""}`;
  const concepts = g.concepts.filter((c) => !has(c.pseudocode)).map((c) => c.id);
  if (concepts.length) warnings.push(`pseudocode missing on ${concepts.length} concept(s): ${list(concepts)}; the Concepts level shows their services instead`);
  const boxes = g.nodes.filter((n) => n.level <= 1 && n.status !== "unchanged" && !has(n.pseudocode)).map((n) => n.id);
  if (boxes.length) warnings.push(`pseudocode missing on ${boxes.length} changed service or module box(es): ${list(boxes)}; the Pseudocode view shows what is inside them instead`);
}

export function printReport(file, { errors, warnings, stats, checked }) {
  console.log(`${file}: ${errors.length} error(s), ${warnings.length} warning(s)`);
  if (stats) console.log(`  nodes ${stats.nodes} (levels 0/1/2/3: ${stats.levels.join("/")}), edges ${stats.edges}, concepts ${stats.concepts.map(([c, n]) => `${c}:${n}`).join(" ")}`);
  if (checked) console.log(`  checked against GitHub and the code: ${checked.files} files, ${checked.excerpts} code excerpts, ${checked.evidence} evidence lines`);
  else console.log("  NOT checked against GitHub or the code (no --work)");
  for (const e of errors) console.log(`  ERROR ${e}`);
  for (const w of warnings) console.log(`  warn  ${w}`);
}

export function loadWork(dir) {
  return { pr: JSON.parse(readFileSync(join(dir, "pr.json"), "utf8")), diff: readFileSync(join(dir, "pr.diff"), "utf8") };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, strict: true, options: { work: { type: "string" } } });
  } catch (e) {
    console.error(`${e.message}\nusage: node validate.mjs <graph.json> [--work <dir>]`);
    process.exit(2);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) {
    console.error("usage: node validate.mjs <graph.json> [--work <dir>]");
    process.exit(2);
  }
  let g;
  try {
    g = JSON.parse(readFileSync(positionals[0], "utf8"));
  } catch (e) {
    console.log(`${positionals[0]}: cannot read: ${e.message}`);
    process.exit(1);
  }
  const report = validateGraph(g, values.work ? loadWork(values.work) : null);
  printReport(positionals[0], report);
  process.exit(report.errors.length ? 1 : 0);
}
