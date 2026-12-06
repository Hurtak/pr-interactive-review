#!/usr/bin/env bash
# Regenerates the saved PR review test cases with Claude.
#
# For each tests/cases/<group>/pr-<number>/case.json, Claude (Opus by default) runs the whole skill on that PR
# and saves review.html next to case.json. tests/verify-case.mjs then checks the page against case.json,
# revalidates its graph against the PR's code and writes the case's pseudocode.json.
#
#   npm run cases                                        every case
#   npm run cases -- t3code/pr-49354 vscode/pr-316503    only these cases
#
# Environment:
#   CASES_JOBS=1                cases run at once
#   CASES_WORK=<dir>            work folders, repo clones and logs
#                               (default: ${TMPDIR:-/tmp}/pr-interactive-review-cases)
#   CASES_MODEL=opus            Claude model for each run
#   CASES_EFFORT=high           low, medium, high, xhigh or max
#   CASES_PERMISSION_MODE=auto  permission mode for the unattended runs
#   CASES_MAX_BUDGET_USD=<n>    stop a case's run once it has spent this much (optional)
# (Not CLAUDE_*: Claude Code sets some of those for the processes it runs.)
#
# Each case leaves <work>/<group>/pr-<number>/ with the skill's work files, claude.jsonl (the run's event
# stream), report.md (Claude's final report) and status (ok, or what failed).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CASES="$ROOT/tests/cases"
WORK_ROOT="${CASES_WORK:-${TMPDIR:-/tmp}/pr-interactive-review-cases}"
WORK_ROOT="${WORK_ROOT%/}"
MODEL="${CASES_MODEL:-opus}"
EFFORT="${CASES_EFFORT:-high}"
PERMISSION_MODE="${CASES_PERMISSION_MODE:-auto}"
JOBS="${CASES_JOBS:-1}"

die() { echo "run-cases: $*" >&2; exit 2; }

# One field of a case.json; fails when the field is missing.
field() {
  node -e 'const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); const v = c[process.argv[2]];
    if (v === undefined || v === null) process.exit(1); console.log(v);' "$1" "$2"
}

# The bare clone a case uses: its repository with the case's head and merge-base commits (depth 1, every file),
# so the skill can read code and diff PRs that GitHub won't serve, without GitHub's rate-limited contents API.
clone_dir() { local repo; repo="$(field "$1" repository)"; echo "$WORK_ROOT/repos/${repo//\//__}.git"; }

prepare_clone() {
  local case_json="$1" repo clone sha
  repo="$(field "$case_json" repository)"
  clone="$(clone_dir "$case_json")"
  if [ ! -d "$clone" ]; then
    mkdir -p "$(dirname "$clone")"
    git init --quiet --bare "$clone"
    git -C "$clone" remote add origin "https://github.com/$repo.git"
  fi
  for sha in "$(field "$case_json" headSha)" "$(field "$case_json" mergeBaseSha)"; do
    if ! git -C "$clone" cat-file -e "$sha^{commit}" 2>/dev/null; then
      echo "  fetching $repo@${sha:0:10}"
      git -C "$clone" fetch --quiet --depth=1 origin "$sha"
    fi
  done
}

