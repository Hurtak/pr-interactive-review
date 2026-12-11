import { mkdirSync, writeFileSync } from "node:fs";

const out = process.argv[2];
const pr = (o: Record<string, unknown> = {}) => ({
  number: 1,
  title: "t",
  url: "https://github.com/example/widgets/pull/1",
  author: "a",
  mergedAt: null,
  baseRef: "main",
  additions: 0,
  deletions: 0,
  changedFiles: 0,
  summary: "s",
  ...o,
});
const N = (
  id: string,
  parent: string | null,
  level: number,
  kind: string,
  label: string,
  status = "modified",
  concepts: string[] = ["backend"],
  extra: Record<string, unknown> = {},
) => ({ id, parent, level, kind, label, status, concepts, summary: `summary of ${label}`, ...extra });
const C = (id: string, label = id) => ({ id, label, description: `desc ${id}` });
const save = (name: string, g: unknown) => writeFileSync(`${out}/${name}.json`, JSON.stringify(g, null, 1));

// 1. XSS payloads everywhere
const X = `"><img src=x onerror="window.__x=(window.__x||'')+'I'"><svg onload="window.__x=(window.__x||'')+'S'"></svg>'</script><script>window.__x='T'</script><!--<a href=javascript:window.__x=1>`;
save("xss", {
  pr: pr({ title: X, summary: X + " ".repeat(400), author: X, baseRef: X, url: "javascript:window.__x='URL'//", pseudocode: `-${X}\n+${X}\n ${X}\n${X}` }),
  concepts: [
    { ...C("backend", X), pseudocode: `+${X}` },
    { id: X, label: X, description: X, pseudocode: `-${X}` },
  ],
  nodes: [
    N(`svc:${X}`, null, 0, "service", X, "modified", ["backend", X], { path: X, pseudocode: `+${X}\n-${X}` }),
    N(`mod:${X}`, `svc:${X}`, 1, "module", X, "modified", [X], { pseudocode: ` ${X}\n+${X}` }),
    N(`file:${X}`, `mod:${X}`, 2, "file", X, "modified", ["backend"], { path: X, language: X, lines: { added: 1, removed: 1 } }),
    N(`sym:${X}`, `file:${X}`, 3, "function", X, "added", [X], { code: `+${X}\n-${X}\n@@ ${X}\n ${X}` }),
    N(`db:${X}`, null, 0, "database", X + "2", "unchanged", ["backend"]),
    N(`tbl:${X}`, `db:${X}`, 3, "table", X + "3", "unchanged", [X]),
  ].map((n) => ({ ...n, summary: X })),
  edges: [
    { from: `sym:${X}`, to: `tbl:${X}`, kind: "db-write", status: "added", label: X, concepts: [X] },
    { from: `file:${X}`, to: `db:${X}`, kind: "db-read", status: "modified", label: X + "b", concepts: ["backend"] },
  ],
  highlights: [
    { title: X, description: X, nodeIds: [`sym:${X}`, `tbl:${X}`] },
    { title: X + "2", description: X, nodeIds: [`svc:${X}`] },
    { title: X + "3", description: X, nodeIds: [`db:${X}`] },
  ],
});

