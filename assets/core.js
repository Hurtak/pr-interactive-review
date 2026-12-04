/* Core for the interactive PR review. Plain browser JS, inlined by scripts/build.mjs. Exposes window.PRG.
 *
 *   const model = PRG.createModel(PRG.loadData());
 *   const view = model.view({ level: 2, concept: "database" });
 *   view.leaves / view.containers / view.edges / view.state.get(id)
 *   model.view({ level: 2, stacked: true })   // repeated files replaced by their stack boxes (needs change analysis)
 *   model.view({ level: -1 })                 // Concepts: one box per concept holding the services whose primary
 *                                             // concept it is (the level every view shows above Services)
 *
 * The data contract is references/graph-schema.md.
 */
(function () {
  "use strict";

  const STATUS = {
    added: { id: "added", label: "Added", glyph: "+", order: 0 },
    modified: { id: "modified", label: "Modified", glyph: "~", order: 1 },
    removed: { id: "removed", label: "Removed", glyph: "−", order: 2 },
    unchanged: { id: "unchanged", label: "Context", glyph: "·", order: 3 },
  };
  const STATUS_IDS = ["added", "modified", "removed", "unchanged"];

  const CONCEPT_LEVEL = { level: -1, label: "Concepts", hint: "One box per concept, holding the services it is the main concept of" };
  const LEVELS = [
    { level: 0, label: "Services", hint: "Deployables, data stores, queues and infra" },
    { level: 1, label: "Modules", hint: "Feature folders and package areas" },
    { level: 2, label: "Files", hint: "Every changed file" },
    { level: 3, label: "Symbols", hint: "Functions, components, routes, tables" },
  ];

  const ALL_CONCEPT = { id: "all", label: "All", description: "Every change in the PR" };
  /** Label and hint of a detail level, the Concepts level (-1) included. */
  const levelInfo = (level) => (level === -1 ? CONCEPT_LEVEL : LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level))]);

  const EDGE_KIND_LABEL = {
    calls: "calls",
    imports: "imports",
    renders: "renders",
    "reads-state": "reads state",
    http: "HTTP",
    queue: "queue",
    "db-read": "reads DB",
    "db-write": "writes DB",
    deploys: "deploys",
    configures: "configures",
    tests: "tests",
  };
  /** Edge kinds that cross a process boundary. */
  const REMOTE_EDGE_KINDS = new Set(["http", "queue", "db-read", "db-write"]);

  function loadData(elementId = "pr-data") {
    const el = document.getElementById(elementId);
    if (!el) throw new Error(`#${elementId} not found`);
    return JSON.parse(el.textContent);
  }
  /** The change analysis (scripts/changes.mjs), or null when the page was built without one. */
  function loadChanges(elementId = "pr-changes") {
    const el = document.getElementById(elementId);
    if (!el) return null;
    try {
      const c = JSON.parse(el.textContent);
      return c && typeof c === "object" && Array.isArray(c.files) ? c : null;
    } catch {
      return null;
    }
  }

  function combineStatus(statuses) {
    const set = new Set(statuses);
    if (set.size === 1) return statuses[0];
    if (set.size === 0) return "unchanged";
    return "modified";
  }

  function emptyCounts() {
    return { added: 0, modified: 0, removed: 0, unchanged: 0 };
  }

  // ---------- input hygiene: the page interpolates graph data into HTML and SVG, so every field gets its type here ----------
  const num = (x) => {
    const v = Number(x);
    return Number.isFinite(v) ? v : 0;
  };
  /** A non-negative integer (line counts, totals); anything else is 0. */
  const count = (x) => Math.max(0, Math.round(num(x)));
  const str = (s) => (typeof s === "string" ? s : s == null ? "" : String(s));
  const statusOf = (s) => (Object.prototype.hasOwnProperty.call(STATUS, s) ? s : "unchanged");
  const strList = (a) => (Array.isArray(a) ? a.map(str) : []);
  /** A claim's dependency, or null. */
  const inferredOf = (x) => (typeof x === "string" && x.trim() ? x.trim() : null);
  /** Evidence entries with a path; side is "head", "base" or null (unknown: shown, never linked); line is a positive integer or null. */
  function cleanEvidence(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const ev of list) {
      if (!ev || typeof ev !== "object") continue;
      const path = typeof ev.path === "string" ? ev.path.trim() : "";
      if (!path) continue;
      const line = Number(ev.line);
      out.push({
        path,
        side: ev.side === "base" ? "base" : ev.side === "head" ? "head" : null,
        line: Number.isInteger(line) && line > 0 ? line : null,
        text: str(ev.text),
      });
    }
    return out;
  }
  function cleanNode(raw) {
    const lines = raw.lines && typeof raw.lines === "object" ? { added: count(raw.lines.added), removed: count(raw.lines.removed) } : undefined;
    return {
      ...raw,
      id: str(raw.id),
      parent: raw.parent == null || raw.parent === "" ? null : str(raw.parent),
      level: Math.max(0, Math.min(3, Math.round(num(raw.level)))),
      kind: str(raw.kind),
      label: str(raw.label),
      status: statusOf(raw.status),
      concepts: strList(raw.concepts),
      summary: str(raw.summary),
      path: typeof raw.path === "string" && raw.path ? raw.path : undefined,
      previousPath: typeof raw.previousPath === "string" && raw.previousPath ? raw.previousPath : undefined,
      language: raw.language == null ? undefined : str(raw.language),
      lines,
      code: raw.code == null || raw.code === "" ? undefined : str(raw.code),
      evidence: cleanEvidence(raw.evidence),
    };
  }
  function cleanPr(raw) {
    const pr = raw && typeof raw === "object" ? raw : {};
    return {
      ...pr,
      number: count(pr.number),
      title: str(pr.title),
      url: str(pr.url),
      author: str(pr.author),
      state: ["OPEN", "MERGED", "CLOSED"].includes(pr.state) ? pr.state : null,
      isDraft: pr.isDraft === true,
      mergedAt: typeof pr.mergedAt === "string" && pr.mergedAt ? pr.mergedAt : null,
      baseRef: str(pr.baseRef),
      headSha: isSha(pr.headSha) ? pr.headSha.toLowerCase() : null,
      baseSha: isSha(pr.baseSha) ? pr.baseSha.toLowerCase() : null,
      additions: count(pr.additions),
      deletions: count(pr.deletions),
      changedFiles: count(pr.changedFiles),
      summary: str(pr.summary),
    };
  }

  function createModel(data, changes = null) {
    const order = new Map();
    const nodes = new Map();
    (Array.isArray(data.nodes) ? data.nodes : []).filter((n) => n && typeof n === "object").forEach((raw0, i) => {
      const raw = cleanNode(raw0);
      order.set(raw.id, i);
      nodes.set(raw.id, { ...raw, children: [], ancestors: [] });
    });
    for (const n of nodes.values()) {
      if (n.parent && nodes.has(n.parent)) nodes.get(n.parent).children.push(n);
    }
    const roots = [...nodes.values()].filter((n) => !n.parent || !nodes.has(n.parent));
    for (const n of nodes.values()) {
      let p = n.parent ? nodes.get(n.parent) : null;
      while (p) {
        n.ancestors.unshift(p.id);
        p = p.parent ? nodes.get(p.parent) : null;
      }
    }

    // Post-order rollups: concepts, leaf/file status counts, lines.
    function roll(n) {
      n.conceptsDeep = new Set(n.concepts || []);
      n.leafCounts = emptyCounts();
      n.fileCounts = emptyCounts();
      let added = 0;
      let removed = 0;
      for (const c of n.children) {
        roll(c);
        c.conceptsDeep.forEach((x) => n.conceptsDeep.add(x));
        for (const s of STATUS_IDS) {
          n.leafCounts[s] += c.leafCounts[s];
          n.fileCounts[s] += c.fileCounts[s];
        }
        added += c.linesTotal.added;
        removed += c.linesTotal.removed;
      }
      if (n.children.length === 0) n.leafCounts[n.status] += 1;
      if (n.level === 2) n.fileCounts[n.status] += 1;
      n.linesTotal = n.lines ? { added: n.lines.added, removed: n.lines.removed } : { added, removed };
      n.changedDeep = n.status !== "unchanged" || n.children.some((c) => c.changedDeep);
      n.descendantCount = n.children.reduce((sum, c) => sum + 1 + c.descendantCount, 0);
    }
    roots.forEach(roll);

    // Primary concept: own first concept, else the most common among descendants (data order breaks ties).
    const dataConcepts = (Array.isArray(data.concepts) ? data.concepts : [])
      .filter((c) => c && typeof c === "object")
      .map((c) => ({ ...c, id: str(c.id), label: str(c.label), description: str(c.description) }));
    const conceptOrder = new Map(dataConcepts.map((c, i) => [c.id, i]));
    function tally(n, acc) {
      for (const c of n.concepts || []) acc.set(c, (acc.get(c) || 0) + 1);
      n.children.forEach((ch) => tally(ch, acc));
      return acc;
    }
    for (const n of nodes.values()) {
      if (n.concepts && n.concepts.length) n.primaryConcept = n.concepts[0];
      else {
        const acc = tally(n, new Map());
        let best = null;
        for (const [c, count] of acc) {
          if (
            !best ||
            count > best[1] ||
            (count === best[1] && (conceptOrder.get(c) ?? 99) < (conceptOrder.get(best[0]) ?? 99))
          )
            best = [c, count];
        }
        n.primaryConcept = best ? best[0] : null;
      }
    }

    // ---------- stacks: repeated files grouped into one box each (Map's "Stack repeats"), under a synthetic root ----------
    // Synthetic nodes live in `nodes` (the inspector and edges find them) but outside `roots` and the totals; only a
    // stacked view shows them, and it hides their member files instead.
    const memberStack = new Map(); // file node id -> stack id
    const stackList = [];
    let stackGroup = null;
    const byPath = new Map([...nodes.values()].filter((n) => n.level === 2 && n.path).map((n) => [n.path, n]));
    for (const raw of changes && Array.isArray(changes.stacks) ? changes.stacks : []) {
      const members = strList(raw && raw.members).map((p) => byPath.get(p)).filter((m) => m && !memberStack.has(m.id));
      const id = str(raw && raw.id);
      if (members.length < 2 || !id || nodes.has(id)) continue;
      if (!stackGroup) {
        stackGroup = {
          id: "stacks", parent: null, level: 0, kind: "stack-group", label: "Repeated changes", status: "modified", concepts: [],
          summary: "Files whose change repeats one done elsewhere, one box per file name or pattern.", evidence: [], synthetic: true, children: [], ancestors: [],
        };
        if (nodes.has(stackGroup.id)) stackGroup.id = "stacks~";
        nodes.set(stackGroup.id, stackGroup);
        order.set(stackGroup.id, order.size);
      }
      const counts = emptyCounts();
      members.forEach((m) => (counts[m.status] += 1));
      const concepts = [...new Set(members.flatMap((m) => m.concepts || []))].sort((a, b) => (conceptOrder.get(a) ?? 99) - (conceptOrder.get(b) ?? 99));
      const prim = new Map();
      members.forEach((m) => m.primaryConcept && prim.set(m.primaryConcept, (prim.get(m.primaryConcept) || 0) + 1));
      const st = {
        id, parent: stackGroup.id, level: 2, kind: "stack", label: str(raw.title), status: combineStatus(members.map((m) => m.status)),
        concepts, summary: str(raw.summary), evidence: [], synthetic: true, children: [], ancestors: [stackGroup.id],
        members: members.map((m) => m.id), pattern: raw.pattern ? str(raw.pattern) : null,
        conceptsDeep: new Set(members.flatMap((m) => [...m.conceptsDeep])), leafCounts: { ...emptyCounts(), [combineStatus(members.map((m) => m.status))]: 1 },
        fileCounts: counts, linesTotal: { added: members.reduce((a, m) => a + m.linesTotal.added, 0), removed: members.reduce((a, m) => a + m.linesTotal.removed, 0) },
        changedDeep: true, descendantCount: 0, primaryConcept: [...prim].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      };
      nodes.set(id, st);
      order.set(id, order.size);
      stackGroup.children.push(st);
      stackList.push(st);
      members.forEach((m) => memberStack.set(m.id, id));
    }
    if (stackGroup) {
      const g = stackGroup;
      g.status = combineStatus(g.children.map((c) => c.status));
      g.conceptsDeep = new Set(g.children.flatMap((c) => [...c.conceptsDeep]));
      g.leafCounts = emptyCounts();
      g.fileCounts = emptyCounts();
      for (const c of g.children) for (const k of STATUS_IDS) (g.leafCounts[k] += c.leafCounts[k]), (g.fileCounts[k] += c.fileCounts[k]);
      g.linesTotal = { added: g.children.reduce((a, c) => a + c.linesTotal.added, 0), removed: g.children.reduce((a, c) => a + c.linesTotal.removed, 0) };
      g.changedDeep = true;
      g.descendantCount = g.children.length;
      const prim = new Map();
      g.children.forEach((c) => c.primaryConcept && prim.set(c.primaryConcept, (prim.get(c.primaryConcept) || 0) + 1));
      g.primaryConcept = [...prim].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    }
    // ---------- concepts: the level above services ----------
    // One synthetic box per concept (data order), holding the top-level nodes whose primary concept it is; nodes without
    // one go to "Other". Concepts are the top ancestors of everything below them, so lifting, selection and the level
    // animation (boxes grow out of their concept) work as for any container. Like stacks, they stay out of the totals.
    const conceptNodes = [];
    {
      const groups = new Map();
      for (const r of roots) {
        const cid = r.primaryConcept && conceptOrder.has(r.primaryConcept) ? r.primaryConcept : null;
        if (!groups.has(cid)) groups.set(cid, []);
        groups.get(cid).push(r);
      }
      const ids = [...dataConcepts.map((c) => c.id).filter((c) => groups.has(c)), ...(groups.has(null) ? [null] : [])];
      for (const cid of ids) {
        const members = groups.get(cid);
        let id = cid === null ? "concept:~other" : `concept:${cid}`;
        while (nodes.has(id)) id += "~";
        const meta = cid === null ? null : dataConcepts.find((c) => c.id === cid);
        const leafCounts = emptyCounts();
        const fileCounts = emptyCounts();
        for (const m of members) for (const k of STATUS_IDS) (leafCounts[k] += m.leafCounts[k]), (fileCounts[k] += m.fileCounts[k]);
        const cn = {
          id, parent: null, level: -1, kind: "concept", label: meta ? meta.label : "Other", status: combineStatus(members.map((m) => m.status)),
          concepts: cid ? [cid] : [], summary: meta ? meta.description : "Boxes without a concept.", evidence: [], synthetic: true,
          concept: cid, children: members, ancestors: [], conceptsDeep: new Set(cid ? [cid] : []), primaryConcept: cid,
          leafCounts, fileCounts,
          linesTotal: { added: members.reduce((a, m) => a + m.linesTotal.added, 0), removed: members.reduce((a, m) => a + m.linesTotal.removed, 0) },
          changedDeep: members.some((m) => m.changedDeep), descendantCount: members.reduce((a, m) => a + 1 + m.descendantCount, 0),
        };
        nodes.set(id, cn);
        order.set(id, order.size);
        conceptNodes.push(cn);
        for (const m of members) {
          m.conceptNode = id;
          const mark = (n) => {
            n.ancestors.unshift(id);
            n.children.forEach(mark);
          };
          mark(m);
        }
      }
    }

    // A container whose every child is stacked (or such a container) disappears from a stacked view.
    function markStacked(n) {
      n.children.forEach(markStacked);
      n.allStacked = n.children.length > 0 && n.children.every((c) => memberStack.has(c.id) || c.allStacked);
    }
    roots.forEach(markStacked);
    /** The stack a node belongs to (itself or an ancestor is a stacked file), or null. */
    function stackOf(id) {
      const n = nodes.get(id);
      if (!n) return null;
      if (memberStack.has(n.id)) return memberStack.get(n.id);
      for (const a of n.ancestors) if (memberStack.has(a)) return memberStack.get(a);
      return null;
    }

    const edges = (Array.isArray(data.edges) ? data.edges : [])
      .filter((e) => e && typeof e === "object")
      .map((e, i) => ({
        ...e,
        index: i,
        from: str(e.from),
        to: str(e.to),
        kind: str(e.kind),
        status: statusOf(e.status),
        label: e.label == null || e.label === "" ? undefined : str(e.label),
        concepts: strList(e.concepts),
        evidence: cleanEvidence(e.evidence),
        inferred: inferredOf(e.inferred),
      }));
    const concepts = [ALL_CONCEPT, ...dataConcepts];
    const maxLevel = Math.max(0, ...[...nodes.values()].map((n) => n.level));
    const minLevel = conceptNodes.length ? -1 : 0;
    const highlights = (Array.isArray(data.highlights) ? data.highlights : [])
      .filter((h) => h && typeof h === "object")
      .map((h) => ({
        ...h,
        title: str(h.title),
        description: str(h.description),
        nodeIds: strList(h.nodeIds),
        evidence: cleanEvidence(h.evidence),
        inferred: inferredOf(h.inferred),
      }));

    const byOrder = (a, b) => order.get(a.id) - order.get(b.id);

    function node(id) {
      return nodes.get(id);
    }

    function isDescendantOrSelf(id, ancestorId) {
      if (id === ancestorId) return true;
      const n = nodes.get(id);
      return !!n && n.ancestors.includes(ancestorId);
    }

    function descendants(id) {
      const out = [];
      const walk = (n) => n.children.forEach((c) => (out.push(c), walk(c)));
      walk(nodes.get(id));
      return out;
    }

    /** Original edges with at least one endpoint inside the subtree of `id`. */
    function edgesTouching(id) {
      return edges.filter((e) => isDescendantOrSelf(e.from, id) || isDescendantOrSelf(e.to, id));
    }

    function nodeMatches(n, concept) {
      return concept === "all" || n.conceptsDeep.has(concept);
    }

    function edgeMatches(e, concept) {
      if (concept === "all") return true;
      if (e.concepts.includes(concept)) return true;
      const a = nodes.get(e.from);
      const b = nodes.get(e.to);
      return !!a && !!b && a.conceptsDeep.has(concept) && b.conceptsDeep.has(concept);
    }

    /**
     * Project the hierarchy to a detail level and a concept lens.
     * - leaves: visible nodes without visible children (the boxes of a flat diagram)
     * - containers: visible nodes with visible children (the frames of a nested diagram)
     * - edges: original edges lifted to their nearest visible endpoints and merged
     * - state: id -> "match" | "context" | "none" for every visible node
     * Options: includeContext=false drops unchanged nodes and every edge with an unchanged endpoint, so a hidden
     * context node never reaches the picture through an edge lifted onto its changed parent.
     */
    function view({ level, concept = "all", includeContext = true, stacked = false } = {}) {
      const L = Math.max(minLevel, Math.min(maxLevel, level ?? maxLevel));
      const useStacks = !!(stacked && stackGroup) && L >= 0;
      const leaves = [];
      const containers = [];
      const visible = new Set();
      function walk(n) {
        if (n.level > L) return;
        if (useStacks && (memberStack.has(n.id) || n.allStacked)) return;
        if (!includeContext && !n.changedDeep) return;
        visible.add(n.id);
        const kids = n.children.filter((c) => c.level <= L && (includeContext || c.changedDeep));
        if (kids.length) {
          containers.push(n);
          kids.forEach(walk);
        } else leaves.push(n);
      }
      (L < 0 ? conceptNodes : useStacks ? [...roots, stackGroup] : roots).slice().sort(byOrder).forEach(walk);

      function rep(id) {
        let n = nodes.get(id);
        const s = useStacks && n ? stackOf(n.id) : null;
        if (s) n = nodes.get(s);
        // A top-level node climbs on to its concept (visible only at the Concepts level).
        while (n && !visible.has(n.id)) n = n.parent ? nodes.get(n.parent) : n.conceptNode ? nodes.get(n.conceptNode) : null;
        return n ? n.id : null;
      }

      const agg = new Map();
      for (const e of edges) {
        if (!includeContext) {
          const a = nodes.get(e.from);
          const b = nodes.get(e.to);
          if (!a || !b || !a.changedDeep || !b.changedDeep) continue;
        }
        const from = rep(e.from);
        const to = rep(e.to);
        if (!from || !to || from === to) continue;
        // An edge that only exists inside a box at this level is hidden; an edge from a container to its own
        // descendant is also dropped (it reads as a self-loop).
        if (isDescendantOrSelf(to, from) || isDescendantOrSelf(from, to)) continue;
        const key = `${from}→${to}`;
        let a = agg.get(key);
        if (!a) {
          a = { id: key, from, to, edges: [], kinds: [], labels: [], concepts: [], status: "unchanged", matched: false };
          agg.set(key, a);
        }
        a.edges.push(e);
        if (!a.kinds.includes(e.kind)) a.kinds.push(e.kind);
        if (e.label && !a.labels.includes(e.label)) a.labels.push(e.label);
        for (const c of e.concepts) if (!a.concepts.includes(c)) a.concepts.push(c);
        if (edgeMatches(e, concept)) a.matched = true;
      }
      const aggEdges = [...agg.values()];
      for (const a of aggEdges) {
        a.status = combineStatus(a.edges.map((e) => e.status));
        a.count = a.edges.length;
        a.remote = a.kinds.some((k) => REMOTE_EDGE_KINDS.has(k));
        a.kind = a.kinds[0];
        // Underlying edges whose claim depends on something the code does not settle.
        a.inferredCount = a.edges.filter((e) => e.inferred).length;
      }

      const state = new Map();
      for (const id of visible) state.set(id, nodeMatches(nodes.get(id), concept) ? "match" : "none");
      for (const a of aggEdges) {
        if (!a.matched) continue;
        for (const id of [a.from, a.to]) if (state.get(id) === "none") state.set(id, "context");
      }
      // Containers of a matched or context node are at least context, so frames stay visible around them.
      for (const id of visible) {
        if (state.get(id) === "none") continue;
        for (const anc of nodes.get(id).ancestors) if (state.get(anc) === "none") state.set(anc, "context");
      }

      const isContainer = new Set(containers.map((n) => n.id));
      return {
        level: L,
        concept,
        includeContext,
        stacked: useStacks,
        leaves,
        containers,
        nodes: [...containers, ...leaves].sort(byOrder),
        edges: aggEdges,
        visible,
        isContainer,
        state,
        rep,
        stats: viewStats(leaves),
      };
    }

    function viewStats(list) {
      const counts = emptyCounts();
      list.forEach((n) => (counts[n.status] += 1));
      return counts;
    }

    /** Visible-level neighbours of a node: edges whose lifted endpoint is the node. */
    function neighbors(v, id) {
      return v.edges.filter((e) => e.from === id || e.to === id);
    }

    const totals = { nodes: emptyCounts(), files: emptyCounts() };
    for (const n of nodes.values()) {
      if (n.synthetic) continue;
      totals.nodes[n.status] += 1;
      if (n.level === 2) totals.files[n.status] += 1;
    }

    return {
      data,
      pr: cleanPr(data.pr),
      highlights,
      nodes,
      roots,
      edges,
      concepts,
      conceptById: new Map(concepts.map((c) => [c.id, c])),
      levels: [...(minLevel < 0 ? [CONCEPT_LEVEL] : []), ...LEVELS.filter((l) => l.level <= maxLevel)],
      minLevel,
      conceptNodes,
      stacks: stackList,
      stackGroup,
      stackOf,
      maxLevel,
      totals,
      node,
      descendants,
      edgesTouching,
      isDescendantOrSelf,
      nodeMatches,
      edgeMatches,
      view,
      neighbors,
    };
  }

  // ---------- URL hash state (detail, concept, selection), so a link reopens the same view ----------
  // d = detail level, c = concept id, s = selected node id; variants may add their own keys.
  const hashState = {
    read() {
      const p = new URLSearchParams(location.hash.slice(1));
      const out = {};
      for (const [k, v] of p) out[k] = v;
      return {
        detail: p.has("d") ? Number(p.get("d")) : null,
        concept: p.get("c"),
        selected: p.get("s"),
        raw: out,
      };
    },
    write(partial) {
      const p = new URLSearchParams(location.hash.slice(1));
      const map = { detail: "d", concept: "c", selected: "s" };
      for (const [k, v] of Object.entries(partial)) {
        const key = map[k] || k;
        if (v === null || v === undefined || v === "") p.delete(key);
        else p.set(key, String(v));
      }
      const next = p.toString();
      history.replaceState(null, "", next ? `#${next}` : location.pathname + location.search);
      window.dispatchEvent(new CustomEvent("prg:hash"));
    },
  };

  // ---------- small helpers ----------
  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  }

  function fmtLines(lines) {
    if (!lines) return "";
    const added = count(lines.added);
    const removed = count(lines.removed);
    const parts = [];
    if (added) parts.push(`+${added}`);
    if (removed) parts.push(`−${removed}`);
    return parts.join(" ");
  }

  /** Unified-diff excerpt -> HTML lines with classes diff-add / diff-del / diff-ctx / diff-hunk. */
  function diffToHtml(code) {
    if (!code) return "";
    return str(code)
      .split("\n")
      .map((line) => {
        const cls = line.startsWith("@@")
          ? "diff-hunk"
          : line.startsWith("+")
            ? "diff-add"
            : line.startsWith("-")
              ? "diff-del"
              : "diff-ctx";
        return `<span class="${cls}">${esc(line) || " "}</span>`;
      })
      .join("\n");
  }

  let measureCtx = null;
  /** Width in px of `text` rendered in CSS font shorthand `font`. */
  function measureText(text, font = "12px system-ui") {
    if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d");
    measureCtx.font = font;
    return measureCtx.measureText(String(text)).width;
  }

  function shortPath(path, keep = 3) {
    if (!path) return "";
    const parts = path.split("/");
    return parts.length <= keep ? path : `…/${parts.slice(-keep).join("/")}`;
  }

  // ---------- GitHub links: built only from a PR url of the expected shape and hex SHAs ----------
  const PR_URL = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)$/;
  function isSha(s) {
    return typeof s === "string" && /^[0-9a-f]{7,64}$/i.test(s);
  }
  /** "https://github.com/<owner>/<repo>" when pr.url is a GitHub pull request URL, else null. */
  function githubRepo(pr) {
    const m = pr && typeof pr.url === "string" ? PR_URL.exec(pr.url) : null;
    return m ? `https://github.com/${m[1]}/${m[2]}` : null;
  }
  function prUrl(pr) {
    return githubRepo(pr) ? pr.url : null;
  }
  function commitUrl(pr, sha) {
    const repo = githubRepo(pr);
    return repo && isSha(sha) ? `${repo}/commit/${sha}` : null;
  }
  /** A file at the PR's head ("head") or merge base ("base") commit, optionally at a line; null when it cannot be linked. */
  function blobUrl(pr, side, path, line) {
    const repo = githubRepo(pr);
    const sha = side === "base" ? pr.baseSha : side === "head" ? pr.headSha : null;
    if (!repo || !isSha(sha) || typeof path !== "string") return null;
    const segs = path.split("/").filter((s) => s !== "");
    if (!segs.length || segs.some((s) => s === "." || s === "..")) return null;
    const anchor = Number.isInteger(line) && line > 0 ? `#L${line}` : "";
    return `${repo}/blob/${sha}/${segs.map(encodeURIComponent).join("/")}${anchor}`;
  }
  function shortSha(sha) {
    return isSha(sha) ? sha.slice(0, 7) : "";
  }

  window.PRG = {
    STATUS,
    STATUS_IDS,
    LEVELS,
    levelInfo,
    ALL_CONCEPT,
    EDGE_KIND_LABEL,
    REMOTE_EDGE_KINDS,
    loadData,
    createModel,
    combineStatus,
    hashState,
    loadChanges,
    esc,
    fmtLines,
    diffToHtml,
    measureText,
    shortPath,
    count,
    isSha,
    githubRepo,
    prUrl,
    commitUrl,
    blobUrl,
    shortSha,
  };
})();
