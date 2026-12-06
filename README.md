# Interactive PR Review

Turn a GitHub pull request into one offline HTML file. Explore connections in Map, group changes in Lanes, or follow the Tour from concepts down to individual symbols. Pseudocode shows the change as a pseudocode diff and zooms from the whole PR down to the changed code. Patterns and Migration views appear when the PR contains the corresponding changes.

## Install

You need Git, Node.js 20 or newer with npm, the GitHub CLI (`gh`) signed in to an account with access to the PR, and Google Chrome for the page checks.

```sh
gh repo clone Hurtak/pr-interactive-review ~/.agents/skills/pr-interactive-review
npm ci --prefix ~/.agents/skills/pr-interactive-review
```

For Claude Code, use `~/.claude/skills/pr-interactive-review` as the destination in both commands.

## Use

In Codex, invoke the skill with a GitHub PR URL. In Claude Code, use `/pr-interactive-review` with the same argument.

```text
$pr-interactive-review https://github.com/owner/repo/pull/123
```

From a checkout whose `origin` points to the PR repository, you can pass just the PR number. The default output is `~/pr-reviews/<owner>/<repo>/pr-<number>/review.html`. Open the file in your browser.

See [SKILL.md](SKILL.md) for the review workflow.

## Test

`node tests/selftest.mjs` builds synthetic reviews and checks them in Chrome. `npm run cases` has Claude Opus rerun the skill on each saved PR under `tests/cases/` (or only the cases you name, as in `npm run cases -- t3code/pr-49354`), then checks each new page against its `case.json` and rewrites the case's `pseudocode.json`. [tests/run-cases.sh](tests/run-cases.sh) lists its settings.
