// Renders the built review in headless Chrome at 1440×900 and fails on anything a viewer would hit:
//   - Map and Lanes at every detail level, the Concepts level (d=-1) included, and each view in dark mode
//   - the filters (Changed only; one concept with Hide others)
//   - the tour over Map and over Lanes: its first key change, a walk through every step, in dark mode, at the Concepts
//     level, a link from before it moved into the views (v=tour) and the T key. Each must show the story rail and keep
//     tour=1 in the link; at every key change it reaches, the step's boxes must be lit at full strength with some other
//     box faded, at least half of them in the clear stage (right of Lanes' lane headers), none under the Map's
//     Overview minimap. Without the tour (the default Map, after T turns it off) no rail shows; Pseudocode, Patterns or
//     Migration hide the rail but keep tour=1 in the link.
//   - with a change analysis: Stack repeats (with the tour's first key change), Patterns with a file's (or a before ↔
//     after pair's) diff open, and Migration
//   - with pseudocode: the Pseudocode view at every level, in dark mode and under a concept lens; zooming in by a
//     click on a block, by the = − keys and by Enter on a concept's block (which also picks that concept); a link to
//     a selected file, whose block must be in view; and a click on a folded run, which must open the file's diff.
//     At Files and Code every code block must show rows or a fold, and its rows' line numbers, markers and text must
//     match the change analysis embedded in the page.
// A run fails on a console error or warning, a page error, any request that leaves the file, a page that never
// reports a successful first render, a view that draws no boxes without visibly saying that nothing matches, or a step
// of it that throws (a control it should click is missing).
// Usage: node app/check.ts <review.html> [--shots <dir>]   (default: <review>-shots next to the page)
// Needs playwright-core (`npm ci` in the skill folder) and Google Chrome.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Page } from "playwright-core";
import { requireChromeLaunchAccess } from "./lib/chrome-launch.ts";
import type { ChangeAnalysis } from "./lib/change-types.ts";
import type { PrGraph } from "./pr-graph.ts";

let chromium: typeof import("playwright-core").chromium;
try {
  ({ chromium } = await import("playwright-core"));
} catch {
  console.error(`playwright-core is missing: run \`npm ci\` in ${resolve(dirname(fileURLToPath(import.meta.url)), "..")}`);
  process.exit(2);
}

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
requireChromeLaunchAccess();
const file = resolve(parsed.positionals[0]);
const shots = resolve(parsed.values.shots ?? file.replace(/\.html$/, "") + "-shots");
mkdirSync(shots, { recursive: true });

const html = readFileSync(file, "utf8");
const dataMatch = html.match(/<script type="application\/json" id="pr-data">([\s\S]*?)<\/script>/);
if (!dataMatch) {
  console.error(`${file}: missing #pr-data script`);
  process.exit(1);
}
const data = JSON.parse(dataMatch[1]) as PrGraph;
const maxLevel = Math.max(...data.nodes.map((n) => n.level));
const firstConcept = data.concepts[0]?.id;
const steps = data.highlights.length + 2; // overview, the highlights, the full picture
const chm = html.match(/<script type="application\/json" id="pr-changes">([\s\S]*?)<\/script>/);
const changes = chm ? (JSON.parse(chm[1]) as ChangeAnalysis | null) : null;

interface CheckRun {
  name: string;
  hash: string;
  shot?: boolean;
  dark?: boolean;
  tour?: "on" | "off" | "kept";
  keys?: string[];
  walk?: boolean;
  expectView?: string;
  click?: string;
  optional?: boolean;
  tap?: string;
  expectDetail?: number;
  expectConcept?: string;
  codeRows?: boolean;
  inView?: string;
  enterOn?: string;
}

