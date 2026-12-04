// Inlines the ELK layout engine (the elkjs package), core.js, app.js (the UI), a graph and its change analysis into
// assets/template.html, giving one self-contained page.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const skill = join(dirname(fileURLToPath(import.meta.url)), "..");
const asset = (name) => readFileSync(join(skill, "assets", name), "utf8");
function elkSource() {
  try {
    return readFileSync(createRequire(join(skill, "package.json")).resolve("elkjs/lib/elk.bundled.js"), "utf8");
  } catch {
    throw new Error(`elkjs is missing: run \`npm install\` in ${skill}`);
  }
}
const scriptSafe = (js) => js.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** @param changes the change analysis from changes.mjs, or null (the page then omits Patterns, Migration and stacks) */
export function renderPage(graph, changes = null) {
  const replacements = {
    elk: () => scriptSafe(elkSource()),
    core: () => scriptSafe(asset("core.js")),
    app: () => scriptSafe(asset("app.js")),
    data: () => JSON.stringify(graph).replace(/</g, "\\u003c"), // keeps "</script>" and "<!--" in graph text inert
    changes: () => JSON.stringify(changes).replace(/</g, "\\u003c"),
  };
  return asset("template.html")
    .replace(/\/\*@inline:(elk|core|app|data|changes)\*\//g, (_, key) => replacements[key]())
    .replace(/<title>[^<]*<\/title>/, () => `<title>#${esc(graph.pr?.number)} · ${esc(graph.pr?.title)}</title>`);
}
