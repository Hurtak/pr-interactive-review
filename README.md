# Interactive PR Review

Turn a GitHub pull request into one offline HTML file. Explore connections in Map or group changes in Lanes, and turn on the tour in either to step through the key changes, from concepts down to individual symbols. Pseudocode shows the change as a pseudocode diff and zooms from the whole PR down to the changed code. Patterns and Migration views appear when the PR contains the corresponding changes.

![A review page in Map view: the pull request's changes drawn on its architecture, with the view, detail and concept controls on the right](docs/screenshot.png)

## Prerequisites

- Git
- Node.js 20 or newer with npm
- GitHub CLI (`gh`), signed in to an account that can see the PR (fetches the PR's details and diff)
- Google Chrome (the skill opens each page it builds in headless Chrome to check it and take screenshots)

## Install

```sh
git clone https://github.com/Hurtak/pr-interactive-review.git ~/.agents/skills/pr-interactive-review
npm ci --prefix ~/.agents/skills/pr-interactive-review
```

For Claude Code, use `~/.claude/skills/pr-interactive-review` as the destination in both commands.

## Use

In Codex, invoke the skill with a GitHub PR URL. In Claude Code, use `/pr-interactive-review` with the same argument.

```text
$pr-interactive-review https://github.com/owner/repo/pull/123
```

## Test

`node tests/selftest.mjs` builds synthetic reviews and checks them in Chrome. `npm run cases` has Claude Opus rerun the skill on each saved PR under `tests/cases/` (or only the cases you name, as in `npm run cases -- t3code/pr-49354`), then checks each new page against its `case.json` and rewrites the case's `pseudocode.json`. [tests/run-cases.sh](tests/run-cases.sh) lists its settings.
