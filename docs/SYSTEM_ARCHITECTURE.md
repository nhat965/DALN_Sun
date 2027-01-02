# System Architecture

## Spatial v1 · research mode

The Inventory and Spatial CLI launchers use `frontend/spatial-start.mjs` to mount `/retail/spatial/v1/` on the existing loopback listener. `frontend/start.mjs` retains its measured Inventory behavior when invoked directly. Offline reconstruction publishes bounded review files. The server reads qualified artifacts, serves the R12 geometry and projects its ledger by effective day and knowledge day. The dashboard displays selected products, evidence, decisions and derived layout comparisons in the Inventory workspace. It never sends a filesystem path or a placement approval.

[Route examples and coordinate frames](../reports/tasks/spatial_intelligence_digital_twin_v1/architecture_decisions.md) · [Reproduction](../reports/tasks/spatial_intelligence_digital_twin_v1/demo_guide.md)

## Inventory Digital Twin v1 · research mode

The `--public-inventory` mode of `frontend/start.mjs` serves the existing React app and `/retail/inventory/v1/`. Offline Python jobs validate pinned files, publish partitioned SQLite indexes and produce time-bounded model outputs. Node reads the selected store, SKU, channel and period, projects observations through the evidence reducer and links the resulting review decision, alert and work item. An isolated POST computes scenarios against an observed snapshot. Outcome data is available only through explicit post-review. No real order or assignment endpoint is exposed.

The optional CGC archive provides reported inbound and outbound quantities for checking the same ledger. Its `commercial-catalog` and `commercial-replay` routes require post-review. A separate province and commodity scope prevents the creation of a retail SKU, shelf balance or sales record.

See the [data flow, routes and scope checks](../reports/tasks/inventory_digital_twin_v1/architecture_decisions.md), [Windows demo](../reports/tasks/inventory_digital_twin_v1/demo_guide.md) and [historical studies](../reports/tasks/inventory_digital_twin_v1/overall_report.md).

> SS-01 current baseline (2026-12-07): [SMARTSTORE_SYSTEM_BASELINE.md](SMARTSTORE_SYSTEM_BASELINE.md). The earlier architecture below is retained as milestone history; later product/commerce/fusion implementation is reconciled in SS-01.

## Scope and status

SmartStore AI follows the logical **Research-Integrated Hybrid Architecture v2.0**. The repository is an offline AI/data foundation with Phase 0, P1-01 through P1-10, P2-03 and P2-04 implemented and verified; compatible scientific accuracy evidence, real zone geometry and application layers remain incomplete. Detailed evidence and status definitions are in `ARCHITECTURE_ALIGNMENT.md`.

```text
Immutable assets + versioned manifests
  -> secure validation and capability report
  -> metadata-aligned multi-camera iterator + explicit stereo regions [P1-01 implemented]
  -> source-verified camera geometry
  -> evidence-backed spatial localization                 [P0-09 implemented]
  -> versioned prediction/experiment artifact boundary    [P1-03 implemented]
  -> normalized publisher floor-track ground truth        [P1-02 implemented]
  -> detection -> local tracking -> appearance features   [P1-04/P1-05/P1-07 implemented]
  -> geometry/time/motion/appearance association          [P1-08 implemented]
  -> global spatial fusion and trajectories               [P2-03 implemented]
  -> reproducible compatibility/operational evaluation    [P1-09 implemented]
  -> one-command evidence envelope over the approved slice[P1-10 implemented]
  -> anonymous trajectory analytics                       [P2-04 implemented with zone warnings]
  -> offline mode-scoped 2D replay                         [P2-05 implemented with warnings]
  -> application/POS/operations adapters                  [deferred]
```

The first evidence-complete vertical slice ends at versioned global trajectories plus evaluation artifacts. It does not require a backend, database, browser UI, POS connection, forecasting service, route optimizer, or workforce scheduler.

## Current executable architecture