// 2. big graphs
function big(nsvc: number, nmod: number, nfile: number, nsym: number, nedges: number, seed = 7) {
  let s = seed;
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const nodes: ReturnType<typeof N>[] = [];
  const syms: string[] = [];
  const cs = ["ui", "api", "backend", "database", "infra", "tests"];
  for (let a = 0; a < nsvc; a++) {
    nodes.push(N(`svc:${a}`, null, 0, "service", `Service ${a}`, "modified", [cs[a % 6]], { pseudocode: ` on request ${a}\n-  call old handler\n+  validate input\n+  call handler ${a}` }));
    for (let b = 0; b < nmod; b++) {
      nodes.push(N(`mod:${a}/${b}`, `svc:${a}`, 1, "module", `module ${a}.${b}`, "modified", [cs[(a + b) % 6]], b % 2 ? {} : { pseudocode: ` module ${a}.${b}\n+  cache results for 60 s` }));
      for (let c = 0; c < nfile; c++) {
        nodes.push(
          N(`file:${a}/${b}/${c}.ts`, `mod:${a}/${b}`, 2, "file", `file${c}.ts`, ["added", "modified", "removed"][c % 3], [cs[(a + c) % 6]], {
            path: `src/${a}/${b}/${c}.ts`,
            lines: { added: c + 1, removed: c },
            ...(c % 2 ? {} : { pseudocode: `-read file ${c}\n+read file ${c} lazily` }),
          }),
        );
        for (let d = 0; d < nsym; d++) {
          const id = `sym:${a}/${b}/${c}#f${d}`;
          nodes.push(
            N(id, `file:${a}/${b}/${c}.ts`, 3, "function", `handleThing${d}`, ["added", "modified", "removed", "unchanged"][d % 4], [cs[(b + d) % 6]], {
              code: `+export function handleThing${d}() {\n+  return ${d};\n+}`,
            }),
          );
          syms.push(id);
        }
      }
    }
  }
  const edges: Record<string, unknown>[] = [];
  const kinds = ["calls", "http", "db-read", "queue", "imports"];
  for (let i = 0; i < nedges; i++) {
    const f = syms[Math.floor(rnd() * syms.length)];
    const t = syms[Math.floor(rnd() * syms.length)];
    if (f !== t) edges.push({ from: f, to: t, kind: kinds[i % 5], status: ["added", "modified", "removed", "unchanged"][i % 4], label: `e${i}`, concepts: [cs[i % 6]] });
  }
  return {
    pr: pr({ changedFiles: nodes.filter((n) => n.level === 2).length, pseudocode: " for each request\n-  handle it\n+  validate it\n+  handle it in its service" }),
    concepts: cs.map((c, i) => (i % 2 ? C(c) : { ...C(c), pseudocode: `+${c}: new behaviour` })),
    nodes,
    edges,
    highlights: [0, 1, 2, 3].map((i) => ({ title: `step ${i}`, description: "d", nodeIds: [syms[i * 7], syms[i * 11 + 3]] })),
  };
}
save("big400", big(4, 5, 4, 4, 300)); // 4+20+80+320 = 424
save("big1000", big(6, 6, 6, 4, 700)); // 6+36+216+864 = 1122

// 2b. dense folded lanes: big400 plus 120 tests that all exercise two subjects, so a folded Lanes cell needs more
//     than two rows of markers (the case that used to overlap; it must fold into "+N": selftest lays it out in Node
//     and checks that no two boxes overlap)
{
  const g = big(4, 5, 4, 4, 300);
  const files = g.nodes.filter((n) => n.level === 2);
  const subjects = ["sym:0/0/0#f0", "sym:1/1/1#f0"];
  for (let i = 0; i < 120; i++) {
    const f = files[i % files.length];
    const id = `${f.id.replace("file:", "sym:")}#test${i}`;
    g.nodes.push(N(id, f.id, 3, "test", `it works ${i}`, ["added", "modified", "unchanged"][i % 3], ["tests"]));
    g.edges.push({ from: id, to: subjects[i % 2], kind: "tests", status: "added", concepts: ["tests"] });
  }
  save("dense400", g);
}

// 3. single node
save("single", {
  pr: pr(),
  concepts: [C("backend")],
  nodes: [N("svc:a", null, 0, "service", "Only one")],
  edges: [],
  highlights: [
    { title: "h1", description: "d", nodeIds: ["svc:a"] },
    { title: "h2", description: "d", nodeIds: ["svc:a"] },
  ],
});

// 4. no edges, several levels
save("noedges", {
  pr: pr(),
  concepts: [C("backend"), C("ui")],
  nodes: [
    N("svc:a", null, 0, "service", "API"),
    N("mod:a", "svc:a", 1, "module", "Mod"),
    N("file:a", "mod:a", 2, "file", "a.ts", "added", ["ui"], { path: "a.ts", lines: { added: 3, removed: 0 } }),
    N("sym:a", "file:a", 3, "function", "fn", "added", ["ui"]),
    N("svc:b", null, 0, "client", "Web"),
  ],
  edges: [],
  highlights: [
    { title: "h1", description: "d", nodeIds: ["sym:a"] },
    { title: "h2", description: "d", nodeIds: ["svc:b"] },
  ],
});

// 5. skipped and deep levels
save("skip", {
  pr: pr({ pseudocode: "-old flow\n+new flow" }),
  concepts: [C("backend"), C("database")],
  nodes: [
    N("db:x", null, 0, "database", "DB", "modified", ["database"]),
    N("tbl:x", "db:x", 3, "table", "users", "modified", ["database"]),
    N("tbl:y", "db:x", 3, "table", "orders", "added", ["database"]),
    N("svc:a", null, 0, "service", "API"),
    N("file:a", "svc:a", 2, "file", "a.ts", "modified", ["backend"], { path: "a.ts", lines: { added: 1, removed: 1 } }),
    N("sym:a", "file:a", 3, "query", "q", "modified", ["backend"]),
    N("svc:b", null, 0, "service", "Worker"),
    N("sym:b", "svc:b", 3, "function", "job", "added", ["backend"]),
  ],
  edges: [
    { from: "sym:a", to: "tbl:x", kind: "db-read", status: "modified", concepts: ["database"] },
    { from: "sym:b", to: "tbl:y", kind: "db-write", status: "added", concepts: ["database"] },
  ],
  highlights: [
    { title: "h1", description: "d", nodeIds: ["tbl:y"] },
    { title: "h2", description: "d", nodeIds: ["sym:b", "svc:a"] },
  ],
});

