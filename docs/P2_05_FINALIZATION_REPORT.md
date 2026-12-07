# P2-05 canonical finalization report

## A. Executive summary

P2-05 is `PASS_WITH_WARNINGS`. Existing offline architecture was integrated into the canonical repository, actual browser acceptance found and corrected one sensor crop mismatch, and all final gates passed. Physical synchronization remains `UNVERIFIED`; scientific evaluation remains `NOT_EVALUATED`.

## B. Initial state of both checkouts

Canonical `D:\Đồ án liên ngành`: clean `master`, HEAD `fa09252feae1b2fddab0b2b8dcd87f75f588de46`, ahead of origin/master by 16. Isolated `C:\Users\Admin\OneDrive\Documents\ChatGPT\Đồ án liên ngành\.p2-05-work`: same HEAD, seven modified tracked files and eight new implementation files, no implementation commit. `git worktree list --porcelain` showed each as its own ordinary checkout, not linked worktrees. No conflicting user changes were present.

## C. Integration method and diff verification

An explicit 15-file allowlist copied only README, four existing architecture/progress documents, package scripts, suite registration, the canonical replay document, four replay source/viewer files, one new replay schema, one CLI and one test file. Every source/destination SHA-256 matched immediately after transfer. No Git metadata, dataset, JPEG, report, model, environment or dependency directory was copied during source integration. The isolated checkout was preserved. Later corrections affected only replay decode crop, run provenance, one regression test and finalization documentation. Screenshots were separately published as ignored acceptance evidence.

## D. Regression failure root cause

The four failures from the isolated checkout were correct canonical containment rejections: historical appearance, association, evaluation and fusion run reports embed absolute `D:\Đồ án liên ngành` paths. Running at the canonical root removed all four failures without editing historical evidence, validators or assertions. Initial canonical full regression was 456/456. One new actual frame decode test increased the final total to 457.

## E. Environment Doctor results

`SMARTSTORE_USE_PROJECT_TOOLS=1`, `SMARTSTORE_PYTHON=D:\Đồ án liên ngành\.tools\python-embed\python.exe`, and `SMARTSTORE_FFMPEG_DIR=D:\Đồ án liên ngành\.tools\ffmpeg\bin` were used. Portable CPython is 3.12.10; FFmpeg/FFprobe are the existing 9.1 build. Doctor discovers Ruff 0.17.6 in the canonical `.venv\Scripts\ruff.exe`; this executable existed before finalization. The isolated checkout had no `.venv`, which explains its discovery failure. No workstation environment was repaired or recreated. Doctor returned zero required failures. Optional system Python/CUDA inference remain unavailable/unconfigured.

## F. Upstream evidence preservation

The replay verifier checks every entry: P1-10 86/86, P2-03 11/11 and P2-04 19/19. P1-10 evidence manifest is `e9dfeef5ec29f1100f678b38c1e6a1a796851948e19f59786d6cb25e26dd2cca`; P2-03 bundle is `f39c71d9a1fc4bcdf812abad0b333f3c1ce3210cd7919f53687762350f04d5f5`; P2-04 bundle is `2db6a748c53c264c4af3363ea69fe4d399c0ad3fdd84ef955ba8b65db9836769`. P2-03 semantic remains `e70ad156c594a032bfc027c2fa10a8d8ca1a69f6ad8c770fbbe6cfa7079e13da`; P2-04 semantic remains `06f0f79d07ab63da81d2071e831cf692e2fbf74daba83d2f27608011a170a177`.

No existing strict Prediction/Analytics contracts, accepted/historical baseline or frozen association configuration was changed. Real accounting remains zero accepted links, two ambiguous candidates, seven singleton IDs, 188 valid positions, nine missing observations including three terminated points, ten segments and zero interpolation. Replay preparation consumes saved artifacts; required pre-existing regression suites execute their existing fixture/integration workers and write new test runs, not replacements for immutable upstream bundles.

## G. Canonical replay generation

`npm run replay:build -- --run-name p2-05-canonical-finalization-a --ffmpeg 'D:\Đồ án liên ngành\.tools\ffmpeg\bin\ffmpeg.exe' --json` produced 204 entries and 200 JPEGs with the historical semantic hash. Browser inspection then found full stereo JPEGs against sensor0 boxes. The minimal correction uses FFmpeg `crop=896:672:0:0`, following the existing iterator mapping of sensor0 to the left stereo region. Accepted corrected run is `reports/generated/replay2d/p2-05-canonical-sensor0-c/`. Original positions, smoothing, analytics and record lineage were unchanged. Superseded runs remain preserved.

## H. Browser access method

The integrated browser rejected file URLs previously. A temporary existing Python static server bound solely to `127.0.0.1:18765` served only the verified corrected run directory. Port 8765 was rejected by Windows with WinError 10013; no security restriction was disabled. The server was stopped after verification.

## I. Actual browser interaction results

Three modes rendered. Switching reset source frame to zero and cleared track selection. Play advanced frames; Pause changed back to Play at frame 34 during a half-speed run. Forward/back stepping changed 84→85→84; seeking reached 91; 0.5× and 2× selections worked. Track selection displayed mode-specific lineage and saved features. Corrected camera images and overlays share 896×672 sensor pixels. Frame changes replaced overlays. World axes/metres, original solid and smoothed dashed paths, missing and terminated states, analytics and explicit unavailable metrics rendered. GT contained only publisher-track:1/2, no predicted matches; synthetic alone contained its zone polygon. Predicted/GT polygons were absent. Missing diagnostic frame 91 had no valid marker for that track. No JS console errors/warnings were captured. Required assets loaded; the optional favicon request returned 404. Default 703 px viewport had no horizontal overflow. Camera overlay labels are small at that width; full-page captures remain readable when zoomed.

