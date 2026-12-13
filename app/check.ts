// Renders the built review in headless Chrome at 1440×900 and fails on anything a viewer would hit:
//   - the Map at every detail level, the Concepts level (d=-1) included, by default and in dark mode
//   - the Map's filters (Changed only; one concept with Hide others), and the header's light / dark theme button
//   - links from before the views changed: v=lanes and v=tour open the Map; v=walk, v=pinned and v=scroll Pseudocode
//     with the code beside it; Pseudocode's d=3 (its retired Code level) Files
//   - with a change analysis: Stack repeats, Patterns with a file's (or a before ↔ after pair's) diff open, and Migration
//   - with pseudocode, Pseudocode, one scroll surface read level by level: every level (the level's chapter scrolled into
//     view), in dark mode and under a concept lens; stepping in by a click on a block, by the = − keys, by a number key
//     and by Enter on a concept's block; a link to a selected file, whose block must be in view; a click on a folded run,
//     which must open the file's diff; Code beside, by link, by its switch (at the same level) and by the P key; the
//     keys switching views; and a link pasted into the open page. At Files, and with Code beside, every code block must
//     show rows or a fold, and its rows' line numbers, markers and text must match the change analysis embedded in the
//     page (numbered by app/lib/diff-hunks.ts, as the page numbers them).
// A run fails on a console error or warning, a page error, any request that leaves the file, a page that never
// reports a successful first render, a view that draws no boxes without visibly saying that nothing matches, or a step
// of it that throws (a control it should click is missing).
// Usage: node app/check.ts <review.html> [--shots <dir>]   (default: <review>-shots next to the page)
//   in process: const report = await checkReview(file, { shots, chrome });   // chrome: a shared openChrome() session
// Needs playwright-core (`npm ci` in the skill folder) and Google Chrome (see app/lib/browser.ts).
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Page } from "playwright-core";
import { openChrome, openChromeOrExit, type ChromeSession } from "./lib/browser.ts";
import type { ChangeAnalysis } from "./lib/change-types.ts";
import { diffRows, type DiffRow, type DiffSign } from "./lib/diff-hunks.ts";
import { readPage } from "./lib/inline.ts";
import { createModel } from "./page/core.ts";
import { altModes, levelRange, PSEUDO_RANGE } from "./page/nav.ts";
import type { PrGraph } from "./pr-graph.ts";

export interface CheckRun {
  name: string;
  hash: string;
  shot?: boolean;
  dark?: boolean;
  keys?: string[];
  /** The view the link must end on. */
  expectView?: string;
  click?: string;
  optional?: boolean;
  tap?: string;
  expectDetail?: number;
  /** The theme the page shows afterwards (html[data-theme]). */
  expectTheme?: "light" | "dark";
  expectConcept?: string;
  /** Whether the link must end with Pseudocode's code beside (beside=1). */
  expectBeside?: boolean;
  codeRows?: boolean;
  inView?: string;
  enterOn?: string;
  /** A link pasted while the page is open (the hash changes after the first render). */
  rehash?: string;
}

