# Roadmap

## Planning rules

This roadmap preserves existing milestone IDs and the P0-01 through P0-09 acceptance history. A task is complete only when its criteria were executed and recorded; documentation, scaffolding, or an unexecuted external claim is not completion. Phase 0 gates Phase 1. Backend, frontend, POS, business optimization, and production deployment remain deferred.

Research and open-source names are decision inputs, not dependencies. Any integration requires a pinned revision, license/artifact review, adapter contract, environment/resource evidence, tests, and rollback. See `RESEARCH_AND_OPEN_SOURCE.md`.

## Verified baseline

P0-09 started from ARCH-01 commit `ed3b7f81661d42cd3851f83319dafcead9aaa132`, where P0-01 through P0-08 were complete. On 2026-11-30 P0-09 executed the explicit Site03 publisher localization constraint through all 12 calibrated sensors and increased the full suite to 184/184 with zero failure, skip, or blocked check under the approved project FFmpeg toolchain. P1-03 subsequently established versioned prediction, artifact, experiment, and evaluation contracts without running a model or changing Phase 0 geometry. Dataset validation remains `READY WITH WARNINGS` with 21 legacy warnings. Physical synchronization, independently measured physical localization accuracy, and same-site CAD remain unverified.

P1-01/P1-02 subsequently completed the bounded real multi-camera iterator and publisher Ground Truth normalization. Final batch regression and `phase0:verify` each passed 231/231 with zero failure, skip, or blocked check. No model, weight, detector/tracker metric, physical synchronization claim, or reconstructed layout was introduced.

P1-08 subsequently completed the first hybrid association runtime. Its focused gate passed 29/29 and both full regression and `phase0:verify` passed 335/335 with zero failure, skip or blocked check. The real-data run retained two eligible candidates as ambiguous and accepted no cross-camera link; physical synchronization and association accuracy remain unverified/not evaluated.

## Phase 0 closure — reproducible data and geometry gate

| ID | Objective | Status | Dependencies | Research/reuse | Acceptance criteria | Priority |
|---|---|---|---|---|---|---|
| P0-01 | Safe source-control baseline | PASS | none | Git allowlist/ignore policy | Intentional baseline; source/tests/config/manifests tracked; data, tools, weights, reports and secrets excluded | retained |
| P0-02 | Reproducible environment/bootstrap | PASS | P0-01 | CPython, FFmpeg/FFprobe | Supported Windows setup and doctor report exact tools/capability and fail clearly | retained |
| P0-03 | Generalized dataset manifest schema | PASS | P0-01 | JSON Schema + Ajv | Site-independent Draft 2020-12 contract; legacy Site03 validates through deterministic adapter | retained |
| P0-04 | Secure semantic/physical validation | PASS | P0-03 | existing Node boundary | Exact references, authorized roots, canonical containment, numeric/time/coordinate checks and structured failures | retained |
| P0-05 | Negative fixtures and clean-clone isolation | PASS | P0-03, P0-04 | existing test runner | Required malformed/site/path/link cases execute; clean scope does not claim raw-data evidence | retained |
| P0-06 | Video/timestamp/timebase analysis | PASS | P0-02, P0-04, P0-05 | FFprobe | Rational packet evidence and metadata alignment reported without claiming physical synchronization | retained |
| P0-07 | Full decoding and stereo extraction | PASS | P0-06 | FFmpeg + NumPy/OpenCV artifact path | 3,000 frames/6,000 regions verified; timestamps/pixels linked; security fixture executes with zero skip/block | retained |
| P0-08 | Camera calibration and transforms | PASS | P0-02, P0-03, P0-07 | PRCV Multiview pinned semantics | Polynomial model, sensor order, active `xyzw`, encoded/native mapping and world-ray readiness verified on CPU | retained |
| P0-09 | Verify floor-constraint mapping and independent spatial evidence | PASS | P0-08 | existing calibration; PRCV source; projective geometry; NumPy | Explicit publisher localization plane and status results; all 12 real sensors execute; physical accuracy honestly `NOT EVALUATED`; focused/security/full gates pass | retained |

### P0-09 work breakdown

| Task | Depends on | Output | Acceptance |
|---|---|---|---|
| P0-09a Evidence trace | P0-08 | publisher floor/grid evidence register | PASS — exact Site03 asset/source semantics cited; no CAD substitution |
| P0-09b Constraint contract | P0-09a | additive versioned constraint/localization record | PASS — units, frame, equation/revision, provenance, validity and compatibility explicit |
| P0-09c Intersection implementation | P0-09b | reusable ray/plane operation | PASS — finite/domain/parallel/behind-camera checks; no implicit default constraint |
| P0-09d Correspondence audit | P0-09a | compatibility matrix and optional evaluation adapter | PASS — no compatible independent correspondences; physical metric `NOT EVALUATED` |
| P0-09e Evidence and regression | P0-09c, P0-09d | ignored JSON/Markdown report and tests | PASS — spatial 12/12 and full 184/184, zero skip/block |

Phase 0 data/geometry gate is closed. This does not close the AI MVP or convert computational consistency into physical accuracy.