```text
Tracked Site03 legacy manifest --deterministic adapter--> Manifest 1.0.0 view
          |                                      |
          |                                      +--> structural + semantic validation
          +--> runtime-authorized dataset root -------> canonical physical validation
          |                                      |
          |                                      +--> hashes and Perceive exact profile
          +--> FFprobe packet/frame evidence
          +--> bounded FFmpeg RGB decode + geometric regions
          +--> Calibration Contract 1.0.0
                    |
                    +--> NumPy polynomial<8> pixel/ray geometry
                    +--> active xyzw and rigid transforms
                    +--> encoded pixel -> dataset-world ray
                    +--> Spatial Localization Contract 1.0.0
                              |
                              +--> explicit publisher plane + valid region
                              +--> status-bearing ray/plane intersection
                              +--> ignored evidence report

Prediction/Experiment Contract 1.0.0
          +--> deterministic typed JSONL records + artifact integrity
          +--> detection/local-track/spatial/extension boundaries
          +--> experiment source/config/environment/artifact state
          +--> evidence-aware evaluation status

P1-01 iterator + Ground Truth Trajectory Contract 1.0.0
          +--> deterministic bounded multi-camera frame groups
          +--> explicit missing/ambiguous/timestamp/sync states
          +--> publisher grid/source tuple -> publisher-plane metres
          +--> evaluation-only source-frame-index join

Separate ignored Site08 assets --> ASCII STL audit only (never joined to Site03)

All paths --> dependency-scoped Node/pytest suites --> Phase 0 gate
```

Executed modules are `dataset_manifest`, `dataset_validation`, `environment_doctor`, `video_inspection`, `video_decoding`, `multi_camera_iterator`, `calibration`, `spatial_localization`, `ground_truth`, `contracts`, `person_detection`, `local_tracking`, `perception_geometry`, `appearance_reid`, `multi_camera_association`, `evaluation_harness`, `vertical_slice`, `global_trajectory_fusion`, and `anonymous_spatial_analytics`, plus the retained `spatial_mapping` coherence check and STL inspection script. P0-09 adds a unique point only when an explicit evidence-bearing plane is supplied. P1-09 evaluates accepted saved artifacts by default; P1-10 uses an explicit fresh-input mode and never treats its output as an accepted baseline. P2-03 separately consumes verified saved P1-10 artifacts, and P2-04 consumes only the verified corrected P2-03 bundle. Physical synchronization and scientific accuracy remain unverified/not evaluated.

### P1-10 orchestration and publication boundary

```mermaid
flowchart LR
    A[Environment + dataset + video preflight] --> B[Fresh P1-04 detection]
    B --> C[P1-05 tracking]
    C --> D[P1-06 geometry]
    C --> E[P1-07 appearance]
    D --> F[P1-08 association]
    E --> F
    F --> G[P1-09 evaluator\nFRESH_PIPELINE]
    G --> H[Outer Experiment Contract]
    H --> I[86-entry evidence manifest]
    I --> J[Atomic publish\nP1-10 COMPLETE]
```

The orchestrator owns sequencing, fixed subset authorization, fail-fast propagation, fresh integrity anchors and the outer evidence envelope only. It does not own detector/tracker/geometry/appearance/association algorithms. Stage artifacts keep their existing contracts and directories. The final P1-10 directory is absent unless every stage, invariant and evidence hash passes.

### P2-03 downstream fusion boundary

```mermaid
flowchart LR
    A[Verified P1-10 bundle] --> B[Spatial records + local/global mapping]
    B --> C[Identity-authority and compatibility validation]
    C --> D[Duplicate suppression + geometric estimator]
    D --> E[Explicit smoothing, missing and continuity state]
    E --> F[FUSED_POSITION + GLOBAL_TRAJECTORY_POINT]
    F --> G[Operational evaluation + semantic replay]
    G --> H[Atomic immutable P2-03 bundle]
```

P2-03 never performs association. Only upstream `MATCHED/MERGED` mappings can form a multi-source group; ambiguous and unmatched mappings remain singleton. The real accepted input has no such group, so the runtime emits honest pass-through/invalid/missing states and reports the multi-camera denominator as zero. See `GLOBAL_TRAJECTORY_FUSION.md`.

### P2-04 anonymous analytics boundary

```mermaid
flowchart LR
    A[Verified corrected P2-03 bundle] --> B[Strict trajectory validation]
    B --> C[Missing-aware path + temporal extraction]
    B --> D[Per-camera observation occupancy]
    B --> E{Explicit authorized zone config}
    E -- absent --> F[Unavailable zone/dwell/transition artifacts]
    E -- present --> G[Polygon membership + dwell + events]
    C --> H[Atomic immutable P2-04 bundle]
    D --> H
    F --> H
    G --> H
```