const runs: CheckRun[] = [];
for (const v of ["map", "lanes"]) {
  for (let d = -1; d <= maxLevel; d++) runs.push({ name: d < 0 ? `${v}-concepts` : `${v}-d${d}`, hash: `v=${v}&d=${d}`, shot: d < 0 });
  runs.push({ name: `${v}-default`, hash: `v=${v}`, shot: true, tour: "off" });
  runs.push({ name: `${v}-dark`, hash: `v=${v}`, dark: true, shot: v === "map" });
}
runs.push({ name: "map-changed-only", hash: "v=map&changed=1" });
if (firstConcept) runs.push({ name: "map-hide-others", hash: `v=map&c=${encodeURIComponent(firstConcept)}&hide=1` });
runs.push({ name: "lanes-fit", hash: "v=lanes", keys: ["f"], shot: true }); // the whole board, fitted to the width
runs.push({ name: "map-tour", hash: "v=map&tour=1", shot: true, tour: "on" });
for (const v of ["map", "lanes"]) {
  runs.push({ name: `${v}-tour-step1`, hash: `v=${v}&tour=1&step=1`, shot: true, tour: "on" });
  // Every key change on the way is checked as the walk reaches it; the walk ends on The full picture.
  runs.push({ name: `${v}-tour-walk`, hash: `v=${v}&tour=1`, keys: Array(steps).fill("ArrowRight") as string[], walk: true, tour: "on" });
}
runs.push({ name: "map-tour-dark", hash: "v=map&tour=1&step=1", dark: true, shot: true, tour: "on" });
runs.push({ name: "map-tour-concepts", hash: "v=map&tour=1&step=1&d=-1", shot: true, tour: "on" });
runs.push({ name: "tour-legacy", hash: "v=tour&step=1", tour: "on", expectView: "map" });
runs.push({ name: "tour-key", hash: "v=lanes", keys: ["t"], tour: "on", expectView: "lanes" });
runs.push({ name: "tour-key-off", hash: "v=map&tour=1&step=1", keys: ["t"], tour: "off", expectView: "map" });
const altView =
  typeof data.pr?.pseudocode === "string" && data.pr.pseudocode.trim()
    ? "pseudo"
    : changes && (changes.patterns.length || changes.pairs.length)
      ? "patterns"
      : changes?.migration?.swaps?.length
        ? "migration"
        : null;
if (altView) runs.push({ name: `tour-kept-in-${altView}`, hash: `v=${altView}&tour=1&step=1`, tour: "kept", expectView: altView });
if (changes?.stacks?.length) {
  runs.push({ name: "map-stacked", hash: "v=map&stack=1", shot: true });
  runs.push({ name: "map-stacked-files", hash: `v=map&stack=1&d=${Math.min(2, maxLevel)}`, shot: true });
  if (data.highlights.length) runs.push({ name: "map-stacked-tour", hash: `v=map&stack=1&d=${Math.min(2, maxLevel)}&tour=1&step=1`, shot: true, tour: "on" });
}
if (changes && (changes.patterns.length || changes.pairs.length)) {
  runs.push({ name: "patterns", hash: "v=patterns", shot: true });
  runs.push({ name: "patterns-dark", hash: "v=patterns", dark: true });
  // A pattern's file chip, or (with no named pattern) a ported config's before ↔ after row: either opens a diff.
  runs.push({ name: "patterns-diff", hash: "v=patterns", click: "[data-open^='file:'], [data-open^='pair:']", shot: true });
}
if (changes?.migration?.swaps?.length) runs.push({ name: "migration", hash: "v=migration", shot: true });
if (typeof data.pr?.pseudocode === "string" && data.pr.pseudocode.trim()) {
  const names: Record<string, string> = { "-2": "pr", "-1": "concepts", "0": "services", "1": "modules", "2": "files", "3": "code" };
  for (let d = -2; d <= 3; d++) runs.push({ name: `pseudo-${names[String(d)]}`, hash: `v=pseudo&d=${d}`, shot: true });
  runs.push({ name: "pseudo-dark", hash: "v=pseudo&d=0", dark: true, shot: true });
  if (firstConcept) runs.push({ name: "pseudo-concept", hash: `v=pseudo&d=1&c=${encodeURIComponent(firstConcept)}` });
  runs.push({ name: "pseudo-click-zoom", hash: "v=pseudo&d=-2", tap: ".psb", expectDetail: -1 });
  runs.push({ name: "pseudo-keys-zoom", hash: "v=pseudo&d=-2", keys: ["=", "=", "=", "=", "=", "-"], expectDetail: 2 });
  for (const r of runs) if (r.name === "pseudo-files" || r.name === "pseudo-code") r.codeRows = true;
  // The last changed file with something to show at Files: a link to it must scroll its block into view.
  const shown = (n: PrGraph["nodes"][number]): boolean => {
    const f = changes?.files.find((x) => x.path === n.path);
    return Boolean((typeof n.pseudocode === "string" && n.pseudocode.trim()) || (f && !f.generated && f.lines.length));
  };
  const deep = data.nodes.filter((n) => n.level === 2 && n.path && n.status !== "unchanged" && shown(n)).pop();
  if (deep) runs.push({ name: "pseudo-deep-link", hash: `v=pseudo&d=2&s=${encodeURIComponent(deep.id)}`, inView: ".psb.sel" });
  const conceptBlock = data.concepts.find((c) => typeof c.pseudocode === "string" && c.pseudocode.trim());
  if (conceptBlock) {
    runs.push({ name: "pseudo-concept-enter", hash: "v=pseudo&d=-1", enterOn: `.psb[data-psc="${conceptBlock.id}"]`, expectDetail: 0, expectConcept: conceptBlock.id });
  }
  runs.push({ name: "pseudo-fold-diff", hash: "v=pseudo&d=3", click: ".pr.gap.fold, .pr.more", optional: true });
}

