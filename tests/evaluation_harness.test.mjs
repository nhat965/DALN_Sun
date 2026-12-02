import assert from "node:assert/strict";
import test from "node:test";

import {
  EvaluationHarnessError,
  evaluatePairedWorldPoints,
  operationalRate,
  requireAcceptedSha256,
  runEvaluationHarness,
  semanticBaselineInputs,
  stableJson,
  validateConfiguration,
  validateEvaluationBundleManifest,
} from "../packages/evaluation_harness/index.mjs";

const scope = { dataset_id: "synthetic", dataset_revision: "1", site_id: "site", scene_id: "scene", session_id: "session" };
const point = (id, values = [0, 0, 0], overrides = {}) => ({ id, values, scope, frame_index: 1, coordinate_space: "DATASET_WORLD_METRES", unit: "metre", ...overrides });

test("synthetic perfect world-point correspondence evaluates to exact zero", () => {
  const result = evaluatePairedWorldPoints([point("a")], [point("a")]);
  assert.deepEqual(result, { status: "EVALUATED", sample_count: 1, mae_metres: 0, rmse_metres: 0, median_metres: 0, p95_metres: 0, unmatched_predictions: 0, unmatched_ground_truth: 0 });
});

test("synthetic known non-zero spatial error has analytical metrics", () => {
  const result = evaluatePairedWorldPoints([point("a", [3, 4, 0]), point("b", [0, 0, 0])], [point("a"), point("b")]);
  assert.equal(result.mae_metres, 2.5);
  assert.equal(result.rmse_metres, Math.sqrt(12.5));
  assert.equal(result.median_metres, 2.5);
  assert.equal(result.p95_metres, 4.75);
});

test("empty prediction and empty Ground Truth keep zero denominators unevaluated", () => {
  assert.deepEqual(evaluatePairedWorldPoints([], []), { status: "NOT_EVALUATED", reason: "ZERO_DENOMINATOR", matched: 0, unmatched_predictions: 0, unmatched_ground_truth: 0 });
  assert.equal(evaluatePairedWorldPoints([], [point("a")]).reason, "ZERO_DENOMINATOR");
  assert.equal(evaluatePairedWorldPoints([point("a")], []).reason, "ZERO_DENOMINATOR");
});

test("unmatched observations are retained rather than silently discarded", () => {
  const result = evaluatePairedWorldPoints([point("prediction-only")], [point("gt-only")]);
  assert.deepEqual(result, { status: "NOT_EVALUATED", reason: "NO_MATCHED_CORRESPONDENCES", matched: 0, unmatched_predictions: 1, unmatched_ground_truth: 1 });
});

test("duplicate and invalid observations fail closed", () => {
  assert.throws(() => evaluatePairedWorldPoints([point("a"), point("a")], [point("a")]), { code: "EVALUATION_DUPLICATE_OBSERVATION" });
  assert.throws(() => evaluatePairedWorldPoints([point("a", [NaN, 0, 0])], [point("a")]), { code: "EVALUATION_METRIC_VALUE_INVALID" });
});

test("coordinate, frame and session incompatibility fail closed", () => {
  assert.throws(() => evaluatePairedWorldPoints([point("a")], [point("a", [0, 0, 0], { coordinate_space: "PUBLISHER_LOCALIZATION_PLANE_METRES" })]), { code: "EVALUATION_COORDINATE_INCOMPATIBLE" });
  assert.throws(() => evaluatePairedWorldPoints([point("a")], [point("a", [0, 0, 0], { frame_index: 2 })]), { code: "EVALUATION_TIMESTAMP_INCOMPATIBLE" });
  assert.throws(() => evaluatePairedWorldPoints([point("a")], [point("a", [0, 0, 0], { scope: { ...scope, session_id: "other" } })]), { code: "EVALUATION_SCOPE_MISMATCH" });
});

