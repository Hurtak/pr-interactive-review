/* Runtime reachability and scope: whether a PR's changes reach production code, for the whole PR, a concept, and each
 * service or module. One place decides what a changed file is (code, tests, config or docs; tooling dotfiles and build
 * configs are config whatever kind the graph gives them), who calls each top-level box (live runtime code, a new
 * library nothing live calls, tests, build and deploy wiring, docs) and which new libraries are unwired.
 *
 *   const scope = createScope({ nodes, roots, edges });       // createModel() builds one: model.scope
 *   scope.box(id)       // BoxScope: changed files by role, the area's callers by class, unwired
 *   scope.concept(cid)  // ConceptScope: whether the concept's changed files hold live code
 *   scope.pr()          // PrScope: runtime, unwired-library or non-runtime, with what changed instead
 *
 * The analysis returns facts (ids, roles, counts). The describe* functions below word them the same way for the CLI
 * (app/validate.ts) and the page; callers choose what to show. Pure: runs in the page and in Node. */
import type { Status } from "../pr-graph.ts";

export type FileRole = "code" | "tests" | "config" | "docs";

/** Tests by folder or by name (x.test.ts, x_spec.rb, __tests__/). */
const TEST_PATH = /(^|\/)(__tests__|tests?)\/|[._-](test|spec)\.[^/]+$/;
const DOC_PATH = /\.(md|mdx|rst|txt)$/i;
/** Data and settings files, and tooling: dotfiles (.prettierrc.mjs, .eslintrc.cjs, .npmrc), x.config.ts, tsconfig,
 *  package manifests, Dockerfiles and Makefiles. */
const CONFIG_PATH =
  /(^|\/)(\.[^/]+|[^/]+\.(json|ya?ml|toml|ini|cfg|lock)|[^/]+\.config\.[cm]?[jt]s|tsconfig(\.[^/]+)?\.json|Dockerfile[^/]*|Makefile|pnpm-lock\.yaml)$/i;

/** A changed file's role from its path alone, as the skeleton guesses it (app/graph-kit.ts). */
export function pathRole(path: string): FileRole {
  if (TEST_PATH.test(path)) return "tests";
  if (DOC_PATH.test(path)) return "docs";
  if (CONFIG_PATH.test(path)) return "config";
  return "code";
}

/** A file node's role: the kind the graph gives it (test-file, config, doc), else its path, so a tooling dotfile or
 *  build config marked "file" still counts as config. */
export function fileRole(kind: string, path: string | null | undefined): FileRole {
  if (kind === "test-file") return "tests";
  if (kind === "config") return "config";
  if (kind === "doc") return "docs";
  return path ? pathRole(path) : "code";
}

export type ChangedFileMix = Record<FileRole, number>;

/** What the analysis needs of a node; ModelNode (app/page/core.ts) has it all. */
export interface ScopeNode {
  id: string;
  level: number;
  kind: string;
  label: string;
  status: Status;
  path?: string;
  synthetic?: boolean;
  ancestors: string[];
  children: ScopeNode[];
  changedDeep: boolean;
  conceptsDeep: Set<string>;
}

export interface ScopeEdge {
  from: string;
  to: string;
  kind: string;
  status: Status;
}

/** Top-level areas that reach into a box from outside it, by id, split by what calls. */
export interface Callers {
  /** Live runtime code: an app, a service, an existing library, or a new library something live calls. */
  runtime: string[];
  /** Code in a new library that nothing live calls. */
  unwired: string[];
  tests: string[];
  build: string[];
  docs: string[];
}

export interface BoxScope {
  /** Changed files inside the box, by role. */
  files: ChangedFileMix;
  /** A service or module (levels 0–1) in an infra area: its changes deploy or build, they do not run. */
  infra: boolean;
  /** Services and modules (levels 0–1) only: the box changes no code but these roles (and, in an infra area that
   *  changes no files, none). Null when it changes code, or for other boxes. */
  only: ("tests" | "config" | "docs")[] | null;
  /** Services (level 0) only: who calls it from outside. Null for other boxes. */
  callers: Callers | null;
  /** A top-level library (its callers say who uses it). */
  library: boolean;
  /** A library the PR adds that no live runtime code calls, directly or through other libraries. */
  unwired: boolean;
}