P2-04 does not associate identities or change fused positions. It separates implementation capability from evidence availability: synthetic zone fixtures exercise the general engine, while real Site03 zone outputs remain unavailable because P2-02 has not supplied authorized geometry. See `ANONYMOUS_SPATIAL_ANALYTICS.md`.

## Logical layers and ownership

| Layer | Current owner | State | Next boundary |
|---|---|---|---|
| Data Infrastructure | existing manifest/validation/video packages | implemented with warnings | capability-driven adapters only |
| Camera Geometry | existing calibration package and contract | implemented with warnings | reused by localization; no duplicate model |
| Spatial Localization | P0-09 constraint plus P1-06 bottom-center adapter reusing P0-08 rays | implemented with evidence limits | retained as an independent P1-08 evidence channel |
| Visual Perception | P1-01 frames, P1-03 records, P1-04 YOLOX-Tiny, P1-05 ByteTrack, P1-06 geometry adapter and P1-07 OSNet x0.25 appearance features | tracking-to-world and appearance-evidence slices implemented | preserve interfaces for P1-10; no identity claim |
| Hybrid Multi-camera Association | P1-08 validated tracklets, hard gates, normalized geometry/appearance costs, deterministic assignment and ambiguity retention | implemented with evidence limits | preserve negative result for P1-10; no accuracy claim |
| Global Spatial Fusion | P2-03 deterministic duplicate handling, geometric estimator, smoothing, explicit missing/continuity and uncertainty state | implementation and operational evaluation implemented; real multi-camera denominator zero | P2-04/P2-05 consume versioned trajectories; scientific validation requires compatible evidence |
| Retail Intelligence | P2-04 deterministic anonymous path/temporal/occupancy plus zone/dwell/transition engine | implementation and synthetic correctness pass; applicable real groups evaluated; real zone groups unavailable | P2-05 consumes versioned features; P2-06 also requires P2-01 |
| Digital Twin / Visualization | P2-05 static offline viewer: verified predicted, publisher Ground Truth and synthetic adapters; one active computational timeline; camera frames/overlays and metre grid | implemented with browser interaction and screenshot evidence | no real Site03 CAD; P2-02 optional and blocked; physical synchronization unverified |
| Application Platform | design documents only | planned/deferred | offline artifact consumers first |
| Research and Evaluation | P1-09 integrity/compatibility audit, readiness registry, operational metrics, Evaluation Result records, baseline reference and semantic replay hash | implementation and operational evaluation implemented; scientific metrics unavailable | P1-10 orchestration; add scientific adapters only with compatible labels |

These are logical responsibilities. A new layer does not automatically justify a package, service, database table, process, or dependency.

The verified post-P1-09 dependency map, data lineage, findings and Mermaid diagrams are recorded in `POST_P1_09_ARCHITECTURE_AUDIT.md`.

## Runtime and trust boundaries

### Dataset and filesystem

Manifests are untrusted. Node supplies the authorized root, resolves canonical paths, enforces containment/site/revision/asset limits, and hashes streams. Raw data, model artifacts, generated reports, caches, secrets, and temporary external repositories remain outside Git. The current boundary reduces path abuse but does not claim race-free TOCTOU protection.

### Node and Python

Node remains the filesystem authority and orchestration layer. Python workers receive narrow JSON contracts and validated values, then independently recheck required invariants. Future model adapters must not reintroduce unrestricted path authority, remote-code execution, unsafe deserialization, or implicit downloads.

### Geometry

The following frames are distinct and versioned: encoded video, stereo region, native sensor pixel, ideal camera ray, sensor optical, dataset world, declared floor constraint, floor-map, and BEV grid. Transforms use `T_target_from_source`. Operations must return validity/status and must not default silently to an assumed floor, pinhole model, homography, or depth.

### Observation and identity

