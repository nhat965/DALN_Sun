import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { validateArtifactManifest, validateExperimentContract } from "../packages/contracts/index.mjs";
import { detectPersons } from "../packages/person_detection/index.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..");

test("real Site03 frame runs through iterator, detector, contracts, and visualization", { timeout: 300_000 }, async () => {
  const report = await detectPersons({
    repoRoot,
    manifestPath: path.join(repoRoot, "datasets/manifests/perceive-site03-scenario007.json"),
    authorizedRoot: path.join(repoRoot, "datasets/raw/perceive"),
    cameraIds: ["C0001020_v1"],
    sensorIds: ["sensor0"],
    start: 0,
    endExclusive: 1,
    stride: 1,
    runName: `test-${process.pid}-${Date.now()}`
  });
  assert.equal(report.summary.requested_observations, 1);
  assert.equal(report.summary.processed_observations, 1);
  assert.equal(report.summary.failed_observations, 0);
  assert.equal(report.scientific_acceptance, "NOT_EVALUATED");
  assert.equal(report.environment.device, "CPU");
  assert.ok(report.performance.inference_seconds > 0);
  for (const file of [
    report.artifacts.predictions,
    report.artifacts.prediction_manifest,
    report.artifacts.experiment_contract,
    ...report.artifacts.visualizations
  ]) assert.ok(fs.statSync(file).isFile(), file);
  const artifact = JSON.parse(fs.readFileSync(report.artifacts.prediction_manifest, "utf8"));
  const experiment = JSON.parse(fs.readFileSync(report.artifacts.experiment_contract, "utf8"));
  assert.equal(validateArtifactManifest(artifact).ok, true);
  assert.equal(validateExperimentContract(experiment).ok, true);
  assert.equal(artifact.data_mode, "PREDICTED");
  assert.equal(experiment.data_mode_policy.ground_truth_used_as_prediction, false);
});