export interface ConceptScope {
  /** Some changed file of the concept is live runtime code. */
  live: boolean;
  /** Some changed code file of the concept sits in an unwired new library. */
  unwired: boolean;
  /** Other roles among the concept's changed files: build is code in an infra area. */
  only: ("tests" | "config" | "build" | "docs")[];
}

export interface PrScope {
  /** runtime: some live runtime code changed. unwired-library: only new libraries nothing live calls (with their
   *  tests and wiring). non-runtime: tests, config, docs or infra only. */
  kind: "runtime" | "unwired-library" | "non-runtime";
  /** The unwired new libraries, by id. */
  unwiredLibraries: string[];
  /** unwired-library: what references them instead, by area id. */
  references: { tests: string[]; build: string[]; docs: string[] };
  /** non-runtime: what changed instead. */
  changed: ("tests" | "config" | "docs" | "infra/build")[];
  /** Whether the PR changes anything at all (files, or a file-less runtime box such as a database). */
  empty: boolean;
}

export interface RuntimeScope {
  box: (id: string) => BoxScope;
  concept: (cid: string) => ConceptScope;
  pr: () => PrScope;
  /** The top-level box a node sits in (itself at level 0), or null. */
  areaOf: (id: string) => string | null;
}

const emptyMix = (): ChangedFileMix => ({ code: 0, tests: 0, config: 0, docs: 0 });
const nonCode = (mix: ChangedFileMix): ("tests" | "config" | "docs")[] => (["tests", "config", "docs"] as const).filter((r) => mix[r] > 0);

