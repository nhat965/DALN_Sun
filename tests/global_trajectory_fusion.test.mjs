import test from "node:test";
import assert from "node:assert/strict";
import { validatePredictionRecord } from "../packages/contracts/index.mjs";
import { assignContinuity, fuseCompatibleObservations, smoothWithinContinuity } from "../packages/global_trajectory_fusion/core.mjs";

const observation = (overrides = {}) => ({
  id: "spatial:a", globalId: "global:a", frameIndex: 1, sessionId: "session", valid: true,
  position: [1, 2, 0], coordinateFrame: "dataset_world", unit: "metre",
  reliability: null, uncertainty: null, associationStatus: "UNMATCHED", mergeStatus: "SINGLETON",
  ...overrides,
});

test("single-source observation is an explicit pass-through", () => {
  const result = fuseCompatibleObservations([observation()]);
  assert.equal(result.method, "SINGLE_SOURCE_PASSTHROUGH");
  assert.deepEqual(result.position, [1, 2, 0]);
});

test("accepted merged observations may share one Global ID", () => {
  const result = fuseCompatibleObservations([
    observation({ id: "spatial:a", associationStatus: "MATCHED", mergeStatus: "MERGED" }),
    observation({ id: "spatial:b", position: [3, 4, 0], associationStatus: "MATCHED", mergeStatus: "MERGED" }),
  ]);
  assert.equal(result.status, "VALID");
});

test("equal-weight mean has analytical output", () => {
  const result = fuseCompatibleObservations([
    observation({ id: "spatial:a", position: [0, 2, 0], associationStatus: "MATCHED", mergeStatus: "MERGED" }),
    observation({ id: "spatial:b", position: [2, 4, 0], associationStatus: "MATCHED", mergeStatus: "MERGED" }),
  ]);
  assert.equal(result.method, "EQUAL_WEIGHT_ARITHMETIC_MEAN");
  assert.deepEqual(result.position, [1, 3, 0]);
});

test("explicit reliability produces a documented weighted mean", () => {
  const result = fuseCompatibleObservations([
    observation({ id: "spatial:a", position: [0, 0, 0], reliability: 1, associationStatus: "MATCHED", mergeStatus: "MERGED" }),
    observation({ id: "spatial:b", position: [4, 0, 0], reliability: 3, associationStatus: "MATCHED", mergeStatus: "MERGED" }),
  ]);
  assert.equal(result.method, "EXPLICIT_RELIABILITY_WEIGHTED_MEAN");
  assert.deepEqual(result.position, [3, 0, 0]);
});

test("exact duplicate source records are suppressed", () => {
  const row = observation();
  const result = fuseCompatibleObservations([row, structuredClone(row)]);
  assert.equal(result.duplicateSuppression.suppressed_count, 1);
});

test("conflicting duplicate source records fail closed", () => {
  assert.throws(() => fuseCompatibleObservations([observation(), observation({ position: [9, 9, 0] })]), { code: "FUSION_CONFLICTING_DUPLICATE" });
});

test("overlapping cameras remain distinct legitimate sources", () => {
  const result = fuseCompatibleObservations([
    observation({ id: "spatial:camera-a", associationStatus: "MATCHED", mergeStatus: "MERGED" }),
    observation({ id: "spatial:camera-b", associationStatus: "MATCHED", mergeStatus: "MERGED" }),
  ]);
  assert.equal(result.duplicateSuppression.unique_count, 2);
});

test("spatial disagreement is reported without an invented acceptance threshold", () => {
  const result = fuseCompatibleObservations([
    observation({ id: "spatial:camera-a", position: [0, 0, 0], associationStatus: "MATCHED", mergeStatus: "MERGED" }),
    observation({ id: "spatial:camera-b", position: [3, 4, 0], associationStatus: "MATCHED", mergeStatus: "MERGED" }),
  ]);
  assert.deepEqual(result.spatialConsistency, {
    status: "UNASSESSED_NO_CALIBRATED_THRESHOLD",
    max_pairwise_distance: 5,
    unit: "metre",
  });
});

test("ambiguous mappings cannot authorize multi-source fusion", () => {
  assert.throws(() => fuseCompatibleObservations([observation(), observation({ id: "spatial:b" })]), { code: "FUSION_UNAUTHORIZED_GROUP" });
});

test("rejected or unmatched mappings cannot authorize a merge", () => {
  assert.throws(() => fuseCompatibleObservations([observation({ associationStatus: "UNMATCHED" }), observation({ id: "spatial:b", associationStatus: "MATCHED", mergeStatus: "MERGED" })]), { code: "FUSION_UNAUTHORIZED_GROUP" });
});

