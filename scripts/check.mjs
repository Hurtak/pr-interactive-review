// Renders the built review in headless Chrome at 1440×900 and fails on anything a viewer would hit:
//   - Map, Lanes and Tour at every detail level, the Concepts level (d=-1) included, and each view in dark mode
//   - the filters (Changed only; one concept with Hide others), and stepping through the whole Tour
//   - with a change analysis: Stack repeats, Patterns with a file's diff open, and Migration
//   - with pseudocode: the Pseudocode view at every level, in dark mode and under a concept lens; zooming in by a
//     click on a block, by the = − keys and by Enter on a concept's block (which also picks that concept); a link to
//     a selected file, whose block must be in view; and a click on a folded run, which must open the file's diff.
//     At Files and Code every code block must show rows or a fold, and its rows' line numbers, markers and text must
//     match the change analysis embedded in the page.
// A run fails on a console error or warning, a page error, any request that leaves the file, a page that never
// reports a successful first render, or a view that draws no boxes without visibly saying that nothing matches.
// Usage: node check.mjs <review.html> [--shots <dir>]   (default: <review>-shots next to the page)
// Needs playwright-core (`npm install` in the skill folder) and Google Chrome.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

let chromium;
try {
  ({ chromium } = await import("playwright-core"));
} catch {
  console.error(`playwright-core is missing: run \`npm install\` in ${resolve(dirname(fileURLToPath(import.meta.url)), "..")}`);
  process.exit(2);
}

let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, strict: true, options: { shots: { type: "string" } } });
} catch (e) {
  console.error(`${e.message}\nusage: node check.mjs <review.html> [--shots <dir>]`);
  process.exit(2);
}
if (parsed.positionals.length !== 1) {
  console.error("usage: node check.mjs <review.html> [--shots <dir>]");
  process.exit(2);
}
const file = resolve(parsed.positionals[0]);
const shots = resolve(parsed.values.shots ?? file.replace(/\.html$/, "") + "-shots");
mkdirSync(shots, { recursive: true });

const html = readFileSync(file, "utf8");
const data = JSON.parse(html.match(/<script type="application\/json" id="pr-data">([\s\S]*?)<\/script>/)[1]);
const maxLevel = Math.max(...data.nodes.map((n) => n.level));
const firstConcept = data.concepts[0]?.id;
const steps = data.highlights.length + 2; // overview, the highlights, the full picture
const chm = html.match(/<script type="application\/json" id="pr-changes">([\s\S]*?)<\/script>/);
const changes = chm ? JSON.parse(chm[1]) : null;

const runs = [];
for (const v of ["map", "lanes", "tour"]) {
  for (let d = -1; d <= maxLevel; d++) runs.push({ name: d < 0 ? `${v}-concepts` : `${v}-d${d}`, hash: `v=${v}&d=${d}`, shot: d < 0 });
  runs.push({ name: `${v}-default`, hash: `v=${v}`, shot: true });
  runs.push({ name: `${v}-dark`, hash: `v=${v}`, dark: true, shot: v === "map" });
}
runs.push({ name: "map-changed-only", hash: "v=map&changed=1" });
if (firstConcept) runs.push({ name: "map-hide-others", hash: `v=map&c=${encodeURIComponent(firstConcept)}&hide=1` });
runs.push({ name: "lanes-fit", hash: "v=lanes", keys: ["f"], shot: true }); // the whole board, fitted to the width
runs.push({ name: "tour-step1", hash: "v=tour&step=1", shot: true });
runs.push({ name: "tour-walk", hash: "v=tour", keys: Array(steps).fill("ArrowRight") });
if (changes?.stacks?.length) {
  runs.push({ name: "map-stacked", hash: "v=map&stack=1", shot: true });
  runs.push({ name: "map-stacked-files", hash: `v=map&stack=1&d=${Math.min(2, maxLevel)}`, shot: true });
}
if (changes && (changes.patterns.length || changes.autos.length)) {
  runs.push({ name: "patterns", hash: "v=patterns", shot: true });
  runs.push({ name: "patterns-dark", hash: "v=patterns", dark: true });
  runs.push({ name: "patterns-diff", hash: "v=patterns", click: "[data-open^='file:']", shot: true });
}
if (changes?.migration?.swaps?.length) runs.push({ name: "migration", hash: "v=migration", shot: true });
if (typeof data.pr?.pseudocode === "string" && data.pr.pseudocode.trim()) {
  const names = { "-2": "pr", "-1": "concepts", 0: "services", 1: "modules", 2: "files", 3: "code" };
  for (let d = -2; d <= 3; d++) runs.push({ name: `pseudo-${names[d]}`, hash: `v=pseudo&d=${d}`, shot: true });
  runs.push({ name: "pseudo-dark", hash: "v=pseudo&d=0", dark: true, shot: true });
  if (firstConcept) runs.push({ name: "pseudo-concept", hash: `v=pseudo&d=1&c=${encodeURIComponent(firstConcept)}` });
  runs.push({ name: "pseudo-click-zoom", hash: "v=pseudo&d=-2", tap: ".psb", expectDetail: -1 });
  runs.push({ name: "pseudo-keys-zoom", hash: "v=pseudo&d=-2", keys: ["=", "=", "=", "=", "=", "-"], expectDetail: 2 });
  for (const r of runs) if (r.name === "pseudo-files" || r.name === "pseudo-code") r.codeRows = true;
  // The last changed file with something to show at Files: a link to it must scroll its block into view.
  const shown = (n) => {
    const f = changes?.files.find((x) => x.path === n.path);
    return (typeof n.pseudocode === "string" && n.pseudocode.trim()) || (f && !f.generated && f.lines.length);
  };
  const deep = data.nodes.filter((n) => n.level === 2 && n.path && n.status !== "unchanged" && shown(n)).pop();
  if (deep) runs.push({ name: "pseudo-deep-link", hash: `v=pseudo&d=2&s=${encodeURIComponent(deep.id)}`, inView: ".psb.sel" });
  const conceptBlock = data.concepts.find((c) => typeof c.pseudocode === "string" && c.pseudocode.trim());
  if (conceptBlock)
    runs.push({ name: "pseudo-concept-enter", hash: "v=pseudo&d=-1", enterOn: `.psb[data-psc="${conceptBlock.id}"]`, expectDetail: 0, expectConcept: conceptBlock.id });
  runs.push({ name: "pseudo-fold-diff", hash: "v=pseudo&d=3", click: ".pr.gap.fold, .pr.more", optional: true });
}

