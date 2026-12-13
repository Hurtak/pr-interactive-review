# Interactive PR Review

**Understand how the changes in a GitHub pull request fit together.** Explore them by concept, service, or file in one offline HTML page.

- **Map** shows what changed and how the parts connect, from concepts down to individual symbols.
- **Pseudocode** lets you scroll from the PR overview to each changed file, with the option to see the actual code beside each block.
- **Patterns** and **Migration** show repeated edits and tool swaps when the PR contains them.

![Map at Services detail with the Client state concept lens showing three apps connected to the shared client runtime](docs/screenshot.png)

![PR-level Pseudocode showing the summary and diff for pinning favorite environments](docs/screenshot-pseudocode.png)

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

## Test & Development

- `npm run typecheck` — runs `tsc --noEmit` across the app, browser page, and test harness.
- `npm run build` — bundles `app/page/` with Vite into `app/page/dist/app.js`.
- `npm test` — typechecks, builds the page bundle, runs synthetic reviews in Chrome, and verifies every saved case under `tests/cases/`.
- `npm run cases` — runs the Claude CLI with [tests/harness/case-prompt.md](tests/harness/case-prompt.md) on every saved case (or specific cases, e.g. `npm run cases -- t3code-small-pin-favorite-environments`), verifies each page, and writes `output/review.html` and `metadata/`. See [tests/harness/run-cases.ts](tests/harness/run-cases.ts) for environment settings.
- `npm run cases:rebuild` — rebuilds every saved `output/review.html` from its `metadata/graph.json` and `metadata/changes.json` using the current page bundle.