test("incompatible coordinate frames fail closed", () => {
  assert.throws(() => fuseCompatibleObservations([
    observation({ associationStatus: "MATCHED", mergeStatus: "MERGED" }),
    observation({ id: "spatial:b", coordinateFrame: "other", associationStatus: "MATCHED", mergeStatus: "MERGED" }),
  ]), { code: "FUSION_COORDINATE_FRAME_MISMATCH" });
});

test("incompatible units fail closed", () => {
  assert.throws(() => fuseCompatibleObservations([
    observation({ associationStatus: "MATCHED", mergeStatus: "MERGED" }),
    observation({ id: "spatial:b", unit: "centimetre", associationStatus: "MATCHED", mergeStatus: "MERGED" }),
  ]), { code: "FUSION_UNIT_MISMATCH" });
});

test("invalid spatial observations never produce a position", () => {
  const result = fuseCompatibleObservations([observation({ valid: false, position: undefined, invalidReason: "OUTSIDE_CALIBRATED_DOMAIN" })]);
  assert.equal(result.status, "INVALID");
  assert.equal(result.position, undefined);
});

test("missing observation breaks continuity", () => {
  const rows = assignContinuity([
    { globalId: "g", frameIndex: 1, sourceOrder: "a", lifecycleState: "ACTIVE" },
    { globalId: "g", frameIndex: 2, sourceOrder: "b", lifecycleState: "MISSING" },
    { globalId: "g", frameIndex: 3, sourceOrder: "c", lifecycleState: "ACTIVE" },
  ]);
  assert.equal(rows[1].continuityBreakReason, "MISSING_OBSERVATION");
  assert.notEqual(rows[0].continuitySegmentId, rows[2].continuitySegmentId);
});

test("motion-predicted absence stays an explicit missing state", () => {
  const rows = assignContinuity([{ globalId: "g", frameIndex: 1, sourceOrder: "a", lifecycleState: "MISSING", missingReason: "MOTION_PREDICTED_WITHOUT_SPATIAL_EVIDENCE" }]);
  assert.equal(rows[0].lifecycleState, "MISSING");
});

test("short gaps form a new segment without interpolation", () => {
  const rows = assignContinuity([{ globalId: "g", frameIndex: 1, sourceOrder: "a", lifecycleState: "ACTIVE" }, { globalId: "g", frameIndex: 3, sourceOrder: "b", lifecycleState: "ACTIVE" }]);
  assert.equal(rows[1].continuityBreakReason, "FRAME_GAP");
});

test("long gaps are also segmented deterministically", () => {
  const rows = assignContinuity([{ globalId: "g", frameIndex: 1, sourceOrder: "a", lifecycleState: "ACTIVE" }, { globalId: "g", frameIndex: 99, sourceOrder: "b", lifecycleState: "ACTIVE" }]);
  assert.notEqual(rows[0].continuitySegmentId, rows[1].continuitySegmentId);
});

test("continuity segments remain isolated by Global ID", () => {
  const rows = assignContinuity([{ globalId: "a", frameIndex: 1, sourceOrder: "a", lifecycleState: "ACTIVE" }, { globalId: "b", frameIndex: 1, sourceOrder: "b", lifecycleState: "ACTIVE" }]);
  assert.notEqual(rows[0].continuitySegmentId, rows[1].continuitySegmentId);
});

test("track termination remains distinct from missing", () => {
  const rows = assignContinuity([{ globalId: "g", frameIndex: 1, sourceOrder: "a", lifecycleState: "TERMINATED" }]);
  assert.equal(rows[0].continuityBreakReason, "TRACK_TERMINATED");
});

test("centered smoothing has documented boundary behavior", () => {
  const points = [0, 2, 4].map((x, index) => ({ globalId: "g", continuitySegmentId: "g:s0", frameIndex: index, sourceOrder: String(index), fusedId: `f${index}`, position: [x, 0, 0] }));
  const smoothed = smoothWithinContinuity(points, 3);
  assert.deepEqual(smoothed.map((row) => row.smoothing.values[0]), [1, 2, 3]);
  assert.deepEqual(smoothed.map((row) => row.position[0]), [0, 2, 4]);
  assert.deepEqual(points.map((row) => row.position[0]), [0, 2, 4]);
});

test("unknown source uncertainty remains unknown", () => {
  assert.equal(fuseCompatibleObservations([observation()]).uncertainty.status, "UNKNOWN");
});