/** The runs a page gets: every view, level and filter its graph and change analysis offer. */
export function planRuns(data: PrGraph, changes: ChangeAnalysis | null): CheckRun[] {
  // The views and detail levels the page offers, as the page works them out (app/page/nav.ts).
  const model = createModel(data, changes);
  const maxLevel = model.maxLevel;
  const views = altModes(data, changes);
  const firstConcept = data.concepts[0]?.id;
  const lens = firstConcept ? `&c=${encodeURIComponent(firstConcept)}` : "";
  const runs: CheckRun[] = [];
  const mapLevels = levelRange("map", model);
  for (let d = mapLevels.min; d <= mapLevels.max; d++) runs.push({ name: d < 0 ? "map-concepts" : `map-d${d}`, hash: `v=map&d=${d}`, shot: d < 0 });
  runs.push({ name: "map-default", hash: "v=map", shot: true });
  runs.push({ name: "map-dark", hash: "v=map", dark: true, shot: true });
  // The header's theme button: dark over a light system, light over a dark one.
  runs.push({ name: "theme-dark", hash: "v=map", tap: "#theme-btn", expectTheme: "dark" });
  runs.push({ name: "theme-light", hash: "v=map", dark: true, tap: "#theme-btn", expectTheme: "light" });
  runs.push({ name: "map-changed-only", hash: "v=map&changed=1" });
  if (firstConcept) runs.push({ name: "map-hide-others", hash: `v=map${lens}&hide=1` });
  runs.push({ name: "legacy-lanes", hash: "v=lanes", expectView: "map" });
  runs.push({ name: "legacy-tour", hash: "v=tour&step=1", expectView: "map" });
  if (changes?.stacks?.length) {
    runs.push({ name: "map-stacked", hash: "v=map&stack=1", shot: true });
    runs.push({ name: "map-stacked-files", hash: `v=map&stack=1&d=${Math.min(2, maxLevel)}`, shot: true });
  }
  if (views.includes("patterns")) {
    runs.push({ name: "patterns", hash: "v=patterns", shot: true });
    runs.push({ name: "patterns-dark", hash: "v=patterns", dark: true });
    // A pattern's file chip, or (with no named pattern) a ported config's before ↔ after row: either opens a diff.
    runs.push({ name: "patterns-diff", hash: "v=patterns", click: "[data-open^='file:'], [data-open^='pair:']", shot: true });
  }
  if (views.includes("migration")) runs.push({ name: "migration", hash: "v=migration", shot: true });
  if (views.includes("pseudo")) {
    // A level's chapter in Pseudocode, and a stop in it: in one column (beside false), with the code beside (true), or either.
    const pass = (d: number, beside?: boolean): string => `${beside === undefined ? "" : beside ? ".gs-beside " : ".gs-doc:not(.gs-beside) "}.gs-pass[data-pass="${d}"]`;
    const names: Record<string, string> = { "-2": "pr", "-1": "concepts", "0": "services", "1": "modules", "2": "files" };
    for (let d = PSEUDO_RANGE.min; d <= PSEUDO_RANGE.max; d++) {
      runs.push({ name: `pseudo-${names[String(d)]}`, hash: `v=pseudo&d=${d}`, inView: pass(d, false), expectDetail: d, codeRows: d >= 2, shot: true });
    }
    runs.push({ name: "pseudo-default", hash: "v=pseudo", inView: pass(-2), expectDetail: -2 });
    runs.push({ name: "pseudo-dark", hash: "v=pseudo&d=0", dark: true, shot: true });
    if (firstConcept) runs.push({ name: "pseudo-concept", hash: `v=pseudo&d=1${lens}`, expectConcept: firstConcept, expectDetail: 1, inView: pass(1) });
    runs.push({ name: "pseudo-click-zoom", hash: "v=pseudo&d=-2", tap: `${pass(-2)} .psb`, expectDetail: -1 });
    // = steps in a level at a time and stays at Files; − steps back out.
    runs.push({ name: "pseudo-keys-zoom", hash: "v=pseudo&d=-2", keys: ["=", "=", "=", "=", "=", "-"], expectDetail: 1 });
    runs.push({ name: "pseudo-files-key", hash: "v=pseudo", keys: ["5"], expectDetail: 2, inView: pass(2) });
    // The last changed file with something to show at Files: a link to it must scroll its stop into view.
    const shown = (n: PrGraph["nodes"][number]): boolean => {
      const f = changes?.files.find((x) => x.path === n.path);
      return Boolean((typeof n.pseudocode === "string" && n.pseudocode.trim()) || (f && !f.generated && f.lines.length));
    };
    const deep = data.nodes.filter((n) => n.level === 2 && n.path && n.status !== "unchanged" && shown(n)).pop();
    const attr = (s: string): string => s.replace(/["\\]/g, "\\$&");
    if (deep) runs.push({ name: "pseudo-deep-link", hash: `v=pseudo&d=2&s=${encodeURIComponent(deep.id)}`, inView: `${pass(2)} .gs-item[data-psn="${attr(deep.id)}"]` });
    // Enter on a concept's block steps into the next level, at that concept's first stop.
    const conceptBlock = data.concepts.find((c) => typeof c.pseudocode === "string" && c.pseudocode.trim());
    if (conceptBlock) runs.push({ name: "pseudo-concept-enter", hash: "v=pseudo&d=-1", enterOn: `${pass(-1)} .psb[data-psc="${attr(conceptBlock.id)}"]`, expectDetail: 0 });
    runs.push({ name: "pseudo-fold-diff", hash: "v=pseudo&d=2", click: ".pr.gap.fold, .pr.more", optional: true });
    // Code beside: the highlights' lines beside the whole PR, and each block's code beside its pseudocode.
    runs.push({ name: "beside-pr", hash: "v=pseudo&beside=1", inView: pass(-2, true), expectDetail: -2, shot: true });
    runs.push({ name: "beside-concepts", hash: "v=pseudo&d=-1&beside=1", inView: pass(-1, true), codeRows: true, shot: true });
    runs.push({ name: "beside-modules", hash: "v=pseudo&d=1&beside=1", inView: pass(1, true), codeRows: true, dark: true, shot: true });
    // Its switch and the P key keep the level; P from the Map opens Pseudocode on the whole PR with the code beside.
    runs.push({ name: "beside-switch", hash: "v=pseudo&d=1", tap: ".gs-bar [data-gs-beside]", expectView: "pseudo", expectBeside: true, expectDetail: 1, inView: pass(1, true) });
    runs.push({ name: "beside-key", hash: "v=pseudo&d=0&beside=1", keys: ["p"], expectView: "pseudo", expectBeside: false, expectDetail: 0, inView: pass(0, false) });
    runs.push({ name: "map-to-beside", hash: "v=map", keys: ["p"], expectView: "pseudo", expectBeside: true, expectDetail: -2, inView: pass(-2, true) });
    // Switching views: from the Map, Pseudocode opens on the whole PR; back on the Map the level comes into its range.
    runs.push({ name: "map-to-reader", hash: "v=map", keys: ["d"], expectView: "pseudo", expectDetail: -2, inView: pass(-2, false) });
    runs.push({ name: "reader-to-map", hash: "v=pseudo&d=-2", keys: ["m"], expectView: "map", expectDetail: mapLevels.min });
    runs.push({ name: "reader-pasted-link", hash: "v=pseudo", rehash: "v=pseudo&d=1&beside=1", expectView: "pseudo", expectBeside: true, expectDetail: 1, inView: pass(1, true) });
    // The Walkthrough and Pinned logic, and v=scroll from before them, are Pseudocode with the code beside.
    runs.push({ name: "legacy-scroll", hash: "v=scroll", expectView: "pseudo", expectBeside: true });
    runs.push({ name: "legacy-walk", hash: "v=walk&d=1", expectView: "pseudo", expectBeside: true, expectDetail: 1, inView: pass(1, true) });
    runs.push({ name: "legacy-pinned", hash: "v=pinned&d=-1", expectView: "pseudo", expectBeside: true, expectDetail: -1, inView: pass(-1, true) });
    // Pseudocode's retired Code level opens Files.
    runs.push({ name: "legacy-code", hash: "v=pseudo&d=3", expectView: "pseudo", expectDetail: 2, inView: pass(2) });
  }
  return runs;
}

interface ShownCodeRow {
  path: string;
  n: number;
  mark: DiffSign;
  text: string;
}

/** Runs in the page: the code blocks that show no rows and no fold, and every numbered row of the others. */
function scrapeCodeRows(): { empty: string[]; rows: ShownCodeRow[] } {
  const empty: string[] = [];
  const rows: ShownCodeRow[] = [];
  for (const fig of document.querySelectorAll(".psb.code")) {
    const path = fig.querySelector(".psb-h.path")?.getAttribute("title");
    const shown = fig.querySelectorAll(".pr.add, .pr.rem, .pr.ctx");
    if (!shown.length && !fig.querySelector(".pr.gap.fold, .pr.more")) empty.push(path || fig.querySelector(".psb-h")?.textContent || "a code block");
    if (!path) continue;
    for (const row of shown) {
      const n = row.querySelector(".pn")?.textContent?.trim();
      if (!n) continue;
      const mark = row.classList.contains("add") ? "+" : row.classList.contains("rem") ? "-" : " ";
      rows.push({ path, n: Number(n), mark, text: row.querySelector(".pt")?.textContent?.trim() ?? "" });
    }
  }
  return { empty, rows };
}

/** What a page's runs share: its data, where its screenshots go, and its files' numbered diff lines (filled as needed). */
interface PageCheck {
  data: PrGraph;
  changes: ChangeAnalysis | null;
  shots: string;
  numbered: Map<string, Map<number, DiffRow>>;
}

/** Each numbered row must be that line of its file's diff in the embedded change analysis. */
function codeRowProblems({ empty, rows }: { empty: string[]; rows: ShownCodeRow[] }, { changes, numbered: numberedLines }: PageCheck): string[] {
  const problems = empty.map((name) => `${name}: a code block with no rows and no fold`);
  for (const r of rows) {
    const f = changes?.files.find((x) => x.path === r.path);
    if (!f) continue;
    let at = numberedLines.get(r.path);
    if (!at) {
      at = new Map(diffRows(f.lines, { removed: f.status === "removed" }).flatMap((d) => (d.n === null ? [] : [[d.n, d] as const])));
      numberedLines.set(r.path, at);
    }
    const want = at.get(r.n);
    if (!want) problems.push(`${r.path}:${r.n} is not a line of the file's diff`);
    else if (want.t !== r.mark || want.text.trim() !== r.text) {
      problems.push(`${r.path}:${r.n} shows "${r.mark}${r.text.slice(0, 60)}", the diff has "${want.t}${want.text.trim().slice(0, 60)}"`);
    }
    if (problems.length > 20) break;
  }
  return problems;
}

async function exercise(p: Page, r: CheckRun, problems: string[], pc: PageCheck): Promise<number | null> {
  const ready = await p.evaluate(() => document.body.dataset.ready);
  if (ready && ready !== "1") problems.push(`page reported ready=${ready}: ${await p.evaluate(() => document.querySelector(".empty-stage")?.textContent ?? "")}`);
  if (r.rehash) {
    await p.evaluate((h: string) => {
      location.hash = h;
    }, r.rehash);
    await p.waitForTimeout(1200);
  }
  if (r.click && (!r.optional || (await p.$(r.click)))) {
    await p.click(r.click);
    await p.waitForTimeout(400);
    if (!(await p.evaluate(() => document.querySelector("#drawer.open .dr-b")?.textContent?.trim()))) problems.push(`clicking ${r.click} opened no diff`);
  }
  if (r.enterOn) {
    if (await p.$(r.enterOn)) {
      await p.focus(r.enterOn);
      await p.keyboard.press("Enter");
      await p.waitForTimeout(400);
      if (!(await p.evaluate(() => document.activeElement?.classList.contains("psb")))) problems.push("focus left the blocks after Enter");
    } else problems.push(`no ${r.enterOn} to press Enter on`);
  }
  if (r.tap) {
    await p.click(r.tap);
    await p.waitForTimeout(300);
  }
  for (const k of r.keys ?? []) {
    await p.keyboard.press(k);
    await p.waitForTimeout(120);
  }
  if (r.keys?.length || r.tap) await p.waitForTimeout(300); // a view switch lays out or draws its view
  if (r.expectView !== undefined) {
    const v = await p.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("v"));
    if (v !== r.expectView) problems.push(`expected v=${r.expectView}, the page is at v=${v}`);
  }
  if (r.expectDetail !== undefined) {
    const d = await p.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("d"));
    if (d !== String(r.expectDetail)) problems.push(`expected detail ${r.expectDetail} after zooming, the page is at ${d}`);
  }
  if (r.expectTheme !== undefined) {
    const t = await p.evaluate(() => document.documentElement.dataset.theme);
    if (t !== r.expectTheme) problems.push(`expected the ${r.expectTheme} theme, the page shows ${t}`);
  }
  if (r.expectConcept !== undefined) {
    const c = await p.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("c"));
    if (c !== r.expectConcept) problems.push(`expected concept ${r.expectConcept}, the page shows ${c}`);
  }
  if (r.expectBeside !== undefined) {
    const on = await p.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("beside") === "1");
    if (on !== r.expectBeside) problems.push(`expected Code beside ${r.expectBeside ? "on" : "off"}, the link has it ${on ? "on" : "off"}`);
  }
  await p.waitForTimeout(500);
  if (r.inView) {
    const seen = await p.evaluate((sel: string) => {
      const el = document.querySelector(sel);
      const box = document.querySelector("#alt") || document.scrollingElement;
      if (!el || !box) return null;
      const a = el.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      return a.bottom > b.top && a.top < b.bottom;
    }, r.inView);
    if (seen === null) problems.push(`no ${r.inView} on the page`);
    else if (!seen) problems.push(`${r.inView} is not scrolled into view`);
  }
  if (r.codeRows) problems.push(...codeRowProblems(await p.evaluate(scrapeCodeRows), pc));
  const { boxes, emptyNote } = await p.evaluate(() => ({
    boxes: document.body.dataset.boxes === undefined ? null : Number(document.body.dataset.boxes),
    emptyNote: [...document.querySelectorAll(".empty-filter, .gs-note")].some((el) => el.getClientRects().length && el.textContent?.trim()),
  }));
  if (boxes === 0 && !emptyNote) problems.push("draws no boxes and does not say that nothing matches");
  if (r.shot) await p.screenshot({ path: resolve(pc.shots, `${r.name}.png`) });
  return boxes;
}