// 6. duplicate labels
const dn = [N("svc:a", null, 0, "service", "API"), N("svc:b", null, 0, "service", "API")];
for (const s of ["a", "b"]) {
  for (let i = 0; i < 4; i++) {
    dn.push(N(`file:${s}${i}`, `svc:${s}`, 2, "file", "index.ts", "modified", ["backend"], { path: `${s}/${i}/index.ts`, lines: { added: 1, removed: 0 } }));
    dn.push(N(`sym:${s}${i}`, `file:${s}${i}`, 3, "function", "handler", "modified", ["backend"]));
  }
}
save("dupes", {
  pr: pr(),
  concepts: [C("backend")],
  nodes: dn,
  edges: [
    { from: "sym:a0", to: "sym:b0", kind: "http", status: "added", label: "POST /x", concepts: ["backend"] },
    { from: "sym:a1", to: "sym:b1", kind: "http", status: "added", label: "POST /x", concepts: ["backend"] },
  ],
  highlights: [
    { title: "h1", description: "d", nodeIds: ["sym:a0"] },
    { title: "h2", description: "d", nodeIds: ["sym:b0"] },
  ],
});

// 7. concepts with no members + highlights on containers only
save("emptyconcept", {
  pr: pr(),
  concepts: [C("ui"), C("backend"), C("database"), C("ghost")],
  nodes: [
    N("svc:a", null, 0, "service", "API", "modified", []),
    N("mod:a", "svc:a", 1, "module", "Mod", "modified", []),
    N("file:a", "mod:a", 2, "file", "a.ts", "modified", ["backend"], { path: "a.ts", lines: { added: 1, removed: 0 } }),
    N("svc:w", null, 0, "client", "Web", "modified", []),
    N("file:w", "svc:w", 2, "file", "w.tsx", "modified", ["ui"], { path: "w.tsx", lines: { added: 1, removed: 0 } }),
  ],
  edges: [{ from: "file:w", to: "file:a", kind: "http", status: "modified", concepts: [] }],
  highlights: [
    { title: "Container svc", description: "d", nodeIds: ["svc:a"] },
    { title: "Container mod", description: "d", nodeIds: ["mod:a", "svc:w"] },
  ],
});

// 8. only level 0
save("flat", {
  pr: pr(),
  concepts: [C("backend")],
  nodes: ["a", "b", "c"].map((x) => N(`svc:${x}`, null, 0, "service", `S ${x}`)),
  edges: [{ from: "svc:a", to: "svc:b", kind: "http", status: "added", concepts: ["backend"] }],
  highlights: [
    { title: "h1", description: "d", nodeIds: ["svc:a"] },
    { title: "h2", description: "d", nodeIds: ["svc:b"] },
  ],
});