test("known independent uncertainty propagates analytically", () => {
  const result = fuseCompatibleObservations([
    observation({ id: "a", uncertainty: 2, associationStatus: "MATCHED", mergeStatus: "MERGED" }),
    observation({ id: "b", uncertainty: 2, associationStatus: "MATCHED", mergeStatus: "MERGED" }),
  ]);
  assert.ok(Math.abs(result.uncertainty.value - Math.sqrt(2)) < 1e-12);
});

test("deterministic replay produces identical semantic results", () => {
  const rows = [observation({ id: "b", associationStatus: "MATCHED", mergeStatus: "MERGED" }), observation({ id: "a", associationStatus: "MATCHED", mergeStatus: "MERGED" })];
  assert.deepEqual(fuseCompatibleObservations(rows), fuseCompatibleObservations(structuredClone(rows)));
});

test("input ordering uses source ID as deterministic tie-breaker", () => {
  const rows = [observation({ id: "b" }), observation({ id: "a" })];
  const result = fuseCompatibleObservations([rows[0], structuredClone(rows[0])]);
  assert.deepEqual(result.sourceRefs, ["b"]);
});

test("conflicting Global-ID ownership fails closed", () => {
  assert.throws(() => fuseCompatibleObservations([observation(), observation({ id: "b", globalId: "other" })]), { code: "FUSION_GLOBAL_ID_MISMATCH" });
});

test("cross-session identity fusion is forbidden", () => {
  assert.throws(() => fuseCompatibleObservations([observation(), observation({ id: "b", sessionId: "other" })]), { code: "FUSION_CROSS_SESSION_FORBIDDEN" });
});

const p203Record = () => ({
    schema_version: "1.1.0", record_type: "FUSED_POSITION", record_id: "fused:synthetic:1", data_mode: "SYNTHETIC",
    dataset_scope: { dataset_id: "d", dataset_revision: "r", site_id: "s", scene_id: "c", session_id: "session" },
    producer: { producer_id: "fixture:fusion", kind: "FIXTURE", revision_status: "KNOWN", revision: "1", artifact_status: "NOT_APPLICABLE", license_status: "NOT_APPLICABLE" },
    provenance: { classification: "SYNTHETIC", source_artifact_refs: ["spatial:a"] },
    payload: {
      source_spatial_observation_refs: ["spatial:a"], fusion_status: "VALID", fusion_method: "SINGLE_SOURCE_PASSTHROUGH", configuration_ref: "fusion:1", timeline_id: "timeline", physical_synchronization_status: "UNVERIFIED", estimate_state: "OBSERVED_SINGLE_SOURCE",
      duplicate_suppression: { input_count: 1, unique_count: 1, suppressed_count: 0, policy: "SOURCE_RECORD_ID_EXACT_DUPLICATE_ONLY" }, reliability: { status: "UNKNOWN", interpretation: "HEURISTIC_RELIABILITY_NOT_CALIBRATED_PROBABILITY" }, uncertainty: { status: "UNKNOWN", reason: "SOURCE_MEASUREMENT_UNCERTAINTY_UNAVAILABLE" },
      spatial_consistency: { status: "NOT_APPLICABLE_SINGLE_SOURCE" },
      position: { values: [1, 2, 0], coordinate_frame: "dataset_world", unit: "metre" },
    },
});

test("current validator dispatches old Phase 1 records to the preserved 1.0.0 schema", () => {
  const record = p203Record();
  record.schema_version = "1.0.0";
  record.producer.producer_id = "fixture:phase1";
  record.payload = {
    source_spatial_observation_refs: ["spatial:a"],
    fusion_status: "VALID",
    position: { values: [1, 2, 0], coordinate_frame: "dataset_world", unit: "metre" },
  };
  assert.equal(validatePredictionRecord(record).ok, true);
});

test("original Phase 1 schema rejects new P2-03 wire fields under 1.0.0", () => {
  const record = p203Record();
  record.schema_version = "1.0.0";
  const result = validatePredictionRecord(record);
  assert.equal(result.ok, false);
  assert.ok(result.structural_errors.some((error) => error.code === "STRUCTURAL_ADDITIONALPROPERTIES"));
});

test("Prediction Record 1.1.0 accepts the versioned P2-03 record", () => {
  assert.equal(validatePredictionRecord(p203Record()).ok, true);
});

test("prediction version dispatch fails closed for unknown versions", () => {
  const record = p203Record();
  record.schema_version = "1.3.0";
  const result = validatePredictionRecord(record);
  assert.equal(result.ok, false);
  assert.ok(result.semantic_errors.some((error) => error.code === "CONTRACT_VERSION_UNSUPPORTED"));
});
