# P2-05 — Offline 2D evidence replay

Status: `PASS_WITH_WARNINGS` after canonical finalization and actual browser acceptance. The official roadmap criterion is: “Ground-truth/predicted/synthetic modes are distinct; one timeline; world-coordinate view does not claim CAD.” P2-02 remains optional and blocked.

## Architecture and stack

The viewer is static HTML, CSS, JavaScript and SVG, with no server, framework or external asset. Node verifies immutable inputs, prepares a bounded versioned replay bundle, decodes only the two authorized camera videos with the configured FFmpeg executable, and atomically publishes an ignored run directory. The browser only draws prepared records. It does not detect, track, associate, fuse or recalculate analytics. React, Electron and a 3D engine add no capability required by this milestone.

```mermaid
flowchart LR
 P1[P1-10: 86 verified entries] --> V[Hash, schema, scope verification]
 P3[P2-03: 11 entries] --> V
 P4[P2-04: 19 entries] --> V
 V --> A[Mode-scoped replay adapters]
 A --> B[Versioned replay-data.js]
 B --> C[Offline SVG viewer]
 V --> D[Authorized video hash check]
 D --> E[200 decoded camera JPEGs]
 E --> C
 C --> O[Atomic run bundle + SHA-256 manifest]
```

`packages/replay2d/core.mjs` contains timeline, rational timestamp, camera box and world transforms, continuity, and mode checks. `packages/replay2d/index.mjs` performs evidence verification, adaptation and publication. `viewer.js` renders through DOM/SVG APIs and `textContent`; artifact labels never become HTML. The new `smartstore-replay-bundle-1.0.0` has its own schema in `schemas/replay-bundle-1.0.0.schema.json` and explicit version dispatch/validation. Prediction Records 1.0.0/1.1.0, Analytics Record 1.0.0 and their manifests are unchanged. Unknown modes, mixed provenance, incompatible timeline/session, malformed timestamp, invalid box and out-of-root paths fail closed.

## Timeline and modes

Predicted and publisher Ground Truth each have source-frame domain `[0,100)`, but have separate timeline IDs and distinct timestamp sources. Predicted time uses presentation ticks × `1/15360 s`; publisher Ground Truth uses publisher frame-duration seconds. Synthetic uses an independent fixture timeline. Switching mode pauses playback, resets to frame 0 and clears the selected track. Within the active mode, the camera panes, world pane and detail pane share one frame state. Frame equality across cameras is computational alignment only; physical synchronization is `UNVERIFIED`.

```mermaid
flowchart TD
 M[Active mode] --> T[One mode-scoped timeline controller]
 T --> S[Seek / step / play / pause]
 S --> F[Current source frame and timestamp]
 F --> C[Camera panes]
 F --> W[World plane]
 F --> I[Track inspection and saved analytics]
 M --> R[Mode change resets frame and selection]
```

```mermaid
flowchart LR
 P[Predicted: verified REAL artifacts] --> PV[Predicted adapter]
 G[Publisher Ground Truth: REAL annotations] --> GV[GT adapter]
 S[SYNTHETIC fixture] --> SV[Synthetic adapter]
 PV --> X[Mode switch: one adapter at a time]
 GV --> X
 SV --> X
 X --> V[Viewer]
```

Predicted Global IDs and publisher track IDs are separate namespaces with no correspondence or accuracy calculation. The synthetic site, trajectory and polygon are visibly labeled `SYNTHETIC` and cannot appear in the real adapters. Predicted overlays draw sensor-pixel XYXY boxes over decoded frames using the same SVG `viewBox`; the image and boxes scale together without distortion. A frame with no saved overlay draws none. Ground Truth has no image-space boxes; its floor tracks appear only in the world plane. The world plane is a metre grid in `dataset_world`, without a CAD, aisle, shelf or zone claim. Original positions are solid; centered derived smoothing is dashed amber and has `NOT_EVALUATED` accuracy effect. Lines stop at a missing observation, frame gap, continuity segment, identity or camera boundary. Invalid positions have no marker. Missing means missing evidence, not confirmed physical absence. Three terminated points are included among nine missing observations.

## Saved analytics and privacy

The viewer consumes P2-04 feature values: seven path features, seven temporal features and 179 **per-camera observation** occupancy groups; total saved observed path `13.79873916151217 m`, duration `12.066666666666665 s`, 181 observed intervals. These are prediction-derived operational features. Real zone, dwell and transition values are `UNAVAILABLE_NO_AUTHORIZED_ZONE_GEOMETRY`; unique-person occupancy is `UNAVAILABLE_NO_INDEPENDENT_IDENTITY_EVIDENCE`; global simultaneous occupancy is `UNAVAILABLE_PHYSICAL_SYNCHRONIZATION_UNVERIFIED`; scientific evaluation is `NOT_EVALUATED`. Seven singleton Global IDs are not seven verified unique customers. Two ambiguous candidates remain unmerged; accepted cross-camera links remain zero. There is no face, demographic, persistent identity or cross-visit function.