## J. Screenshot evidence

Six actual full-page JPEGs live under `reports/generated/replay2d/p2-05-browser-acceptance/`: `predicted-diagnostic-84.jpg`, `diagnostic-85.jpg`, `ground-truth.jpg`, `synthetic.jpg`, `missing-91.jpg`, `terminated-14.jpg`. `browser-acceptance.json` records the executed checks. `screenshots-manifest.json` binds hashes and byte sizes and identifies corrected source replay `p2-05-canonical-sensor0-c`. Captures were produced through the integrated browser, not generated illustrations.

## K. Diagnostic track inspection

ID suffix `804f0fc948e19b7a`, camera C0001056_v2, frames 82–90, frame 91 missing. Saved feature: `2.060145100328521 m`, `0.5333333333333332 s`, `3.8627720631159774 m/s`, eight intervals. At frame 84 the viewer displayed 5.600000 s, original (-0.6918,-0.2090) m, smoothed (-0.4704,-0.3038) m; at 85, 5.666667 s, original (0.3621,-0.7015) m, smoothed (-0.0286,-0.5390) m. Camera boxes and footpoints were consistent with the saved evidence after crop correction. No additional unit or lineage discrepancy was found. Speed alone does not diagnose scientific tracking/localization error; no upstream parameter was changed.

## L. Security and privacy verification

Canonical containment, symlink escape rejection, size/hash checks and scope validation remain in place. Browser labels use textContent. No external dependency/CDN, identity matching, demographic inference or persistent customer identity was added. The loopback server exposed only verified replay outputs and was stopped. Seven Global IDs are not asserted to be seven physical customers; global physical simultaneous occupancy remains unavailable.

## M. Semantic replay and artifact integrity

Corrected canonical run has 204 verified entries. Semantic protocol remains `p2-05-replay-data-1.0.0` and hash `63dec6df4571d440aafcc6941487881547ec4bc9d92fc76b1505063ac30d5a43`. It hashes canonical prepared replay data and frame availability/count, not JPEG pixels; corrected image hashes therefore differ while semantic data stays identical. JPEG byte integrity is independently covered by bundle entries. Run reports now include camera crop and source revision/clean status outside semantic data. Fresh clean post-commit evidence is generated only after source acceptance; its exact revision and manifest hash are recorded in the ignored run report and final user report.

## N. Full regression and acceptance gates

| Gate | Actual result |
|---|---|
| Replay | 17/17 |
| Contracts | 19/19 |
| Analytics | 33/33 |
| Fusion | 34/34 |
| Association | 29/29 |
| Evaluation | 18/18 |
| Security | 76/76 |
| Canonical full regression before crop regression test | 456/456 |
| Final full regression through phase0:verify | 457/457 |
| phase0:verify dataset/video/projection stages | PASS; legacy warnings retained |
| Environment Doctor | PASS; zero required failure |
| Ruff --no-cache, pip check | PASS |
| npm ls, npm audit --omit=dev | PASS; zero vulnerabilities |
| JS syntax, git diff --check | PASS |

No failure, skip or blocked test in final regression. The first isolated runs and transient OneDrive rename failures remain documented as historical environment results.

## O. Documentation and viewer opening instructions

Architecture, timeline, modes, crop, limits and opening procedure: `docs/SYNCHRONIZED_2D_REPLAY.md`. ROADMAP, PROGRESS, SYSTEM_ARCHITECTURE and DECISIONS now align with canonical acceptance. Run commands from the canonical root:

```powershell
$env:SMARTSTORE_USE_PROJECT_TOOLS='1'
$env:SMARTSTORE_PYTHON='D:\Đồ án liên ngành\.tools\python-embed\python.exe'
$env:SMARTSTORE_FFMPEG_DIR='D:\Đồ án liên ngành\.tools\ffmpeg\bin'
npm run test:replay
npm run phase0:verify
npm run replay:build -- --run-name <new-unique-name> --ffmpeg 'D:\Đồ án liên ngành\.tools\ffmpeg\bin\ffmpeg.exe'
& $env:SMARTSTORE_PYTHON -m http.server 18765 --bind 127.0.0.1 --directory 'D:\Đồ án liên ngành\reports\generated\replay2d\p2-05-canonical-sensor0-c'
```

Open `http://127.0.0.1:18765/index.html`; stop with Ctrl+C. Existing run names fail with `NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE`. Never serve the repository root.

## P. Remaining blockers

No P2-05 implementation/browser blocker remains. Physical synchronization, independent scientific identity/localization accuracy and authorized real zone geometry remain unavailable. P2-02 is blocked. Tiny overlay text at narrow widths and optional missing favicon are presentation warnings.

## Q. Final Git status

One focused canonical local commit is created only after gates and complete diff review. Generated outputs remain ignored. Clean source provenance and fresh post-commit replay integrity are verified after that commit. No push is performed; isolated checkout and historical runs remain preserved. Exact commit identity is given by the post-commit run-report source_snapshot and the final user-facing report, avoiding a self-referential committed hash.

## R. P2-05 official verdict

`PASS_WITH_WARNINGS`: distinct Ground Truth/predicted/synthetic modes, one active computational timeline and a non-CAD metre coordinate view are supported by real browser evidence and regression gates.

## S. Next official milestone readiness

P2-06 remains planned and requires P2-01 plus P2-04. This finalization does not satisfy the unavailable P2-01 dependency or start a later milestone. P2-02 remains optional for replay and blocked for real layout acquisition. Scientific evaluation remains `NOT_EVALUATED`.