interface TourCheckArgs {
  highlights: number;
  view?: string;
  tour?: "on" | "off" | "kept";
}

/** Runs in the page: the tour as the run expects it. "on": the story rail shows over Map or Lanes with tour=1 in the
 *  link, and at a key change the step's lit boxes (.is-focus; its cards when it lights any) are at full strength while
 *  some other box is faded, at least half of them lie mostly inside the clear stage (right of Lanes' lane headers) and
 *  none lies mostly under the Map's Overview minimap. "off": no rail and no tour=1. "kept": no rail, tour=1 kept.
 *  Returns the problems, each naming the step. */
function checkTour({ highlights, view, tour }: TourCheckArgs): string[] {
  const problems: string[] = [];
  const h = new URLSearchParams(location.hash.slice(1));
  const rail = document.querySelector("#rail");
  const railShown = !!rail && rail.getClientRects().length > 0 && rail.getBoundingClientRect().width >= 1;
  if (view && h.get("v") !== view) problems.push(`expected v=${view}, the page is at v=${h.get("v")}`);
  if (tour !== "on") {
    if (railShown) problems.push("the story rail shows with the tour off or hidden");
    if (tour === "kept" && h.get("tour") !== "1") problems.push(`the link has tour=${h.get("tour")}, not tour=1 (kept for Map and Lanes)`);
    if (tour === "off" && h.get("tour") === "1") problems.push("the link still has tour=1");
    return problems;
  }
  if (!railShown) problems.push("the story rail is not shown");
  if (h.get("tour") !== "1") problems.push(`the link has tour=${h.get("tour")}, not tour=1`);
  if (!["map", "lanes"].includes(h.get("v") ?? "")) problems.push(`the tour shows over v=${h.get("v")}, not Map or Lanes`);
  const step = Number(h.get("step") || 0);
  if (step < 1 || step > highlights) return problems;
  const at = `step ${step}`;
  const stage = document.querySelector("#stage")!.getBoundingClientRect();
  const lrail = document.querySelector("#lrail");
  const clear = { left: stage.left, top: stage.top, right: stage.right, bottom: stage.bottom };
  if (lrail && lrail.getClientRects().length) clear.left = Math.max(clear.left, lrail.getBoundingClientRect().right);
  const kp = document.querySelector("#kp.on");
  const kb = kp ? kp.getBoundingClientRect() : null;
  type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number };
  /** The share of box b inside rectangle c. */
  const share = (b: Rect, c: { left: number; top: number; right: number; bottom: number }): number => {
    const w = Math.min(b.right, c.right) - Math.max(b.left, c.left);
    const hh = Math.min(b.bottom, c.bottom) - Math.max(b.top, c.top);
    return w > 0 && hh > 0 ? (w * hh) / Math.max(1, b.width * b.height) : 0;
  };
  /** A box's drawn strength: its emphasis layer (first child) and everything around it up to the canvas. */
  const strength = (el: Element): number => {
    let o = 1;
    for (let e: Element | null = el.firstElementChild || el; e && e.id !== "canvas"; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
    return o;
  };
  const litAll = [...document.querySelectorAll("#canvas .is-focus")];
  if (!litAll.length) return [...problems, `${at} lights no box`];
  const litCards = litAll.filter((el) => el.classList.contains("card"));
  const lit = litCards.length ? litCards : litAll;
  // A box's own outline (its body rect), not its group, which a long hidden label can widen.
  const boxes = lit.map((el) => (el.querySelector("rect.body, rect.fbody") || el).getBoundingClientRect()).filter((b) => b.width > 0 && b.height > 0);
  const seen = boxes.filter((b) => share(b, clear) >= 0.5).length;
  if (seen < Math.max(1, Math.ceil(boxes.length / 2))) problems.push(`${at}: only ${seen} of its ${boxes.length} lit boxes are in view`);
  if (kb) {
    const under = boxes.filter((b) => share(b, kb) >= 0.5).length;
    if (under) problems.push(`${at}: ${under} lit box${under === 1 ? " is" : "es are"} under the Overview minimap`);
  }
  // Under a concept lens a step's boxes outside it stay dim on purpose.
  if (!h.get("c")) {
    const faint = lit.filter((el) => strength(el) < 0.9).length;
    if (faint) problems.push(`${at}: ${faint} lit box${faint === 1 ? " is" : "es are"} faded`);
  }
  const others = [...document.querySelectorAll("#canvas .card:not(.is-focus)")];
  if (others.length && !others.some((el) => strength(el) < 0.9)) problems.push(`${at} fades no other box`);
  return problems;
}

