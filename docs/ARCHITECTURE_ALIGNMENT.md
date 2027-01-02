# Architecture Alignment — Research-Integrated Hybrid Architecture v2.0

## 2027-01-02 · ShopMap and the operational view

Spatial v1 connects the existing ShopMap contract, Inventory Ledger, evidence reducer, simulation and React workspace. The R12 registry is the only enabled placement authority for the new replay. Public shelf images remain unbound. Geometry reconstructed from images has its own frame and review scope. The metadata-only pilot checks reuse the existing handoff schema. Physical validation awaits same-store evidence.

[Module boundaries and APIs](../reports/tasks/spatial_intelligence_digital_twin_v1/architecture_decisions.md) · [Next handoff](../reports/tasks/spatial_intelligence_digital_twin_v1/teammate_handoff.md)

## 2027-01-01 · Inventory Digital Twin v1 alignment

Inventory extends the existing evidence, research and simulation paths. It adds a typed observation family, bounded SQLite readers, a ledger projection, inspection decisions and a versioned API to the existing SmartStore server. The research workspace uses the existing application shell. The ShopMap adapter checks site, mapping validity, geometry, calibration, session and evidence. Only the synthetic exercise can bind. Public shelf images remain pixel annotations. This scope leaves the earlier spatial and tracking gates unchanged.

[Implementation map](../reports/tasks/inventory_digital_twin_v1/implementation_manifest.json) · [Evidence boundaries](../reports/tasks/inventory_digital_twin_v1/architecture_decisions.md)

> SS-01 current baseline (2026-12-07): [SMARTSTORE_SYSTEM_BASELINE.md](SMARTSTORE_SYSTEM_BASELINE.md). The earlier architecture below is retained as milestone history; later product/commerce/fusion implementation is reconciled in SS-01.

Status date: 2026-12-02. Architecture revision label: `Smart Store AI — Research-Integrated Hybrid Architecture v2.0`. ARCH-01 remains the original checkpoint; post-P1-09 executable evidence is reconciled in `POST_P1_09_ARCHITECTURE_AUDIT.md`.

## Scope and evidence base

ARCH-01 is a documentation and architecture checkpoint. It preserves the executable P0-08 baseline at Git revision `c69c9601c724e1dc47134cfec56e935bc5cd28f7`; it does not add a production model, dependency, service, schema version, or dataset. The audit inspected tracked packages, scripts, tests, schemas, manifests, project instructions, Git history, ignored-asset validation output, and the official references registered in `RESEARCH_AND_OPEN_SOURCE.md`.

Status vocabulary is evidence-based:

- **IMPLEMENTED AND VERIFIED**: executable code and a current passing test or real-data gate exist.
- **IMPLEMENTED WITH WARNINGS**: executable evidence exists with recorded non-blocking limitations.
- **PARTIALLY IMPLEMENTED**: only part of the layer contract is executable.
- **PLANNED**: approved target design without runtime implementation.
- **BLOCKED**: a required evidence source or dependency is unavailable.
- **NOT APPLICABLE**: deliberately outside the current scope.
- **NOT EVALUATED**: evidence was not collected.

## Logical-layer mapping

