import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { iterateManifestFrames } from "../packages/multi_camera_iterator/index.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..");

test("real Site03 iterator preserves six cameras and twelve sensor observations", { timeout: 120_000 }, () => {
  const report = iterateManifestFrames({
    repoRoot,
    manifestPath: path.join(repoRoot, "datasets/manifests/perceive-site03-scenario007.json"),
    authorizedRoot: path.join(repoRoot, "datasets/raw/perceive"),
    start: 0, endExclusive: 3, stride: 1,
  });
  assert.equal(report.summary.frame_groups, 3);
  assert.equal(report.summary.available_observations, 36);
  assert.equal(report.summary.missing_observations, 0);
  assert.equal(report.summary.ambiguous_observations, 0);
  assert.deepEqual(new Set(Object.values(report.decoded_frame_metadata_counts)), new Set([500]));
  assert.equal(Object.keys(report.decoded_frame_metadata_counts).length, 6);
  assert.equal(report.physical_synchronization, "UNVERIFIED");
  for (const [index, group] of report.groups.entries()) {
    assert.equal(group.dataset_scope.scene_id, "site03_scene03");
    assert.equal(group.requested_alignment_reference.value, index);
    assert.equal(group.observations.length, 12);
    assert.ok(group.observations.every((item) => item.frame.source_frame_index === index));
    assert.ok(group.observations.every((item) => item.frame.synchronization_status === "UNVERIFIED"));
    assert.ok(group.observations.every((item) => item.frame.timestamp.source === "PRESENTATION_TIMESTAMP"));
  }
});
