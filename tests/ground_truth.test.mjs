import assert from "node:assert/strict";
import test from "node:test";

import { validateGroundTruthRecord } from "../packages/contracts/index.mjs";
import { associateGroundTruthForEvaluation, gridToWorld, normalizePublisherGroundTruth } from "../packages/ground_truth/index.mjs";

const manifest = {
  dataset_id: "synthetic", dataset_revision: "1", site_id: "site", scene_id: "scene", session_id: "session",
  coordinates: { grid_size: [3, 2], grid_cell_m: 0.1, grid_top_left_m: [-1, 2] },
  timebase: { expected_frames: 3 },
};
const sha256 = "a".repeat(64);

function source(path = [[0, 0, 0, 0.1, -1], [2, 1, 2, -0.2, 4]]) {
  return { manifest, relativePath: "annotations/ground-truth.json", sha256, annotation: { track_results: { "frame-duration": 0.1, frames: 3, height: 2, "hist-sz": 0.1, "start-frame": 0, "top-left": [-1, 2], width: 3, tracks: [{ id: 7, label: "UNLABELLED", path }] } } };
}

test("publisher grid transform uses origin plus index times cell size without half-cell", () => {
  assert.deepEqual(gridToWorld(0, 0, { topLeft: [-6, -3], cellSize: 0.1 }), [-6, -3, 0]);
  assert.deepEqual(gridToWorld(68, 107, { topLeft: [-6, -3], cellSize: 0.1 }), [0.8, 7.7, 0]);
});

test("valid Ground Truth is deterministic, typed and preserves provenance", () => {
  const first = normalizePublisherGroundTruth(source());
  const second = normalizePublisherGroundTruth(source());
  assert.deepEqual(first, second);
  assert.equal(first.summary.source_annotations, 2);
  assert.equal(first.summary.normalized_annotations, 2);
  assert.equal(first.summary.rejected_annotations, 0);
  assert.equal(first.records[0].data_mode, "GROUND_TRUTH");
  assert.equal(first.records[0].source_annotation.publisher_track_id, 7);
  assert.equal(first.records[0].source_position.indexing_convention, "ZERO_BASED_NO_CELL_CENTER_OFFSET");
  assert.equal("anonymous_global_track_id" in first.records[0], false);
  const wrongMode = structuredClone(first.records[0]);
  wrongMode.data_mode = "PREDICTED";
  assert.equal(validateGroundTruthRecord(wrongMode).ok, false);
});

test("boundary values are accepted", () => {
  const result = normalizePublisherGroundTruth(source([[2, 1, 2, 0, -1]]));
  assert.equal(result.records.length, 1);
  assert.deepEqual(result.records[0].normalized_position.values, [-0.8, 2.1, 0]);
});

for (const [name, path, code] of [
  ["invalid coordinate", [[3, 0, 0, 0, -1]], "GRID_COORDINATE_OUT_OF_RANGE"],
  ["invalid frame", [[0, 0, 3, 0, -1]], "FRAME_INDEX_INVALID"],
  ["missing fields", [[0, 0, 0]], "POINT_SHAPE_INVALID"],
  ["duplicate", [[0, 0, 0, 0, -1], [1, 1, 0, 0, -1]], "DUPLICATE_TRACK_FRAME"],
]) test(`${name} is explicitly rejected`, () => {
  const result = normalizePublisherGroundTruth(source(path));
  assert.equal(result.rejections.length, 1);
  assert.equal(result.rejections[0].code, code);
  assert.equal(result.summary.source_annotations, result.summary.normalized_annotations + result.summary.rejected_annotations);
});

test("evaluation join uses source frame index and never claims physical sync", () => {
  const result = normalizePublisherGroundTruth(source());
  const group = { alignment_method: "SOURCE_FRAME_INDEX_METADATA_ALIGNMENT", dataset_scope: { dataset_id: "synthetic", dataset_revision: "1", site_id: "site", scene_id: "scene", session_id: "session" }, requested_alignment_reference: { value: 0 } };
  const joined = associateGroundTruthForEvaluation(group, result.records);
  assert.equal(joined.records.length, 1);
  assert.equal(joined.physical_synchronization, "UNVERIFIED");
  assert.equal(joined.association_method, "PUBLISHER_SOURCE_FRAME_INDEX_EVALUATION_JOIN");
});

test("prediction records cannot leak into Ground Truth evaluation join", () => {
  const result = normalizePublisherGroundTruth(source());
  result.records[0].data_mode = "PREDICTED";
  const group = { alignment_method: "SOURCE_FRAME_INDEX_METADATA_ALIGNMENT", dataset_scope: result.records[0].dataset_scope, requested_alignment_reference: { value: 0 } };
  assert.throws(() => associateGroundTruthForEvaluation(group, result.records), (error) => error.code === "DATA_MODE_INVALID");
});
