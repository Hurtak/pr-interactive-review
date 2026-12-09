The review page is saved at [review.html](/var/folders/hk/5rjsqht94315gxrcgr4qwm6h0000gp/T/pr-interactive-review-cases/cases/vscode-large-remove-copilot-cli-provider/review.html). `validate.ts` reports 0 errors and 0 warnings, the build has no warnings, `check.ts` passed 48/48, and I looked at every screenshot, including all the `pseudo-*` ones.

## Case match
- **PR:** #348751, merged. The diff was taken from git (46,286 lines), using the local checkout.
- **Metadata:** `number`, `url`, `headSha` (8d6409f…), merge base (b755f68…), `additions` +268, `deletions` −44,681 and `changedFiles` 132 all match `case.json`.
- **Zero counts from GitHub:** GitHub lists +0 −0 for 19 files that do change. Their line counts were taken from the diff, so the per-file counts add up to the full totals.
- **Diff size:** nothing was cut. The diff is well under the page's 100,000-line limit.

## Graph
| | count |
|---|---|
| Level 0 (areas) | 8 (5 changed + 3 context) |
| Level 1 (modules) | 19 |
| Level 2 (files) | 134 (all 132 changed files + 2 context files) |
| Level 3 (symbols) | 32, each with a code excerpt |
| Edges | 44, with 60 evidence lines; removed connections are cited at the merge base |
| Concepts | 6: `ui`, `frontend` (labelled "Workbench chat"), `cli-sessions` (custom), `infra`, `tests`, `docs` |
| Highlights | 6 |
| Context nodes | 6: `~/.copilot` session-state, the `@github/copilot` npm package, User settings, the extension's contribution list (`contributions.ts`), the Agent Host's `copilotAgent.ts`, and an activation module |

I split the skeleton's single `extensions/copilot/src` module (95 files) into seven feature modules: the copilotcli provider, chatSessions vscode-node, chatSessions common, the language model server, CLI prompts, platform config and git, and the unit test services.

**Change analysis:** of 44,853 changed lines, 31,911 fall under 5 named patterns and 1,017 are one-off lines in 26 files. There are also 200 auto-detected repeats, 11,725 punctuation-only lines and 96 generated lines. The Migration view (`@github/copilot` SDK → Agent Host) finds no leftover uses at the head commit.

**Pseudocode:** written for the whole PR (15 lines), all 6 concepts, all 5 changed areas, all 18 changed modules, and 5 key files (`chatSessions.ts`, `legacySessionMetadataBackfill.ts`, `legacyCopilotSandboxMigration.ts`, `build/lib/copilot.ts`, `package.json`).

**Inferred claim (1):** that the Agent Host lists and adopts every legacy session when it is opened. The code only shows the Agent Host reading the `vscode.metadata.json` marker; the rest depends on Agent Host code outside this diff, as the PR description says.

**Coverage goals from `case.json`:**
- The git diff is used because GitHub rejects the full unified diff at its line limit.
- Deleted source and dependencies are included, with removed behaviour cited at the merge base.
- The deletions (mostly in the two "deleted provider" patterns) are summarised separately from the remaining Agent Host integration and build changes.

## Skill problems and limits
- **Migration view:** the old tool's name is clipped at the left edge of the card, even after I shortened it to "@github/copilot SDK".
- **Tour with Stack repeats on:** step 1 highlights the "copilotcli provider" module, but its 53 deleted files have been collapsed into the "Repeated changes" stack. Only `AGENTS.md` lights up inside the module.
- **Long file names:** 17 skeleton file labels are over 32 characters. The skeleton could shorten them itself; I shortened them in my generator.
- **No suitable edge kinds:** writes to settings or files on disk had to use `configures`, `db-write` or `reads-state`.

## Things in the PR that look wrong or worth checking
1. **The PR description leaves out the new sandbox gate.** `LegacyCopilotSandboxMigration` is new behaviour in VS Code core (87 new lines), wired into send, resend and fork. The description doesn't mention it.
2. **`chatServiceImpl.ts:1657-1660`:** after the user answers the modal dialog, `sendRequestInternal` does not re-check `isReadOnly` / `isInputBlocked`. `resendRequest` does re-check (`chatServiceImpl.ts:1514-1516`).
3. **`legacyCopilotSandboxMigration.ts:57`:** when the remote host's OS can't be determined, the migration throws. That error escapes `sendRequest`/`resendRequest` as an exception instead of returning a `rejected` result.
4. **`legacyCopilotSandboxMigration.ts:59-60`:** on Windows or web hosts the decision is never stored. Every send by a user with the legacy opt-in runs the check again, and on a remote host that means another `getRawEnvironment()` call each time.
5. **`legacyCopilotSandboxMigration.ts:44`:** this reads `github.copilot.chat.cli.sandbox.enabled`, a setting this same PR removes from `package.json`. It relies on the configuration service still returning user values for undeclared keys. The tests use `TestConfigurationService`, so they don't cover that case.
6. **Wrong package name in the description:** it says the Agent Host's `@github/copilot-sdk` is unchanged, but the root `package.json:116` depends on `@microsoft/copilot-sdk`.

Everything I wrote is in the work folder: `graph.mts`, `graph.json`, `skeleton.json`, `pr.json`, `pr.diff`, `review.html` and `shots/`. Nothing in the skill repo was edited or staged.