export interface RunResult {
  name: string;
  /** Boxes the view drew (null when it does not report them). */
  boxes: number | null;
  problems: string[];
}
export interface CheckReport {
  file: string;
  shots: string;
  runs: RunResult[];
  failed: number;
}

/** A run's result as the command prints it. */
export function runLine(r: RunResult): string {
  return `${r.problems.length ? "FAIL" : "ok  "} ${r.name}${r.boxes === null ? "" : ` (${r.boxes} boxes)`}${r.problems.length ? `\n  ${r.problems.join("\n  ")}` : ""}`;
}

/** Loads a built review page in headless Chrome for every run planRuns gives it (see the top of this file). Uses the
 *  `chrome` session when given (and leaves it open), else starts and stops its own. Throws when the page embeds no
 *  graph, and ChromeUnavailable when Chrome cannot start. */
export async function checkReview(file: string, opts: { shots?: string; chrome?: ChromeSession; onRun?: (r: RunResult) => void } = {}): Promise<CheckReport> {
  const { graph: data, changes } = readPage(readFileSync(file, "utf8"));
  if (!data) throw new Error(`${file}: missing #pr-data script`);
  const shots = resolve(opts.shots ?? file.replace(/\.html$/, "") + "-shots");
  mkdirSync(shots, { recursive: true });
  const pc: PageCheck = { data, changes, shots, numbered: new Map() };
  const chrome = opts.chrome ?? (await openChrome());
  const results: RunResult[] = [];
  try {
    for (const r of planRuns(data, changes)) {
      const { page: p, close } = await chrome.page({ dark: r.dark });
      p.setDefaultTimeout(10000); // a control that is not there fails its run in 10 s
      const problems: string[] = [];
      p.on("console", (m) => {
        if (m.type() === "error" || m.type() === "warning") problems.push(`console.${m.type()}: ${m.text()}`);
      });
      p.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
      p.on("request", (q) => {
        if (!/^(file|data|blob|about):/.test(q.url())) problems.push(`request leaves the file: ${q.url()}`);
      });
      let boxes: number | null = null;
      // A page that does not load, or a step that throws, fails its own run; the other runs go on.
      try {
        await p.goto(`${pathToFileURL(file).href}#${r.hash}`, { timeout: 30000 }); // a big page's inline scripts take a while
        try {
          await p.waitForFunction(() => document.body && document.body.dataset.ready, null, { timeout: 15000 });
        } catch {
          problems.push("never finished its first render within 15 s");
        }
        boxes = await exercise(p, r, problems, pc);
      } catch (e) {
        problems.push(`the run stopped: ${String(e && (e as Error).message ? (e as Error).message : e).split("\n")[0]}`);
      } finally {
        await close();
      }
      const result = { name: r.name, boxes, problems };
      results.push(result);
      opts.onRun?.(result);
    }
  } finally {
    if (!opts.chrome) await chrome.close();
  }
  return { file, shots, runs: results, failed: results.filter((r) => r.problems.length).length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, strict: true, options: { shots: { type: "string" } } });
  } catch (e) {
    console.error(`${(e as Error).message}\nusage: node app/check.ts <review.html> [--shots <dir>]`);
    process.exit(2);
  }
  if (parsed.positionals.length !== 1) {
    console.error("usage: node app/check.ts <review.html> [--shots <dir>]");
    process.exit(2);
  }
  const chrome = await openChromeOrExit();
  let report: CheckReport | null = null;
  try {
    report = await checkReview(resolve(parsed.positionals[0]), { shots: parsed.values.shots, chrome, onRun: (r) => console.log(runLine(r)) });
  } catch (e) {
    console.error((e as Error).message);
  } finally {
    await chrome.close();
  }
  if (!report) process.exit(1);
  console.log(`${report.runs.length - report.failed}/${report.runs.length} clean · screenshots in ${report.shots}`);
  process.exit(report.failed ? 1 : 0);
}
