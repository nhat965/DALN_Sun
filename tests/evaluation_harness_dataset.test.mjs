import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { runEvaluationHarness } from "../packages/evaluation_harness/index.mjs";

test("actual accepted artifacts reproduce the accepted P1-09 semantic baseline", { timeout: 120_000 }, async () => {
  const repoRoot = process.cwd();
  const runName = `p1-09-real-test-${process.pid}-${Date.now()}`;
  const report = await runEvaluationHarness({ repoRoot, runName });
  assert.equal(report.implementation_status, "PASS");
  assert.equal(report.operational_evaluation_status, "EVALUATED");
  assert.equal(report.scientific_evaluation_status, "NOT_EVALUATED");
  assert.equal(report.reproducibility.status, "PASS");
  assert.equal(report.reproducibility.semantic_protocol_revision, "p1-09-semantic-1.0.1");
  assert.equal(report.reproducibility.normalized_sha256, "8e8e6c62dff7f5fce9163b18ca0e8e3331acccd85113af169f274ba3bb38e177");
  assert.equal(report.reproducibility.accepted_baseline_comparison.status, "MATCH");
  assert.equal(report.reproducibility.accepted_baseline_comparison.accepted_sha256, "8e8e6c62dff7f5fce9163b18ca0e8e3331acccd85113af169f274ba3bb38e177");
  assert.equal(report.metric_summary.evaluated_scientific_metrics, 0);
  assert.equal(report.association_diagnostics.accepted_matches, 0);
  const results = fs.readFileSync(report.artifacts.evaluation_results, "utf8").trim().split("\n").map(JSON.parse);
  assert.ok(results.length > 0);
  assert.ok(results.every((row) => !Object.hasOwn(row, "value") && !Object.hasOwn(row, "unit")));
  const historical = JSON.parse(fs.readFileSync(path.join(repoRoot, "reports/generated/evaluation/p1-09-baseline-accepted/reproducibility.json"), "utf8"));
  assert.equal(historical.normalized_sha256, "d61f68990983428d555f8ee326f4f124f23b0566a2d857057cd3c540488dbbb5");
  const accepted = JSON.parse(fs.readFileSync(path.join(repoRoot, "reports/generated/evaluation/p1-09-baseline-accepted-1.0.1/reproducibility.json"), "utf8"));
  assert.equal(accepted.semantic_protocol_revision, "p1-09-semantic-1.0.1");
  assert.equal(accepted.normalized_sha256, report.reproducibility.normalized_sha256);
  assert.notEqual(accepted.normalized_sha256, historical.normalized_sha256);
  const acceptedReference = JSON.parse(fs.readFileSync(path.join(repoRoot, "reports/generated/evaluation/p1-09-baseline-accepted-1.0.1/baseline-reference.json"), "utf8"));
  assert.equal(acceptedReference.immutability_policy, "NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE");
  assert.equal(acceptedReference.normalized_evaluation_sha256, accepted.normalized_sha256);
  const acceptedExperiment = JSON.parse(fs.readFileSync(path.join(repoRoot, "reports/generated/evaluation/p1-09-baseline-accepted-1.0.1/experiment-contract.json"), "utf8"));
  assert.deepEqual(acceptedExperiment.source_snapshot, { git_revision: "c2a6551f9b74a3ec56e3bb423590186b8c9fd4fa", working_tree_status: "CLEAN" });
});