test("operational metrics preserve numerator and denominator semantics", () => {
  const evaluated = operationalRate({ metricId: "fixture", name: "fixture", numerator: 2, denominator: 4, population: "synthetic", scope: "fixture", sourceArtifacts: ["artifact:fixture"] });
  assert.equal(evaluated.value, 0.5);
  assert.equal(evaluated.unit, "ratio");
  const empty = operationalRate({ metricId: "empty", name: "empty", numerator: 0, denominator: 0, population: "synthetic", scope: "fixture", sourceArtifacts: [] });
  assert.equal(empty.status, "NOT_EVALUATED");
  assert.equal("value" in empty, false);
});

test("stable serialization makes replay comparison deterministic", () => {
  assert.equal(stableJson({ b: 2, a: { d: 4, c: 3 } }), stableJson({ a: { c: 3, d: 4 }, b: 2 }));
});

test("semantic baseline excludes source repository revision but retains pinned inputs", () => {
  const inputs = { repository_revision: "a".repeat(40), evaluation_config_sha256: "b".repeat(64), predictions: { detection: { sha256: "c".repeat(64) } } };
  assert.deepEqual(semanticBaselineInputs(inputs), { evaluation_config_sha256: "b".repeat(64), predictions: { detection: { sha256: "c".repeat(64) } } });
  assert.deepEqual(semanticBaselineInputs({ ...inputs, repository_revision: "d".repeat(40) }), semanticBaselineInputs(inputs));
});

test("accepted input anchors fail closed on any hash drift", () => {
  const accepted = "a".repeat(64);
  assert.equal(requireAcceptedSha256(accepted, accepted, "fixture"), accepted);
  assert.throws(() => requireAcceptedSha256("b".repeat(64), accepted, "fixture"), { code: "EVALUATION_ACCEPTED_INPUT_MISMATCH" });
  assert.throws(() => requireAcceptedSha256("invalid", accepted, "fixture"), { code: "EVALUATION_ACCEPTED_INPUT_MISMATCH" });
});

test("evaluation configuration validation rejects changed policy and invalid limits", () => {
  const anchor = { report_sha256: "a".repeat(64), manifest_sha256: "b".repeat(64), artifact_sha256: "c".repeat(64) };
  const base = { schema_version: "1.0.0", dataset_scope: scope, prediction_scope: { frame_start_inclusive: 0, frame_end_exclusive: 1, stride: 1 }, accepted_input_integrity: { detection: anchor, tracking: anchor, spatial: anchor, appearance: anchor, association: anchor }, scientific_metric_policy: "COMPUTE_ONLY_WITH_EXPLICIT_COMPATIBLE_CORRESPONDENCE", zero_denominator_policy: "NOT_EVALUATED_NO_NUMERIC_VALUE", limits: { maximum_input_bytes: 1, maximum_jsonl_records: 1, maximum_metrics: 1, maximum_output_artifacts: 1 } };
  assert.equal(validateConfiguration(base), base);
  assert.throws(() => validateConfiguration({ ...base, scientific_metric_policy: "ALWAYS_COMPUTE" }), EvaluationHarnessError);
  assert.throws(() => validateConfiguration({ ...base, limits: { ...base.limits, maximum_metrics: 0 } }), EvaluationHarnessError);
  assert.throws(() => validateConfiguration({ ...base, accepted_input_integrity: {} }), EvaluationHarnessError);
});

test("evaluation bundle manifest accepts bounded safe entries", () => {
  const manifest = { schema_version: "1.0.0", manifest_type: "EVALUATION_BUNDLE", artifact_status: "COMPLETE", dataset_scope: scope, entries: [{ artifact_id: "artifact:fixture", relative_path: "reports/generated/evaluation/fixture.json", sha256: "a".repeat(64), size_bytes: 1 }] };
  assert.equal(validateEvaluationBundleManifest(manifest), manifest);
});

test("accepted-baseline mode forbids input overrides and fresh mode requires explicit anchors", async () => {
  await assert.rejects(runEvaluationHarness({ runName: "fixture", inputReports: { detection_report: "x" }, inputIntegrity: {} }), { code: "EVALUATION_ACCEPTED_MODE_OVERRIDE_FORBIDDEN" });
  await assert.rejects(runEvaluationHarness({ runName: "fixture", inputMode: "FRESH_PIPELINE" }), { code: "EVALUATION_FRESH_INPUTS_REQUIRED" });
});