Raw observation, predicted detection, local track, association, fused estimate, global trajectory, ground truth, and derived analytic are separate record types. P1-03 carries dataset/site/session, camera/sensor, zero-based source frame and timestamp provenance, coordinate frame/units, producer revision, confidence/validity, data mode, and source provenance. Model-specific objects remain behind adapters. Bottom-center image points remain image-space observations and are never silently promoted to physical footpoints.

Global IDs are anonymous random identifiers scoped to one processing session. Association exposes matched, unmatched, and ambiguous states plus an evidence breakdown. Appearance is an optional ephemeral signal, never a real identity or the sole match authority.

### Evaluation

Experiment Contract 1.0.0 binds Git revision/dirty state, dataset revision and selection, producer/artifact state, requested/resolved/actual configuration, fallback events, seed, environment, dependency locks, data modes, outputs, and execution/scientific status. Prediction artifacts use bounded streaming JSONL with explicit completion and integrity. Evaluation Result 1.0.0 requires compatible coordinates and distinct prediction/ground-truth evidence before a value exists. Dataset splits are by session/site. Numerical round trips are not physical accuracy; metadata alignment is not physical synchronization; image metrics require compatible image ground truth.

## Primary pipeline and research extension

The production-oriented baseline is tracking-first:

```text
verified frames -> person detections -> per-camera tracks
 -> optional tracklet appearance -> valid spatial localization
 -> hard gates -> normalized evidence costs -> association/lifecycle
 -> fused global trajectories -> evaluation -> analytics/replay
```

Geometry, time, topology, motion, observation quality, and optional appearance remain separable evidence channels. Costs with different units must be normalized or modeled; missing evidence cannot be converted into false certainty; assignment may leave observations unmatched.

The fusion-first BEV path from MVDet, MVDeTr, EarlyBird, or TrackTacular is a conditional research extension. It cannot precede a working geometric baseline, license approval, camera-model adapter, compatible dataset, and resource/evaluation plan.

The later same-site reconstruction direction is static camera observations → calibrated stereo depth → multi-view geometry → point-cloud fusion → metric geometry → 2D floor plan → mesh-based 3D. It prioritizes traditional geometry and reuses P0-08/P0-09 frames/transforms. Coverage is limited to observed evidence; no unseen geometry is fabricated. Open3D is only a candidate. Digital Twin consumers progress from world-space 2D visualization to verified reconstructed geometry, interactive mesh, camera-view verification and finally dynamic trajectory overlays. Three.js is a rendering candidate, not a dependency.

## Application and storage direction

Offline reproducible inference and precomputed artifacts are the MVP execution model. Stable domain records may later feed an event/feature store, synchronized 2D replay, API, database, or dashboard. Internal tensors and raw tracker objects are never frontend contracts.

Previously proposed FastAPI, PostgreSQL/PostGIS, Redis workers, React, Parquet, WebSocket, SVG/Canvas/WebGL, and Three.js remain possible design choices, not selected or implemented technologies. Technology selection must follow a demonstrated consumer and must not block the AI/data critical path.

## Deployment, privacy, and provenance rules

- CPU correctness is mandatory; GPU is an optional measured optimization.
- No face recognition, demographic/sensitive inference, durable appearance template, real-world identity, or cross-visit linking.
- Raw-image retention is minimized and access-controlled. Appearance artifacts, if approved, are session-scoped with an explicit deletion policy.
- Model code, weights, datasets, and generated artifacts have separate licenses and integrity records.
- Ground truth, predictions, and synthetic fixtures remain visibly distinct in storage, evaluation, and visualization.
- Site08 CAD and Site03 video/calibration/annotations may never be joined without new same-site evidence.

## Architecture references

- `ARCHITECTURE_ALIGNMENT.md`: layer mapping, conflicts, critical path, and P0-09 acceptance.
- `RESEARCH_AND_OPEN_SOURCE.md`: pinned observations, licenses, reuse decisions, and dataset candidates.
- `PREDICTION_AND_EXPERIMENT_CONTRACTS.md`: P1-03 record, artifact, experiment, evaluation, adapter, and security semantics.
- `DECISIONS.md`: durable ADR-style decisions.
- `EXPERIMENT_PLAN.md`: hypotheses, ablations, metrics, and reproducibility.
- `PRIVACY_AND_SECURITY.md`: prohibited uses and trust boundaries.
