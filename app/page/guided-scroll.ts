/* The Pseudocode view: one native scroll surface that visits every block of a detail level before moving closer, from
 * the whole PR down to each file. It reads the logic in one column, with the source on demand; Code beside keeps
 * each block's pseudocode next to its code (the authored excerpts of its scope, or the file's numbered diff; for the
 * whole PR, the lines each highlight cites). Bundled with app/page/app.ts; readingPasses also runs in Node
 * (tests/harness/selftest.ts). */
import type { ModelHighlight, ModelNode, PrModel } from "./core.ts";
import { PSEUDO_RANGE } from "./nav.ts";
import type { PsBlock, Pseudocode } from "./pseudocode.ts";

export interface ReadingStop {
  block: PsBlock;
  concept: string | null;
  title: string;
  summary: string;
  pseudo?: PsBlock;
  examples: PsBlock[];
  highlights?: ModelHighlight[];
}

/** Keep the Pseudocode hierarchy, but visit every sibling before descending.
 * Index examples by both ancestry and concept: a service's primary concept need
 * not own all its modules, and some concepts have no synthetic node at all. */
export function readingPasses(model: PrModel, ps: Pseudocode, lens: string): ReadingStop[][] {
  const byNode = new Map<string, PsBlock[]>();
  const byConcept = new Map<string, PsBlock[]>();
  const filePseudo = new Map<string, PsBlock>();
  const code = ps.blocks(3, lens); // the changed lines, cut by symbol: below the levels the reader visits
  const featured = new Set(model.highlights.flatMap(h => h.nodeIds));
  const samples: PsBlock[] = [];
  const sampled = new Set<string>();
  const index = (map: Map<string, PsBlock[]>, key: string, b: PsBlock): void => {
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(b);
  };
  function add(n: ModelNode, b: PsBlock): void {
    samples.push(b);
    for (const id of [...n.ancestors, n.id]) index(byNode, id, b);
    for (const id of n.conceptsDeep) index(byConcept, id, b);
  }
  for (const b of ps.blocks(2, lens)) if (b.path && !b.code) filePseudo.set(b.path, b);
  // Prefer the author's highlighted symbols, then other verified symbols.
  for (const id of new Set([...featured, ...model.nodes.keys()])) {
    const n = model.node(id);
    if (!n || n.level < 3 || n.status === "unchanged" || !n.code || !model.nodeMatches(n, lens)) continue;
    const b = ps.excerpt(n);
    if (b?.path) {
      add(n, b);
      sampled.add(b.path);
    }
  }
  // Files without authored excerpts still show their numbered diff, cut by symbol.
  for (const b of code) {
    const n = b.node && model.node(b.node);
    if (n && b.path && b.code && !sampled.has(b.path) && b.rows.some(r => !r.gap && r.t !== " ")) add(n, b);
  }
  // The whole PR's code is the highlights' own: for each, one of its nodes' excerpts, favouring more cited rows.
  const tour = model.highlights.flatMap(h => {
    const candidates = h.nodeIds.flatMap(id => byNode.get(id) ?? []);
    if (!candidates.length) return [];
    const score = (b: PsBlock): number => h.evidence.filter(e => e.path === b.path && e.side !== "base" && e.line !== null &&
      b.rows.some(r => !r.gap && r.n === e.line)).length;
    const example = candidates.reduce((best, b) => score(b) > score(best) ? b : best);
    return [{ highlight: h, example }];
  });
  const order = new Map(model.concepts.map((c, i) => [c.id, i]));
  const rank = (s: ReadingStop): number => order.get(s.concept ?? "") ?? order.size;
  const passes: ReadingStop[][] = [];
  for (let level = PSEUDO_RANGE.min; level <= PSEUDO_RANGE.max; level++) {
    const blocks = ps.blocks(level, level === -2 ? "all" : lens);
    const stops = blocks.map((block): ReadingStop => {
      const node = block.node ? model.node(block.node) : undefined;
      const meta = block.concept ? model.conceptById.get(block.concept) : undefined;
      const concept = lens !== "all" ? lens : block.concept ?? node?.primaryConcept ?? null;
      const examples = block.code ? [block] : block.isPr ? (tour.length ? tour.map(t => t.example) : samples) :
        block.concept ? byConcept.get(block.concept) : node ? byNode.get(node.id) : undefined;
      return {
        block, concept,
        title: block.isPr ? "The change" : meta?.label ?? node?.label ?? block.path ?? "Change",
        summary: block.isPr ? model.pr.summary : meta?.description ?? node?.summary ?? "",
        pseudo: block.code ? filePseudo.get(block.path ?? "") : block,
        examples: examples ?? [],
        highlights: block.isPr ? tour.map(t => t.highlight) : undefined,
      };
    });
    // Stable within each concept, including the symbol runs in a file.
    passes.push(stops.sort((a, b) => rank(a) - rank(b)));
  }
  return passes;
}

