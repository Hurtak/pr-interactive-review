The validated page is saved and every check passes. It is at `/var/folders/hk/5rjsqht94315gxrcgr4qwm6h0000gp/T/pr-interactive-review-cases/cases/t3code-xl-mobile-nitro-port/review.html` (10.4 MB).

**Done criteria**
- `validate.ts`: 0 errors, 0 warnings. It checked 1,178 files, 28 code excerpts and 87 evidence lines.
- `check.ts`: 47/47 clean.
- The page's `pr` fields match `case.json` exactly: number 49141, the URL, head `daf4e5c1…`, merge base `2d5730fe…`, +265406 −104689, 1,178 files. The PR is merged.
- The diff came from git: `fetch.ts` used the checkout because GitHub won't serve a diff over 300 files.
- I looked at the screenshots: `map-default`, `map-dark` (shot taken, not opened), `lanes-fit`, `map-concepts`, `lanes-concepts`, `map-tour-step1`, `lanes-tour-step1`, `patterns`, `map-stacked-files` and the `pseudo-*` levels from PR down to code. There is no `migration` shot because I didn't add a migration section.

**Graph counts**
- **Boxes per level:** 18 / 83 / 1,178 / 28 (areas / modules / files / symbols).
- **Context boxes:** 6, all unchanged: NitroUI, the T3 Connect relay, the T3 Code server, Clerk, App Store Connect, and apps/mobile's existing native modules.
- **Edges:** 68, each with evidence. Two are marked inferred:
  - which servers the app reaches depends on the environments the user pairs;
  - the TestFlight upload needs the `APPLE_API_*` secrets. Tour step 7 carries the same caveat.
- **Concepts:** 9. Seven are standard (UI, client logic, connections, auth, build & CI, tests, docs) and two are custom: native modules and translations.
- **Tour:** 7 steps.
- **Repeated-edit patterns:** 8. They cover the catalogs, package exports, apps/mobile's new imports, the moved logic, repo tooling, module boilerplate, SVG icons and Android resources.
- **Changed lines:** 368,858 in total. 69,485 are one-off code in 696 files; 193,158 fall under the 8 patterns; 51,793 are repeats found automatically; 54,422 are punctuation; 1,237 are generated.

**Coverage goals**
- **Readability despite the catalogs:** the 22 regenerated translation files are one pattern marked "check one". Reading the JSON shows each apps/mobile locale gains about 414 keys and is reordered, and each web locale gains 52 keys; no keys are removed.
- **Separating the Nitro app from shared code:** I split `svc:mobile-nitro` into four top-level areas: host and state, screens, native modules, and the iOS/Android shells. client-runtime, shared, the nitro-ui patches and apps/mobile stay separate areas. This goes beyond the skeleton's one-area-per-app mapping, and I judged it justified because `Modules/*` are separate workspace packages.

**Pseudocode coverage:** the PR, all 9 concepts, all 13 changed areas and all 82 changed modules, plus 5 files that need a close read: `index.tsx`, `connection/runtime.ts`, `state/threadOutbox.ts`, client-runtime `state/shell.ts` and the CD workflow.

**Remaining warning (from the build):** 125 file diffs were shortened to fit the page's 100,000-line limit. This is expected at this size; the line analysis still counts every line.

**Skill problems and limits**
- At the Files and Code levels of the Pseudocode view, the 223 SVG icons show as walls of raw path markup. The skill treats lockfiles and catalogs as data, but not assets like SVGs.
- With about 1,300 boxes, the Map at files level is very tall and the overview minimap shows only a few percent of it.
- When a tour step names a whole area, the tour lights every module in it. I had to name files instead, which the skill's guidance doesn't mention.
- The skeleton rule of one area per app put 995 files and 55 modules in one box; the skill gives no guidance on splitting a very large new app.
- The page doesn't embed the diff source; only `pr.json` records `git`.

**Things in the PR that look wrong**
1. **Two copies of the thread-list logic.** `packages/client-runtime/src/state/threadListV2.ts` (1,004 lines, used only by mobile-nitro) is a modified copy of `apps/mobile/src/features/threads/threadListV2.ts`. The apps/mobile file (840 lines) is unchanged and still used by apps/mobile's home screen, so the two will drift.
2. **A runtime change for every client.** `packages/client-runtime/src/state/shell.ts:144` adds a 30-second watchdog: if a shell subscription doesn't reach `synchronized` in time, or ends cleanly before it, the shell reloads. The web and React Native apps build their shells from the same code, so this isn't Nitro-only. Separately, `packages/client-runtime/src/zip/boundedZip.ts:5` switches every client to JSZip's browser bundle.
3. **The README contradicts the code.**
   - `apps/mobile-nitro/README.md:103` says Android secure storage and Clerk are stubs, but `HybridT3Platform.kt` implements an encrypted store backed by the Android Keystore and `HybridT3Clerk.kt` has real sign-in and token methods.
   - Lines 27 and 64 call Android cache files and review diff stubs, but both have Kotlin implementations.
   - Lines 4–5 say client-runtime is reused unchanged, yet this PR adds 4,349 lines to it.
4. **Minor:**
   - `.github/scripts/asc-next-build-number.mjs:107` only reads the 200 most recent builds when picking the next build number.
   - `.github/workflows/mobile-nitro-cd.yml:155` falls back to a hard-coded team ID when `APPLE_TEAM_ID` is unset.
   - `apps/mobile-nitro/src/state/threadOutbox.ts:290` tags new Nitro threads as `creationSource: "mobile"`, so the server can't tell them apart from React Native threads.

I also left helper files in the work folder: `graph.mts`, `graph.json`, `skeleton.json`, `env.sh`, `module-dump.txt` and `shots/`. Nothing in the skill repo was edited, and nothing was staged or committed.
