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
  assert.equal(report.metric_summary.evaluated_scientific_metrics, 0);
  assert.equal(report.association_diagnostics.accepted_matches, 0);
  const results = fs.readFileSync(report.artifacts.evaluation_results, "utf8").trim().split("\n").map(JSON.parse);
  assert.ok(results.length > 0);
  assert.ok(results.every((row) => !Object.hasOwn(row, "value") && !Object.hasOwn(row, "unit")));
  const accepted = JSON.parse(fs.readFileSync(path.join(repoRoot, "reports/generated/evaluation/p1-09-baseline-accepted/reproducibility.json"), "utf8"));
  assert.equal(report.reproducibility.normalized_sha256, accepted.normalized_sha256);
});