/** Runs in the page: every code block shows rows or a fold, and each numbered row matches the embedded diff. */
function checkCodeRows(): string[] {
  const el = document.querySelector("#pr-changes");
  const ch = el ? (JSON.parse(el.textContent ?? "null") as ChangeAnalysis | null) : null;
  const byPath = new Map((ch ? ch.files : []).map((f) => [f.path, f]));
  const numbered = new Map<string, Map<number, { s: string; t: string }>>();
  const linesOf = (path: string): Map<number, { s: string; t: string }> => {
    const cached = numbered.get(path);
    if (cached) return cached;
    const f = byPath.get(path);
    const at = new Map<number, { s: string; t: string }>();
    let base = 0;
    let head = 0;
    for (const [s, t] of f ? f.lines : []) {
      if (s === "@") {
        const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(t);
        if (m) {
          base = Number(m[1]);
          head = Number(m[2]);
        }
      } else if (s === "+" || s === " " || s === "-") {
        if (s !== "-") at.set(head, { s, t });
        else if (f?.status === "removed") at.set(base, { s, t });
        if (s !== "+") base++;
        if (s !== "-") head++;
      }
    }
    numbered.set(path, at);
    return at;
  };
  const problems: string[] = [];
  for (const fig of document.querySelectorAll(".psb.code")) {
    const path = fig.querySelector(".psb-h.path")?.getAttribute("title");
    const rows = fig.querySelectorAll(".pr.add, .pr.rem, .pr.ctx");
    const name = path || fig.querySelector(".psb-h")?.textContent || "a code block";
    if (!rows.length && !fig.querySelector(".pr.gap.fold, .pr.more")) problems.push(`${name}: a code block with no rows and no fold`);
    if (!path || !byPath.has(path)) continue;
    const at = linesOf(path);
    for (const row of rows) {
      const n = row.querySelector(".pn")?.textContent?.trim();
      if (!n) continue;
      const want = at.get(Number(n));
      const mark = row.classList.contains("add") ? "+" : row.classList.contains("rem") ? "-" : " ";
      const text = row.querySelector(".pt")?.textContent?.trim() ?? "";
      if (!want) problems.push(`${path}:${n} is not a line of the file's diff`);
      else if (want.s !== mark || want.t.trim() !== text) {
        problems.push(`${path}:${n} shows "${mark}${text.slice(0, 60)}", the diff has "${want.s}${want.t.trim().slice(0, 60)}"`);
      }
      if (problems.length > 20) return problems;
    }
  }
  return problems;
}

