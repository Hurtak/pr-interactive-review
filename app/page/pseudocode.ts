/* The Pseudocode view's blocks, without the DOM: what the page shows at each detail level, from the whole PR down to
 * each file. One block for the whole PR (-2), then one per concept (-1), service (0), module (1) and file (2). Below
 * them, at 3, the changed lines themselves, cut where each changed symbol begins and ends: no level of the view, but
 * where it finds the code to show with a block. Where the graph has no pseudocode for a box, the boxes inside it stand
 * in, down to a file's code. A file's code folds what a reviewer skips: the head of a whole added or deleted file
 * (license, comments, imports), import-only changes in a modified file, and unchanged stretches; each fold counts the
 * changed lines it hides.
 *
 *   const ps = createPseudocode(model, changes);
 *   ps.blocks(2, "all")      // PsBlock[] for Files, every concept
 *   ps.roots("backend")      // the changed services a concept's blocks come from, in reading order
 *
 * Code rows are numbered by app/lib/diff-hunks.ts, the same numbering the validator and app/check.ts use. Runs in the
 * page (bundled with app.ts) and in Node (tests/harness/selftest.ts). */
import type { AnalyzedFile, ChangeAnalysis } from "../lib/change-types.ts";
import { diffRows, excerptRows, type DiffRow, type DiffSign } from "../lib/diff-hunks.ts";
import type { ModelNode, PrModel } from "./core.ts";

/** A row of a block: a line of pseudocode, or of a file's diff (numbered: `n`, `hunk` and `h` as in DiffRow). */
export interface PsDiffRow {
  gap?: false;
  t: DiffSign;
  text: string;
  n?: number | null;
  hunk?: boolean;
  h?: string;
}

/** Lines left out: `hidden` counts the changed ones (a fold that opens the file's diff when there are any). */
export interface PsGapRow {
  gap: true;
  hidden: number;
}

export type PsAnyRow = PsDiffRow | PsGapRow;

export type PsLabel = { text: string; path?: undefined; line?: undefined } | { path: string; line: number | null; text?: undefined };

export interface PsBlock {
  node: string | null;
  concept?: string;
  isPr?: boolean;
  rows: PsAnyRow[];
  code: boolean;
  path: string | null;
  more?: number;
  label: PsLabel | null;
}

export interface Pseudocode {
  /** The blocks at level L (-2 the whole PR … 2 Files; 3 the code by symbol) under a concept lens ("all" for none). */
  blocks: (level: number, concept: string) => PsBlock[];
  /** Changed services matching a concept, in concept order (user-facing first), then graph order. */
  roots: (concept: string) => ModelNode[];
  /** A symbol's authored excerpt on its own, for the code shown with a block. */
  excerpt: (symbol: ModelNode) => PsBlock | undefined;
}

/** Code rows per block; the rest folds into "⋯ N more lines", which opens the file's diff. */
export const PS_CAP = 30;

/** A pseudocode diff from the graph ("+", "-" or " " before each line), or null. */
export const pseudoOf = (x: unknown): string | null => (typeof x === "string" && x.trim() ? x : null);

