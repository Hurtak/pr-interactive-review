// A file's diff as numbered rows, and code excerpts found in them. One implementation for every step that reads hunks:
// graph authoring (excerpt() in app/graph-kit.ts), validation (app/validate.ts), the Pseudocode view
// (app/page/pseudocode.ts) and the browser check (app/check.ts), so they agree on what a "@@" header names, how a line
// is numbered and which hunk an excerpt comes from. Pure: no Node or DOM APIs, so the page bundles it too.
//
//   const rows = diffRows(splitDiffLines(parseDiff(diff).get(path).lines));   // from a raw unified diff
//   const rows = diffRows(analyzedFile.lines, { removed: f.status === "removed" }); // from the change analysis
//   for (const range of excerptRanges(node.code)) findRange(rows, range);    // where each range sits: row indexes

export type DiffSign = "+" | "-" | " ";

/** One line of a file's diff. `n` is its line number after the PR (null on a removed line, except in a deleted file,
 *  which keeps its old numbers); `hunk` marks a hunk's first row; `h` names its hunk by the lines it starts at. */
export interface DiffRow {
  t: DiffSign;
  text: string;
  n: number | null;
  hunk: boolean;
  h: string;
}

/** Where a hunk starts: "@@ -12,3 +14,5 @@ …" → { base: 12, head: 14, key: "12,14" }. */
export interface HunkStart {
  base: number;
  head: number;
  key: string;
}

/** A hunk header's start lines, or null for a line that is not one. */
export function hunkStart(header: string | null | undefined): HunkStart | null {
  const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(header ?? "");
  return m ? { base: Number(m[1]), head: Number(m[2]), key: `${m[1]},${m[2]}` } : null;
}

/** Raw unified-diff lines ("@@ …", "+x", "-x", " x") as [sign, text] pairs: "@" for a hunk header (the whole line as
 *  text), anything else that is not "+" or "-" counts as context. The change analysis stores lines the same way. */
export function splitDiffLines(lines: readonly string[]): ["@" | DiffSign, string][] {
  return lines.map((l) => (l.startsWith("@@") ? ["@", l] : l[0] === "+" || l[0] === "-" ? [l[0], l.slice(1)] : [" ", l.slice(1)]));
}

/** A file's diff lines as rows, numbered like the file after the PR (a deleted file, `removed`, keeps its old
 *  numbers). Hunk headers are not rows: the row after one is marked `hunk`. */
export function diffRows(lines: Iterable<readonly [string, string, ...unknown[]]>, { removed = false }: { removed?: boolean } = {}): DiffRow[] {
  const rows: DiffRow[] = [];
  let base = 0;
  let head = 0;
  let hunk = false;
  let h = "";
  for (const [s, t] of lines) {
    if (s === "@") {
      const at = hunkStart(t);
      if (at) ({ base, head, key: h } = at);
      hunk = true;
      continue;
    }
    if (s !== "+" && s !== "-" && s !== " ") continue;
    rows.push({ t: s, text: t, n: s !== "-" ? head : removed ? base : null, hunk, h });
    hunk = false;
    if (s !== "+") base++;
    if (s !== "-") head++;
  }
  return rows;
}

/** One range of a code excerpt: the lines after a "@@" header (or before the first), with that header. A blank
 *  excerpt line stands for a blank context line; git's "\ No newline" markers are not lines. */
export interface ExcerptRange {
  header: string | null;
  key: string | null;
  lines: [DiffSign | null, string][];
}

/** An excerpt's ranges, empty ones left out. A line that does not start with "+", "-" or " " has sign null and is
 *  found nowhere. */
export function excerptRanges(code: string): ExcerptRange[] {
  const out: ExcerptRange[] = [{ header: null, key: null, lines: [] }];
  for (const l of code.replace(/\s+$/, "").split("\n")) {
    if (l.startsWith("@@")) out.push({ header: l, key: hunkStart(l)?.key ?? null, lines: [] });
    else if (!l.startsWith("\\")) out[out.length - 1].lines.push(l === "" ? [" ", ""] : [l[0] === "+" || l[0] === "-" || l[0] === " " ? l[0] : null, l.slice(1)]);
  }
  return out.filter((r) => r.lines.length);
}

/** Where a range occurs as consecutive rows of one hunk (the hunk its header names, when it has one): the index of
 *  its first row, for each occurrence. */
export function findRange(rows: readonly DiffRow[], range: ExcerptRange): number[] {
  const hits: number[] = [];
  const len = range.lines.length;
  for (let i = 0; i + len <= rows.length; i++) {
    if (range.key && rows[i].h !== range.key) continue;
    let j = 0;
    while (j < len) {
      const r = rows[i + j];
      const [t, text] = range.lines[j];
      if ((j > 0 && r.hunk) || r.t !== t || r.text !== text) break;
      j++;
    }
    if (j === len) hits.push(i);
  }
  return hits;
}

/** How an excerpt sits in a file's diff: the lines found nowhere in it, and per range its occurrences. */
export interface ExcerptFit {
  /** Excerpt lines that are no line of the diff (blank lines and markers aside), verbatim. */
  missing: string[];
  ranges: { range: ExcerptRange; hits: number[] }[];
}

export function fitExcerpt(rows: readonly DiffRow[], code: string): ExcerptFit {
  const have = new Set(rows.map((r) => `${r.t}${r.text}`));
  const missing = code
    .replace(/\s+$/, "")
    .split("\n")
    .filter((l) => l !== "" && !l.startsWith("@@") && !l.startsWith("\\") && !have.has(l));
  return { missing, ranges: excerptRanges(code).map((range) => ({ range, hits: findRange(rows, range) })) };
}

/** The rows an excerpt covers, by index: each range's first occurrence. Null when a range is not in the diff. */
export function excerptRows(rows: readonly DiffRow[], code: string): Set<number> | null {
  const idx = new Set<number>();
  for (const range of excerptRanges(code)) {
    const at = findRange(rows, range)[0];
    if (at === undefined) return null;
    for (let j = 0; j < range.lines.length; j++) idx.add(at + j);
  }
  return idx;
}
