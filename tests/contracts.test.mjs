import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { Readable } from "node:stream";

import {
  CONTRACT_VERSION,
  contractSchemas,
  serializePredictionRecord,
  validateArtifactManifest,
  validateEvaluationResult,
  validateExperimentContract,
  validatePredictionJsonlStream,
  validatePredictionRecord,
  SUPPORTED_PREDICTION_VERSIONS,
  validateAnalyticsRecord,
  validateZoneConfig,
} from "../packages/contracts/index.mjs";

const fixtures = JSON.parse(fs.readFileSync(new URL("./fixtures/contracts/synthetic-contract-fixtures.json", import.meta.url), "utf8"));
const copy = (value) => structuredClone(value);
const codes = (result) => [...result.structural_errors, ...result.semantic_errors].map((error) => error.code);

test("P1-03 schemas are versioned Draft 2020-12 contracts", () => {
  assert.equal(CONTRACT_VERSION, "1.0.0");
  assert.deepEqual(SUPPORTED_PREDICTION_VERSIONS, ["1.0.0", "1.1.0", "1.2.0"]);
  for (const schema of Object.values(contractSchemas)) {
    assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
    assert.match(schema.$id, /-1\.[012]\.0\.schema\.json$/);
  }
});

test("synthetic prediction fixtures validate without claiming real evidence", () => {
  for (const record of [fixtures.detection, fixtures.local_track, fixtures.spatial_observation]) {
    const result = validatePredictionRecord(record);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(record.data_mode, "SYNTHETIC");
    assert.equal(record.provenance.classification, "SYNTHETIC");
  }
});

test("artifact, experiment, and not-evaluated fixtures validate", () => {
  for (const [validator, document] of [
    [validateArtifactManifest, fixtures.artifact_manifest],
    [validateExperimentContract, fixtures.experiment],
    [validateEvaluationResult, fixtures.evaluation_not_evaluated]
  ]) {
    const result = validator(document);
    assert.equal(result.ok, true, JSON.stringify(result));
  }
});

test("prediction schemas reject missing fields and unsupported versions", () => {
  const missing = copy(fixtures.detection);
  delete missing.record_id;
  assert.equal(validatePredictionRecord(missing).ok, false);
  const future = copy(fixtures.detection);
  future.schema_version = "2.0.0";
  assert.equal(validatePredictionRecord(future).ok, false);
});

test("prediction records reject invalid data modes, negative frames, and non-finite values", () => {
  const invalidMode = copy(fixtures.detection);
  invalidMode.data_mode = "MIXED";
  assert.equal(validatePredictionRecord(invalidMode).ok, false);

  const negativeFrame = copy(fixtures.detection);
  negativeFrame.frame.source_frame_index = -1;
  assert.equal(validatePredictionRecord(negativeFrame).ok, false);

  const nonFinite = copy(fixtures.detection);
  nonFinite.payload.bounding_box.values[0] = Number.NaN;
  assert.ok(codes(validatePredictionRecord(nonFinite)).includes("NON_FINITE_NUMBER"));
});

test("analytics and zone contracts dispatch independently without changing prediction versions", () => {
  const scope = { dataset_id: "d", dataset_revision: "r", site_id: "s", scene_id: "c", session_id: "session" };
  const record = {
    schema_version: "1.0.0", record_type: "OCCUPANCY_OBSERVATION", record_id: "occupancy:synthetic:1", data_mode: "SYNTHETIC",
    dataset_scope: scope, analytics_run_id: "synthetic-run",
    producer: { producer_id: "fixture:analytics", kind: "FIXTURE", revision_status: "KNOWN", revision: "1", artifact_status: "NOT_APPLICABLE", license_status: "NOT_APPLICABLE" },
    provenance: { classification: "SYNTHETIC", source_artifact_refs: ["trajectory:synthetic:1"] },
    payload: {
      camera_id: "camera", sensor_id: "sensor", timeline_id: "timeline",
      timestamp: { status: "AVAILABLE", source: "NOMINAL_FRAME_DERIVED", ticks: 1, timebase: { numerator: 1, denominator: 10, unit: "second" } },
      scope: "PER_CAMERA_TIMESTAMP_OBSERVATION", valid_position_observations: 1, active_track_observations: 1,
      missing_position_observations: 0, terminated_lifecycle_observations: 0, anonymous_global_id_observation_count: 1,
      unique_person_count_status: "UNAVAILABLE_NO_INDEPENDENT_IDENTITY_EVIDENCE", physical_simultaneity_status: "UNVERIFIED",
      source_trajectory_refs: ["trajectory:synthetic:1"],
    },
  };
  assert.equal(validateAnalyticsRecord(record).ok, true);
  assert.equal(validateAnalyticsRecord({ ...record, schema_version: "2.0.0" }).ok, false);
  assert.equal(validateZoneConfig({ schema_version: "2.0.0" }).ok, false);
  assert.deepEqual(SUPPORTED_PREDICTION_VERSIONS, ["1.0.0", "1.1.0", "1.2.0"]);
});