export function createScope({ nodes, roots, edges }: { nodes: Map<string, ScopeNode>; roots: ScopeNode[]; edges: ScopeEdge[] }): RuntimeScope {
  const inside = (id: string, ancestorId: string): boolean => id === ancestorId || Boolean(nodes.get(id)?.ancestors.includes(ancestorId));
  const areaNode = (id: string): ScopeNode | null => {
    const n = nodes.get(id);
    if (!n) return null;
    if (n.level === 0 && !n.synthetic) return n;
    for (const a of n.ancestors) {
      const anc = nodes.get(a);
      if (anc && anc.level === 0 && !anc.synthetic) return anc;
    }
    return null;
  };
  const fileNode = (id: string): ScopeNode | null => {
    const n = nodes.get(id);
    if (!n) return null;
    if (n.level === 2 && !n.synthetic) return n;
    for (let i = n.ancestors.length - 1; i >= 0; i--) {
      const anc = nodes.get(n.ancestors[i]);
      if (anc && anc.level === 2 && !anc.synthetic) return anc;
    }
    return null;
  };
  const roleOf = (f: ScopeNode): FileRole => fileRole(f.kind, f.path);
  const changedFiles = (n: ScopeNode): ScopeNode[] => {
    const out: ScopeNode[] = [];
    const walk = (x: ScopeNode): void => {
      if (x.level === 2 && !x.synthetic && x.status !== "unchanged") out.push(x);
      if (x.level < 2) x.children.forEach(walk);
    };
    walk(n);
    return out;
  };

  // Who calls each top-level box from outside it: the calling area (or the node, outside any area), by class.
  const sets = new Map<string, Record<keyof Callers, Set<string>>>();
  for (const r of roots) {
    const c = { runtime: new Set<string>(), unwired: new Set<string>(), tests: new Set<string>(), build: new Set<string>(), docs: new Set<string>() };
    for (const e of edges) {
      if (e.status === "removed") continue;
      if (!inside(e.to, r.id) || inside(e.from, r.id)) continue;
      const src = nodes.get(e.from);
      const srcFile = fileNode(e.from);
      const srcRole = srcFile ? roleOf(srcFile) : null;
      const srcArea = areaNode(e.from);
      const key = srcArea ? srcArea.id : e.from;
      if (e.kind === "tests" || src?.kind === "test" || srcRole === "tests") c.tests.add(key);
      else if (src?.kind === "doc" || srcRole === "docs") c.docs.add(key);
      else if (e.kind === "configures" || e.kind === "deploys" || src?.kind === "config" || src?.kind === "infra" || srcRole === "config" || srcArea?.kind === "infra") c.build.add(key);
      else c.runtime.add(key);
    }
    sets.set(r.id, c);
  }

  // A new library is live only if live code calls it: an app, a service, an existing library, or a live new library.
  const live = new Set<string>();
  for (const r of roots) if (r.kind !== "infra" && !(r.kind === "library" && r.status === "added")) live.add(r.id);
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of roots) {
      if (live.has(r.id) || r.kind !== "library") continue;
      if ([...(sets.get(r.id)?.runtime ?? [])].some((id) => live.has(id))) {
        live.add(r.id);
        grew = true;
      }
    }
  }
  const isUnwired = (n: ScopeNode | null | undefined): boolean => Boolean(n && sets.has(n.id) && n.level === 0 && !n.synthetic && n.kind === "library" && n.status === "added" && !live.has(n.id));

  const boxes = new Map<string, BoxScope>();
  function box(id: string): BoxScope {
    const hit = boxes.get(id);
    if (hit) return hit;
    const n = nodes.get(id);
    const files = emptyMix();
    if (n && !n.synthetic) for (const f of changedFiles(n)) files[roleOf(f)]++;
    const real = Boolean(n && !n.synthetic);
    const infra = real && n!.level <= 1 && areaNode(n!.id)?.kind === "infra";
    const others = nonCode(files);
    const only = real && n!.level <= 1 && files.code === 0 && (others.length > 0 || infra) ? others : null;
    let callers: Callers | null = null;
    const s = n && n.level === 0 && !n.synthetic ? sets.get(n.id) : undefined;
    if (s) {
      callers = {
        runtime: [...s.runtime].filter((x) => live.has(x)),
        unwired: [...s.runtime].filter((x) => !live.has(x)),
        tests: [...s.tests],
        build: [...s.build],
        docs: [...s.docs],
      };
    }
    const res: BoxScope = { files, infra, only, callers, library: Boolean(callers && n!.kind === "library"), unwired: isUnwired(n) };
    boxes.set(id, res);
    return res;
  }

  function concept(cid: string): ConceptScope {
    const out: ConceptScope = { live: false, unwired: false, only: [] };
    const roles = new Set<ConceptScope["only"][number]>();
    for (const f of nodes.values()) {
      if (f.level !== 2 || f.synthetic || f.status === "unchanged" || !(cid === "all" || f.conceptsDeep.has(cid))) continue;
      const role = roleOf(f);
      const area = areaNode(f.id);
      if (role !== "code") roles.add(role);
      else if (area?.kind === "infra") roles.add("build");
      else if (isUnwired(area)) out.unwired = true;
      else out.live = true;
    }
    out.only = (["tests", "config", "build", "docs"] as const).filter((r) => roles.has(r));
    return out;
  }

  let prHit: PrScope | null = null;
  function pr(): PrScope {
    if (prHit) return prHit;
    const changed = roots.filter((r) => r.changedDeep);
    let files = 0;
    const unwired: ScopeNode[] = [];
    let runtime = 0;
    for (const r of changed) {
      const b = box(r.id);
      const count = b.files.code + b.files.tests + b.files.config + b.files.docs;
      files += count;
      if (b.unwired) unwired.push(r);
      else if (r.kind === "library") runtime += b.files.code > 0 ? 1 : 0;
      // Changed code, or a changed runtime box without files (a database, storage or a queue).
      else if (r.kind !== "infra" && (b.files.code > 0 || count === 0)) runtime++;
    }
    const none = { tests: [], build: [], docs: [] };
    const ids = unwired.map((r) => r.id);
    if (files === 0 && runtime === 0 && unwired.length === 0) prHit = { kind: "runtime", unwiredLibraries: [], references: none, changed: [], empty: true };
    else if (runtime > 0) prHit = { kind: "runtime", unwiredLibraries: ids, references: none, changed: [], empty: false };
    else if (unwired.length) {
      const union = (k: "tests" | "build" | "docs"): string[] => [...new Set(unwired.flatMap((r) => box(r.id).callers?.[k] ?? []))];
      prHit = { kind: "unwired-library", unwiredLibraries: ids, references: { tests: union("tests"), build: union("build"), docs: union("docs") }, changed: [], empty: false };
    } else {
      const what: PrScope["changed"] = [];
      for (const role of ["tests", "config", "docs"] as const) if (changed.some((r) => box(r.id).files[role] > 0)) what.push(role);
      const infraWork = changed.some((r) => {
        if (r.kind !== "infra") return false;
        const f = box(r.id).files;
        return f.code > 0 || f.tests + f.config + f.docs === 0;
      });
      if (infraWork) what.push("infra/build");
      prHit = { kind: "non-runtime", unwiredLibraries: [], references: none, changed: what, empty: false };
    }
    return prHit;
  }

  return { box, concept, pr, areaOf: (id) => areaNode(id)?.id ?? null };
}

