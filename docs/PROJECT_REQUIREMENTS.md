# Project Requirements

## Product direction

SmartStore AI is intended to become a privacy-preserving decision-support system for retail operations. The long-term product should combine anonymous multi-camera behavior analysis with store-layout and POS/inventory signals to improve product placement, demand and stockout planning, replenishment batching and routing, and staff or checkout allocation. Business impact must eventually be measured through reproducible revenue, profit, availability, workload, and service-level outcomes.

The current project stage is narrower: establish trustworthy AI and data foundations. Backend, frontend, POS integration, inventory workflows, forecasting, routing, workforce orchestration, and other business modules are explicitly outside the current implementation scope. Their documents are target designs, not evidence that those capabilities exist.

## Current-stage functional requirements

### Data identity, provenance, and integrity

- Every processing run must be bound to one versioned dataset manifest containing dataset revision, site, session, scene, cameras, timebase, coordinates, license/use scope, and asset provenance.
- Video, calibration, annotations, and layout assets from different sites or incompatible revisions must be rejected. A missing layout must remain missing rather than being substituted.
- Every asset must be classified as `real`, `real_privacy_processed`, `reconstructed`, or `synthetic`; derived records must retain their source and transformation history.
- Publisher hashes must be verified when supplied. Large videos, datasets, weights, caches, secrets, and generated reports must remain outside Git.
- Validation failures must be machine-readable and must stop downstream processing.

### Calibration, synchronization, and spatial data

- The system must preserve the publisher's camera model instead of silently converting a generic polynomial fisheye model to pinhole/OpenCV fisheye parameters.
- Camera identifiers, scene identifiers, units, quaternion convention, calibration resolution, encoded-view transform, frame count, FPS, and master timebase must be validated before image projection.
- The first verified spatial product is a 2D world-coordinate map. A 3D/CAD twin is permitted only when a same-site layout is verified or a reconstruction is explicitly labeled with uncertainty.
- Spatial points must record coordinate-system version, frame or timestamp, provenance (`observed`, `interpolated`, `reconstructed`, or `synthetic` as applicable), confidence, and producing configuration.

### AI foundation

- The initial vertical slice must decode synchronized camera views, normalize available ground truth, run a reproducible person-detection and local-tracking baseline, and map supported observations to the common floor plane.
- Cross-camera association must use anonymous identifiers scoped to one session. It must support ambiguous and unmatched outcomes rather than forcing a merge.
- Evaluation must use session- or site-separated data. Metrics may be reported only from executed, versioned experiments with stored configuration and artifacts.
- Scenario 007 may support synchronization and floor-trajectory work, but its lack of per-camera 2D boxes must be reflected in metric selection. Unsupported HOTA/IDF1 claims are prohibited.
- CPU execution must be supported for correctness checks. GPU acceleration is optional until the CUDA/PyTorch environment is explicitly verified.

### Quality and reproducibility

- Preserve the dependency-free Node Phase 0 verifier until an independent typed adapter reaches parity and both positive and negative tests pass.
- A clean setup must document exact runtime versions, dependencies, external tools, data prerequisites, and commands. A local ignored tool directory is not by itself a reproducible installation.
- Tests must include self-contained negative fixtures for malformed manifests, site/revision mismatches, path escape attempts, coordinate errors, and unsupported calibration/layout combinations.
- Documentation must distinguish `implemented and executed`, `documented only`, `blocked`, and `not started`.

## Privacy and safety requirements

Face recognition, persistent real-world identity, demographic or sensitive-attribute inference, cross-visit linking, and durable biometric/appearance templates are prohibited. Optional appearance features must be approved, ephemeral, encrypted where applicable, and limited to one processing session. Raw-video access and retention must be controlled and auditable.

## Deferred product capabilities

The following are long-term requirements but are not authorized implementation work in the current phase:

- POS and transaction linkage using privacy-preserving, time-bounded joins.
- Product-placement and layout optimization.
- Demand forecasting and stockout-risk estimation.
- Replenishment task grouping and employee route optimization.
- Checkout and support-staff demand estimation and allocation.
- Operational dashboards, APIs, databases, and production deployment.

Each deferred capability requires an approved data contract, quality baseline, privacy review, offline evaluation plan, and measurable acceptance criteria before implementation.

## Current-stage exit criteria

The AI/data foundation stage exits only when: the reference manifest passes generalized positive and negative validation; video decoding and view separation are verified; the publisher calibration model and preprocessing transform are confirmed; normalized ground truth can be reproduced; at least one detector/tracker/projection vertical slice runs end to end; real evaluation output is recorded without unsupported claims; and all existing Phase 0 tests remain green.
