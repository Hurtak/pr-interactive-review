// Reads files at the PR's commits: from the local checkout recorded in pr.json when it has the commit, otherwise
// from GitHub's contents API. Used by graph-kit (to find evidence lines) and validate (to confirm them).
import { execFileSync } from "node:child_process";

const cache = new Map();

/** File text at `side` ("head" → pr.headSha, "base" → pr.baseSha), or null when the file does not exist there. */
export function readAt(pr, side, path) {
  const sha = side === "base" ? pr.baseSha : pr.headSha;
  if (!sha) throw new Error(`pr.json has no ${side === "base" ? "baseSha" : "headSha"}; run scripts/fetch.mjs`);
  const key = `${sha}:${path}`;
  if (cache.has(key)) return cache.get(key);
  let text = null;
  if (pr.checkout) {
    try {
      text = execFileSync("git", ["-C", pr.checkout, "show", `${sha}:${path}`], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      text = null; // missing locally or missing at that commit; GitHub decides below
    }
  }
  if (text === null) {
    const encoded = path.split("/").map(encodeURIComponent).join("/");
    try {
      text = execFileSync("gh", ["api", `repos/${pr.repo}/contents/${encoded}?ref=${sha}`, "-H", "Accept: application/vnd.github.raw"], {
        encoding: "utf8",
        maxBuffer: 64 << 20,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      text = null;
    }
  }
  cache.set(key, text);
  return text;
}

/** Does `text` occur on line `line` of the file, or within `slack` lines of it? */
export function lineHas(fileText, line, text, slack = 3) {
  const lines = fileText.split(/\r?\n/);
  for (let i = Math.max(0, line - 1 - slack); i <= Math.min(lines.length - 1, line - 1 + slack); i++) if (lines[i].includes(text)) return true;
  return false;
}
