# Roadmap

## Planning rules

This roadmap prioritizes the AI and data foundation. Backend, frontend, POS, inventory operations, forecasting, routing, and workforce modules are deferred. A task is complete only when its acceptance criteria have been executed and recorded; documentation or scaffolding alone is not completion. Existing Node Phase 0 checks remain a regression gate.

## Verified baseline

As of 2026-11-29, the Site03 manifest, six publisher-hash-matched MP4 containers, packet metadata, full decoded-frame timelines, geometric stereo regions, calibration/scene linkage, floor-grid ground truth, central-ray sanity projection, and the separate Site08 ASCII STL inspector execute successfully. All six streams are aligned by reported and decoded metadata; physical synchronization, sensor ordering, and native-to-encoded calibration mapping remain unverified. Pixel projection, detector/tracker execution, cross-camera association, and AI metrics have not been implemented.

## Phase 0 closure — reproducible data gate

| ID | Task | Depends on | Acceptance criteria |
|---|---|---|---|
| P0-01 | Establish a source-control baseline | None | Repository has an intentional initial commit or documented equivalent; `git status` is understood; raw data, `.tools`, generated reports, secrets, and weights remain ignored. |
| P0-02 | Add reproducible environment bootstrap and doctor command | P0-01 | A clean Windows setup installs or discovers supported Python and FFmpeg/FFprobe; reports versions and CPU/GPU capability; portable Python is not assumed from an ignored directory; command fails clearly when a tool is missing. |
| P0-03 | Define a generalized manifest schema | P0-01 | Schema covers provenance, license, revision, site/session/scene, cameras, layout, timebase, coordinates, and hashes without site03 constants; the current manifest validates unchanged. |
| P0-04 | Harden Node validation and paths | P0-03 | Exact scene/revision matching replaces prefix matching; resolved assets cannot escape dataset root; quaternion/timebase/numeric ranges are checked; validation remains structured and nonzero on failure. |
| P0-05 | Add self-contained negative fixtures | P0-03, P0-04 | Tests reject duplicate cameras, missing assets, bad hash, wrong site/CAD, wrong scene revision, invalid quaternion/grid/FPS, path traversal, and unsupported provenance; tests do not require modifying raw data. |
| P0-06 | Inspect video containers, packets, and multi-camera timebases | P0-02, P0-04, P0-05 | A generic secure FFprobe module inspects all six streams; rational timestamp, packet ordering, FPS/duration, stereo metadata, and alignment evidence are reported without equating packets with decoded frames or metadata alignment with physical synchronization; focused and regression tests pass. |
| P0-07 | Verify decoded video content — **complete** | P0-06 | FFmpeg/OpenCV decodes every frame in all six files; decoded counts and frame-level timestamps are checked against P0-06 packet/container evidence; left/right stereo dimensions are verified without assuming sensor order; a privacy-safe contact sheet is reviewed and kept outside Git if restricted. Final acceptance additionally requires the Windows file-symlink security fixture to execute without skip. |
| P0-08 | Implement typed Python adapters with Node parity | P0-02, P0-03, P0-06 | Pydantic models parse the reference manifest, source metadata, scene, calibration, ground truth, and inspection contract; parity fixtures produce equivalent accept/reject decisions; Python tests pass on CPU. |
| P0-09 | Confirm calibration conventions | P0-07, P0-08 | Quaternion order, local optical axis, polynomial pixel-to-ray semantics, sensor ordering, and native-to-encoded resize/crop transform are confirmed from publisher code or independent correspondences and documented with executable tests. |

Phase 0 closes when P0-01 through P0-09 pass and `npm run phase0:verify` remains green. P0-01 through P0-07 are complete. P0-07 verified all 3,000 decoded frames, 6,000 geometric regions, and the required Windows file-symlink escape fixture with zero skipped or blocked checks after Developer Mode was enabled and the process restarted. P0-08 and P0-09 remain open. The Phase 0 exit gate is not satisfied.

## Phase 1 — offline AI vertical slice

| ID | Task | Depends on | Acceptance criteria |
|---|---|---|---|
| P1-01 | Build metadata-aligned multi-camera frame iterator | P0-07, P0-08 | Iterator yields per-camera records against an explicitly metadata-aligned replay coordinate, reuses verified 896×672 geometric regions, preserves missing/ambiguous state, and never labels same-index frames physically synchronized without new evidence. |
| P1-02 | Normalize ground-truth trajectories | P0-08 | Scenario 007 annotations become typed `(session, global_track, frame, x, y)` records with source/provenance and round-trip/grid-coordinate tests. |
| P1-03 | Define prediction and experiment schemas | P0-08 | Detection, local-track, association, trajectory, run-config, timing, and artifact schemas are versioned and validated; no database or API is required. |
| P1-04 | Run a person-detector baseline | P1-01, P1-03 | One pinned model runs on a documented subset and CPU fallback; outputs and latency are stored through the prediction schema; only metrics supported by available labels are reported. |
| P1-05 | Run a per-camera tracking baseline | P1-04 | One pinned tracker consumes saved detections, emits deterministic local tracks for a fixed seed/config, and records runtime and failure cases. |
| P1-06 | Implement polynomial pixel-to-ray mapping | P0-09 | Numerical tests cover image center, calibration hull, invalid pixels, both sensors, and encoded/native transform; results agree with verified reference behavior within a declared tolerance. |
| P1-07 | Project supported observations to the floor | P1-05, P1-06 | Footpoint policy and uncertainty are explicit; projected records preserve evidence; independent correspondences or ground tracks produce an executed localization evaluation where valid. |
| P1-08 | Implement spatial-temporal association baseline | P1-02, P1-03, P1-07 | Association uses time/topology/distance/velocity gates, emits score breakdown plus matched/unmatched/ambiguous state, and never creates cross-session identity. |
| P1-09 | Build evaluation harness | P1-02, P1-03, P1-05, P1-08 | Reproducible commands compare independent-camera and associated outputs; unavailable metrics are explicitly skipped; run manifest, environment, timings, hashes, and real results are saved. |
| P1-10 | Package one evidence-complete vertical slice | P1-09 | One command executes validation through evaluation on the approved subset, produces an auditable report, preserves all provenance restrictions, and keeps all Phase 0 tests green. |

## Phase 2 — dataset and behavior foundation

| ID | Task | Depends on | Acceptance criteria |
|---|---|---|---|
| P2-01 | Acquire an approved 2D/global-ID evaluation source | P1-03 | License and site/session split are documented; manifest passes the same gates; per-camera boxes/global IDs or an approved annotation plan support the selected metrics. |
| P2-02 | Acquire or reconstruct a same-site layout | P0-03 | Asset is publisher-linked or labeled `reconstructed`; scale/alignment uncertainty and semantic coverage are recorded; it is never mixed with another site. |
| P2-03 | Extract analytics-ready anonymous features | P1-10 | Dwell, zone transition, path, and visit-level features have definitions, units, missing-data rules, uncertainty, provenance, and fixture tests. |
| P2-04 | Evaluate behavior grouping and next-zone baselines | P2-01, P2-03 | Baselines precede complex models; splits avoid frame leakage; executed stability/prediction metrics and limitations are recorded. |

## Deferred product phases

Only after the AI/data contracts and evidence gates above are accepted should the project plan backend/database/job infrastructure, synchronized user interfaces, POS joins, placement optimization, demand and stockout forecasting, replenishment batching, employee routing, or checkout/support allocation. Each future module requires its own data owner, privacy review, offline baseline, operational KPI, rollback strategy, and acceptance test. None is currently implemented.