async function exercise(p: Page, r: CheckRun, problems: string[]): Promise<number | null> {
  const ready = await p.evaluate(() => document.body.dataset.ready);
  if (ready && ready !== "1") problems.push(`page reported ready=${ready}: ${await p.evaluate(() => document.querySelector(".empty-stage")?.textContent ?? "")}`);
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
  const tourArgs: TourCheckArgs = { highlights: data.highlights.length, view: r.expectView, tour: r.tour };
  const add = (xs: string[]): void => {
    xs.forEach((x) => {
      if (!problems.includes(x)) problems.push(x);
    });
  };
  for (const k of r.keys ?? []) {
    await p.keyboard.press(k);
    await p.waitForTimeout(r.walk ? 1400 : 120);
    if (r.walk) add(await p.evaluate(checkTour, tourArgs));
  }
  if (r.expectDetail !== undefined) {
    const d = await p.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("d"));
    if (d !== String(r.expectDetail)) problems.push(`expected detail ${r.expectDetail} after zooming, the page is at ${d}`);
  }
  if (r.expectConcept !== undefined) {
    const c = await p.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("c"));
    if (c !== r.expectConcept) problems.push(`expected concept ${r.expectConcept}, the page shows ${c}`);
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
  if (r.codeRows) problems.push(...(await p.evaluate(checkCodeRows)));
  if (r.tour) add(await p.evaluate(checkTour, tourArgs));
  const { boxes, emptyNote } = await p.evaluate(() => ({
    boxes: document.body.dataset.boxes === undefined ? null : Number(document.body.dataset.boxes),
    emptyNote: [...document.querySelectorAll(".empty-filter, .ps-empty")].some((el) => el.getClientRects().length && el.textContent?.trim()),
  }));
  if (boxes === 0 && !emptyNote) problems.push("draws no boxes and does not say that nothing matches");
  if (r.shot) await p.screenshot({ path: join(shots, `${r.name}.png`) });
  return boxes;
}

const browser = await chromium.launch({ channel: "chrome" });
let failed = 0;
try {
  for (const r of runs) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: r.dark ? "dark" : "light" });
    const p = await ctx.newPage();
    p.setDefaultTimeout(10000); // a control that is not there fails its run in 10 s
    const problems: string[] = [];
    p.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") problems.push(`console.${m.type()}: ${m.text()}`);
    });
    p.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
    p.on("request", (q) => {
      if (!/^(file|data|blob|about):/.test(q.url())) problems.push(`request leaves the file: ${q.url()}`);
    });
    await p.goto(`${pathToFileURL(file).href}#${r.hash}`);
    try {
      await p.waitForFunction(() => document.body && document.body.dataset.ready, null, { timeout: 15000 });
    } catch {
      problems.push("never finished its first render within 15 s");
    }
    let boxes: number | null = null;
    try {
      boxes = await exercise(p, r, problems);
    } catch (e) {
      problems.push(`the run stopped: ${String(e && (e as Error).message ? (e as Error).message : e).split("\n")[0]}`);
    }
    await ctx.close();
    if (problems.length) failed++;
    console.log(`${problems.length ? "FAIL" : "ok  "} ${r.name}${boxes === null ? "" : ` (${boxes} boxes)`}${problems.length ? `\n  ${problems.join("\n  ")}` : ""}`);
  }
} finally {
  await browser.close();
}
console.log(`${runs.length - failed}/${runs.length} clean · screenshots in ${shots}`);
process.exit(failed ? 1 : 0);
