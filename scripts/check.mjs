// Renders the built review in headless Chrome at 1440×900 and fails on anything a viewer would hit:
//   - Map, Lanes and Tour at every detail level, the Concepts level (d=-1) included, and each view in dark mode
//   - the filters (Changed only; one concept with Hide others), and stepping through the whole Tour
//   - with a change analysis: Stack repeats, Patterns with a file's diff open, and Migration
//   - with pseudocode: the Pseudocode view at every level, in dark mode and under a concept lens, and zooming in by a
//     click on a block and by the = − keys
// A run fails on a console error or warning, a page error, any request that leaves the file, a page that never
// reports a successful first render, or a view that draws no boxes without saying that nothing matches.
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
    if (r.click) {
      await p.click(r.click);
      await p.waitForTimeout(400);
      if (!(await p.evaluate(() => document.querySelector("#drawer.open .dr-b")))) problems.push(`clicking ${r.click} opened no drawer`);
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
    await p.waitForTimeout(500);
    const { boxes, emptyNote } = await p.evaluate(() => ({
      boxes: document.body.dataset.boxes === undefined ? null : Number(document.body.dataset.boxes),
      emptyNote: Boolean(document.querySelector(".empty-filter")),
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