## Diagnostic trajectory

The `2.060145100328521 m / 0.5333333333333332 s = 3.8627720631159774 m/s` saved feature belongs to `global-track:p1-08:p1-10-postcommit-fe56124-association:0005:804f0fc948e19b7a`, camera `C0001056_v2`, frames 82–90 observed and frame 91 missing. It has nine observed positions, one missing point, eight observed intervals and 90% span coverage. A large original displacement occurs between frames 84 and 85 (about 1.16 m in about 0.0667 s). At frame 84 the original position is `(-0.691755,-0.209030) m`, image box is `[706.875,80.245,820.246,291.153]` pixels and footpoint is `(764.626,286.621)` pixels; at frame 85 these are `(0.362147,-0.701454) m`, `[723.564,80.665,814.715,249.075]` pixels and `(770.052,240.843)` pixels. The large footpoint Y change supports visual inspection but does not establish a tracking/localization defect. The centered smoothed path changes the geometry but is not evidence of improved accuracy. Coordinates remain finite metres, timestamps remain rational presentation time, and continuity is unbroken until the missing point. No obvious unit or lineage inconsistency was found in these saved records; the replay changes no upstream parameter.

## Security and publication

Input manifests are pinned by exact bundle SHA-256 and checked entry by entry for size/hash. Strict existing record schemas and scope/mode checks run before adaptation. The P1-10 manifest verifies all 86 entries. Video paths are bound to the dataset manifest and SHA-256 checked. File reads enforce canonical containment and size limits, rejecting traversal and symlink escape. Run names are bounded ASCII. Publication is temporary-directory then atomic rename, with `NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE`; the output manifest binds every file including decoded images by SHA-256 and byte size. No raw video path or external URL appears in the viewer. Source artifacts remain ignored and unmodified.

The semantic protocol `p2-05-replay-data-1.0.0` hashes canonical prepared data and frame-asset availability. It does not assert rendered pixel identity across browsers. The two final independent builds `p2-05-final-a` and `p2-05-final-c` both produced semantic SHA-256 `63dec6df4571d440aafcc6941487881547ec4bc9d92fc76b1505063ac30d5a43`; each contains 200 decoded JPEGs and 204 integrity entries. Two intermediate runs encountered transient Windows/OneDrive `EPERM` on directory rename and did not publish; retries with new names passed. The browser integration in this environment rejected local `file:` URLs, so no viewer screenshot or browser interaction result is claimed.

Replay tests passed 16/16. The full regression and `phase0:verify` each passed 452/456, with four existing real-data tests rejected because historical run reports contain absolute paths to the original `D:\Đồ án liên ngành` checkout while this implementation lives in an isolated writable checkout. The dataset, video-inspection and projection parts of `phase0:verify` passed. Environment Doctor's only required failure is `ruff` discovery under the checkout's nonexistent `.venv`; the portable Ruff binary ran successfully. `pip check`, JavaScript syntax, dependency listing, static interface detector and `git diff --check` passed. These were historical isolated-checkout failures; canonical finalization below resolves them without changing authorization validators.

## Reproduction

From the project checkout, with the verified ignored P1-10/P2-03/P2-04 bundles and authorized Site03 source MP4s present:

```powershell
npm run test:replay
npm run replay:build -- --run-name my-new-replay --ffmpeg 'D:\Đồ án liên ngành\.tools\ffmpeg\bin\ffmpeg.exe'
```

Open `reports/generated/replay2d/my-new-replay/index.html` in a browser that permits local files. All assets are relative to that directory; no server or network is required. Use the mode selector, Play/Pause, arrows, seek bar, speed selector and track buttons. A new run name is required for every build. The integrated browser rejects `file:` URLs; canonical finalization verified the same static viewer over the limited loopback procedure below.

## Future integration

```mermaid
flowchart LR
 A[Immutable prediction / GT / analytics evidence] --> B[Versioned replay adapter]
 B --> C[Offline 2D viewer]
 B --> D[Future app adapter, only after separate milestone approval]
 E[Same-site verified or reconstructed layout, P2-02] -. optional .-> D
```

P2-02 remains blocked; P2-06, P2-07, production services and 3D rendering are outside this milestone.