## Phase 1 — offline tracking-first vertical slice

| ID | Objective | Status | Dependencies | Research/reuse | Acceptance criteria | Priority |
|---|---|---|---|---|---|---|
| P1-01 | Metadata-aligned multi-camera frame iterator | PASS | P0-07, P0-08 | existing decoder/timebase | Per-camera records preserve missing/ambiguous state and never label same-index frames physically synchronized without evidence | completed; 6 cameras/12 sensors executed |
| P1-02 | Normalize ground-truth trajectories | PASS | P0-08 | PRCV annotation semantics | Typed anonymous floor-track records preserve source, grid/world transform, provenance, and round trip | completed; 910/910 records normalized |
| P1-03 | Version prediction and experiment contracts | PASS | P0-08; architecture approval | existing manifest/calibration patterns | Contract 1.0.0 separates detection, local track, spatial/appearance/association/fused/trajectory records and experiment/artifact/evaluation metadata; canonical adapters, JSONL security, status semantics, and regressions execute without model dependencies | retained; enables AI/eval |
| P1-04 | Select and run one person-detector baseline | PASS | P1-01, P1-03 | YOLOX-Tiny `0.1.1rc0`, OpenCV DNN | Official release/source reviewed separately; local digest and no-auto-download ONNX loader; 30/30 fixed real observations; canonical validated artifacts/visuals/runtime; unsupported accuracy metrics remain `NOT_EVALUATED` | completed |
| P1-05 | Run one per-camera tracker baseline | PASS | P1-04 | ByteTrack `d1bf019`; tracking-only NumPy port | 200 continuous real frames across two independent scopes; 360 detections, 197 valid track records, seven scoped tracks, explicit empty/failure accounting, deterministic replay, actual visualization, and zero runtime failure | completed |
| P1-06 | Perception-to-geometry adapter | PASS | P0-09, P1-03 | reused P0-08/P0-09 | 197 real outcomes: 188 valid, 1 invalid, 8 ineligible; validated contracts, integrity and visualization | critical |
| P1-07 | Appearance Re-ID feature extraction baseline | PASS | P1-05, P1-06 | OSNet x0.25, OpenCV DNN | 197 outcomes; 189 actual 512-D L2 embeddings, 8 ineligible, zero failure; no identity decisions or fake metrics | critical |
| P1-08 | Hybrid spatial-temporal association baseline | PASS | P1-02, P1-03, P1-07 | deterministic Hungarian; OSNet evidence | Ten candidates fully accounted; hard gates and normalized costs; two eligible pairs retained ambiguous; zero forced matches; seven anonymous run-scoped IDs | completed |
| P1-09 | Reproducible evaluation harness | PASS | P1-02, P1-03, P1-05, P1-08 | existing contracts; TrackEval deferred for incompatible labels | Verified input bundle; 24 readiness results; eight operational diagnostics; zero fabricated scientific values; two-replay normalized hash; semantic baseline 1.0.1 accepted with historical reference preserved | completed |
| P1-10 | Evidence-complete vertical slice | PASS | P1-09 | existing gates and artifacts | One command executes approved subset from validation through evaluation and preserves all Phase 0/security/provenance gates | completed; 86-entry fresh-run evidence bundle |

## Phase 2 — dataset, fusion, analytics, and visualization foundation

| ID | Objective | Status | Dependencies | Research/reuse | Acceptance criteria | Priority |
|---|---|---|---|---|---|---|
| P2-01 | Add an approved compatible evaluation source | PARTIALLY IMPLEMENTED | P1-03 | approved scene_041 acquisition and Stage C integration accepted with warnings; scientific protocols pending | Exact revision/license/size/scene selected; manifest passes gates; labels support named metrics; source remains separate from Perceive | medium |
| P2-02 | Acquire or reconstruct a same-site layout | BLOCKED | manifest capability | publisher layout or explicit traditional calibrated reconstruction | Static same-site observations → stereo depth → multi-view point-cloud fusion → metric geometry → 2D floor plan → mesh; provenance class, scale/alignment uncertainty, observed coverage and site binding verified; never invent unseen geometry or mix sites | medium after tracking MVP |
| P2-03 | Fuse global observations/trajectories | PASS | P1-08, P1-09 | geometric late fusion | Duplicate suppression, smoothing, missing observations, confidence/uncertainty and continuity are evaluated | completed; deterministic contracts and honest singleton real run |
| P2-04 | Extract analytics-ready anonymous features | PASS_WITH_WARNINGS | P1-10, P2-03 | dependency-free deterministic Node baseline | Dwell, occupancy, zones, transitions and paths have units, missing/uncertain rules, provenance and fixture tests | completed; real zone groups unavailable without authorized geometry |
| P2-05 | Build synchronized 2D replay | PASS_WITH_WARNINGS | P1-10; P2-02 optional | Node.js, static HTML/CSS/JavaScript/SVG | Ground-truth/predicted/synthetic modes are distinct; one timeline; world-coordinate view does not claim CAD. Canonical browser interaction and real screenshot evidence pass; physical synchronization remains UNVERIFIED | completed |
| P2-06 | Evaluate behavior grouping/next-zone baselines | PLANNED | P2-01, P2-04 | statistical baseline before complex models | Site/session splits, simple baselines, stability/error metrics and limitations recorded; no intent profiling | low |
| P2-07 | Advanced BEV/fusion benchmark | DEFERRED | P1-10, P2-01, resource/license approval | MVDet/MVDeTr/TrackTacular as references | Explicit research question, compatible camera adapter/data, budget and fair benchmark; does not replace the primary baseline by default | research |