// ---------- wording: the same sentences in the CLI and on the page ----------

const joinAnd = (xs: string[]): string => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
type LabelOf = (id: string) => string;

export const UNWIRED_TAG = "new library · no runtime callers";

/** "tests & config", for roles that changed instead of code. */
export const rolesText = (roles: string[]): string => roles.join(" & ");

/** A service's or module's scope tag ("tests & config only", "infra", "infra / build"), or null for plain code. */
export function scopeTag(b: BoxScope): string | null {
  if (b.infra) return b.files.code === 0 ? (b.only?.length ? `${rolesText(b.only)} only` : "infra") : "infra / build";
  return b.only?.length ? `${rolesText(b.only)} only` : null;
}

/** A library's callers as a short tag ("used by API", "used by 3 areas"), or null. */
export function usageTag(b: BoxScope, label: LabelOf): string | null {
  const rt = b.callers?.runtime ?? [];
  if (b.unwired) return "no runtime callers";
  if (!b.library || !rt.length) return null;
  return rt.length <= 2 ? `used by ${rt.map(label).join(", ")}` : `used by ${rt.length} areas`;
}

const refsText = (refs: { unwired?: string[]; tests: string[]; build: string[]; docs: string[] }, label: LabelOf): string[] => {
  const parts: string[] = [];
  const add = (what: string, ids: string[] | undefined): void => {
    if (ids?.length) parts.push(`${what} (${ids.map(label).join(", ")})`);
  };
  add("unwired library", refs.unwired);
  add("tests", refs.tests);
  add("build/config", refs.build);
  add("docs", refs.docs);
  return parts;
};

/** A library's callers in a sentence: who references an unwired one, or a live one's runtime callers; null otherwise. */
export function usageDetail(b: BoxScope, label: LabelOf): string | null {
  if (!b.callers) return null;
  if (b.unwired) {
    const parts = refsText(b.callers, label);
    return parts.length ? `Referenced only by ${joinAnd(parts)}.` : "Not referenced anywhere outside this library.";
  }
  return b.library && b.callers.runtime.length ? `Runtime callers: ${b.callers.runtime.map(label).join(", ")}.` : null;
}

/** A concept block's tag, or null when the concept changes live code. */
export function conceptTag(c: ConceptScope): { text: string; warn: boolean } | null {
  if (c.live) return null;
  if (c.unwired) return { text: UNWIRED_TAG, warn: true };
  return c.only.length ? { text: `${rolesText(c.only)} only`, warn: false } : null;
}

/** The PR's impact as a headline and a sentence, or nulls when live runtime code changed. */
export function describePr(p: PrScope, label: LabelOf): { headline: string | null; detail: string | null } {
  if (p.kind === "unwired-library") {
    const refs = refsText(p.references, label);
    const noun = p.unwiredLibraries.length === 1 ? "new library" : "new libraries";
    return {
      headline: "No existing runtime paths changed",
      detail: `Adds ${noun} ${joinAnd(p.unwiredLibraries.map(label))} with no runtime callers; ${refs.length ? `referenced only by ${joinAnd(refs)}` : "not referenced anywhere else in the repo"}.`,
    };
  }
  if (p.kind === "non-runtime") {
    return { headline: "No runtime code changed", detail: p.changed.length ? `Only ${joinAnd(p.changed)} changed in this PR.` : "No production source files changed in this PR." };
  }
  return { headline: null, detail: null };
}
