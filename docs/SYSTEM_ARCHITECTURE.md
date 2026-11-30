# System Architecture

## Scope and status

SmartStore AI follows the logical **Research-Integrated Hybrid Architecture v2.0**. The repository remains an offline Phase 0 AI/data foundation; the revision is an alignment of responsibilities and integration decisions, not a claim that all layers exist. Detailed evidence and status definitions are in `ARCHITECTURE_ALIGNMENT.md`.

```text
Immutable assets + versioned manifests
  -> secure validation and capability report
  -> metadata-aligned decode + explicit stereo regions
  -> source-verified camera geometry
  -> evidence-backed spatial localization                 [P0-09 implemented]
  -> versioned prediction/experiment artifact boundary    [P1-03 implemented]
  -> detection -> local tracking -> optional appearance   [contracts only]
  -> geometry/time/motion/topology association            [contracts only]
  -> global spatial fusion and trajectories               [contracts only]
  -> reproducible evaluation                              [contracts only]
  -> trajectory analytics -> 2D replay                    [deferred]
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

Separate ignored Site08 assets --> ASCII STL audit only (never joined to Site03)

All paths --> dependency-scoped Node/pytest suites --> Phase 0 gate
```

Executed modules are `dataset_manifest`, `dataset_validation`, `environment_doctor`, `video_inspection`, `video_decoding`, `calibration`, `spatial_localization`, `contracts`, the legacy `spatial_mapping` coherence check, and the STL inspection script. P0-09 adds a unique point only when an explicit evidence-bearing plane is supplied. P1-03 validates interchange records only: it does not execute perception, association, fusion, or evaluation algorithms. The Site03 plane is verified as publisher computational localization semantics; physical localization accuracy remains `NOT_EVALUATED`.

## Logical layers and ownership

| Layer | Current owner | State | Next boundary |
|---|---|---|---|
| Data Infrastructure | existing manifest/validation/video packages | implemented with warnings | capability-driven adapters only |
| Camera Geometry | existing calibration package and contract | implemented with warnings | reused by localization; no duplicate model |
| Spatial Localization | P0-09 explicit constraint/result contract reusing P0-08 rays | implemented with evidence limits | P1-06 observation/footpoint adapter |
| Visual Perception | P1-03 canonical detection/local-track records; no model | contract implemented, runtime planned | P1-01 frames then one approved detector/tracker adapter |
| Hybrid Multi-camera Association | P1-03 extension records; no algorithm | contract implemented, runtime planned | P1-08 evidence/scoring/assignment implementation |
| Global Spatial Fusion | P1-03 extension records; no algorithm | contract implemented, runtime planned | P2-03 fusion behavior and evaluation |
| Retail Intelligence | none | planned | analytics from accepted trajectories only |
| Digital Twin / Visualization | world/grid docs and separate STL audit | partial | labeled 2D coordinate replay before 3D |
| Application Platform | design documents only | planned/deferred | offline artifact consumers first |
| Research and Evaluation | test runner plus P1-03 experiment/artifact/evaluation contracts | contract implemented, evaluator planned | P1-09 compatible metric adapters |

These are logical responsibilities. A new layer does not automatically justify a package, service, database table, process, or dependency.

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