run_case() {
  local id="$1"
  local dir="$CASES/$id" case_json="$CASES/$id/case.json" work="$WORK_ROOT/$id"
  local clone url title additions deletions files source review
  clone="$(clone_dir "$case_json")"
  url="$(field "$case_json" url)"
  title="$(field "$case_json" title)"
  additions="$(field "$case_json" additions)"
  deletions="$(field "$case_json" deletions)"
  files="$(field "$case_json" changedFiles)"
  source="$(field "$case_json" expectedDiffSource)"
  review="$dir/$(field "$case_json" review)"

  rm -rf "$work"
  mkdir -p "$work"
  cat > "$work/prompt.md" <<EOF
Produce the saved Interactive PR Review test result for $url ("$title"; +$additions −$deletions, $files files).

## Paths
- Skill repo: $ROOT. Read $ROOT/SKILL.md and follow the whole skill for this PR: fetch, skeleton, an evidence-based graph, the pseudocode for the Pseudocode view, validation, build, and the Chrome checks. Run its scripts with absolute paths. Dependencies are installed.
- Case: $case_json has the URL, pinned stats, head and merge-base SHAs, the expected diff source ($source) and the coverage goals the review must meet.
- Work folder: $work. Pass it to the skill's scripts with \`--work\`.
- Checkout: $clone, a bare clone (origin is the PR's repository) that already has the head and merge-base commits with all their files. Pass it to fetch.mjs with \`--checkout\`. Read code with \`git -C $clone show <sha>:<path>\` and \`git -C $clone grep -n <pattern> <sha> -- <paths>\` rather than GitHub's contents API, which rate-limits. Only read from it: other runs may use it at the same time.
- Output: save the validated page to $review.

## Done when
validate.mjs reports 0 errors (resolve warnings, or explain each one left), check.mjs is all clean, the page's pr metadata matches case.json (number, url, headSha, merge base, additions, deletions, changedFiles), the diff source is $source, and you have looked at the screenshots, including the pseudo-* ones.

## Boundaries
- Write only inside the work folder and that one review.html. Keep case.json unchanged. Do not edit the skill's scripts, assets, docs or tests. If the skill has a bug, a limit this PR exceeds or a gap in its guidance, describe it in your report instead of working around it in skill code.
- Do not stage, commit or push.

## Report
Graph counts (boxes per level, edges, concepts), pseudocode coverage, validation and browser results, any remaining warnings, skill problems or limits you hit, and anything in the PR's code that looks wrong to you (with file:line).
EOF

  local budget=()
  if [ -n "${CASES_MAX_BUDGET_USD:-}" ]; then budget=(--max-budget-usd "$CASES_MAX_BUDGET_USD"); fi

  echo "▶ $id: Claude ($MODEL, $EFFORT) is reviewing $url"
  local started=$SECONDS
  if ! (cd "$ROOT" && claude -p --model "$MODEL" --effort "$EFFORT" --permission-mode "$PERMISSION_MODE" \
      --output-format stream-json --verbose ${budget[@]+"${budget[@]}"} --add-dir "$work" "$clone" \
      < "$work/prompt.md" > "$work/claude.jsonl" 2> "$work/claude.stderr"); then
    echo "failed: claude exited with an error (see claude.stderr)" > "$work/status"
    echo "✗ $id: claude failed after $(( (SECONDS - started) / 60 )) min; see $work/claude.stderr"
    return 1
  fi
  # Claude's final report and what the run cost, from the last event of the stream.
  node -e '
    const lines = require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n");
    const end = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e?.type === "result").pop();
    require("fs").writeFileSync(process.argv[2], (end?.result ?? "(no final report)") + "\n");
    if (end) console.log(`  ${end.subtype}, ${end.num_turns} turns, $${(end.total_cost_usd ?? 0).toFixed(2)}`);
    if (!end || end.is_error) process.exit(1);
  ' "$work/claude.jsonl" "$work/report.md" || {
    echo "failed: the run ended in an error (see report.md)" > "$work/status"
    echo "✗ $id: the run ended in an error; see $work/report.md"
    return 1
  }

  if node "$ROOT/tests/verify-case.mjs" "$id" --work "$work" --checkout "$clone" > "$work/verify.log" 2>&1; then
    echo ok > "$work/status"
    echo "✓ $id in $(( (SECONDS - started) / 60 )) min: $(head -1 "$work/verify.log")"
  else
    echo "failed: verification (see verify.log)" > "$work/status"
    echo "✗ $id: verification failed; see $work/verify.log"
    sed 's/^/    /' "$work/verify.log" | tail -15
    return 1
  fi
}

if [ "${1:-}" = "--one" ]; then
  run_case "$2"
  exit
fi

command -v claude > /dev/null || die "the claude CLI is not on PATH"
command -v node > /dev/null || die "node is not on PATH"
[ -d "$ROOT/node_modules" ] || die "dependencies are missing; run npm ci first"

ids=()
if [ $# -gt 0 ]; then
  for arg in "$@"; do
    id="${arg#tests/cases/}"
    id="${id%/case.json}"
    id="${id%/}"
    [[ "$id" =~ ^[A-Za-z0-9._-]+/pr-[0-9]+$ ]] || die "not a case: $arg (expected <group>/pr-<number>)"
    [ -f "$CASES/$id/case.json" ] || die "no case at tests/cases/$id"
    ids+=("$id")
  done
else
  while IFS= read -r path; do
    id="${path#"$CASES"/}"
    ids+=("${id%/case.json}")
  done < <(find "$CASES" -mindepth 3 -maxdepth 3 -name case.json | sort)
fi
[ ${#ids[@]} -gt 0 ] || die "no cases under tests/cases"

echo "${#ids[@]} case(s), $JOBS at a time · work in $WORK_ROOT"
echo "preparing clones"
for id in "${ids[@]}"; do prepare_clone "$CASES/$id/case.json"; done

failed=0
printf '%s\n' "${ids[@]}" | xargs -P "$JOBS" -n 1 bash "${BASH_SOURCE[0]}" --one || failed=1

echo
echo "summary"
for id in "${ids[@]}"; do
  printf '  %-24s %s\n' "$id" "$(cat "$WORK_ROOT/$id/status" 2> /dev/null || echo "not run")"
done
exit $failed
