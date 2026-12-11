# Interactive PR Review

Turn a GitHub pull request into one offline HTML file. Explore connections in Map or group changes in Lanes, and turn on the tour in either to step through the key changes, from concepts down to individual symbols. Pseudocode shows the change as a pseudocode diff and zooms from the whole PR down to the changed code. Patterns and Migration views appear when the PR contains the corresponding changes.

![A review page in Map view at Services detail: the pull request's changed services and the connections between them, with the view, detail and concept controls on the right](docs/screenshot.png)

![The same review in Pseudocode view at Services detail: one pseudocode diff block per changed service](docs/screenshot-pseudocode.png)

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

## Test & Development

- `npm run typecheck` — runs `tsc --noEmit` across the app, browser page, and test harness.
- `npm run build` — bundles `app/page/` with Vite into `app/page/dist/app.js`.
- `npm test` — typechecks, builds the page bundle, runs synthetic reviews in Chrome, and verifies every saved case under `tests/cases/`.
- `npm run cases` — runs the Claude CLI with [tests/harness/case-prompt.md](tests/harness/case-prompt.md) on every saved case (or specific cases, e.g. `npm run cases -- t3code-small-pin-favorite-environments`), verifies each page, and writes `output/review.html` and `metadata/`. See [tests/harness/run-cases.ts](tests/harness/run-cases.ts) for environment settings.
- `npm run cases:rebuild` — rebuilds every saved `output/review.html` from its `metadata/graph.json` and `metadata/changes.json` using the current page bundle.
