Produce the saved Interactive PR Review test result for {{URL}} ("{{TITLE}}"; +{{ADDITIONS}} −{{DELETIONS}}, {{FILES}} files).

## Paths
- Skill repo: {{ROOT}}. Read {{ROOT}}/SKILL.md and {{ROOT}}/app/pr-graph.ts, and follow the whole skill for this PR: fetch, skeleton, an evidence-based graph, the pseudocode for the Pseudocode view, validation, build, and the Chrome checks. Run its TypeScript scripts with `node` and absolute paths. Dependencies are installed.
- Case: {{CASE_JSON}} has the URL, pinned stats, head and merge-base SHAs, the expected diff source ({{EXPECTED_DIFF_SOURCE}}) and the coverage goals the review must meet.
- Work folder: {{WORK}}. Pass it to the skill's scripts with `--work`.
- Checkout: {{CLONE}}, a bare clone (origin is the PR's repository) that already has the head and merge-base commits with all their files. Pass it to `fetch.ts` with `--checkout`. Read code with `git -C {{CLONE}} show <sha>:<path>` and `git -C {{CLONE}} grep -n <pattern> <sha> -- <paths>` rather than GitHub's contents API, which rate-limits. Only read from it: other runs may use it at the same time.
- Output: save the validated page to {{REVIEW_OUT}}.

## Done when
`validate.ts` reports 0 errors (resolve warnings, or explain each one left), `check.ts` is all clean, the page's `pr` metadata matches `case.json` (`number`, `url`, `headSha`, merge base, `additions`, `deletions`, `changedFiles`), the diff source is `{{EXPECTED_DIFF_SOURCE}}`, and you have looked at the screenshots, including the `pseudo-*` ones.

## Boundaries
- Write only inside the work folder (including `{{REVIEW_OUT}}`). Do not edit `metadata/case.json` or any other file in the skill repo (the test harness copies the verified page into `output/review.html` and writes the remaining metadata files after verification). If the skill has a bug, a limit this PR exceeds or a gap in its guidance, describe it in your report instead of working around it in skill code.
- Do not stage, commit or push.

## Report
Graph counts (boxes per level, edges, concepts), pseudocode coverage, validation and browser results, any remaining warnings, skill problems or limits you hit, and anything in the PR's code that looks wrong to you (with `file:line`).