test("bbox semantics reject degenerate, out-of-bounds, and mismatched coordinates", () => {
  const cases = [
    ["BBOX_DEGENERATE", (record) => { record.payload.bounding_box.values = [10, 10, 10, 20]; }],
    ["BBOX_OUT_OF_BOUNDS", (record) => { record.payload.bounding_box.values = [-1, 10, 20, 30]; }],
    ["BBOX_IMAGE_MISMATCH", (record) => { record.payload.bounding_box.image_width = 640; }],
    ["BBOX_COORDINATE_MISMATCH", (record) => { record.payload.bounding_box.coordinate_space = "RECTIFIED_SENSOR_PIXELS"; }]
  ];
  for (const [expected, mutate] of cases) {
    const record = copy(fixtures.detection);
    mutate(record);
    assert.ok(codes(validatePredictionRecord(record)).includes(expected), expected);
  }
});

test("timestamps never imply physical synchronization without evidence", () => {
  const record = copy(fixtures.detection);
  record.frame.synchronization_status = "VERIFIED_PHYSICAL";
  assert.ok(codes(validatePredictionRecord(record)).includes("PHYSICAL_SYNC_EVIDENCE_MISSING"));
});

test("observation points remain image-space evidence, not physical footpoints", () => {
  assert.equal(fixtures.detection.payload.observation_point.interpretation, "IMAGE_SPACE_OBSERVATION_ONLY");
  const outOfBounds = copy(fixtures.detection);
  outOfBounds.payload.observation_point.values = [140.5, 700];
  assert.ok(codes(validatePredictionRecord(outOfBounds)).includes("OBSERVATION_POINT_OUT_OF_BOUNDS"));
  const wrongSpace = copy(fixtures.detection);
  wrongSpace.payload.observation_point.coordinate_space = "RECTIFIED_SENSOR_PIXELS";
  assert.ok(codes(validatePredictionRecord(wrongSpace)).includes("OBSERVATION_POINT_COORDINATE_MISMATCH"));
});

test("local track identity is scoped and observations remain explicit", () => {
  const record = copy(fixtures.local_track);
  record.payload.track_scope.camera_id = "other-camera";
  assert.ok(codes(validatePredictionRecord(record)).includes("TRACK_SCOPE_MISMATCH"));

  const predicted = copy(fixtures.local_track);
  predicted.payload.observation_status = "PREDICTED";
  delete predicted.payload.detection_ref;
  assert.equal(validatePredictionRecord(predicted).ok, true);
});

test("valid spatial observations require verified constraint provenance", () => {
  const record = copy(fixtures.spatial_observation);
  record.payload.constraint_ref.provenance_status = "UNVERIFIED";
  assert.ok(codes(validatePredictionRecord(record)).includes("VALID_SPATIAL_CONSTRAINT_UNVERIFIED"));
});

test("evaluation status distinguishes missing evidence from computed values", () => {
  const notEvaluated = copy(fixtures.evaluation_not_evaluated);
  notEvaluated.value = 0;
  assert.equal(validateEvaluationResult(notEvaluated).ok, false);

  const evaluated = copy(fixtures.evaluation_not_evaluated);
  evaluated.status = "EVALUATED";
  evaluated.value = 0.25;
  evaluated.unit = "metre";
  evaluated.sample_count = 4;
  evaluated.prediction_data_mode = "PREDICTED";
  evaluated.ground_truth_data_mode = "GROUND_TRUTH";
  delete evaluated.reason;
  assert.equal(validateEvaluationResult(evaluated).ok, true, JSON.stringify(validateEvaluationResult(evaluated)));
});

test("prediction serialization is deterministic and newline terminated", () => {
  const left = serializePredictionRecord(fixtures.detection);
  const reordered = Object.fromEntries(Object.entries(fixtures.detection).reverse());
  const right = serializePredictionRecord(reordered);
  assert.equal(left, right);
  assert.equal(left.endsWith("\n"), true);
});

test("streaming JSONL validates record type, mode, identity, and integrity", async () => {
  const text = serializePredictionRecord(fixtures.detection);
  const manifest = copy(fixtures.artifact_manifest);
  manifest.artifact_status = "COMPLETE";
  manifest.integrity = {
    status: "VERIFIED",
    sha256: crypto.createHash("sha256").update(text).digest("hex"),
    size_bytes: Buffer.byteLength(text),
    record_count: 1
  };
  const result = await validatePredictionJsonlStream(Readable.from([text]), manifest);
  assert.deepEqual(result, { ok: true, record_count: 1, size_bytes: Buffer.byteLength(text), sha256: manifest.integrity.sha256 });

  const duplicate = text + text;
  await assert.rejects(() => validatePredictionJsonlStream(Readable.from([duplicate]), fixtures.artifact_manifest), { code: "DUPLICATE_RECORD_ID" });

  const wrongType = copy(fixtures.artifact_manifest);
  wrongType.record_type = "LOCAL_TRACK_OBSERVATION";
  await assert.rejects(() => validatePredictionJsonlStream(Readable.from([text]), wrongType), { code: "ARTIFACT_RECORD_TYPE_MISMATCH" });

  const wrongSchemaVersion = copy(fixtures.artifact_manifest);
  wrongSchemaVersion.record_schema_version = "1.1.0";
  assert.equal(validateArtifactManifest(wrongSchemaVersion).ok, false);
});