/** Runs in the page: every code block shows rows or a fold, and each numbered row is that line of the file's diff, as
 *  numbered from the change analysis here rather than by the page's own code. Returns the problems found. */
function checkCodeRows() {
  const el = document.querySelector("#pr-changes");
  const ch = el ? JSON.parse(el.textContent) : null;
  const byPath = new Map((ch ? ch.files : []).map((f) => [f.path, f]));
  const numbered = new Map();
  const linesOf = (path) => {
    if (numbered.has(path)) return numbered.get(path);
    const f = byPath.get(path);
    const at = new Map();
    let base = 0;
    let head = 0;
    for (const [s, t] of f ? f.lines : []) {
      if (s === "@") {
        const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(t);
        if (m) (base = Number(m[1])), (head = Number(m[2]));
      } else if (s === "+" || s === " " || s === "-") {
        // Numbered like the file after the PR; a deleted file keeps its old numbers.
        if (s !== "-") at.set(head, { s, t });
        else if (f.status === "removed") at.set(base, { s, t });
        if (s !== "+") base++;
        if (s !== "-") head++;
      }
    }
    numbered.set(path, at);
    return at;
  };
  const problems = [];
  for (const fig of document.querySelectorAll(".psb.code")) {
    const path = fig.querySelector(".psb-h.path")?.getAttribute("title");
    const rows = fig.querySelectorAll(".pr.add, .pr.rem, .pr.ctx");
    const name = path || fig.querySelector(".psb-h")?.textContent || "a code block";
    if (!rows.length && !fig.querySelector(".pr.gap.fold, .pr.more")) problems.push(`${name}: a code block with no rows and no fold`);
    if (!path || !byPath.has(path)) continue;
    const at = linesOf(path);
    for (const row of rows) {
      const n = row.querySelector(".pn")?.textContent.trim();
      if (!n) continue;
      const want = at.get(Number(n));
      const mark = row.classList.contains("add") ? "+" : row.classList.contains("rem") ? "-" : " ";
      const text = row.querySelector(".pt")?.textContent.trim() ?? "";
      if (!want) problems.push(`${path}:${n} is not a line of the file's diff`);
      else if (want.s !== mark || want.t.trim() !== text) problems.push(`${path}:${n} shows "${mark}${text.slice(0, 60)}", the diff has "${want.s}${want.t.trim().slice(0, 60)}"`);
      if (problems.length > 20) return problems;
    }
  }
  return problems;
}

const browser = await chromium.launch({ channel: "chrome" });
let failed = 0;
try {
  for (const r of runs) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: r.dark ? "dark" : "light" });
    const p = await ctx.newPage();
    const problems = [];
    p.on("console", (m) => (m.type() === "error" || m.type() === "warning") && problems.push(`console.${m.type()}: ${m.text()}`));
    p.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
    p.on("request", (q) => !/^(file|data|blob|about):/.test(q.url()) && problems.push(`request leaves the file: ${q.url()}`));
    await p.goto(`${pathToFileURL(file).href}#${r.hash}`);
    try {
      await p.waitForFunction(() => document.body && document.body.dataset.ready, null, { timeout: 15000 });
    } catch {
      problems.push("never finished its first render within 15 s");
    }
    const ready = await p.evaluate(() => document.body.dataset.ready);
    if (ready && ready !== "1") problems.push(`page reported ready=${ready}: ${await p.evaluate(() => document.querySelector(".empty-stage")?.textContent ?? "")}`);
    if (r.click && (!r.optional || (await p.$(r.click)))) {
      await p.click(r.click);
      await p.waitForTimeout(400);
      if (!(await p.evaluate(() => document.querySelector("#drawer.open .dr-b")?.textContent.trim()))) problems.push(`clicking ${r.click} opened no diff`);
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
      const seen = await p.evaluate((sel) => {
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
    const { boxes, emptyNote } = await p.evaluate(() => ({
      boxes: document.body.dataset.boxes === undefined ? null : Number(document.body.dataset.boxes),
      emptyNote: [...document.querySelectorAll(".empty-filter, .ps-empty")].some((el) => el.getClientRects().length && el.textContent.trim()),
    }));
    if (boxes === 0 && !emptyNote) problems.push("draws no boxes and does not say that nothing matches");
    if (r.shot) await p.screenshot({ path: join(shots, `${r.name}.png`) });
    await ctx.close();
    if (problems.length) failed++;
    console.log(`${problems.length ? "FAIL" : "ok  "} ${r.name}${boxes === null ? "" : ` (${boxes} boxes)`}${problems.length ? `\n  ${problems.join("\n  ")}` : ""}`);
  }
} finally {
  await browser.close();
}
console.log(`${runs.length - failed}/${runs.length} clean · screenshots in ${shots}`);
process.exit(failed ? 1 : 0);
