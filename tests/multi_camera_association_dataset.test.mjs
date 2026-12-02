import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { runMultiCameraAssociation } from "../packages/multi_camera_association/index.mjs";

test("actual P1-05/P1-06/P1-07 artifacts produce reproducible association evidence", { timeout: 120_000 }, async () => {
  const repoRoot = process.cwd();
  const runName = `p1-08-real-test-${process.pid}-${Date.now()}`;
  const report = await runMultiCameraAssociation({
    repoRoot, runName,
    trackingReportPath: path.join(repoRoot, "reports/generated/local-tracking/p1-05-baseline-replay-accepted/run-report.json"),
    spatialReportPath: path.join(repoRoot, "reports/generated/perception-geometry/p1-06-baseline-accepted-atomic/run-report.json"),
    appearanceReportPath: path.join(repoRoot, "reports/generated/appearance-reid/p1-07-baseline-accepted-verified/run-report.json"),
  });
  assert.equal(report.summary.input_track_records, 197);
  assert.equal(report.summary.local_tracklets, 7);
  assert.equal(report.summary.generated_candidates, 10);
  assert.equal(report.summary.processing_failures, 0);
  assert.equal(report.spatial_fusion_status, "NOT_APPLICABLE_P2_03");
  const acceptedRoot = path.join(repoRoot, "reports/generated/multi-camera-association/p1-08-baseline-accepted");
  const acceptedCandidates = fs.readFileSync(path.join(acceptedRoot, "candidate-accounting.jsonl"), "utf8");
  const replayCandidates = fs.readFileSync(report.artifacts.candidate_accounting, "utf8");
  assert.equal(replayCandidates, acceptedCandidates);
  const acceptedMapping = fs.readFileSync(path.join(acceptedRoot, "local-to-global-mapping.jsonl"), "utf8").trim().split("\n").map(JSON.parse).map(({ anonymous_global_track_id, ...row }) => row);
  const replayMapping = fs.readFileSync(report.artifacts.local_to_global_mapping, "utf8").trim().split("\n").map(JSON.parse).map(({ anonymous_global_track_id, ...row }) => row);
  assert.deepEqual(replayMapping, acceptedMapping);
  const experiment = JSON.parse(fs.readFileSync(report.artifacts.experiment_contract, "utf8"));
  assert.equal(experiment.data_mode_policy.ground_truth_used_as_prediction, false);
  assert.equal(experiment.input_artifacts.some((artifact) => artifact.artifact_id.includes("ground-truth")), false);
});
