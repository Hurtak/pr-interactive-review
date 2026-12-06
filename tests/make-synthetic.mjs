import { writeFileSync } from "node:fs";
const out = process.argv[2];
const pr = (o = {}) => ({ number: 1, title: "t", url: "https://github.com/example/widgets/pull/1", author: "a", mergedAt: null, baseRef: "main", additions: 0, deletions: 0, changedFiles: 0, summary: "s", ...o });
const N = (id, parent, level, kind, label, status = "modified", concepts = ["backend"], extra = {}) => ({ id, parent, level, kind, label, status, concepts, summary: `summary of ${label}`, ...extra });
const C = (id, label = id) => ({ id, label, description: `desc ${id}` });
const save = (name, g) => writeFileSync(`${out}/${name}.json`, JSON.stringify(g, null, 1));

// 1. XSS payloads everywhere
const X = `"><img src=x onerror="window.__x=(window.__x||'')+'I'"><svg onload="window.__x=(window.__x||'')+'S'"></svg>'</script><script>window.__x='T'</script><!--<a href=javascript:window.__x=1>`;
save("xss", {
  pr: pr({ title: X, summary: X + " ".repeat(400), author: X, baseRef: X, url: "javascript:window.__x='URL'//", pseudocode: `-${X}\n+${X}\n ${X}\n${X}` }),
  concepts: [{ ...C("backend", X), pseudocode: `+${X}` }, { id: X, label: X, description: X, pseudocode: `-${X}` }],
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
function big(nsvc, nmod, nfile, nsym, nedges, seed = 7) {
  let s = seed; const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const nodes = [], syms = [];
  const cs = ["ui", "api", "backend", "database", "infra", "tests"];
  for (let a = 0; a < nsvc; a++) {
    nodes.push(N(`svc:${a}`, null, 0, "service", `Service ${a}`, "modified", [cs[a % 6]], { pseudocode: ` on request ${a}\n-  call old handler\n+  validate input\n+  call handler ${a}` }));
    for (let b = 0; b < nmod; b++) {
      nodes.push(N(`mod:${a}/${b}`, `svc:${a}`, 1, "module", `module ${a}.${b}`, "modified", [cs[(a + b) % 6]], b % 2 ? {} : { pseudocode: ` module ${a}.${b}\n+  cache results for 60 s` }));
      for (let c = 0; c < nfile; c++) {
        nodes.push(N(`file:${a}/${b}/${c}.ts`, `mod:${a}/${b}`, 2, "file", `file${c}.ts`, ["added", "modified", "removed"][c % 3], [cs[(a + c) % 6]], { path: `src/${a}/${b}/${c}.ts`, lines: { added: c + 1, removed: c }, ...(c % 2 ? {} : { pseudocode: `-read file ${c}\n+read file ${c} lazily` }) }));
        for (let d = 0; d < nsym; d++) {
          const id = `sym:${a}/${b}/${c}#f${d}`;
          nodes.push(N(id, `file:${a}/${b}/${c}.ts`, 3, "function", `handleThing${d}`, ["added", "modified", "removed", "unchanged"][d % 4], [cs[(b + d) % 6]], { code: `+export function handleThing${d}() {\n+  return ${d};\n+}` }));
          syms.push(id);
        }
      }
    }
  }
  const edges = [];
  const kinds = ["calls", "http", "db-read", "queue", "imports"];
  for (let i = 0; i < nedges; i++) {
    const f = syms[Math.floor(rnd() * syms.length)], t = syms[Math.floor(rnd() * syms.length)];
    if (f !== t) edges.push({ from: f, to: t, kind: kinds[i % 5], status: ["added", "modified", "removed", "unchanged"][i % 4], label: `e${i}`, concepts: [cs[i % 6]] });
  }
  return { pr: pr({ changedFiles: nodes.filter((n) => n.level === 2).length, pseudocode: " for each request\n-  handle it\n+  validate it\n+  handle it in its service" }), concepts: cs.map((c, i) => (i % 2 ? C(c) : { ...C(c), pseudocode: `+${c}: new behaviour` })), nodes, edges,
    highlights: [0, 1, 2, 3].map((i) => ({ title: `step ${i}`, description: "d", nodeIds: [syms[i * 7], syms[i * 11 + 3]] })) };
}
save("big400", big(4, 5, 4, 4, 300));     // 4+20+80+320 = 424
save("big1000", big(6, 6, 6, 4, 700));     // 6+36+216+864 = 1122

// 2b. dense folded lanes: big400 plus 120 tests that all exercise two subjects, so a folded Lanes cell needs more
//     than two rows of markers (the case that used to overlap; it must fold into "+N")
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
save("single", { pr: pr(), concepts: [C("backend")], nodes: [N("svc:a", null, 0, "service", "Only one")], edges: [],
  highlights: [{ title: "h1", description: "d", nodeIds: ["svc:a"] }, { title: "h2", description: "d", nodeIds: ["svc:a"] }] });

// 4. no edges, several levels
save("noedges", { pr: pr(), concepts: [C("backend"), C("ui")],
  nodes: [N("svc:a", null, 0, "service", "API"), N("mod:a", "svc:a", 1, "module", "Mod"), N("file:a", "mod:a", 2, "file", "a.ts", "added", ["ui"], { path: "a.ts", lines: { added: 3, removed: 0 } }), N("sym:a", "file:a", 3, "function", "fn", "added", ["ui"]), N("svc:b", null, 0, "client", "Web")],
  edges: [], highlights: [{ title: "h1", description: "d", nodeIds: ["sym:a"] }, { title: "h2", description: "d", nodeIds: ["svc:b"] }] });

// 5. skipped and deep levels
save("skip", { pr: pr({ pseudocode: "-old flow\n+new flow" }), concepts: [C("backend"), C("database")],
  nodes: [N("db:x", null, 0, "database", "DB", "modified", ["database"]), N("tbl:x", "db:x", 3, "table", "users", "modified", ["database"]), N("tbl:y", "db:x", 3, "table", "orders", "added", ["database"]),
    N("svc:a", null, 0, "service", "API"), N("file:a", "svc:a", 2, "file", "a.ts", "modified", ["backend"], { path: "a.ts", lines: { added: 1, removed: 1 } }), N("sym:a", "file:a", 3, "query", "q", "modified", ["backend"]),
    N("svc:b", null, 0, "service", "Worker"), N("sym:b", "svc:b", 3, "function", "job", "added", ["backend"])],
  edges: [{ from: "sym:a", to: "tbl:x", kind: "db-read", status: "modified", concepts: ["database"] }, { from: "sym:b", to: "tbl:y", kind: "db-write", status: "added", concepts: ["database"] }],
  highlights: [{ title: "h1", description: "d", nodeIds: ["tbl:y"] }, { title: "h2", description: "d", nodeIds: ["sym:b", "svc:a"] }] });

// 6. duplicate labels
const dn = [N("svc:a", null, 0, "service", "API"), N("svc:b", null, 0, "service", "API")];
for (const s of ["a", "b"]) for (let i = 0; i < 4; i++) { dn.push(N(`file:${s}${i}`, `svc:${s}`, 2, "file", "index.ts", "modified", ["backend"], { path: `${s}/${i}/index.ts`, lines: { added: 1, removed: 0 } })); dn.push(N(`sym:${s}${i}`, `file:${s}${i}`, 3, "function", "handler", "modified", ["backend"])); }
save("dupes", { pr: pr(), concepts: [C("backend")], nodes: dn, edges: [{ from: "sym:a0", to: "sym:b0", kind: "http", status: "added", label: "POST /x", concepts: ["backend"] }, { from: "sym:a1", to: "sym:b1", kind: "http", status: "added", label: "POST /x", concepts: ["backend"] }],
  highlights: [{ title: "h1", description: "d", nodeIds: ["sym:a0"] }, { title: "h2", description: "d", nodeIds: ["sym:b0"] }] });

// 7. concepts with no members + highlights on containers only
save("emptyconcept", { pr: pr(), concepts: [C("ui"), C("backend"), C("database"), C("ghost")],
  nodes: [N("svc:a", null, 0, "service", "API", "modified", []), N("mod:a", "svc:a", 1, "module", "Mod", "modified", []), N("file:a", "mod:a", 2, "file", "a.ts", "modified", ["backend"], { path: "a.ts", lines: { added: 1, removed: 0 } }), N("svc:w", null, 0, "client", "Web", "modified", []), N("file:w", "svc:w", 2, "file", "w.tsx", "modified", ["ui"], { path: "w.tsx", lines: { added: 1, removed: 0 } })],
  edges: [{ from: "file:w", to: "file:a", kind: "http", status: "modified", concepts: [] }],
  highlights: [{ title: "Container svc", description: "d", nodeIds: ["svc:a"] }, { title: "Container mod", description: "d", nodeIds: ["mod:a", "svc:w"] }] });

// 8. only level 0
save("flat", { pr: pr(), concepts: [C("backend")], nodes: ["a", "b", "c"].map((x) => N(`svc:${x}`, null, 0, "service", `S ${x}`)), edges: [{ from: "svc:a", to: "svc:b", kind: "http", status: "added", concepts: ["backend"] }],
  highlights: [{ title: "h1", description: "d", nodeIds: ["svc:a"] }, { title: "h2", description: "d", nodeIds: ["svc:b"] }] });