| Layer | Repository evidence | Status | Gap | Strategy |
|---|---|---|---|---|
| 01 Data Infrastructure | Existing validation/inspection/decoding plus P1-01 bounded multi-camera iterator and P1-02 normalized Ground Truth; versioned schemas and positive/negative/security/real-data suites | IMPLEMENTED WITH WARNINGS | Clean-clone data acquisition, cross-platform evidence, physical synchronization, and complete legacy metadata remain unresolved | Preserve modules and contracts; add only downstream-required adapters and capabilities |
| 02 Camera Geometry | `packages/calibration`, Calibration Contract 1.0.0, source-backed polynomial model, transforms, security boundary, 8 calibration tests | IMPLEMENTED WITH WARNINGS | Six legacy calibration revisions and physical accuracy are unverified | Reuse unchanged; no generic fisheye substitution or duplicate geometry implementation |
| 03 Spatial Localization | P0-09 constraint and P1-06 bottom-center mapping reusing P0-08 | IMPLEMENTED WITH EVIDENCE LIMITS | No independent physical residual, arbitrary depth, triangulation, or uncertainty model | Preserve as an independent P1-08 evidence channel |
| 04 Visual Perception | P1-01 frames, P1-03 contracts, P1-04 YOLOX-Tiny, P1-05 ByteTrack, P1-06 geometry adapter, and P1-07 OSNet x0.25 512-D appearance extraction | IMPLEMENTED WITH EVIDENCE LIMITS | Detector/tracker/identity accuracy and appearance Rank-1/Rank-5/mAP are not evaluated | P1-08 may consume session-scoped appearance as optional evidence; no identity claim |
| 05 Hybrid Multi-camera Association | P1-08 bounded tracklets, exact computational-timeline gate, geometry/motion gates, optional appearance cost, deterministic Hungarian assignment, complete candidate accounting and anonymous run-scoped IDs | IMPLEMENTED WITH EVIDENCE LIMITS | Physical synchronization and compatible identity GT unavailable; thresholds provisional; accepted run has zero accepted links because two candidates are ambiguous | Preserve negative result; P1-09 evaluates only compatible semantics; fusion remains P2-03 |
| 06 Global Spatial Fusion | No fusion or global trajectory runtime | PLANNED | Observation fusion, duplicate suppression, smoothing, uncertainty propagation, and continuity are absent | Geometric late fusion first; neural BEV is a conditional research extension |
| 07 Retail Intelligence | Requirements and target analytics only | PLANNED | No verified global trajectories or zone definitions | Explainable trajectory statistics first; no conversion claims without POS evidence |
| 08 Digital Twin and Visualization | Site03 world/grid conventions and separate Site08 STL inspector; no synchronized app | PARTIALLY IMPLEMENTED | No verified Site03 CAD/floor image, replay UI, or overlay | First render a labeled 2D dataset-world coordinate view; 3D waits for same-site verified or explicitly reconstructed layout |
| 09 Application Platform | API/database/dashboard documents are design only | PLANNED | No backend, persistence, frontend, orchestration, or observability runtime | Keep offline batch artifacts and reproducible replay as MVP boundary; do not choose production stack in ARCH-01 |
| 10 Research and Evaluation | Phase gates, runner, provenance, P1-02 Ground Truth, P1-03 contracts and P1-09 compatibility/operational evaluator | IMPLEMENTED WITH EVIDENCE LIMITS | Current labels support no scientific detection/tracking/Re-ID/association metric; no ablation runner | Preserve `NOT_EVALUATED`; add metric adapters only with compatible independent labels |

Security, privacy, provenance, versioned contracts, logging, and testing remain cross-cutting. No face recognition, persistent identity, demographic inference, or cross-visit linking is allowed.

## Contract boundaries

1. **Asset boundary** — runtime-authorized roots, canonical containment, immutable source metadata, hashes where available, and dataset/site/revision compatibility gate every read.
2. **Frame boundary** — camera, sensor, frame index, rational timestamp, timestamp provenance, and synchronization status travel together. Equal stream timing is not proof of a shared physical clock.
3. **Geometry boundary** — encoded pixel, region pixel, native sensor pixel, ideal ray, sensor optical frame, dataset world, floor map, and BEV grid are distinct. `Calibration Contract 1.0.0` remains backward compatible and separate from `Dataset Manifest 1.0.0`.
4. **Observation boundary** — raw frames, predicted detections, local tracks, associations, fused points, ground truth, and analytics are different record types. A consumer must not infer one from another.
5. **Identity boundary** — global IDs are random, anonymous, session-scoped technical identifiers. Unmatched and ambiguous records are first-class outcomes.
6. **Evaluation boundary** — immutable input revision, split, configuration, seed, environment, model/artifact revision, timings, raw metrics, failures, and hashes define an experiment. Unsupported metrics are `NOT EVALUATED`.

Candidate interfaces are deliberately not promoted to new schemas in ARCH-01. P1-03 must first demonstrate concrete consumers and a compatibility/migration plan.

## Conflicts, adapters, and non-goals

- The existing repository is Node orchestration plus narrow Python numerical/pixel workers. External Python trackers require adapters; they do not justify replacing the validated Node filesystem boundary.
- Perceive uses a publisher polynomial camera model. Pinhole/homography and BEV repositories may be research references, but their camera assumptions are not compatible without an explicit projection adapter and validation.
- Site03 `z=0` is now traced to publisher localization/grid code and tested by P0-09. It remains a computational constraint, not an independently surveyed physical-floor or accuracy claim.
- P1-01 executes same-index metadata alignment and preserves physical synchronization as `UNVERIFIED`; same-index/equal-rate evidence is never upgraded to a physical clock claim.
- Scenario 007 ground truth contains anonymous floor trajectories, not per-camera boxes. It cannot alone support detector AP or standard image-space tracking HOTA/IDF1.
- Site08 CAD is never an adapter for Site03. A world-coordinate visualization without CAD must be labeled as such.
- AGPL code or weights cannot enter the production dependency graph without an explicit licensing decision. Repositories without a clear license remain reference-only.
- Ten logical layers do not imply microservices, ten packages, a database, or a frontend. Those would be premature for the offline evidence-first slice.

## Critical path and parallel work

After P1-01 through P1-09 acceptance, P1-10 is the immediate next milestone. P0-09 remains the retained geometry gate for valid world localization.

