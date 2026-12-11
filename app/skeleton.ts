// Derives the factual part of the graph from W/pr.json and W/pr.diff: areas (level 0), proposed modules (level 1),
// every changed file (level 2) with GitHub's status and line counts, default concepts, and ranked symbol candidates.
// Writes W/skeleton.json and prints an outline to plan from.
// Usage: node app/skeleton.ts <work dir>
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { buildSkeleton } from "./graph-kit.ts";
import { loadWork } from "./lib/snapshot.ts";
import type { Node, Status } from "./pr-graph.ts";

const { positionals } = parseArgs({ allowPositionals: true, strict: true, options: {} });
if (positionals.length !== 1) {
  console.error("usage: node app/skeleton.ts <work dir>");
  process.exit(2);
}
const W = positionals[0];
const { pr, diff } = loadWork(W);
const sk = buildSkeleton(pr, diff);
writeFileSync(join(W, "skeleton.json"), JSON.stringify(sk, null, 2) + "\n");

const kids = (id: string | null): Node[] => sk.nodes.filter((n) => n.parent === id);
const glyph: Record<Status, string> = { added: "+", removed: "−", modified: "~", unchanged: "·" };
for (const area of kids(null)) {
  console.log(`${glyph[area.status]} ${area.id}  [${area.kind}]  ${area.summary}`);
  for (const mod of kids(area.id)) {
    console.log(`  ${glyph[mod.status]} ${mod.id}`);
    for (const f of kids(mod.id)) {
      const cands = (f.path ? sk.symbols[f.path] ?? [] : []).slice(0, 5).map((s) => `${s.name} (${s.changed})`).join(", ");
      const added = f.lines?.added ?? 0;
      const removed = f.lines?.removed ?? 0;
      console.log(
        `    ${glyph[f.status]} ${f.path}  +${added} −${removed}${f.previousPath ? `  (was ${f.previousPath})` : ""}${cands ? `\n        symbols: ${cands}` : ""}`,
      );
    }
  }
}
console.log(`\n${sk.nodes.length} nodes · wrote ${join(W, "skeleton.json")}`);