/** The code shown with a block: the whole PR, each highlight's; a container, its authored excerpts rather than every
 * descendant's entire patch again (each file's diff has the rest), else its first sample. */
function sampleIndices(s: ReadingStop, model: PrModel): number[] {
  if (!s.examples.length) return [];
  if (s.highlights?.length) return s.highlights.map((_, i) => i);
  const authored = s.examples.flatMap((b, i) => b.node && model.node(b.node)?.code ? [i] : []);
  return authored.length ? authored : [0];
}

interface ReaderOptions {
  box: HTMLElement;
  model: PrModel;
  ps: Pseudocode;
  labels: string[];
  /** The view's name, for the bar over the reader. */
  title: string;
  escape: (value: string) => string;
  figure: (block: PsBlock, index: number) => string;
  /** Badges under a stop's heading: the PR's runtime impact and scope, a box's or concept's scope tags. */
  scope: (block: PsBlock) => string;
  position: (level: number, at: number) => void;
  diff: (path: string, line: number | null) => void;
  inspect: (id: string) => void;
  /** The Code beside switch was flipped: the page records it and shows the reader again. */
  setBeside: (on: boolean) => void;
}

/** A single native scroll surface. Only level/block transitions update the
 * controls or URL. Turning Code beside on or off keeps the logical stop. */
