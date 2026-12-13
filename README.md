# Interactive PR Review

Turn a GitHub pull request into one offline HTML file. Map shows the changed parts of the system and the connections between them, from concepts down to individual symbols. Pseudocode takes you through the change as you scroll, from the whole PR down to each changed file, with each block's code beside it when you want. Patterns and Migration views appear when the PR contains the corresponding changes.

![A review page in Map view at Services detail: the side panel on the left with the View menu, the detail slider, the concept lens and the connection legend, and the pull request's changed services and the connections between them on the right](docs/screenshot.png)

![The same review in Pseudocode view at Services detail: one pseudocode diff block per changed service, under the divider that opens the level](docs/screenshot-pseudocode.png)

## Prerequisites

- Git
- Node.js 22.18 or newer with npm (runs the TypeScript scripts directly)
- GitHub CLI (`gh`), signed in to an account that can see the PR (fetches the PR's details and diff)
- Google Chrome (the skill opens each page it builds in headless Chrome to check it and take screenshots)

## Install

```sh
git clone https://github.com/Hurtak/pr-interactive-review.git ~/.agents/skills/pr-interactive-review
npm ci --prefix ~/.agents/skills/pr-interactive-review
```

`npm ci` installs dependencies and builds `app/page/dist/app.js` automatically via `prepare`. After pulling updates, run `npm run build --prefix ~/.agents/skills/pr-interactive-review` (or `npm ci`) to refresh the bundle. For Claude Code, use `~/.claude/skills/pr-interactive-review` as the destination in both commands.

## Use

In Codex, invoke the skill with a GitHub PR URL. In Claude Code, use `/pr-interactive-review` with the same argument.

```text
$pr-interactive-review https://github.com/owner/repo/pull/123
```

## Layout

- `SKILL.md` — skill instructions and graph rules; [app/pr-graph.ts](app/pr-graph.ts) holds the shared TypeScript contract.
- `app/` — Node CLI commands (`fetch.ts`, `skeleton.ts`, `validate.ts`, `build.ts`, `check.ts`, `graph-kit.ts`), internal helpers (`app/lib/`), and the browser page (`app/page/`, bundled with Vite).
- `tests/harness/` — self-test, synthetic fixtures, case verifier, case rebuilder, and the Claude case runner (`run-cases.ts` + `case-prompt.md`).
- `tests/cases/<repo>-<size>-<description>/` — saved PR test cases, each with `output/review.html` and `metadata/` (`case.json`, `graph.json`, `changes.json`, `pseudocode.json`, plus `run.json` and `report.md` after regeneration).

## Views

Pick a view in the View menu at the top of the side panel on the left (a row of tabs on narrow screens), or press its key:

- **Map** (`M`) — the changed services and modules, nested in their architecture, with the connections between them. The Detail slider goes from Concepts down to symbols; drag to pan, `=` and `−` to zoom, `F` to fit.
- **Pseudocode** (`D`) — the change as a diff of pseudocode. Its **Code beside** switch (`P`) holds each block's pseudocode next to the code it describes.
- **Patterns** (`R`) and **Migration** (`G`) — repeated edits and tool swaps, when the PR has them.

The button at the top right switches between the light and the dark theme. The page follows your system's theme until you pick the other one, and remembers that choice.

Pseudocode appears when the review has pseudocode. It is one scroll from the whole PR down to each file, with a divider opening each level: **Pull request → Concepts → Services → Modules → Files**. The Detail slider follows your position. `1`–`5`, `=` and `−`, and the level names over the reader jump between levels; the concept lens (`[` and `]`) narrows the review. Click a pseudocode block to go to its parts one level down, and click code to open the file's diff. **See actual code** under a block shows its excerpts without leaving its level.

**Code beside**, the switch over the reader, sets the code next to each block instead: the highlights' lines beside the whole PR, then the excerpts of each block's symbols, or the file's numbered diff when it has none. The pseudocode stays in view while its code scrolls by; narrow screens stack the two. `P` turns it on and off, and from another view opens Pseudocode with it on. Turning it on or off keeps your place.

The link records the view, level and block, for example `#v=pseudo&d=-1&at=2&beside=1` for the third concept with its code beside it. Links to the former Walkthrough and Pinned logic views open Pseudocode with Code beside on, and links to its former Code level open Files. To have the file open in another view than the Map:

```sh
node app/build.ts graph.json review.html --work <snapshot-directory> --start pseudo
```

`--start` takes `map`, `pseudo`, `patterns` or `migration`; the build refuses a view the page does not have.

## Test & Development

- `npm run typecheck` — runs `tsc --noEmit` across the app, browser page, and test harness.
- `npm run build` — bundles `app/page/` with Vite into `app/page/dist/app.js`.
- `npm test` — typechecks, builds the page bundle, runs synthetic reviews in Chrome, and verifies every saved case under `tests/cases/`.
- `npm run cases` — runs the Claude CLI with [tests/harness/case-prompt.md](tests/harness/case-prompt.md) on every saved case (or specific cases, e.g. `npm run cases -- t3code-small-pin-favorite-environments`), verifies each page, and writes `output/review.html` and `metadata/`. See [tests/harness/run-cases.ts](tests/harness/run-cases.ts) for environment settings.
- `npm run cases:rebuild` — rebuilds every saved `output/review.html` from its `metadata/graph.json` and `metadata/changes.json` using the current page bundle.