Work may proceed in parallel only after its contracts are approved:

- Data/geometry: P0-09, then P1-01/P1-02/P1-06.
- Perception: P1-03 through P1-07 are complete; P1-10 may orchestrate them but must not change their accepted semantics.
- Evaluation: P1-09 is implemented; scientific adapters remain blocked on compatible independent labels.
- Visualization: contract fixtures labeled `synthetic` or `ground_truth` may be designed, but application implementation remains deferred and cannot be used to claim predicted capability.

## Architecture review decisions

- Preserve P0-01 through P0-08 as passed; do not reopen them without regression evidence.
- Use the tracking-first pipeline as the primary offline MVP. Treat fusion-first BEV architectures as later benchmarks/research extensions.
- Reuse PRCV semantics through the existing calibration adapter; do not depend on its legacy full runtime.
- Use geometry, time, topology, motion, observation quality, and optional appearance as separate evidence channels. Normalize costs and allow missing evidence; do not hardcode an unvalidated weighted sum.
- Defer backend/frontend/POS/business optimization until the AI/data vertical slice emits reproducible global trajectories and evaluation artifacts.
- Freeze the MVP to one detector and one ByteTrack baseline. Optional OSNet appearance requires separate weight/license/privacy approval; alternative trackers, neural BEV, neural reconstruction, advanced trajectory prediction and distributed processing remain deferred.
- Keep spatial reconstruction outside the tracking critical path: traditional same-site calibrated stereo/multi-view geometry first, observed coverage only, then 2D floor plan and mesh-based 3D. Open3D/Three.js remain candidates rather than selected runtimes.

| Decision | Context and alternatives | Selected approach / rationale | Trade-offs and risks | Validation requirement |
|---|---|---|---|---|
| Logical layers, not services | Ten layers could become packages/services or remain responsibility boundaries | Map onto existing modules first; avoids empty abstractions and stack churn | Some modules may later need extraction | Add a boundary only with a real consumer, contract test, and migration plan |
| Tracking-first MVP | Tracking-first vs neural BEV/fusion-first | Tracking-first exposes failure sources and reuses verified geometry with lower resource/dependency risk | May underperform learned fusion in crowded scenes | Complete P1-10, then benchmark advanced fusion fairly on compatible data |
| Source-specific geometry adapter | Replace polynomial model, embed PRCV runtime, or adapt semantics | Keep local P0-08 implementation pinned to PRCV evidence | Numerical inversion and hull limits remain; upstream drift must not be followed silently | Source vectors, exact assets, domain tests, and pinned revision stay recorded |
| Evidence-aware association | Appearance-only, geometry-only, forced assignment, or hybrid | Hard gates plus normalized separable evidence; unmatched/ambiguous are first-class | Calibration/time uncertainty may reduce recall; weight tuning can overfit | Controlled ablation on fixed observations/splits with score breakdown and failure analysis |
| Offline artifacts before platform | Build services/UI now or stabilize domain outputs first | Reproducible batch artifacts first | Delays interactive demo but prevents mock-driven contracts | Versioned predictions/experiments and one evidence-complete command before platform authorization |
| License-gated open source | Vendor whole frameworks, port selected code, or use references only | Narrow adapters for approved permissive components; AGPL/unclear-license candidates deferred/rejected | More local integration work; detector choice remains open | Exact code/weight licenses, revision, hash, safe loader, environment and adapter tests |

## Completed milestone: P0-09

P0-09 verified floor-constraint mapping and audited independent spatial correspondence evidence without expanding into person detection or tracking.

Delivered implementation:

1. Trace the publisher evidence for the Site03 world floor/grid and record its provenance and scope.
2. Add a typed, status-bearing ray/plane intersection that consumes P0-08 world rays, rejects parallel/behind-camera/out-of-domain results, and never defaults silently to `z=0`.
3. Define coordinate/result records with units, input pixel frame, camera/sensor, frame, constraint revision, validity reason, and provenance.
4. Inventory independent landmarks or annotation correspondences. If none support pixel-to-floor physical error, report the metric `NOT EVALUATED`; do not synthesize it.
5. Test synthetic geometry, failure/security cases, the real constraint chain, and regression suites. Keep Site08 assets separate.

Acceptance evidence:

- Every floor intersection names an evidence-backed plane/constraint and complete transform chain.
- Synthetic intersections and negative cases have numerical tests; invalid and behind-camera results fail closed.
- Real Site03 execution reports coverage and validity without claiming physical accuracy from round-trip consistency.
- Any independent correspondence metric states source, sample count, units, method, residual definition, and limitations; otherwise the report explicitly records why it is unavailable.
- `npm run phase0:verify`, security tests, manifest validation, and `git diff --check` remain green with zero required skips/blocks.
- No tracker, backend, frontend, or cross-site asset is introduced. P1-04 is the sole approved detector; its large weight and generated outputs remain ignored.