/** Import, re-export and require statements, by their first line. */
const PS_IMPORT = /^(import\b|export\s+(type\s+)?(\*|\{)|(const|let|var)\s+[\w{},\s]+=\s*require\()/;
/** Brackets a line leaves open: ( and { minus ) and }. A statement continues while some are open. */
const psOpens = (t: string): number => (t.match(/[({]/g) || []).length - (t.match(/[)}]/g) || []).length;

/** Changed rows of rows[from, to) with one row of context around each run; skipped stretches become gaps. Changed
 *  rows flagged in `ignore` count as context; a gap counts the changed rows it folds (`hidden`), and one closes the
 *  block when such rows come after the last row shown. */
export function condense(rows: PsDiffRow[], from = 0, to = rows.length, ignore: boolean[] | null = null): PsAnyRow[] {
  const changed = (i: number): boolean => rows[i].t !== " " && !(ignore && ignore[i]);
  const keep = new Set<number>();
  for (let i = from; i < to; i++) if (changed(i)) for (let j = Math.max(from, i - 1); j <= Math.min(to - 1, i + 1); j++) keep.add(j);
  const out: PsAnyRow[] = [];
  let skipped = false;
  let hidden = 0;
  const gap = (): void => {
    const last = out[out.length - 1];
    if (last && last.gap) last.hidden += hidden;
    else out.push({ gap: true, hidden });
    hidden = 0;
  };
  for (let i = from; i < to; i++) {
    if (!keep.has(i)) {
      if (out.length || rows[i].t !== " ") skipped = true;
      if (rows[i].t !== " ") hidden++;
      continue;
    }
    if (skipped || (out.length && rows[i].hunk)) gap();
    skipped = false;
    out.push(rows[i]);
  }
  if (hidden) gap();
  return out;
}

/** Which rows are import or re-export statements, a statement spread over several lines included. */
export function importFlags(rows: PsDiffRow[]): boolean[] {
  const flags = rows.map(() => false);
  let open = 0;
  rows.forEach((r, i) => {
    if (r.hunk) open = 0;
    const t = r.text.trim();
    if (open > 0 || PS_IMPORT.test(t)) {
      flags[i] = true;
      open = Math.max(0, open + psOpens(t));
    }
  });
  return flags;
}

/** Rows of a file's head before its first code: blank lines, comments, imports and re-exports, "use strict". */
export function preamble(rows: PsDiffRow[], path: string | null | undefined): number {
  const hashComments = !/\.(css|scss|sass|less|md|mdx|markdown|rst|txt|html?)$/i.test(path || ""); // "#" starts a selector or a title there
  let i = 0;
  let inComment = false;
  let open = 0;
  for (; i < rows.length; i++) {
    const t = rows[i].text.trim();
    if (inComment) {
      if (t.includes("*/")) inComment = false;
      continue;
    }
    if (open > 0) {
      open = Math.max(0, open + psOpens(t)); // an import spread over several lines
      continue;
    }
    if (t === "" || t.startsWith("//") || (hashComments && t.startsWith("#")) || /^['"]use strict['"];?$/.test(t)) continue;
    if (t.startsWith("/*")) {
      inComment = !t.includes("*/");
      continue;
    }
    if (PS_IMPORT.test(t)) {
      open = Math.max(0, psOpens(t));
      continue;
    }
    break;
  }
  return i < rows.length ? i : 0;
}

/** A symbol's verbatim excerpt ("+"/"-"/" " lines, "@@" between ranges) as unnumbered rows, for an excerpt the page
 *  cannot find in the file's diff (no change analysis, or a file too large to embed). */
export function excerptAsRows(code: string): PsAnyRow[] {
  const out: PsAnyRow[] = [];
  for (const l of code.replace(/\s+$/, "").split("\n")) {
    if (l.startsWith("@@")) {
      if (out.length && !out[out.length - 1].gap) out.push({ gap: true, hidden: 0 });
    } else if (!l.startsWith("\\")) out.push({ t: l[0] === "+" || l[0] === "-" ? l[0] : " ", text: l.slice(1), n: null });
  }
  return out;
}

/** Pseudocode text as rows: "+", "-" or " " before each line (a line without one is context). */
const pseudoRows = (text: string): PsDiffRow[] =>
  text
    .replace(/\s+$/, "")
    .split("\n")
    .map((l): PsDiffRow => (l[0] === "+" || l[0] === "-" ? { t: l[0], text: l.slice(1) } : { t: " ", text: l[0] === " " ? l.slice(1) : l }));

/** The line a block's label points at: its first numbered changed row, else its first numbered row. */
const firstLine = (rows: PsAnyRow[]): number | null => {
  const r = rows.find((x): x is PsDiffRow => !x.gap && x.t !== " " && Boolean(x.n)) || rows.find((x): x is PsDiffRow => !x.gap && Boolean(x.n));
  return r ? (r.n ?? null) : null;
};

/** Rows at the given indexes, in order, with a gap wherever the diff skips lines. */
function rowsAt(rows: PsDiffRow[], idx: Set<number>): PsAnyRow[] {
  const out: PsAnyRow[] = [];
  let prev = -2;
  for (const i of [...idx].sort((a, b) => a - b)) {
    if (out.length && (i !== prev + 1 || rows[i].hunk)) out.push({ gap: true, hidden: 0 });
    out.push(rows[i]);
    prev = i;
  }
  return out;
}

interface SymbolGroup {
  node: ModelNode;
  idx: Set<number>;
  min: number;
  max: number;
}

export function createPseudocode(model: PrModel, changes: ChangeAnalysis | null): Pseudocode {
  const files = new Map<string, AnalyzedFile>((changes ? changes.files : []).map((f) => [f.path, f]));
  const order = new Map<string, number>([...model.nodes.keys()].map((id, i) => [id, i]));
  const rowsCache = new Map<string, DiffRow[] | null>();
  const cache = new Map<string, PsBlock[]>();

  /** A file's embedded diff as numbered rows; null for a generated file or one the page holds no lines of. */
  function fileRows(path: string | null | undefined): DiffRow[] | null {
    if (!path) return null;
    if (rowsCache.has(path)) return rowsCache.get(path)!;
    const f = files.get(path);
    const rows = f && !f.generated && f.lines.length ? diffRows(f.lines, { removed: f.status === "removed" }) : null;
    rowsCache.set(path, rows);
    return rows;
  }

  /** The rows a file's code block shows: a whole file added or deleted starts at its first code (license header,
   *  comments and imports fold); a modified file leaves out import-only changes when it has others. What folds is
   *  counted in the gap that stands for it, which opens the file's whole diff. */
  function shownFileRows(n: ModelNode): PsAnyRow[] | null {
    const rows = fileRows(n.path);
    if (!rows || !rows.length) return null;
    const whole = n.status === "added" || n.status === "removed";
    const start = whole ? preamble(rows, n.path) : 0;
    let ignore: boolean[] | null = null;
    if (!whole) {
      const imp = importFlags(rows);
      if (rows.some((r, i) => r.t !== " " && !imp[i])) ignore = imp;
    }
    const shown = condense(rows, start, rows.length, ignore);
    if (!start || !shown.length) return shown;
    const pre = rows.slice(0, start).filter((r) => r.t !== " ").length;
    if (shown[0].gap) shown[0].hidden += pre;
    else shown.unshift({ gap: true, hidden: pre });
    return shown;
  }

  /** The rows of its file's diff a symbol covers: its excerpt's ranges, each found as consecutive rows of one hunk (the
   *  hunk its "@@" header names, when it has one), or without an excerpt the changed run that first names it (with a
   *  row of context each side). Null when the excerpt is not found in the diff. */
  function symbolRows(n: ModelNode, rows: DiffRow[]): Set<number> | null {
    if (n.code) return excerptRows(rows, n.code);
    const idx = new Set<number>();
    const name = n.label.replace(/[(<].*$/, "").trim();
    const i = name.length < 3 ? -1 : rows.findIndex((r) => r.t !== " " && r.text.includes(name));
    if (i < 0) return idx;
    let a = i;
    let b = i;
    while (a > 0 && !rows[a].hunk && rows[a - 1].t !== " " && i - a < 6) a--;
    while (b + 1 < rows.length && !rows[b + 1].hunk && rows[b + 1].t !== " " && b - a < 13) b++;
    for (let j = Math.max(0, a - 1); j <= Math.min(rows.length - 1, b + 1); j++) idx.add(j);
    return idx;
  }

  /** Symbols of one file found in its diff, as row ranges: ranges that overlap or nearly touch merge into one (the
   *  first symbol's), so no line shows twice. An excerpt not found in the diff becomes an unnumbered block of its own.
   *  A generated file shows no code. */
  function symbolGroups(syms: ModelNode[], path: string | null): { rows: DiffRow[] | null; merged: SymbolGroup[]; loose: PsBlock[] } {
    const f = path ? files.get(path) : null;
    if (f && f.generated) return { rows: null, merged: [], loose: [] };
    const rows = path ? fileRows(path) : null;
    const groups: SymbolGroup[] = [];
    const loose: PsBlock[] = [];
    for (const s of syms) {
      const idx = rows ? symbolRows(s, rows) : null;
      if (idx && idx.size) groups.push({ node: s, idx, min: Math.min(...idx), max: Math.max(...idx) });
      else if (!idx && s.code) loose.push(codeBlock(s, path, excerptAsRows(s.code)));
    }
    groups.sort((a, b) => a.min - b.min);
    const merged: SymbolGroup[] = [];
    for (const g of groups) {
      const last = merged[merged.length - 1];
      if (last && g.min <= last.max + 3) {
        g.idx.forEach((i) => last.idx.add(i));
        last.max = Math.max(last.max, g.max);
      } else merged.push(g);
    }
    return { rows, merged, loose };
  }
  function symbolBlocks(syms: ModelNode[], path: string | null): PsBlock[] {
    const { rows, merged, loose } = symbolGroups(syms, path);
    return [...(rows ? merged.map((g) => codeBlock(g.node, path, rowsAt(rows, g.idx))) : []), ...loose];
  }

  /** A file's code at 3: every row its code block shows plus its symbols' ranges, cut where a symbol begins and ends,
   *  so each changed symbol shows under its own label and the changed lines between symbols stay under the file's. */
  function fileCodeBySymbol(n: ModelNode, syms: ModelNode[]): PsBlock[] {
    const rows = fileRows(n.path);
    const shown = rows ? shownFileRows(n) : null;
    if (!syms.length || !shown || !rows || !n.path) return syms.length ? symbolBlocks(syms, n.path ?? null) : fileCode(n);
    const path = n.path;
    const { merged, loose } = symbolGroups(syms, path);
    const at = new Map<PsDiffRow, number>(rows.map((r, i) => [r, i]));
    const keep = new Set<number>(shown.filter((r): r is PsDiffRow => !r.gap).map((r) => at.get(r)!));
    for (const g of merged) g.idx.forEach((i) => keep.add(i));
    // A symbol owns its range and the context row on either side of it.
    const owner = (i: number): SymbolGroup | null =>
      merged.find((g) => i >= g.min && i <= g.max) || (rows[i].t === " " && merged.find((g) => (i === g.min - 1 || i === g.max + 1) && !rows[Math.max(i, g.min)].hunk)) || null;
    const changedIn = (a: number, b: number): number => {
      let k = 0;
      for (let j = a; j < b; j++) if (rows[j].t !== " ") k++;
      return k;
    };
    const segs: { g: SymbolGroup | null; rows: PsAnyRow[] }[] = [];
    const push = (g: SymbolGroup | null, row: PsAnyRow): void => {
      let seg = segs[segs.length - 1];
      if (!seg || seg.g !== g) segs.push((seg = { g, rows: [] }));
      seg.rows.push(row);
    };
    let prev = -1;
    for (const i of [...keep].sort((a, b) => a - b)) {
      const g = owner(i);
      const last = segs[segs.length - 1];
      const hidden = changedIn(prev + 1, i);
      // Folded lines inside a symbol's range are the symbol's; elsewhere (imports, a file's head) they are the file's.
      if (hidden) push(last && g && last.g === g ? g : null, { gap: true, hidden });
      else if (last && last.g === g && (i !== prev + 1 || rows[i].hunk)) last.rows.push({ gap: true, hidden: 0 });
      push(g, rows[i]);
      prev = i;
    }
    const tail = changedIn(prev + 1, rows.length);
    if (tail) push(null, { gap: true, hidden: tail });
    // A stretch of the file's that is only folded lines (its imports, say) joins the block after it, or before it.
    segs.forEach((seg, k) => {
      if (seg.g || seg.rows.some((r) => !r.gap)) return;
      const next = segs.slice(k + 1).find((x) => x.rows.length);
      const prevSeg = segs.slice(0, k).reverse().find((x) => x.rows.length);
      if (next) next.rows.unshift(...seg.rows);
      else if (prevSeg) prevSeg.rows.push(...seg.rows);
      else return;
      seg.rows = [];
    });
    // The file's own stretches between symbols show when they change something.
    const blocks = segs.filter((s) => s.g || s.rows.some((r) => (r.gap ? r.hidden : r.t !== " "))).map((s) => codeBlock(s.g ? s.g.node : n, path, s.rows));
    const f = files.get(path);
    if (f && f.omitted && blocks.length) blocks[blocks.length - 1].more = (blocks[blocks.length - 1].more || 0) + f.omitted;
    return [...blocks, ...loose];
  }

  const fileOf = (n: ModelNode): ModelNode | null => {
    if (n.level === 2 && n.path) return n;
    for (let i = n.ancestors.length - 1; i >= 0; i--) {
      const a = model.node(n.ancestors[i]);
      if (a && a.level === 2 && a.path) return a;
    }
    return null;
  };
  function pseudoBlock(n: ModelNode, text: string): PsBlock {
    const file = n.level === 2 && n.path ? n.path : null;
    const rows = file ? shownFileRows(n) : null; // the label points where the file's code block starts
    return { node: n.id, rows: pseudoRows(text), code: false, path: file, label: file ? { path: file, line: rows ? firstLine(rows) : null } : { text: n.label } };
  }
  /** At most PS_CAP rows of code; the changed rows past them, those its gaps fold and `extra` (changed lines the page
   *  could not embed) count in "⋯ N more lines". */
  function codeBlock(n: ModelNode, path: string | null, rows: PsAnyRow[], extra = 0): PsBlock {
    let shown = 0;
    let cut = rows.length;
    for (let i = 0; i < rows.length; i++)
      if (!rows[i].gap && ++shown > PS_CAP) {
        cut = i;
        break;
      }
    const kept = rows.slice(0, cut);
    while (kept.length) {
      const tail = kept[kept.length - 1];
      if (tail.gap && !tail.hidden) kept.pop();
      else break;
    }
    const more = rows.slice(cut).reduce((k, r) => k + (r.gap ? r.hidden || 0 : r.t !== " " ? 1 : 0), 0) + extra;
    return { node: n.id, rows: kept, code: true, path, more, label: path ? { path, line: firstLine(kept) } : { text: n.label } };
  }
  function fileCode(n: ModelNode): PsBlock[] {
    const f = n.path ? files.get(n.path) : undefined;
    if (!f || f.generated || !n.path) return [];
    const rows = shownFileRows(n);
    const extra = f.omitted || 0; // changed lines the page could not embed; the fold's drawer says so
    if (rows && rows.length) return [codeBlock(n, n.path, rows, extra)];
    return extra ? [{ node: n.id, rows: [], code: true, path: n.path, more: extra, label: { path: n.path, line: null } }] : [];
  }
  const kids = (n: ModelNode, concept: string): ModelNode[] => n.children.filter((c) => c.changedDeep && model.nodeMatches(c, concept));
  /** The blocks that show box n at detail L: its pseudocode, else what is inside it, down to the code. Pseudocode on an
   *  unchanged box is ignored (the validator warns about it). */
  function blocksFor(n: ModelNode, L: number, concept: string): PsBlock[] {
    const text = n.status === "unchanged" ? null : pseudoOf(n.pseudocode);
    if (n.level >= 3) {
      if (n.status === "unchanged") return [];
      const file = fileOf(n);
      const code = symbolBlocks([n], file?.path ?? null);
      return code.length ? code : text ? [pseudoBlock(n, text)] : [];
    }
    if (n.level === 2 && n.path) {
      if (L <= 2 && text) return [pseudoBlock(n, text)];
      const code = L >= 3 ? fileCodeBySymbol(n, kids(n, concept).filter((c) => c.level >= 3 && c.status !== "unchanged")) : fileCode(n);
      return code.length ? code : text ? [pseudoBlock(n, text)] : [];
    }
    const inner = kids(n, concept);
    if (text && (L <= n.level || !inner.length)) return [pseudoBlock(n, text)];
    const parts = inner.flatMap((c) => blocksFor(c, L, concept));
    return parts.length || !text ? parts : [pseudoBlock(n, text)];
  }
  function roots(concept: string): ModelNode[] {
    const ci = (n: ModelNode): number => {
      const i = model.concepts.findIndex((c) => c.id === n.primaryConcept);
      return i < 0 ? 1e9 : i;
    };
    return model.roots.filter((r) => r.changedDeep && model.nodeMatches(r, concept)).sort((a, b) => ci(a) - ci(b) || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  }
  function conceptBlock(cid: string): PsBlock | null {
    const c = model.conceptById.get(cid);
    const text = c && cid !== "all" ? pseudoOf(c.pseudocode) : null;
    if (!c || !text) return null;
    const cn = model.conceptNodes.find((x) => x.concept === cid);
    return { node: cn ? cn.id : null, concept: cid, rows: pseudoRows(text), code: false, path: null, label: { text: c.label } };
  }
  function blocks(L: number, concept: string): PsBlock[] {
    const key = `${L}|${concept}`;
    if (cache.has(key)) return cache.get(key)!;
    let out: PsBlock[] = [];
    if (L <= -2 && concept === "all") out = [{ node: null, isPr: true, rows: pseudoRows(model.pr.pseudocode || ""), code: false, path: null, label: null }];
    else if (L <= -1) {
      // A concept without pseudocode shows its services; a concept that is no service's main concept shows only its own.
      const one = concept !== "all" ? conceptBlock(concept) : null;
      if (one) out = [one];
      else if (concept !== "all") out = roots(concept).flatMap((r) => blocksFor(r, 0, concept));
      else {
        const done = new Set<string>();
        for (const c of model.concepts) {
          if (c.id === "all") continue;
          const b = conceptBlock(c.id);
          const cn = model.conceptNodes.find((x) => x.concept === c.id);
          if (b) out.push(b);
          else if (cn) out.push(...kids(cn, "all").flatMap((r) => blocksFor(r, 0, "all")));
          if (cn) done.add(cn.id);
        }
        for (const cn of model.conceptNodes) if (!done.has(cn.id)) out.push(...kids(cn, "all").flatMap((r) => blocksFor(r, 0, "all")));
      }
    } else out = roots(concept).flatMap((r) => blocksFor(r, L, concept));
    cache.set(key, out);
    return out;
  }

  function excerpt(symbol: ModelNode): PsBlock | undefined {
    const path = fileOf(symbol)?.path;
    if (!path || !symbol.code) return undefined;
    return symbolBlocks([symbol], path)[0];
  }
  return { blocks, roots, excerpt };
}
