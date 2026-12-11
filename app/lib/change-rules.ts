// Rules the validator (app/validate.ts), the change analysis (app/lib/changes.ts) and the page share: what looks like a
// secret, how a graph's patterns and migration tools compile to regular expressions, what a diff line's tag says, and
// which package group (unit) a changed file belongs to. Pure, with no Node imports, so the page bundle uses it too.
import type { MigrationTool, Pattern } from "../pr-graph.ts";
import type { AnalyzedFile } from "./change-types.ts";

// ---------- secrets ----------

const SECRET_PATTERNS: [RegExp, string][] = [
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

/** What kind of secret the text seems to hold ("a GitHub token", …), or null. */
export function secretIn(text: string): string | null {
  for (const [re, what] of SECRET_PATTERNS) if (re.test(text)) return what;
  for (const m of text.matchAll(ASSIGNED)) {
    const v = m[1];
    const looksLikeName = /^[A-Z0-9_]+$/.test(v) || /process\.env|\$\{|import\.meta|^[\w.-]+\.[a-z]{2,4}$/.test(v);
    if (!looksLikeName && /[0-9]/.test(v) && /[A-Za-z]/.test(v)) return "a hard-coded secret value";
  }
  return null;
}

/** A diff line ("+", "-" or " " and its text) as the page may show it: one that looks like a credential keeps its sign
 *  and says it is hidden. Other lines (hunk headers, markers) come back as they are. */
export function redactDiffLine(line: string): { line: string; hidden: boolean } {
  if (!/^[-+ ]/.test(line) || !secretIn(line)) return { line, hidden: false };
  return { line: `${line[0]}••• line hidden: it looks like a credential`, hidden: true };
}

// ---------- regular expressions from the graph ----------

/** A JavaScript regular expression from graph data, or why it is not one. */
export function compileRegex(src: unknown): { re: RegExp; error: null } | { re: null; error: string } {
  if (typeof src !== "string") return { re: null, error: "not a string" };
  try {
    return { re: new RegExp(src), error: null };
  } catch (e) {
    return { re: null, error: (e as Error).message };
  }
}

export interface PatternRule {
  line: RegExp;
  /** Only files whose path matches (null: every file). */
  path: RegExp | null;
}
/** A field of a match rule that does not compile. */
export interface RuleProblem {
  field: "line" | "path";
  error: string;
}
/** One `match` rule of a pattern: the rule, or (with problems) null. */
export function compileRule(m: unknown): { rule: PatternRule | null; problems: RuleProblem[] } {
  const r = (m && typeof m === "object" ? m : {}) as { line?: unknown; path?: unknown };
  const problems: RuleProblem[] = [];
  const line = compileRegex(r.line);
  if (!line.re) problems.push({ field: "line", error: line.error });
  let path: RegExp | null = null;
  if (r.path !== undefined && r.path !== "") {
    const p = compileRegex(r.path);
    if (p.re) path = p.re;
    else problems.push({ field: "path", error: p.error });
  }
  return { rule: line.re && !problems.length ? { line: line.re, path } : null, problems };
}

export interface CompiledPattern extends Pattern {
  /** The pattern's place in graph.patterns (earlier patterns win a line). */
  order: number;
  fileSet: Set<string>;
  rules: PatternRule[];
}
/** The graph's patterns ready to match lines, with the rules that do not compile left out and listed. */
export function compilePatterns(patterns: readonly Pattern[]): { patterns: CompiledPattern[]; problems: (RuleProblem & { pattern: string; rule: number })[] } {
  const problems: (RuleProblem & { pattern: string; rule: number })[] = [];
  const out = patterns.map((p, i): CompiledPattern => {
    const rules: PatternRule[] = [];
    (Array.isArray(p.match) ? p.match : []).forEach((m, j) => {
      const c = compileRule(m);
      if (c.rule) rules.push(c.rule);
      for (const x of c.problems) problems.push({ ...x, pattern: p.id, rule: j });
    });
    return { ...p, order: i, fileSet: new Set(Array.isArray(p.files) ? p.files : []), rules };
  });
  return { patterns: out, problems };
}

export interface CompiledTool {
  tool: string;
  re: RegExp;
}
/** A migration's old or new tools ready to match lines, with the ones whose match does not compile listed. */
export function compileTools(list: readonly MigrationTool[] | undefined): { tools: CompiledTool[]; problems: { index: number; error: string }[] } {
  const tools: CompiledTool[] = [];
  const problems: { index: number; error: string }[] = [];
  (list ?? []).forEach((t, i) => {
    const c = compileRegex(t?.match);
    if (c.re) tools.push({ tool: t.tool, re: c.re });
    else problems.push({ index: i, error: c.error });
  });
  return { tools, problems };
}

// ---------- diff line tags ----------

/** The tag of a changed line (the third item of a DiffLineTuple) for punctuation, and for one-off code. */
export const TRIVIAL_TAG = "t";
export const NOVEL_TAG = "n";
/** The tag of the n-th auto-detected repeat ("~1", "~2", …). */
export const autoTag = (n: number): string => `~${n}`;
/** Tags no pattern id may take. */
export const RESERVED_TAGS: ReadonlySet<string> = new Set([TRIVIAL_TAG, NOVEL_TAG]);

/** What a changed line's tag says: punctuation, one-off code, an auto-detected repeat, a graph pattern; null for hunk
 *  headers and context. */
export type LineClass = "trivial" | "novel" | "auto" | "pattern";
export function lineClass(tag: string | null | undefined): LineClass | null {
  if (!tag) return null;
  if (tag === TRIVIAL_TAG) return "trivial";
  if (tag === NOVEL_TAG) return "novel";
  return tag[0] === "~" ? "auto" : "pattern";
}

// ---------- package groups ----------

/** The group of files with no workspace package and no top-level box. */
export const OTHER_UNIT = "(other)";
/** The package group (unit) a changed file belongs to: its workspace package, else its top-level box, else "(other)". */
export function unitOf(f: Pick<AnalyzedFile, "pkg" | "area">): string {
  return f.pkg ?? f.area ?? OTHER_UNIT;
}
