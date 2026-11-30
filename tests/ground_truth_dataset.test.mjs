import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { associateGroundTruthForEvaluation, loadAndNormalizeGroundTruth } from "../packages/ground_truth/index.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..");

test("actual Site03 publisher annotations normalize with exact accounting", () => {
  const result = loadAndNormalizeGroundTruth({ repoRoot, manifestPath: path.join(repoRoot, "datasets/manifests/perceive-site03-scenario007.json"), authorizedRoot: path.join(repoRoot, "datasets/raw/perceive") });
  assert.equal(result.source.sha256, "a7bb188d6841c54c62b9673f761e1fcbc060b6f62b361a61fbe372fca03df0fc");
  assert.equal(result.source.raw_mutation_status, "UNCHANGED");
  assert.deepEqual(result.summary, {
    source_annotations: 910, normalized_annotations: 910, rejected_annotations: 0,
    publisher_tracks: 2, publisher_track_ids: [1, 2], distinct_annotated_frames: 500,
    frame_coverage: [0, 499], missing_annotated_frame_indices: [],
    world_bounds_metres: { x: [-5.3, 0.8], y: [-1.7, 7.7] },
  });
  assert.equal(result.integrity.record_count, 910);
  assert.ok(result.records.every((record) => record.data_mode === "GROUND_TRUTH"));
  assert.ok(result.records.every((record) => record.frame.synchronization_status === "UNVERIFIED"));
  assert.ok(result.records.every((record) => record.source_annotation.publisher_source_revision === "7e334db96ca7ab685628365a2eaa2d5e8117eac3"));
  const group = { alignment_method: "SOURCE_FRAME_INDEX_METADATA_ALIGNMENT", dataset_scope: result.records[0].dataset_scope, requested_alignment_reference: { value: 0 } };
  const joined = associateGroundTruthForEvaluation(group, result.records);
  assert.equal(joined.records.length, 2);
  assert.equal(joined.physical_synchronization, "UNVERIFIED");
});
