# Prediction and Experiment Contracts 1.0.0

Status: implemented and validated in P1-03. P1-09 now consumes the unchanged Evaluation Result and Experiment Contract 1.0.0 through a separate harness; the contract milestone itself still contains no model or benchmark claim.

## Contract inventory

| Contract | Version | Purpose | Storage |
|---|---:|---|---|
| Common definitions | 1.0.0 | Dataset/frame identity, timestamps, producer/provenance, coordinates, boxes, scores | referenced JSON Schema |
| Prediction record | 1.0.0 | Immutable Phase 1 typed records and original narrow fusion extension points | one record per JSONL line |
| Prediction record | 1.1.0 | P2-03 fusion/trajectory method, lifecycle, uncertainty, smoothing and spatial-consistency semantics | one record per JSONL line |
| Prediction artifact manifest | 1.0.0 / 1.1.0 | Version-matched type/mode/scope, path, completion, integrity, ordering, and write policy for one JSONL artifact | JSON |
| Anonymous spatial analytics record | 1.0.0 | Strict path, temporal, occupancy, zone-membership, dwell and transition records | one record per JSONL line |
| Analytics artifact manifest | 1.0.0 | Record type/mode/scope/version, availability, integrity, ordering and immutable write policy | JSON |
| Zone configuration | 1.0.0 | Explicit scoped polygon geometry, units, provenance, boundary and overlap policy | JSON |
| Experiment contract | 1.0.0 | Dataset selection, source snapshot, components, requested/resolved/actual configuration, environment, artifacts, mode policy, and execution status | JSON |
| Evaluation result | 1.0.0 | Metric implementation/protocol, inputs, coordinate compatibility, sample count, status, value, and limitations | JSON |

Schemas are Draft 2020-12 documents in `schemas/`. `packages/contracts/index.mjs` is the single Ajv and semantic-validation entry point. Prediction Record 1.0.0 is preserved byte-for-byte from the Phase 1 parent revision. Prediction Record 1.1.0 is the explicit P2-03 wire contract because the payload schemas use `additionalProperties: false`; therefore new P2-03 fields cannot truthfully share the old version identifier. P2-04 uses a separate strict Analytics Record 1.0.0 rather than extending Prediction Record again. Calibration Contract 1.0.0 and Spatial Localization Contract 1.0.0 remain unchanged and are referenced instead of copied.

## Canonical identity and data modes

Every prediction record has a unique `record_id`, exact `dataset_scope`, producer, provenance, and one of:

- `GROUND_TRUTH`: independently supplied reference evidence; never a prediction.
- `PREDICTED`: output from an algorithm or model.
- `SYNTHETIC`: explicit contract or numerical fixture evidence.

Frame-scoped records carry `camera_id`, `sensor_id`, `video_asset_id`, zero-based `source_frame_index`, image dimensions/coordinate space, timestamp state, and synchronization state. A presentation timestamp does not prove physical synchronization. `VERIFIED_PHYSICAL` synchronization is accepted only with a verified physical-timestamp source.

Local-track identity is scoped by tracker run, dataset, session, camera, and sensor. It is not a global customer identity. Global identifiers, where later produced, remain anonymous and processing-run scoped. The contracts prohibit persistent identity, face recognition, demographic inference, and cross-visit linking by project policy.

## Detection and image semantics

Canonical boxes are finite floating-point `[x1, y1, x2, y2]` in the declared observation image:

- origin at image top-left; x increases right and y increases down;
- continuous half-open edges;
- strictly positive width and height;
- explicit image dimensions and coordinate space;
- `REJECT` or recorded clipping, never silent clipping;
- model preprocessing and inverse-mapping status recorded separately.

Detector adapters must convert their native outputs to this representation. Model-input, distorted sensor, native sensor, and rectified pixels are distinct coordinate spaces.

An optional `observation_point` distinguishes bounding-box center, bounding-box bottom-center, estimated footpoint, pose-derived ground contact, and explicit annotated point. Even when available its contract interpretation is `IMAGE_SPACE_OBSERVATION_ONLY`. In particular, a bottom-center point is not declared a physical footpoint.

Scores are state-bearing objects, not implicit zero values. `AVAILABLE` requires a value in `[0,1]`; missing, unknown, invalid, and not-applicable states do not carry a value.

## Tracking, spatial, and extension records

`LOCAL_TRACK_OBSERVATION` distinguishes observed and predicted boxes. Observed entries require a detection reference; predicted entries cannot claim one. Canonical lifecycle values are adapter-facing and do not force trackers to share internal state machines.

`SPATIAL_OBSERVATION` links a source image observation to a Calibration Contract reference and an explicit P0-09 constraint. Only `VALID_INTERSECTION` can carry a position. A valid position requires verified constraint provenance and matching frame/unit. `physical_accuracy_status` remains independent; computational consistency is not physical accuracy.

The remaining types are deliberately narrow extension points:

- `APPEARANCE_EVIDENCE` references an external, session-ephemeral numeric artifact plus model producer metadata; embedding arrays and model objects are not embedded in JSON.
- `ASSOCIATION_DECISION` records candidate/evidence references and `MATCHED`, `UNMATCHED`, or `AMBIGUOUS`; it does not implement a scoring algorithm or force a global ID.
- Prediction Record 1.0.0 `FUSED_POSITION` and `GLOBAL_TRAJECTORY_POINT` remain the original narrow Phase 1 extension points.
- Prediction Record 1.1.0 adds P2-03 method/config/timeline, duplicate accounting, observed/derived, reliability, uncertainty, spatial-consistency, separately derived offline smoothing, explicit missing/gap, lifecycle, synchronization and continuity fields. The P2-03 producer is semantically required to populate them.