Delivered artifacts are Spatial Localization Contract 1.0.0, reusable status-bearing geometry, the secure real-data chain, focused tests, an ignored generated evidence report, and updated coordinate/roadmap/progress documentation. All 12 real sensors executed; physical accuracy remains `NOT EVALUATED` because compatible independent correspondences are absent.

## 2026-12-03 — P2-01 Stage C implementation alignment (acceptance BLOCKED)

The NVIDIA source is implemented through packages/physicalai_source, a source manifest/profile and evaluation-only contracts, rather than a service, broad framework or replacement Perceive pipeline. Existing decoding, Ajv validation, secure path handling and ByteTrack are reused. Node retains orchestration/filesystem authority; bounded Python workers have separate FRAMES, GT and no-observation RUNTIME roles. No model entry point is called.

Prediction 1.2.0 explicitly introduces full mono encoded coordinates; historical schemas and Perceive evidence are unchanged. Raw projective calibration has fail-closed world capabilities. The source-specific 30 FPS binding is separate from the frozen Perceive configuration and actual rational PTS supplies time. The existing 15 Hz replay remains Perceive-specific and is not enabled for NVIDIA.

Two source executions validate actual full-pilot decode and deterministic GT/availability. Stage C's scientific protocol document is a proposal only. 507 permitted regression tests pass; two mandatory real-model test files are blocked by the authorization boundary. Stage C is BLOCKED; P2-01 remains incomplete. See PHYSICALAI_SOURCE_INTEGRATION.md and P2_01_STAGE_C_REPORT.md.

## 2026-12-03 — Current P2-01 Stage C-R acceptance

Stage C technical integration is IMPLEMENTED WITH WARNINGS / PASS_WITH_WARNINGS after the separately authorized historical Perceive model regressions: phase0:verify full regression 515/515 with zero failures/skips/blocked, source 58/58, contracts 19/19 and security 92/92. The earlier Stage C BLOCKED entry records the superseded authorization boundary. Existing Perceive behavior, 15 historical schema bytes, source frame/decoder functions, 30 FPS binding and frozen thresholds are preserved.

The only source correction binds GT provenance to consumed bytes and reuses existing video/path authorization at GT consumption boundaries. Strict code pathways isolate GT from frame/prediction requests, while same-account filesystem access is not OS-sandboxed. P2-01 remains PARTIALLY IMPLEMENTED; scientific semantics/protocols remain unresolved and scoring/world capabilities remain disabled. No Stage D begins. See P2_01_STAGE_CR_REPORT.md.


## 2026-12-03 — P2-01 Stage D-1 detection slice

The research/evaluation layer now has a bounded source-specific image-detection implementation in packages/physicalai_detection. It reuses existing YOLOX preprocessing/postprocessing, source mono decoding, contract authority and Node/Python orchestration. No framework/service, dependency or downstream world capability is added. Separate coverage/run contracts establish successful empty frames and complete 3000-frame accounting; EvaluationResult1.1 adds MONO coordinates and provenance/population without modifying historical schemas.

Only synthetic frames, deterministic stubs and saved synthetic predictions exercise NVIDIA adapter/evaluator tests. Previously authorized Perceive regressions retain their original data/model scope. Annotation-relative semantics are fixed before actual NVIDIA predictions; secondary changes GT only. Detection execution gates remain closed for D-1, and scientific evaluation NOT_EVALUATED/P2-01 PARTIALLY IMPLEMENTED. Current acceptance evidence is in P2_01_STAGE_D1_REPORT.md.

## 2027-01-01 — Public retail inspection allocation

The research path reuses the temporal observation reducer, admission order, cooldown and decision, alert and work links. Both `selectWork` and hourly replay call `selectHour`. Python prepares a separate verified weekly index and checks the Node decisions independently. Replay requests expose the known prefix. Full-day outcomes and paired store analysis require explicit review. Cursor storage is local to the CLI and separate from the read-only weekly data and v1 evaluation. Site03 sensor coverage stays in its own spatial experiment.

An optional weekly TreeSHAP index explains an eligible forecast at its own origin. The reader checks the model, score and source before returning feature contributions. The replay response can identify the SKUs that already took a slot at the selected hour. Only review can show their outcomes, calculate a bound using later labels or compare full-day P2 orders. Each ordering spends its own budget and maintains its own cooldown from opening time. The auxiliary model changes rank only. LT contributes a separate aggregate result and has no SKU replay route.

[Data flow and rollback](../reports/tasks/retail_alert_policy_v2/morning_report.md) · [HTTP and publication checks](../packages/retail_dashboard/allocation_api.mjs)