## Canonical finalization — 2026-12-03

The canonical repository and isolated checkout both started at fa09252feae1b2fddab0b2b8dcd87f75f588de46. Canonical master was clean and ahead of origin/master by 16 commits; the isolated checkout contained exactly the 15 intended P2-05 files. Only those files were copied and SHA-256 compared. No datasets, tools, dependencies, Git metadata or generated runs were transferred during integration.

### Regression environment

The four isolated failures were absolute-path containment rejections in appearance, association, evaluation and fusion. At the canonical root all four passed, with validators and historical reports unchanged. The first canonical full regression passed 456/456. One subsequent regression test exercises actual FFmpeg crop dimensions and source provenance; replay is now 17/17 and final total 457. The final phase0 result is recorded in P2_05_FINALIZATION_REPORT.md. Environment Doctor resolved portable CPython 3.12.10, configured FFmpeg/FFprobe and the already present canonical .venv/Scripts/ruff.exe (0.17.6), with zero required failure. The isolated .venv did not exist; no environment repair was needed. Ruff, pip check, npm audit (zero vulnerabilities), npm ls, JS syntax and diff checks passed.

### Reproduced rendering correction

Actual browser inspection found that the original JPEGs held the complete stereo frame while boxes referred to sensor0. FFmpeg now crops the left region using crop=896:672:0:0, the same sensor0 convention as packages/multi_camera_iterator/core.py. Images and boxes now share the 896×672 distorted sensor coordinate frame. This changes JPEG hashes, not prepared coordinates or analytics. Run p2-05-canonical-sensor0-c contains 204 verified entries and retains semantic SHA-256 63dec6df4571d440aafcc6941487881547ec4bc9d92fc76b1505063ac30d5a43. Earlier run p2-05-canonical-sensor0-b was generated before the crop edit actually applied and is preserved as superseded, not accepted visual evidence. The semantic protocol is unchanged: it excludes rendered pixels; all JPEG bytes remain individually manifest-hashed. Run reports now preserve camera crop and clean/dirty source revision outside semantic data.

### Actual browser acceptance

The integrated browser opened http://127.0.0.1:18765/index.html. Port 8765 was rejected by Windows (WinError 10013); port 18765 worked without a security override. Play advanced frames, Pause stopped it, forward/back changed 84→85→84, seek selected 91, speed selections 0.5×/2× worked, and mode switches reset frame/track selection. Predicted camera images aligned after the crop correction. Frame 84 displayed original (-0.6918,-0.2090) m at 5.600000 s and smoothed (-0.4704,-0.3038) m; frame 85 displayed (0.3621,-0.7015) m at 5.666667 s and smoothed (-0.0286,-0.5390) m. Boxes/footpoints agree with saved artifacts. Frame 91 displays MISSING with no position marker for that track. Frame 14 for ID suffix b3c21f9638a3ea48 displays MISSING/TERMINATED and no valid position. Original trails and dashed smoothed trails are distinct and break at missing evidence. GT contains only publisher-track:1 and publisher-track:2, no boxes or predicted correspondence. Synthetic contains a clearly labeled synthetic zone and fixture ID; predicted/GT contain no zone polygons. Unavailable metrics retain explicit reasons. No JS console errors/warnings were captured; required images/scripts loaded (200/304); the browser requested an optional absent favicon (404). Default 703 px wide layout has no horizontal overflow; labels inside camera SVGs are small at this width. No scientific or physical accuracy claim is made. The server was stopped after verification.

Screenshots are real full-page JPEGs in reports/generated/replay2d/p2-05-browser-acceptance/: predicted-diagnostic-84.jpg, diagnostic-85.jpg, ground-truth.jpg, synthetic.jpg, missing-91.jpg, terminated-14.jpg. Their hashes and sizes are in screenshots-manifest.json; browser-acceptance.json records interactions.

### Safe optional loopback opening

From D:\Đồ án liên ngành, run the existing portable Python, serving only a verified replay run:

```powershell
& '.\.tools\python-embed\python.exe' -m http.server 18765 --bind 127.0.0.1 --directory 'D:\Đồ án liên ngành\reports\generated\replay2d\p2-05-canonical-sensor0-c'
```

Open http://127.0.0.1:18765/index.html and stop the server with Ctrl+C after use. Do not serve the repository root. For manual reacceptance: inspect predicted frame 84/85 and suffix 804f0fc948e19b7a; seek 91; inspect terminated frame 14; switch GT and Synthetic and confirm frame reset, distinct identifiers and synthetic-only polygon; exercise playback, pause, steps and speed; save actual screenshots.