## Critical path and parallelization

Critical path after Phase 0: `P1-01 + P1-03 → P1-04 → P1-05 → P1-06 → P1-07 → P1-08 → P1-09 → P1-10`; P1-02 is complete and feeds P1-08/P1-09.

P1-01 through P1-10 are implemented and verified, including the explicit P1-09 semantic baseline 1.0.1 re-acceptance and one fresh P1-10 run from validation through evaluation. P1-10 does not implement P2-03 global trajectory fusion; dashboard/backend and reconstruction remain off the completed evidence-slice path.

The executed P1-10 slice remains frozen to frames → one person detector → ByteTrack local tracking → approved OSNet appearance → geometry-aware hybrid association → operational evaluation. P2-03 consumes those saved artifacts as a separate downstream fusion stage and does not change P1-10 orchestration. Alternative trackers, neural BEV, NeRF, Gaussian Splatting, DUSt3R/MASt3R, advanced trajectory models, behavior clustering, distributed processing, and POS remain deferred until evidence identifies a concrete gap.

P2-03 is implemented as deterministic saved-artifact geometric late fusion. The real P1-10 input retains zero accepted links, two ambiguous candidates and seven singleton Global IDs; therefore 188 valid observations are explicitly single-source pass-throughs, one invalid observation has no coordinate, nine trajectory points are missing, and the real multi-camera denominator and scientific accuracy remain unevaluated.

The post-P2-03 review moved strict P2-03 wire fields to Prediction Record/Artifact Manifest 1.1.0 and preserved 1.0.0. P2-04 now passes its official implementation criteria through real path/temporal/per-camera occupancy evidence plus explicitly synthetic analytical zone/dwell/transition fixtures. It does not weaken the unavailable real-zone boundary: Site03 zone membership, dwell and transitions remain `UNAVAILABLE_NO_AUTHORIZED_ZONE_GEOMETRY`, unique-person occupancy is unavailable and physical synchronization/scientific accuracy remain unverified/not evaluated. P2-05 now passes canonical offline replay acceptance with explicit physical synchronization and scientific limitations; see SYNCHRONIZED_2D_REPLAY.md.

## Deferred product phases

Only after the AI/data vertical slice is accepted should the project authorize application infrastructure, POS/time-bounded joins, product-placement optimization, demand/stockout forecasting, replenishment batching, employee routing, or checkout/support allocation. Each requires a data owner, privacy/legal review, versioned contract, offline baseline, operational KPI, rollback, and acceptance test. None is implemented.

## 2026-12-03 — P2-01 staged integration note

Stage B acquisition is accepted PASS_WITH_WARNINGS. Stage C source integration/contracts/adapters are implemented for the approved synthetic scene_041 pilot, with deterministic generated evidence and 507 permitted tests passing. Stage C acceptance is BLOCKED by two mandatory existing real-model regression files that the Stage C instruction does not authorize. Scientific evaluation remains NOT_EVALUATED and P2-01 remains incomplete; its task row and previously accepted task verdicts are unchanged. P2-06 dependencies are therefore not cleared. No Stage D, scientific inference, scoring or new model execution is authorized by this note.

## 2026-12-03 — P2-01 Stage C-R acceptance closure

Stage C is PASS_WITH_WARNINGS after the authorized Perceive YOLOX/OSNet regressions and complete phase0:verify/full regression 515/515, with zero required failures/skips/blocks. Source integration 58/58, contracts 19/19, security 92/92 and preservation gates pass. The prior Stage C BLOCKED note above is historical. P2-01 is PARTIALLY IMPLEMENTED, not PASS: scientific protocols and NVIDIA evaluation remain pending, scientific evaluation NOT_EVALUATED. Previously accepted task verdicts are unchanged and P2-06 dependencies are not cleared. No Stage D inference/scoring or later task is authorized here.


## 2026-12-03 — P2-01 Stage D-1 technical implementation

Stage C-F integration remains accepted; Stage C remains PASS_WITH_WARNINGS. D-1 approved detection protocol, source mono wrapper, complete-prediction coverage/integrity, EvaluationResult1.1 and bounded NumPy evaluator are PASS_WITH_WARNINGS after88/88 model-free targeted tests and603/603 official full regression, zero failures/skips/blocks. Secondary sensitivity changes GT boundary handling only. All actual NVIDIA inference/smoke/scoring remains separately gated; scientific evaluation NOT_EVALUATED and P2-01 PARTIALLY IMPLEMENTED. P2-06 and Stage E are not cleared. No commit/push is performed; D-2 command specification is preparation only.