export function createGuidedScroll({ box, model, ps, labels, title: viewTitle, escape: esc, figure, scope, position, diff, inspect, setBeside }: ReaderOptions) {
  let lens = "";
  let passes: ReadingStop[][] = [];
  let beside = false;
  let sections: HTMLElement[] = [];
  let articles: HTMLElement[][] = [];
  let pass = 0, at = 0;
  const live = (): boolean => box.classList.contains("alt-reader") && !box.hidden;
  const label = (id: string | null): string => id ? model.conceptById.get(id)?.label ?? "" : "";
  const button = (key: string, value: number, text: string): string =>
    `<button type="button" data-gs-${key}="${value}">${text}</button>`;

  /** One piece of code: a highlight's with its title and story, else a box's with its summary when the block's differs. */
  function sample(s: ReadingStop, i: number): string {
    const b = s.examples[i];
    const n = b.node ? model.node(b.node) : null;
    const highlight = s.highlights?.[i];
    const name = highlight?.title ?? (n && n.id !== s.block.node ? n.label : "Implementation");
    const annotation = highlight?.inferred ? `<em>Inferred: ${esc(highlight.inferred)}</em>` : "";
    const note = highlight ? highlight.description : n && n.summary !== s.summary ? n.summary : "";
    const line = b.label?.line;
    return `<div class="gs-sample" data-sample="${i}"${line ? ` data-line="${line}"` : ""}>
      <div class="gs-cap"><strong>${esc(name)}</strong>
        ${b.path ? '<button type="button" data-gs-diff>Open diff</button>' : ""}</div>
      ${note || annotation ? `<p class="gs-description">${esc(note)} ${annotation}</p>` : ""}
      ${figure(b, i)}</div>`;
  }

  function optionalSource(s: ReadingStop): string {
    if (!s.examples.length) return "";
    const count = s.examples.length;
    return `<details class="gs-optional"><summary>See actual code${count > 1 ? ` · ${count} excerpts` : ""}</summary><div class="gs-source"></div></details>`;
  }

  function article(s: ReadingStop, j: number): string {
    const b = s.block;
    const group = label(s.concept);
    const context = group && group !== s.title && !b.isPr ? `<div class="gs-group">${esc(group)}</div>` : "";
    const title = b.node
      ? `<button type="button" data-gs-inspect title="Inspect this change">${esc(s.title)}</button>`
      : esc(s.title);
    const heading = `${context}<h3>${title}</h3>${scope(b)}`;
    const summary = s.summary ? `<p>${esc(s.summary)}</p>` : "";
    const logic = () => s.pseudo ? figure(s.pseudo, j) : "";
    const sources = () => `<div class="gs-source">${sampleIndices(s, model).map(i => sample(s, i)).join("")}</div>`;
    const intent = (body: string) => `<div class="gs-intent">${body}</div>`;
    // Code beside: the pseudocode (else the summary) next to the code. One column: the pseudocode with its code on
    // demand; a block that is code (a file without pseudocode) shows it under its heading.
    let content: string;
    if (beside) {
      content = `${intent(heading + (logic() || summary))}${s.examples.length ? sources() : '<p class="gs-note">No source excerpt in this review.</p>'}`;
    } else if (!b.code) {
      content = `${intent(heading + summary)}${logic()}${optionalSource(s)}`;
    } else {
      content = `${intent(heading + summary)}${sources()}`;
    }
    const ids = `${b.node ? ` data-psn="${esc(b.node)}"` : ""}${b.concept ? ` data-psc="${esc(b.concept)}"` : ""}`;
    return `<article class="gs-item" data-stop="${j}"${ids}>${content}</article>`;
  }

  function divider(p: number, count: number): string {
    const name = (i: number) => i === 0 ? "Pull request" : labels[i];
    const descriptions = [
      "The change as a whole", "What changes for each part of the product", "Which systems carry the change",
      "How each system is put together", "What changed in individual files", "The changed lines, grouped by file and symbol",
    ];
    return `<div class="gs-divider">
      <div class="gs-transition">${p ? `<span>${esc(name(p - 1))}</span><span aria-hidden="true">↓</span>` : ""}
        <h2>${esc(name(p))}</h2></div>
      <div class="gs-subtitle">${descriptions[p]}${p ? ` · ${count} ${count === 1 ? "stop" : "stops"}` : ""}</div>
      <div class="gs-depth" aria-label="Level ${p + 1} of ${labels.length}">${labels.map((_, i) => `<i${i <= p ? ' class="on"' : ""}></i>`).join("")}</div>
    </div>`;
  }

  function draw(): void {
    const levels = labels.map((l, i) => button("pass", i, esc(l))).join("");
    const body = passes.map((items, p) => `<section class="gs-pass" data-pass="${p + PSEUDO_RANGE.min}">
      ${divider(p, items.length)}
      ${items.length ? items.map((s, j) => article(s, j)).join("") :
        `<p class="gs-note">No changes at this level.${lens !== "all" ? ' <button type="button" data-concept="all">Show all concepts</button>' : ""}</p>`}
    </section>`).join("");
    box.innerHTML = `<div class="gs-bar">
      <div><strong>${esc(viewTitle)}</strong><span class="gs-position"></span></div>
      <button type="button" class="tgl" data-gs-beside role="switch" aria-checked="${beside}" title="Show each block's code next to its pseudocode (P)"><span class="sw" aria-hidden="true"></span>Code beside</button>
      <nav aria-label="Jump to detail level">${levels}</nav>
      <button type="button" class="gs-menu" aria-expanded="false" aria-controls="dock">Panel</button>
    </div><div class="gs-doc${beside ? " gs-beside" : ""}">${body}</div>`;
    sections = [...box.querySelectorAll<HTMLElement>(".gs-pass")];
    articles = sections.map(el => [...el.querySelectorAll<HTMLElement>(".gs-item")]);
    document.body.dataset.boxes = String(articles.reduce((n, list) => n + list.length, 0));
  }
  const top = (): number => box.querySelector(".gs-bar")!.getBoundingClientRect().bottom;
  function sync(p: number, i: number): void {
    pass = p;
    at = i;
    const count = passes[pass].length;
    box.querySelector(".gs-position")!.textContent = count > 1 ? `${labels[p]} · ${i + 1} / ${count}` : labels[p];
    box.querySelectorAll("button[data-gs-pass]").forEach((b, k) => b.setAttribute("aria-current", String(k === pass)));
    position(pass + PSEUDO_RANGE.min, at);
  }
  function jump(level: number, index = 0): void {
    const p = level - PSEUDO_RANGE.min;
    const i = articles[p]?.[index] ? index : 0;
    const target = i ? articles[p][i] : sections[p];
    if (!target) return;
    box.scrollTop += target.getBoundingClientRect().top - top();
    sync(p, i);
  }
  function show(concept: string, level: number, codeBeside: boolean, index = 0): void {
    if (concept !== lens) {
      lens = concept;
      passes = readingPasses(model, ps, lens);
    }
    beside = codeBeside;
    draw();
    jump(level, index);
  }
  /** Bring a box's stop into view: at the box's own level, or at `level` the stop that is the box, holds it, or sits
   *  in it. */
  function reveal(id: string, level?: number): void {
    const n = model.node(id);
    if (!n) return;
    const L = level ?? Math.max(PSEUDO_RANGE.min, Math.min(PSEUDO_RANGE.max, n.level));
    const stops = passes[L - PSEUDO_RANGE.min] ?? [];
    const find = (f: (node: string) => boolean): number => stops.findIndex(s => !!s.block.node && f(s.block.node));
    let i = find(node => node === id);
    if (i < 0) i = find(node => model.isDescendantOrSelf(id, node));
    if (i < 0) i = find(node => model.isDescendantOrSelf(node, id));
    if (i >= 0) jump(L, i);
  }
  // Binary search keeps scroll work logarithmic even for thousands of files.
  function visible(nodes: HTMLElement[], y: number): number {
    let a = 0, b = nodes.length;
    while (a + 1 < b) {
      const m = (a + b) >> 1;
      if (nodes[m].getBoundingClientRect().top <= y) a = m;
      else b = m;
    }
    return a;
  }
  box.addEventListener("scroll", () => {
    if (!live()) return;
    const y = top() + 8;
    const p = visible(sections, y);
    const i = visible(articles[p], y);
    if (p !== pass || i !== at) sync(p, i);
  }, { passive: true });

  function activate(target: Element): void {
    if (!live()) return;
    const btn = target.closest("button");
    const d = btn?.dataset;
    const menu = box.querySelector<HTMLButtonElement>(".gs-menu")!;
    if (btn === menu || menu.getAttribute("aria-expanded") === "true") {
      menu.setAttribute("aria-expanded", String(menu.getAttribute("aria-expanded") !== "true"));
      return;
    }
    if (d?.gsPass !== undefined) return jump(Number(d.gsPass) + PSEUDO_RANGE.min);
    if (d?.gsBeside !== undefined) return setBeside(!beside);
    // A folded run or "⋯ N more lines" opens the file's diff.
    if (d?.psdiff) return diff(d.psdiff, null);
    const el = target.closest<HTMLElement>(".gs-item");
    if (!el || (!btn && (!target.closest(".psb") || String(window.getSelection())))) return;
    const p = Number(el.closest<HTMLElement>(".gs-pass")!.dataset.pass) - PSEUDO_RANGE.min;
    const s = passes[p][Number(el.dataset.stop)];
    const src = target.closest<HTMLElement>(".gs-sample");
    if (src) {
      const b = s.examples[Number(src.dataset.sample)];
      if (b.path) diff(b.path, Number(src.dataset.line) || null);
    } else if (target.closest(".psb") && p + 1 < passes.length) {
      const next = passes[p + 1].findIndex(item => {
        const id = item.block.node;
        if (!id) return false;
        if (s.block.concept) return model.node(id)?.conceptsDeep.has(s.block.concept);
        return s.block.node && model.isDescendantOrSelf(id, s.block.node);
      });
      jump(p + 1 + PSEUDO_RANGE.min, Math.max(0, next));
    } else if (s.block.node) inspect(s.block.node);
  }
  // Opening code never advances the reader. Only materialize optional rows
  // for expanded sections, especially for large reviews with many files.
  box.addEventListener("toggle", e => {
    const el = e.target;
    if (!live() || !(el instanceof HTMLDetailsElement) || !el.matches(".gs-optional")) return;
    const p = Number(el.closest<HTMLElement>(".gs-pass")!.dataset.pass) - PSEUDO_RANGE.min;
    const s = passes[p][Number(el.closest<HTMLElement>(".gs-item")!.dataset.stop)];
    el.querySelector(".gs-source")!.innerHTML = el.open ? s.examples.map((_, i) => sample(s, i)).join("") : "";
  }, true);
  box.addEventListener("click", e => { if (e.target instanceof Element) activate(e.target); });
  box.addEventListener("keydown", e => {
    if (live() && e.key === "Enter" && e.target instanceof Element && e.target.matches(".psb")) {
      e.preventDefault();
      activate(e.target);
    }
  });
  function clear(): void {
    sections = [];
    articles = [];
  }
  return { show, jump, reveal, clear };
}