P2-03 now implements deterministic geometric late fusion and uncertainty availability semantics without changing association. Model-specific association features, persistent retention and calibrated scientific uncertainty remain outside these contracts.

Analytics Record 1.0.0 requires explicit unit-bearing measurements, dataset/run scope, anonymous Global ID and continuity references, coordinate frame, rational timeline/timebase, original/derived position provenance, coverage, missing/uncertainty state, zone provenance and source trajectory references. Its Artifact Manifest represents either an available validated stream or an explicitly unavailable zone-dependent group; a zero-record unavailable artifact is not a numeric zero. Zone configurations fail closed for unknown versions, malformed/non-finite/self-intersecting polygons, incompatible scope/frame/unit or unsupported policy.

## Experiment and evaluation semantics

An experiment records the exact dataset/site/scene/session selection, split, cameras/sensors, frame selection, Git/source snapshot, applicable components, artifact references, dependency locks, environment summary, and execution state. Component producer metadata separates revision, artifact, and license availability; unknown or not-applicable values are explicit.

Configuration has three views: `requested`, `resolved`, and `actual`. Any fallback records its field, requested value, actual value, and reason. Secret-bearing keys are rejected recursively. `COMPLETED` is an execution outcome, not scientific acceptance, and must reference output artifacts.

Evaluation is separate from execution. `EVALUATED` requires distinct prediction and ground-truth artifacts, explicit `PREDICTED`/`GROUND_TRUTH` modes, compatible coordinate spaces, a positive sample count, value, and unit. Other statuses require a reason and forbid value/unit. Therefore unavailable physical RMSE or detection AP is `NOT_EVALUATED`, never zero.

P1-09 validates 24 real-dataset readiness records with `INCOMPATIBLE_GROUND_TRUTH` or `INSUFFICIENT_EVIDENCE`; all omit value/unit as required. Operational numerator/denominator diagnostics use a separate bounded representation because they are not scientific Ground-Truth metrics. Its evaluation bundle manifest is an implementation artifact, not a parallel replacement for the versioned Evaluation Result contract.

## JSONL artifact and security rules

Prediction artifacts use UTF-8 `application/x-ndjson`, one canonical record type, one data mode, and one dataset scope per artifact. The streaming validator:

- consumes a caller-authorized readable and never resolves or opens an untrusted manifest path;
- rejects path traversal, absolute paths, drive-qualified paths, and backslash separators;
- rejects malformed/empty lines, invalid UTF-8, partial final lines, duplicate IDs, type/mode/scope mismatches, non-finite values, secrets, excessive depth/nodes/strings, oversized lines, and excessive record counts;
- verifies SHA-256, byte size, and record count for a `COMPLETE` artifact;
- requires temporary-file-then-atomic-rename policy before an artifact can be described as complete.

Defaults are 1 MiB per line and 1,000,000 records per validation pass. Generated prediction artifacts, raw media, weights, embeddings, reports, caches, and secrets remain ignored and must not be committed.

## Adapter compatibility evidence

P1-03 inspected I/O semantics only; no external code or weight was installed or executed.

| Candidate | Observed adapter boundary | Canonical treatment |
|---|---|---|
| YOLOX | xyxy boxes plus object/class confidence after preprocessing | map to observation pixels and record preprocessing/inverse mapping |
| RT-DETR / torchvision / MMDetection | labels, scores, and boxes with original-image scaling conventions | normalize class/score/xyxy and preserve producer revision |
| Ultralytics | `xyxy`, confidence, class, and original image shape | compatible via adapter, but integration remains license-deferred |
| ByteTrack / BoT-SORT | per-frame tlwh/tlbr, local IDs, scores, and tracker lifecycle | convert box format and lifecycle; retain camera/sensor/run scope |
| TorchReID | batched feature vectors of model-dependent dimension | store only an artifact/index reference and model provenance |
| TrackEval | dataset-specific, often 1-based MOT text conventions | explicit converter required; never feed world-space MTMC into an image-box evaluator implicitly |

These mappings establish contract compatibility, not algorithm selection or reproduced performance.

## Minimal usage

```js
import {
  serializePredictionRecord,
  validateExperimentContract,
  validatePredictionJsonlStream,
  validatePredictionRecord
} from "../packages/contracts/index.mjs";

const result = validatePredictionRecord(record);
if (!result.ok) throw new Error(JSON.stringify(result));

const line = serializePredictionRecord(record); // deterministic JSON + newline
const experimentResult = validateExperimentContract(experiment);

// The caller must authorize/open the file. The validator only consumes bytes.
await validatePredictionJsonlStream(readable, artifactManifest);
```

Concise synthetic examples are in `tests/fixtures/contracts/synthetic-contract-fixtures.json`. They contain no raw video, weights, embeddings, real measurements, or benchmark score.

## Versioning and downstream rules

Adapters must emit an exact supported `schema_version`. Unknown versions fail closed. Artifact manifests and every contained record must declare the same record schema version. Additive optional fields may be introduced under an existing version only when old consumers both accept the wire representation and retain its meaning. Because strict payloads reject unknown fields, P2-03 uses 1.1.0 rather than mutating 1.0.0. Breaking identity, coordinate, time, status, required-field or strict-wire changes require a new schema version and explicit compatibility/dispatch tests. Model-specific tensors/classes never become canonical dependencies.

P1-01 emits frame identity consumed by these contracts; P1-02 provides separately typed ground truth; P1-04 emits validated detector records/artifacts; P1-05 now emits validated local-track records and preserves explicit frame accounting through a separate adapter; P1-06 consumes observation-point, calibration, and constraint references; P1-08 consumes association extension records; P1-09 consumes experiment/artifact/evaluation contracts. None of those runtime implementations is part of P1-03 itself.
