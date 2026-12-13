// Inlines the ELK layout engine (elkjs), the Vite-built browser bundle (app/page/dist/app.js), a graph and its
// change analysis into app/page/template.html, giving one self-contained page; readPage reads the graph and the change
// analysis back out of such a page.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { altModes, type Mode } from "../page/nav.ts";
import type { PrGraph } from "../pr-graph.ts";
import type { ChangeAnalysis } from "./change-types.ts";

const skill = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pageDir = join(skill, "app", "page");
const distDir = join(pageDir, "dist");
const bundlePath = join(distDir, "app.js");

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "dist" || entry.name === "node_modules") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

function pageSources(): string[] {
  return [
    ...collectTsFiles(pageDir),
    join(skill, "app", "pr-graph.ts"),
    join(skill, "app", "lib", "change-types.ts"),
    join(skill, "app", "lib", "change-rules.ts"),
    join(skill, "app", "lib", "diff-hunks.ts"),
    join(skill, "vite.config.ts"),
    join(skill, "tsconfig.json"),
    join(pageDir, "tsconfig.json"),
    join(skill, "package-lock.json"),
  ];
}

function mtimeOf(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

function resolveViteBin(): string {
  try {
    const pkg = createRequire(join(skill, "package.json")).resolve("vite/package.json");
    return join(dirname(pkg), "bin", "vite.js");
  } catch {
    throw new Error(`vite is missing: run \`npm ci\` in ${skill}`);
  }
}

/** Ensures the browser bundle is at least as new as its TypeScript sources, building atomically in a temp dir if needed. */
export function ensurePageBundle(): string {
  const bundleMtime = mtimeOf(bundlePath);
  const fresh =
    bundleMtime !== null &&
    pageSources().every((src) => {
      const m = mtimeOf(src);
      return m === null || m <= bundleMtime;
    });
  if (fresh) {
    try {
      return readFileSync(bundlePath, "utf8");
    } catch {
      // Removed concurrently; rebuild below.
    }
  }
  const viteBin = resolveViteBin();
  const tmp = mkdtempSync(join(tmpdir(), "pr-review-bundle-"));
  try {
    const outDir = join(tmp, "dist");
    const cacheDir = join(tmp, "cache");
    execFileSync(process.execPath, [viteBin, "build", "--configLoader", "native", "--outDir", outDir, "--logLevel", "warn"], {
      cwd: skill,
      env: { ...process.env, PR_REVIEW_VITE_CACHE_DIR: cacheDir },
      stdio: "inherit",
    });
    const js = readFileSync(join(outDir, "app.js"), "utf8");
    try {
      mkdirSync(distDir, { recursive: true });
      const staged = join(distDir, `.app.${process.pid}.${Date.now()}.tmp.js`);
      writeFileSync(staged, js);
      renameSync(staged, bundlePath);
    } catch {
      // Skill directory may be read-only; return the freshly built bundle directly without caching on disk.
    }
    return js;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function elkSource(): string {
  try {
    return readFileSync(createRequire(join(skill, "package.json")).resolve("elkjs/lib/elk.bundled.js"), "utf8");
  } catch {
    throw new Error(`elkjs is missing: run \`npm ci\` in ${skill}`);
  }
}

const scriptSafe = (js: string): string => js.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
const ESC_MAP: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const esc = (s: unknown): string => String(s).replace(/[&<>"]/g, (c) => ESC_MAP[c]);

/** The <script type="application/json"> elements that carry the data (the page reads them in app/page/core.ts). */
const DATA_SCRIPT = "pr-data";
const CHANGES_SCRIPT = "pr-changes";
const jsonScript = (html: string, id: string): string | null =>
  html.match(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`))?.[1] ?? null;

/** The graph and change analysis a page from renderPage embeds; null for what it lacks. Script text cannot end early:
 *  renderPage escapes every "<" in the JSON. */
export function readPage(html: string): { graph: PrGraph | null; changes: ChangeAnalysis | null } {
  const data = jsonScript(html, DATA_SCRIPT);
  const changes = jsonScript(html, CHANGES_SCRIPT);
  return { graph: data === null ? null : (JSON.parse(data) as PrGraph), changes: changes === null ? null : (JSON.parse(changes) as ChangeAnalysis | null) };
}

/** Inlines ELK, the built page bundle, graph JSON and optional change analysis into one standalone HTML page. `start`:
 *  the view the page opens on when its link names none (body[data-start]); it must be one the page offers. */
export function renderPage(graph: Partial<PrGraph> & { pr?: Partial<PrGraph["pr"]> }, changes: ChangeAnalysis | null = null, start: Mode = "map"): string {
  const views: Mode[] = ["map", ...altModes(graph, changes)];
  if (!views.includes(start)) throw new Error(`the page has no ${start} view (it offers ${views.join(", ")})`);
  const replacements: Record<string, () => string> = {
    elk: () => scriptSafe(elkSource()),
    app: () => scriptSafe(ensurePageBundle()),
    data: () => JSON.stringify(graph).replace(/</g, "\\u003c"), // keeps "</script>" and "<!--" in graph text inert
    changes: () => JSON.stringify(changes).replace(/</g, "\\u003c"),
  };
  return readFileSync(join(pageDir, "template.html"), "utf8")
    .replace("<body>", start === "map" ? "<body>" : `<body data-start="${start}">`)
    .replace(/\/\*@inline:(elk|app|data|changes)\*\//g, (_, key: string) => replacements[key]())
    .replace(/<title>[^<]*<\/title>/, () => `<title>#${esc(graph.pr?.number)} · ${esc(graph.pr?.title)}</title>`);
}