// 9. code: a graph with a diff (code.work/pr.json and pr.diff), so the page has a change analysis and Pseudocode shows
//    real code: imports without semicolons spread over lines (they fold), a "\ No newline" marker inside a hunk, an
//    excerpt whose text is in two hunks (its "@@" header picks the second), a path with spaces (git ends its --- and
//    +++ lines with a tab), an added Python file (its head folds), a Markdown file (its "#" title is text, not a
//    comment), a lockfile with a symbol excerpt (generated: no code) and a change outside the file's symbols.
{
  const diff = [
    "diff --git a/src/app.ts b/src/app.ts",
    "index 1111111..2222222 100644",
    "--- a/src/app.ts",
    "+++ b/src/app.ts",
    "@@ -1,5 +1,9 @@",
    '-import { a } from "./a"',
    '+import { a, b } from "./a"',
    "+import {",
    "+  c,",
    "+  d,",
    '+} from "./c"',
    " ",
    " export function handle() {",
    "-  return 1;",
    "+  return a + b + c + d;",
    " }",
    "@@ -20,4 +24,5 @@ function tail() {",
    " function tail() {",
    "   return 2;",
    " }",
    "-const LIMIT = 10",
    "\\ No newline at end of file",
    "+const LIMIT = 20",
    "+export { LIMIT }",
    "diff --git a/src/dup.ts b/src/dup.ts",
    "index 1111111..2222222 100644",
    "--- a/src/dup.ts",
    "+++ b/src/dup.ts",
    "@@ -1,3 +1,3 @@ function one() {",
    " function one() {",
    "-  return value;",
    "+  return value + 1;",
    " }",
    "@@ -40,3 +40,3 @@ function two() {",
    " function two() {",
    "-  return value;",
    "+  return value + 1;",
    " }",
    "diff --git a/src/tool.py b/src/tool.py",
    "new file mode 100644",
    "index 0000000..3333333",
    "--- /dev/null",
    "+++ b/src/tool.py",
    "@@ -0,0 +1,6 @@",
    "+#!/usr/bin/env python3",
    "+import os",
    "+",
    "+",
    "+def main():",
    "+    print(os.getcwd())",
    "diff --git a/docs/my notes.md b/docs/my notes.md",
    "new file mode 100644",
    "index 0000000..4444444",
    "--- /dev/null",
    "+++ b/docs/my notes.md\t",
    "@@ -0,0 +1,3 @@",
    "+# Notes",
    "+",
    "+Some text.",
    "diff --git a/package-lock.json b/package-lock.json",
    "index 1111111..2222222 100644",
    "--- a/package-lock.json",
    "+++ b/package-lock.json",
    "@@ -10,3 +10,3 @@",
    '   "dependencies": {',
    '-    "left-pad": "1.0.0"',
    '+    "left-pad": "1.1.0"',
    "   }",
    "",
  ].join("\n");
  const files = [
    { path: "src/app.ts", status: "modified", additions: 8, deletions: 3 },
    { path: "src/dup.ts", status: "modified", additions: 2, deletions: 2 },
    { path: "src/tool.py", status: "added", additions: 6, deletions: 0 },
    { path: "docs/my notes.md", status: "added", additions: 0, deletions: 0 }, // GitHub sometimes lists +0 −0
    { path: "package-lock.json", status: "modified", additions: 1, deletions: 1 },
  ];
  const sha = (c: string) => c.repeat(40);
  const meta = { number: 1, url: "https://github.com/example/widgets/pull/1", headSha: sha("a"), baseSha: sha("b"), additions: 20, deletions: 6, changedFiles: files.length };
  mkdirSync(`${out}/code.work`, { recursive: true });
  writeFileSync(`${out}/code.work/pr.diff`, diff);
  writeFileSync(`${out}/code.work/pr.json`, JSON.stringify({ repo: "example/widgets", ...meta, files, checkout: null, diffSource: "github" }));
  const F = (id: string, parent: string, path: string, status: string, added: number, removed: number, concepts = ["backend"]) =>
    N(id, parent, 2, "file", path.split("/").pop() ?? path, status, concepts, { path, lines: { added, removed } });
  save("code", {
    pr: pr({ ...meta, pseudocode: " on request\n-  return 1\n+  add the inputs" }),
    concepts: [{ ...C("backend"), pseudocode: "+handle adds its inputs" }, C("docs")],
    nodes: [
      N("svc:app", null, 0, "service", "App"),
      F("file:app", "svc:app", "src/app.ts", "modified", 8, 3),
      N("sym:app#handle", "file:app", 3, "function", "handle()", "modified", ["backend"], { code: " export function handle() {\n-  return 1;\n+  return a + b + c + d;\n }" }),
      N("sym:app#limit", "file:app", 3, "constant", "LIMIT", "modified", ["backend"], {
        code: "@@ -20,4 +24,5 @@ function tail() {\n-const LIMIT = 10\n\\ No newline at end of file\n+const LIMIT = 20",
      }),
      F("file:dup", "svc:app", "src/dup.ts", "modified", 2, 2),
      N("sym:dup#two", "file:dup", 3, "function", "two()", "modified", ["backend"], { code: "@@ -40,3 +40,3 @@ function two() {\n-  return value;\n+  return value + 1;" }),
      F("file:tool", "svc:app", "src/tool.py", "added", 6, 0),
      F("file:lock", "svc:app", "package-lock.json", "modified", 1, 1),
      N("sym:lock#leftpad", "file:lock", 3, "constant", "left-pad", "modified", ["backend"], { code: '-    "left-pad": "1.0.0"\n+    "left-pad": "1.1.0"' }),
      N("svc:docs", null, 0, "service", "Docs", "modified", ["docs"]),
      F("file:notes", "svc:docs", "docs/my notes.md", "added", 3, 0, ["docs"]),
    ],
    edges: [{ from: "sym:app#handle", to: "sym:dup#two", kind: "calls", status: "added", concepts: ["backend"] }],
    highlights: [
      { title: "h1", description: "d", nodeIds: ["sym:app#handle"] },
      { title: "h2", description: "d", nodeIds: ["file:notes"] },
    ],
  });
}
