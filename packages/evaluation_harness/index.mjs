import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";

import {
  validateArtifactManifest,
  validateEvaluationResult,
  validateExperimentContract,
  validatePredictionJsonlStream,
} from "../contracts/index.mjs";
import { loadAndNormalizeGroundTruth } from "../ground_truth/index.mjs";
import { writeEvaluationVisualizations } from "./visualization.mjs";

export class EvaluationHarnessError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "EvaluationHarnessError";
    this.code = code;
    this.details = details;
  }
}

const SCOPE_KEYS = ["dataset_id", "dataset_revision", "site_id", "scene_id", "session_id"];
const ACCEPTED_INPUT_KEYS = ["detection", "tracking", "spatial", "appearance", "association"];
const INPUT_MODES = Object.freeze(["ACCEPTED_BASELINE", "FRESH_PIPELINE"]);
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const SEMANTIC_PROTOCOL_REVISION = "p1-09-semantic-1.0.1";
const ACCEPTED_BASELINE_RUN_NAME = "p1-09-baseline-accepted-1.0.1";
const ACCEPTED_SEMANTIC_BASELINE_SHA256 = "8e8e6c62dff7f5fce9163b18ca0e8e3331acccd85113af169f274ba3bb38e177";
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const fileHash = (filePath) => sha256(fs.readFileSync(filePath));
const sameScope = (left, right) => SCOPE_KEYS.every((key) => left?.[key] === right?.[key]);

export function requireAcceptedSha256(actual, expected, label) {
  if (!SHA256_PATTERN.test(actual ?? "") || !SHA256_PATTERN.test(expected ?? "") || actual !== expected) throw new EvaluationHarnessError("EVALUATION_ACCEPTED_INPUT_MISMATCH", `${label} differs from the frozen accepted input.`);
  return actual;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
}

export const stableJson = (value) => `${JSON.stringify(canonical(value), null, 2)}\n`;

function atomicWrite(filePath, content) {
  const temporary = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(temporary, content, { encoding: "utf8", flag: "wx" });
  fs.renameSync(temporary, filePath);
}

export function validateRunName(runName) {
  if (typeof runName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(runName)) {
    throw new EvaluationHarnessError("EVALUATION_RUN_NAME_INVALID", "Run name must be 1-128 safe ASCII characters and start with a letter or digit.");
  }
  return runName;
}

export function authorizeContainedFile(root, value, maximumBytes = 64 * 1024 * 1024) {
  const canonicalRoot = fs.realpathSync.native(root);
  const candidate = path.resolve(value);
  const lexical = path.relative(canonicalRoot, candidate);
  if (lexical.startsWith("..") || path.isAbsolute(lexical)) throw new EvaluationHarnessError("EVALUATION_INPUT_UNAUTHORIZED", "Input path escapes the authorized root.");
  const resolved = fs.realpathSync.native(candidate);
  const relative = path.relative(canonicalRoot, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new EvaluationHarnessError("EVALUATION_INPUT_UNAUTHORIZED", "Canonical input path escapes the authorized root.");
  const stat = fs.statSync(resolved);
  if (!stat.isFile() || stat.size > maximumBytes) throw new EvaluationHarnessError("EVALUATION_INPUT_UNAUTHORIZED", "Input is not a bounded regular file.");
  return resolved;
}

export function validateConfiguration(config) {
  const limits = config?.limits;
  const scope = config?.dataset_scope;
  const selection = config?.prediction_scope;
  if (config?.schema_version !== "1.0.0" || !scope || !selection || !limits) throw new EvaluationHarnessError("EVALUATION_CONFIG_INVALID", "Required evaluation configuration sections are missing.");
  if (!SCOPE_KEYS.every((key) => typeof scope[key] === "string" && scope[key])) throw new EvaluationHarnessError("EVALUATION_CONFIG_INVALID", "Dataset scope is incomplete.");
  if (!Number.isInteger(selection.frame_start_inclusive) || !Number.isInteger(selection.frame_end_exclusive) || selection.frame_start_inclusive < 0 || selection.frame_end_exclusive <= selection.frame_start_inclusive || selection.stride !== 1) throw new EvaluationHarnessError("EVALUATION_CONFIG_INVALID", "Prediction frame scope is invalid.");
  for (const key of ["maximum_input_bytes", "maximum_jsonl_records", "maximum_metrics", "maximum_output_artifacts"]) {
    if (!Number.isInteger(limits[key]) || limits[key] <= 0) throw new EvaluationHarnessError("EVALUATION_CONFIG_INVALID", `Invalid resource limit '${key}'.`);
  }
  if (config.scientific_metric_policy !== "COMPUTE_ONLY_WITH_EXPLICIT_COMPATIBLE_CORRESPONDENCE" || config.zero_denominator_policy !== "NOT_EVALUATED_NO_NUMERIC_VALUE") throw new EvaluationHarnessError("EVALUATION_CONFIG_INVALID", "Scientific or zero-denominator policy changed.");
  const integrity = config.accepted_input_integrity;
  if (!integrity || !ACCEPTED_INPUT_KEYS.every((key) => integrity[key])) throw new EvaluationHarnessError("EVALUATION_CONFIG_INVALID", "Accepted input integrity anchors are incomplete.");
  for (const [component, anchors] of Object.entries(integrity)) {
    if (!Object.values(anchors).every((value) => typeof value === "string" && SHA256_PATTERN.test(value))) throw new EvaluationHarnessError("EVALUATION_CONFIG_INVALID", `Accepted input integrity anchor '${component}' is invalid.`);
  }
  const text = JSON.stringify(config);
  if (/(?:api[_-]?key|password|secret|access[_-]?token)/i.test(text)) throw new EvaluationHarnessError("EVALUATION_CONFIG_INVALID", "Secret-bearing evaluation configuration is forbidden.");
  return config;
}

export function validateInputIntegrityAnchors(integrity) {
  if (!integrity || !ACCEPTED_INPUT_KEYS.every((key) => integrity[key])) {
    throw new EvaluationHarnessError("EVALUATION_INPUT_INTEGRITY_INVALID", "Input integrity anchors are incomplete.");
  }
  for (const [component, anchors] of Object.entries(integrity)) {
    if (!anchors || !Object.values(anchors).every((value) => typeof value === "string" && SHA256_PATTERN.test(value))) {
      throw new EvaluationHarnessError("EVALUATION_INPUT_INTEGRITY_INVALID", `Input integrity anchor '${component}' is invalid.`);
    }
  }
  return integrity;
}

function parseJsonl(filePath, maximumRecords) {
  const text = fs.readFileSync(filePath, "utf8");
  if (!text.endsWith("\n")) throw new EvaluationHarnessError("EVALUATION_JSONL_PARTIAL", "JSONL must end with a newline.");
  const lines = text.slice(0, -1).split("\n");
  if (lines.length > maximumRecords) throw new EvaluationHarnessError("EVALUATION_RESOURCE_LIMIT", "JSONL record limit exceeded.");
  let rows;
  try { rows = lines.map(JSON.parse); } catch (error) { throw new EvaluationHarnessError("EVALUATION_JSONL_INVALID", "Malformed JSONL input.", error.message); }
  return { text, rows };
}

async function loadPredictionArtifact(generatedRoot, reportPath, artifactKey, config, expected) {
  const reportFile = authorizeContainedFile(generatedRoot, reportPath, config.limits.maximum_input_bytes);
  requireAcceptedSha256(fileHash(reportFile), expected.report_sha256, `${artifactKey} run report`);
  const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
  const manifestFile = authorizeContainedFile(generatedRoot, report.artifacts.prediction_manifest, config.limits.maximum_input_bytes);
  requireAcceptedSha256(fileHash(manifestFile), expected.manifest_sha256, `${artifactKey} manifest`);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const manifestValidation = validateArtifactManifest(manifest);
  if (!manifestValidation.ok || manifest.artifact_status !== "COMPLETE") throw new EvaluationHarnessError("EVALUATION_MANIFEST_INVALID", `${artifactKey} manifest is invalid or incomplete.`, manifestValidation);
  const artifactFile = authorizeContainedFile(generatedRoot, report.artifacts[artifactKey], config.limits.maximum_input_bytes);
  const parsed = parseJsonl(artifactFile, config.limits.maximum_jsonl_records);
  if (manifest.integrity.sha256 !== expected.artifact_sha256 || fileHash(artifactFile) !== manifest.integrity.sha256 || Buffer.byteLength(parsed.text) !== manifest.integrity.size_bytes || parsed.rows.length !== manifest.integrity.record_count) throw new EvaluationHarnessError("EVALUATION_ARTIFACT_INTEGRITY_INVALID", `${artifactKey} integrity mismatch.`);
  await validatePredictionJsonlStream(Readable.from([parsed.text]), manifest, { maxRecords: config.limits.maximum_jsonl_records });
  return { report, reportFile, manifest, manifestFile, artifactFile, parsed };
}

function loadAuxiliary(generatedRoot, filePath, integrity, config, label, expectedSha256) {
  const file = authorizeContainedFile(generatedRoot, filePath, config.limits.maximum_input_bytes);
  const parsed = parseJsonl(file, config.limits.maximum_jsonl_records);
  if (integrity.sha256 !== expectedSha256 || fileHash(file) !== integrity.sha256 || fs.statSync(file).size !== integrity.size_bytes || parsed.rows.length !== integrity.record_count) throw new EvaluationHarnessError("EVALUATION_ARTIFACT_INTEGRITY_INVALID", `${label} integrity mismatch.`);
  return { file, parsed, integrity };
}

function artifactRef(manifest) {
  return {
    artifact_id: manifest.artifact_id,
    schema_id: manifest.record_schema_id,
    schema_version: manifest.record_schema_version,
    relative_path: manifest.relative_path,
    sha256: manifest.integrity.sha256,
  };
}

function outputArtifact(repoRoot, filePath, artifactId, schemaId, schemaVersion, recordCount = undefined) {
  const result = {
    artifact_id: artifactId,
    schema_id: schemaId,
    schema_version: schemaVersion,
    relative_path: path.relative(repoRoot, filePath).replaceAll("\\", "/"),
    sha256: fileHash(filePath),
    size_bytes: fs.statSync(filePath).size,
  };
  if (recordCount !== undefined) result.record_count = recordCount;
  return result;
}

export function operationalRate({ metricId, name, numerator, denominator, population, scope, sourceArtifacts }) {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || numerator < 0 || denominator < 0 || numerator > denominator) throw new EvaluationHarnessError("EVALUATION_OPERATIONAL_METRIC_INVALID", `Invalid accounting for ${metricId}.`);
  const base = { metric_id: metricId, name, numerator, denominator, population, scope, source_artifacts: sourceArtifacts };
  if (denominator === 0) return { ...base, status: "NOT_EVALUATED", reason: "ZERO_DENOMINATOR" };
  return { ...base, status: "EVALUATED", value: numerator / denominator, unit: "ratio" };
}

function percentile(values, fraction) {
  const ordered = [...values].sort((a, b) => a - b);
  const index = (ordered.length - 1) * fraction;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return ordered[lower] + (ordered[upper] - ordered[lower]) * (index - lower);
}

export function evaluatePairedWorldPoints(predictions, groundTruth) {
  const validate = (rows, mode) => {
    const seen = new Set();
    for (const row of rows) {
      if (!row || typeof row.id !== "string" || seen.has(row.id)) throw new EvaluationHarnessError("EVALUATION_DUPLICATE_OBSERVATION", `${mode} observations require unique IDs.`);
      seen.add(row.id);
      if (!Array.isArray(row.values) || row.values.length !== 3 || !row.values.every(Number.isFinite)) throw new EvaluationHarnessError("EVALUATION_METRIC_VALUE_INVALID", `${mode} position is invalid.`);
      if (!Number.isInteger(row.frame_index) || !row.scope || typeof row.coordinate_space !== "string" || row.unit !== "metre") throw new EvaluationHarnessError("EVALUATION_FIXTURE_INVALID", `${mode} fixture metadata is incomplete.`);
    }
  };
  validate(predictions, "prediction"); validate(groundTruth, "ground truth");
  if (!predictions.length || !groundTruth.length) return { status: "NOT_EVALUATED", reason: "ZERO_DENOMINATOR", matched: 0, unmatched_predictions: predictions.length, unmatched_ground_truth: groundTruth.length };
  const truth = new Map(groundTruth.map((row) => [row.id, row]));
  const distances = [];
  let unmatchedPredictions = 0;
  for (const prediction of predictions) {
    const expected = truth.get(prediction.id);
    if (!expected) { unmatchedPredictions += 1; continue; }
    if (!sameScope(prediction.scope, expected.scope)) throw new EvaluationHarnessError("EVALUATION_SCOPE_MISMATCH", "Synthetic correspondence mixes dataset sessions.");
    if (prediction.frame_index !== expected.frame_index) throw new EvaluationHarnessError("EVALUATION_TIMESTAMP_INCOMPATIBLE", "Synthetic correspondence mixes frame indices.");
    if (prediction.coordinate_space !== expected.coordinate_space || prediction.unit !== expected.unit) throw new EvaluationHarnessError("EVALUATION_COORDINATE_INCOMPATIBLE", "Synthetic correspondence mixes coordinate representations.");
    distances.push(Math.hypot(...prediction.values.map((value, index) => value - expected.values[index])));
    truth.delete(prediction.id);
  }
  if (!distances.length) return { status: "NOT_EVALUATED", reason: "NO_MATCHED_CORRESPONDENCES", matched: 0, unmatched_predictions: unmatchedPredictions, unmatched_ground_truth: truth.size };
  return {
    status: "EVALUATED",
    sample_count: distances.length,
    mae_metres: distances.reduce((sum, value) => sum + value, 0) / distances.length,
    rmse_metres: Math.sqrt(distances.reduce((sum, value) => sum + value ** 2, 0) / distances.length),
    median_metres: percentile(distances, 0.5),
    p95_metres: percentile(distances, 0.95),
    unmatched_predictions: unmatchedPredictions,
    unmatched_ground_truth: truth.size,
  };
}

function metricDefinitions(refs, groundTruthRef, scope) {
  const missingBoxes = "Publisher Ground Truth has no per-camera image bounding boxes, classes or local-track identities for the prediction cameras.";
  const missingIdentity = "No independently verified local-to-publisher or cross-camera identity correspondence exists for the accepted predictions.";
  const noFusion = "P1-08 emits tracklet associations only; P2-03 fused global trajectories are not implemented.";
  const definitions = [
    ...["precision", "recall", "AP", "mAP"].map((name) => ({ id: `detection.${name.toLowerCase()}`, name, domain: "IMAGE_DETECTION", prediction: refs.detection, predSpace: "SENSOR_REGION_DISTORTED_PIXELS", gtSpace: "PUBLISHER_LOCALIZATION_PLANE_METRES", status: "INCOMPATIBLE_GROUND_TRUTH", reason: missingBoxes })),
    ...["MOTA", "IDF1", "HOTA", "ID switches", "fragmentation"].map((name) => ({ id: `tracking.${name.toLowerCase().replaceAll(" ", "_")}`, name, domain: "SINGLE_CAMERA_TRACKING", prediction: refs.tracking, predSpace: "SENSOR_REGION_DISTORTED_PIXELS", gtSpace: "PUBLISHER_LOCALIZATION_PLANE_METRES", status: "INCOMPATIBLE_GROUND_TRUTH", reason: missingBoxes })),
    ...["MAE", "RMSE", "median error", "p95 error"].map((name) => ({ id: `localization.${name.toLowerCase().replaceAll(" ", "_")}`, name, domain: "WORLD_SPACE_TRACKING", prediction: refs.spatial, predSpace: "DATASET_WORLD_METRES", gtSpace: "PUBLISHER_LOCALIZATION_PLANE_METRES", status: "INSUFFICIENT_EVIDENCE", reason: "Predictions use a bbox bottom-center ground-contact proxy and have no independent prediction-to-publisher correspondence; nearest-neighbor matching is forbidden." })),
    ...["Rank-1", "Rank-5", "Re-ID mAP"].map((name) => ({ id: `appearance.${name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "_")}`, name, domain: "CROSS_CAMERA_ASSOCIATION", prediction: refs.appearance, predSpace: "SENSOR_REGION_DISTORTED_PIXELS", gtSpace: "PUBLISHER_LOCALIZATION_PLANE_METRES", status: "INCOMPATIBLE_GROUND_TRUTH", reason: missingIdentity })),
    ...["precision", "recall", "F1", "false merge rate", "missed association rate"].map((name) => ({ id: `association.${name.toLowerCase().replaceAll(" ", "_")}`, name, domain: "CROSS_CAMERA_ASSOCIATION", prediction: refs.association, predSpace: "DATASET_WORLD_METRES", gtSpace: "PUBLISHER_LOCALIZATION_PLANE_METRES", status: "INCOMPATIBLE_GROUND_TRUTH", reason: missingIdentity })),
    ...["global IDF1", "global HOTA", "trajectory error"].map((name) => ({ id: `global.${name.toLowerCase().replaceAll(" ", "_")}`, name, domain: "TRAJECTORY", prediction: refs.association, predSpace: "DATASET_WORLD_METRES", gtSpace: "PUBLISHER_LOCALIZATION_PLANE_METRES", status: "INSUFFICIENT_EVIDENCE", reason: noFusion })),
  ];
  return definitions.map((definition) => {
    const result = {
      schema_version: "1.0.0",
      evaluation_id: `evaluation:p1-09:${definition.id}`,
      experiment_ref: "experiment:p1-09:baseline",
      metric: { name: definition.name, implementation: "SmartStore P1-09 compatibility gate; no metric computation without prerequisites", implementation_version: "p1-09-baseline-1.0.0", coordinate_domain: definition.domain },
      protocol: "Fixed accepted artifacts; frames 0-99; two sensor0 camera scopes; no threshold tuning; publisher source-frame join is evaluation-only and physical synchronization remains unverified.",
      prediction_artifact: definition.prediction,
      ground_truth_artifact: groundTruthRef,
      dataset_scope: scope,
      dataset_split: "UNSPLIT",
      coordinate_representation: { prediction_space: definition.predSpace, ground_truth_space: definition.gtSpace, unit: "unitless" },
      matching_criteria: { status: "NOT_DEFINED_PREREQUISITES_MISSING", nearest_neighbor_matching: false },
      sample_count: 0,
      status: definition.status,
      reason: definition.reason,
      limitations: ["Implementation readiness does not imply scientific validation.", "Physical synchronization is UNVERIFIED.", "Unevaluated metrics have no numeric value or unit."],
    };
    const validation = validateEvaluationResult(result);
    if (!validation.ok) throw new EvaluationHarnessError("EVALUATION_RESULT_INVALID", `${definition.id} result failed Evaluation Result 1.0.0.`, validation);
    return { metric_id: definition.id, definition: definition.name, required_prediction_type: definition.domain, required_ground_truth: definition.reason, readiness: "NOT_EVALUATED", evaluation_status: definition.status, result };
  });
}

function hashFileStreaming(filePath) {
  const digest = crypto.createHash("sha256");
  const descriptor = fs.openSync(filePath, "r");
  const buffer = Buffer.allocUnsafe(64 * 1024);
  try {
    let count;
    while ((count = fs.readSync(descriptor, buffer, 0, buffer.length, null)) > 0) digest.update(buffer.subarray(0, count));
  } finally { fs.closeSync(descriptor); }
  return digest.digest("hex");
}

function sourceSnapshot(repoRoot) {
  const safe = repoRoot.replaceAll("\\", "/");
  const revision = spawnSync("git", ["-c", `safe.directory=${safe}`, "rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
  if (revision.status !== 0 || !/^[0-9a-f]{40}$/.test(revision.stdout.trim())) throw new EvaluationHarnessError("EVALUATION_SOURCE_SNAPSHOT_INVALID", "Git source revision is unavailable.");
  const status = spawnSync("git", ["-c", `safe.directory=${safe}`, "status", "--porcelain=v1", "--untracked-files=all"], { cwd: repoRoot, encoding: "utf8" });
  if (status.status !== 0) throw new EvaluationHarnessError("EVALUATION_SOURCE_SNAPSHOT_INVALID", "Git working-tree status is unavailable.");
  if (!status.stdout) return { git_revision: revision.stdout.trim(), working_tree_status: "CLEAN" };
  const diff = spawnSync("git", ["-c", `safe.directory=${safe}`, "diff", "--binary", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
  const untracked = spawnSync("git", ["-c", `safe.directory=${safe}`, "ls-files", "--others", "--exclude-standard", "-z"], { cwd: repoRoot, encoding: "utf8" });
  if (diff.status !== 0 || untracked.status !== 0) throw new EvaluationHarnessError("EVALUATION_SOURCE_SNAPSHOT_INVALID", "Git dirty source evidence is unavailable.");
  const evidence = crypto.createHash("sha256").update(status.stdout).update("\0TRACKED_DIFF\0").update(diff.stdout ?? "");
  for (const relativePath of untracked.stdout.split("\0").filter(Boolean).sort()) {
    const absolutePath = path.resolve(repoRoot, relativePath);
    const relative = path.relative(repoRoot, absolutePath);
    if (relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new EvaluationHarnessError("EVALUATION_SOURCE_SNAPSHOT_INVALID", "Untracked source path escapes the repository.");
    const stat = fs.lstatSync(absolutePath);
    if (stat.isSymbolicLink()) throw new EvaluationHarnessError("EVALUATION_SOURCE_SNAPSHOT_INVALID", "Untracked symbolic links cannot enter source evidence.");
    if (!stat.isFile()) continue;
    evidence.update(`\0UNTRACKED\0${relativePath}\0${stat.size}:${hashFileStreaming(absolutePath)}`);
  }
  return { git_revision: revision.stdout.trim(), working_tree_status: "DIRTY", dirty_diff_sha256: evidence.digest("hex") };
}

function evaluatorProducer(configHash) {
  return { producer_id: "evaluator:p1-09-reproducible-harness", kind: "EVALUATOR", revision_status: "KNOWN", revision: "p1-09-baseline-1.0.0", artifact_status: "VERIFIED", artifact_sha256: configHash, license_status: "NOT_APPLICABLE" };
}

function buildOperationalMetrics(actual, refs) {
  return [
    operationalRate({ metricId: "tracking.processed_frame_rate", name: "Tracking processed-frame success", numerator: actual.tracking.report.summary.processed_frames, denominator: actual.tracking.report.summary.frames, population: "requested camera-sensor frames", scope: "two sensor0 cameras, frames 0-99", sourceArtifacts: [refs.tracking.artifact_id] }),
    operationalRate({ metricId: "tracking.detection_supported_record_rate", name: "Detection-supported track records", numerator: actual.trackObserved, denominator: actual.tracking.parsed.rows.length, population: "local-track records", scope: "accepted P1-05 replay", sourceArtifacts: [refs.tracking.artifact_id] }),
    operationalRate({ metricId: "spatial.valid_intersection_rate", name: "Valid spatial intersections", numerator: actual.validSpatial, denominator: actual.spatial.parsed.rows.length, population: "spatial-eligible observed records", scope: "accepted P1-06 replay", sourceArtifacts: [refs.spatial.artifact_id] }),
    operationalRate({ metricId: "appearance.embedding_success_rate", name: "Appearance embedding success", numerator: actual.appearance.parsed.rows.length, denominator: actual.trackObserved, population: "detection-supported track records", scope: "accepted P1-07 replay", sourceArtifacts: [refs.appearance.artifact_id] }),
    operationalRate({ metricId: "association.eligible_candidate_rate", name: "Eligible association candidates", numerator: actual.eligibleCandidates, denominator: actual.candidates.parsed.rows.length, population: "generated cross-camera candidates", scope: "accepted P1-08 replay", sourceArtifacts: [refs.association.artifact_id] }),
    operationalRate({ metricId: "association.ambiguous_candidate_rate", name: "Ambiguous association candidates", numerator: actual.ambiguousCandidates, denominator: actual.candidates.parsed.rows.length, population: "generated cross-camera candidates", scope: "accepted P1-08 replay", sourceArtifacts: [refs.association.artifact_id] }),
    operationalRate({ metricId: "association.accepted_candidate_rate", name: "Accepted association candidates", numerator: actual.matchedCandidates, denominator: actual.candidates.parsed.rows.length, population: "generated cross-camera candidates", scope: "accepted P1-08 replay", sourceArtifacts: [refs.association.artifact_id] }),
    operationalRate({ metricId: "association.ambiguous_tracklet_rate", name: "Ambiguous tracklet outcomes", numerator: actual.ambiguousMappings, denominator: actual.mapping.parsed.rows.length, population: "local tracklets", scope: "accepted P1-08 replay", sourceArtifacts: [refs.association.artifact_id] }),
  ];
}

export function semanticBaselineInputs(baselineInputs) {
  const { repository_revision: sourceRepositoryRevision, ...semanticInputs } = baselineInputs;
  void sourceRepositoryRevision;
  return semanticInputs;
}

function normalizedEvaluation({ compatibility, readiness, operational, associationDiagnostics, performanceInventory, baselineInputs }) {
  return canonical({ semantic_protocol_revision: SEMANTIC_PROTOCOL_REVISION, compatibility, readiness: readiness.map(({ result, ...entry }) => ({ ...entry, result })), operational, associationDiagnostics, performanceInventory, baselineInputs: semanticBaselineInputs(baselineInputs) });
}

function compareAcceptedSemanticBaseline(generatedRoot, currentHash, maximumBytes) {
  const referencePath = path.join(generatedRoot, "evaluation", ACCEPTED_BASELINE_RUN_NAME, "reproducibility.json");
  if (!fs.existsSync(referencePath)) return { status: "NOT_AVAILABLE", current_sha256: currentHash };
  const referenceFile = authorizeContainedFile(generatedRoot, referencePath, maximumBytes);
  const reference = JSON.parse(fs.readFileSync(referenceFile, "utf8"));
  if (!SHA256_PATTERN.test(reference.normalized_sha256 ?? "")) throw new EvaluationHarnessError("EVALUATION_ACCEPTED_BASELINE_INVALID", "Accepted semantic baseline hash is invalid.");
  if (reference.semantic_protocol_revision !== SEMANTIC_PROTOCOL_REVISION) throw new EvaluationHarnessError("EVALUATION_ACCEPTED_BASELINE_INVALID", "Accepted semantic baseline protocol is incompatible.");
  if (reference.normalized_sha256 !== ACCEPTED_SEMANTIC_BASELINE_SHA256) throw new EvaluationHarnessError("EVALUATION_ACCEPTED_BASELINE_INVALID", "Accepted semantic baseline differs from the explicitly approved hash.");
  return { status: reference.normalized_sha256 === currentHash ? "MATCH" : "REACCEPTANCE_REQUIRED", accepted_sha256: reference.normalized_sha256, current_sha256: currentHash };
}

export async function runEvaluationHarness({
  repoRoot = process.cwd(),
  runName,
  inputMode = "ACCEPTED_BASELINE",
  inputReports = null,
  inputIntegrity = null,
}) {
  const started = performance.now();
  validateRunName(runName);
  if (!INPUT_MODES.includes(inputMode)) throw new EvaluationHarnessError("EVALUATION_INPUT_MODE_INVALID", "Evaluation input mode is invalid.");
  if (inputMode === "ACCEPTED_BASELINE" && (inputReports || inputIntegrity)) {
    throw new EvaluationHarnessError("EVALUATION_ACCEPTED_MODE_OVERRIDE_FORBIDDEN", "Accepted-baseline mode cannot override frozen inputs or integrity anchors.");
  }
  if (inputMode === "FRESH_PIPELINE" && (!inputReports || !inputIntegrity)) {
    throw new EvaluationHarnessError("EVALUATION_FRESH_INPUTS_REQUIRED", "Fresh-pipeline mode requires explicit reports and integrity anchors.");
  }
  const configFile = path.join(repoRoot, "configs", "evaluation", "p1-09-baseline-1.0.0.json");
  const config = validateConfiguration(JSON.parse(fs.readFileSync(configFile, "utf8")));
  const configHash = fileHash(configFile);
  const generatedRoot = fs.realpathSync.native(path.join(repoRoot, "reports", "generated"));
  const evaluationRoot = path.join(generatedRoot, "evaluation");
  fs.mkdirSync(evaluationRoot, { recursive: true });
  const finalRoot = path.join(evaluationRoot, runName);
  const temporaryRoot = path.join(evaluationRoot, `.tmp-${runName}-${process.pid}-${crypto.randomBytes(6).toString("hex")}`);
  if (fs.existsSync(finalRoot)) throw new EvaluationHarnessError("EVALUATION_OUTPUT_EXISTS", "Evaluation output run already exists.");
  fs.mkdirSync(temporaryRoot, { recursive: false });
  try {
    const inputStarted = performance.now();
    const reports = inputMode === "FRESH_PIPELINE" ? inputReports : config.accepted_inputs;
    const anchors = validateInputIntegrityAnchors(inputMode === "FRESH_PIPELINE" ? inputIntegrity : config.accepted_input_integrity);
    if (!["detection_report", "tracking_report", "spatial_report", "appearance_report", "association_report"].every((key) => typeof reports?.[key] === "string" && reports[key])) {
      throw new EvaluationHarnessError("EVALUATION_INPUT_REPORTS_INVALID", "Evaluation input report references are incomplete.");
    }
    const detection = await loadPredictionArtifact(generatedRoot, path.join(repoRoot, reports.detection_report), "predictions", config, anchors.detection);
    const tracking = await loadPredictionArtifact(generatedRoot, path.join(repoRoot, reports.tracking_report), "local_tracks", config, anchors.tracking);
    const spatial = await loadPredictionArtifact(generatedRoot, path.join(repoRoot, reports.spatial_report), "spatial_observations", config, anchors.spatial);
    const appearance = await loadPredictionArtifact(generatedRoot, path.join(repoRoot, reports.appearance_report), "appearance_records", config, anchors.appearance);
    const association = await loadPredictionArtifact(generatedRoot, path.join(repoRoot, reports.association_report), "association_decisions", config, anchors.association);
    for (const input of [detection, tracking, spatial, appearance, association]) if (!sameScope(config.dataset_scope, input.manifest.dataset_scope)) throw new EvaluationHarnessError("EVALUATION_SCOPE_MISMATCH", "Accepted prediction artifact scope differs from evaluation configuration.");
    const frozenAssociationFile = authorizeContainedFile(repoRoot, path.join(repoRoot, config.frozen_association_config.relative_path), 1024 * 1024);
    if (!isDeepStrictEqual(JSON.parse(fs.readFileSync(frozenAssociationFile, "utf8")), association.report.resolved_configuration)) throw new EvaluationHarnessError("EVALUATION_CONFIGURATION_MISMATCH", "Accepted P1-08 resolved configuration differs from the frozen tracked configuration.");
    const candidates = loadAuxiliary(generatedRoot, association.report.artifacts.candidate_accounting, association.report.output_integrity.candidates, config, "candidate accounting", anchors.association.candidates_sha256);
    const mapping = loadAuxiliary(generatedRoot, association.report.artifacts.local_to_global_mapping, association.report.output_integrity.mapping, config, "local/global mapping", anchors.association.mapping_sha256);
    const tracklets = loadAuxiliary(generatedRoot, association.report.artifacts.tracklets, association.report.output_integrity.tracklets, config, "tracklets", anchors.association.tracklets_sha256);
    const embeddingRef = appearance.parsed.rows[0]?.payload?.embedding_artifact_ref;
    if (!embeddingRef || appearance.parsed.rows.some((row) => !isDeepStrictEqual(row.payload.embedding_artifact_ref, embeddingRef))) throw new EvaluationHarnessError("EVALUATION_EMBEDDING_REFERENCE_INVALID", "Appearance records do not share one embedding artifact reference.");
    const embeddingFile = authorizeContainedFile(generatedRoot, path.join(repoRoot, embeddingRef.relative_path), config.limits.maximum_input_bytes);
    const embeddings = parseJsonl(embeddingFile, config.limits.maximum_jsonl_records);
    if (embeddingRef.sha256 !== anchors.appearance.embeddings_sha256 || fileHash(embeddingFile) !== embeddingRef.sha256 || embeddings.rows.length !== appearance.parsed.rows.length) throw new EvaluationHarnessError("EVALUATION_ARTIFACT_INTEGRITY_INVALID", "Embedding artifact integrity or accounting mismatch.");
    const gt = loadAndNormalizeGroundTruth({ repoRoot, manifestPath: path.join(repoRoot, config.ground_truth.manifest_relative_path), authorizedRoot: path.join(repoRoot, config.ground_truth.authorized_root_relative_path) });
    if (gt.source.sha256 !== config.ground_truth.expected_raw_sha256 || gt.source.publisher_source_revision !== config.ground_truth.publisher_source_revision || gt.rejections.length) throw new EvaluationHarnessError("EVALUATION_GROUND_TRUTH_INVALID", "Normalized publisher Ground Truth provenance or accounting differs from the frozen protocol.");
    const groundTruthFile = path.join(temporaryRoot, "normalized-ground-truth.jsonl");
    atomicWrite(groundTruthFile, gt.records.map((row) => `${JSON.stringify(canonical(row))}\n`).join(""));
    if (fileHash(groundTruthFile) !== gt.integrity.sha256 || fs.statSync(groundTruthFile).size !== gt.integrity.size_bytes) throw new EvaluationHarnessError("EVALUATION_GROUND_TRUTH_INVALID", "Normalized Ground Truth integrity mismatch.");
    const groundTruthRef = { artifact_id: "artifact:p1-02:site03-scenario007:normalized-ground-truth", schema_id: "https://smartstore.local/schemas/ground-truth-trajectory-1.0.0.schema.json", schema_version: "1.0.0", relative_path: path.relative(repoRoot, groundTruthFile).replaceAll("\\", "/").replace(temporaryRoot.split(path.sep).at(-1), runName), sha256: gt.integrity.sha256 };
    const stableGroundTruthRef = { artifact_id: groundTruthRef.artifact_id, schema_id: groundTruthRef.schema_id, schema_version: groundTruthRef.schema_version, sha256: groundTruthRef.sha256 };
    const refs = { detection: artifactRef(detection.manifest), tracking: artifactRef(tracking.manifest), spatial: artifactRef(spatial.manifest), appearance: artifactRef(appearance.manifest), association: artifactRef(association.manifest) };
    const scopeRows = gt.records.filter((row) => row.frame.source_frame_index >= config.prediction_scope.frame_start_inclusive && row.frame.source_frame_index < config.prediction_scope.frame_end_exclusive);
    const compatibility = {
      requested_scope: { ...config.prediction_scope, ground_truth_frame_coverage: gt.summary.frame_coverage },
      resolved_scope: { camera_ids: config.prediction_scope.camera_ids, sensor_ids: config.prediction_scope.sensor_ids, frame_start_inclusive: 0, frame_end_exclusive: 100, stride: 1, publisher_ground_truth_records_in_frame_intersection: scopeRows.length },
      actual_scientific_scope: { evaluated_correspondences: 0, reason: "No compatible per-camera boxes or independently verified prediction-to-publisher identity correspondence." },
      exclusions: { ground_truth_outside_prediction_frame_scope: gt.records.length - scopeRows.length, prediction_cameras_not_full_dataset: 4, missing_annotation_policy: "MISSING_GT_IS_NOT_EMPTY_SCENE" },
      temporal: { join: config.timeline.join_method, physical_synchronization_status: "UNVERIFIED", compatibility: "COMPUTATIONAL_FRAME_INDEX_ONLY" },
      spatial: { prediction_space: "DATASET_WORLD_METRES", ground_truth_space: "PUBLISHER_LOCALIZATION_PLANE_METRES", common_unit: "metre", compatibility: "INSUFFICIENT_WITHOUT_CORRESPONDENCE", physical_accuracy: "NOT_EVALUATED" },
      identity: { publisher_track_ids: gt.summary.publisher_track_ids, prediction_global_ids: association.report.summary.predicted_global_tracks, correspondence: "UNAVAILABLE", count_comparison_allowed: false },
      annotation: { per_camera_boxes: false, per_camera_track_ids: false, global_publisher_floor_tracks: true, independently_surveyed_physical_points: false },
    };
    const readiness = metricDefinitions(refs, stableGroundTruthRef, config.dataset_scope);
    if (readiness.length > config.limits.maximum_metrics) throw new EvaluationHarnessError("EVALUATION_RESOURCE_LIMIT", "Metric registry limit exceeded.");
    const trackObserved = tracking.parsed.rows.filter((row) => row.payload.observation_status === "OBSERVED").length;
    const validSpatial = spatial.parsed.rows.filter((row) => row.payload.localization_status === "VALID_INTERSECTION").length;
    const eligibleCandidates = candidates.parsed.rows.filter((row) => row.eligibility === "ELIGIBLE").length;
    const ambiguousCandidates = candidates.parsed.rows.filter((row) => row.decision === "AMBIGUOUS").length;
    const matchedCandidates = candidates.parsed.rows.filter((row) => row.decision === "MATCHED").length;
    const ambiguousMappings = mapping.parsed.rows.filter((row) => row.association_status === "AMBIGUOUS").length;
    const actual = { detection, tracking, spatial, appearance, association, candidates, mapping, tracklets, embeddings, trackObserved, validSpatial, eligibleCandidates, ambiguousCandidates, matchedCandidates, ambiguousMappings };
    const operational = buildOperationalMetrics(actual, refs);
    const associationDiagnostics = {
      frozen_configuration_sha256: fileHash(frozenAssociationFile),
      threshold_status: association.report.resolved_configuration.calibration_status,
      candidate_denominator: candidates.parsed.rows.length,
      temporal_rejections: association.report.summary.temporal_gate_rejections,
      geometry_rejections: association.report.summary.geometry_gate_rejections,
      insufficient_evidence: association.report.summary.insufficient_evidence_candidates,
      eligible: eligibleCandidates,
      ambiguous_candidates: ambiguousCandidates,
      accepted_matches: matchedCandidates,
      tracklet_denominator: mapping.parsed.rows.length,
      ambiguous_tracklets: ambiguousMappings,
      unmatched_tracklets: mapping.parsed.rows.filter((row) => row.association_status === "UNMATCHED").length,
      conflicts: association.report.summary.conflict_cases,
      tuning_performed: false,
    };
    const performanceInventory = {
      interpretation: "Independent historical stage measurements; values are not summed into integrated latency.",
      detection_and_decode: detection.report.performance,
      local_tracking_replay: tracking.report.performance,
      spatial_artifact_replay: spatial.report.performance,
      appearance_extraction: appearance.report.performance,
      association_artifact_replay: association.report.performance,
    };
    const baselineInputs = {
      repository_revision: sourceSnapshot(repoRoot).git_revision,
      dataset_scope: config.dataset_scope,
      ground_truth: { raw_sha256: gt.source.sha256, normalized_sha256: gt.integrity.sha256, normalized_record_count: gt.integrity.record_count },
      predictions: {
        ...Object.fromEntries(Object.entries(refs).map(([key, ref]) => [key, { artifact_id: ref.artifact_id, sha256: ref.sha256 }])),
        appearance_embeddings: { artifact_id: embeddingRef.artifact_id, sha256: embeddingRef.sha256, record_count: embeddings.rows.length, size_bytes: fs.statSync(embeddingFile).size },
        association_candidates: { artifact_id: association.report.output_integrity.candidates.artifact_id, sha256: association.report.output_integrity.candidates.sha256, record_count: candidates.parsed.rows.length, size_bytes: fs.statSync(candidates.file).size },
        local_global_mapping: { artifact_id: association.report.output_integrity.mapping.artifact_id, sha256: association.report.output_integrity.mapping.sha256, record_count: mapping.parsed.rows.length, size_bytes: fs.statSync(mapping.file).size },
        association_tracklets: { artifact_id: association.report.output_integrity.tracklets.artifact_id, sha256: association.report.output_integrity.tracklets.sha256, record_count: tracklets.parsed.rows.length, size_bytes: fs.statSync(tracklets.file).size },
      },
      evaluation_config_sha256: configHash,
      association_config_sha256: fileHash(frozenAssociationFile),
    };
    const firstReplay = normalizedEvaluation({ compatibility, readiness, operational, associationDiagnostics, performanceInventory, baselineInputs });
    const secondReplay = normalizedEvaluation({ compatibility: canonical(compatibility), readiness: canonical(readiness), operational: canonical(operational), associationDiagnostics: canonical(associationDiagnostics), performanceInventory: canonical(performanceInventory), baselineInputs: canonical(baselineInputs) });
    const firstHash = sha256(JSON.stringify(firstReplay));
    const secondHash = sha256(JSON.stringify(secondReplay));
    if (!isDeepStrictEqual(firstReplay, secondReplay) || firstHash !== secondHash) throw new EvaluationHarnessError("EVALUATION_REPLAY_MISMATCH", "Normalized evaluation replays differ.");
    const acceptedBaselineComparison = inputMode === "ACCEPTED_BASELINE"
      ? compareAcceptedSemanticBaseline(generatedRoot, firstHash, config.limits.maximum_input_bytes)
      : {
          status: "NOT_COMPARABLE_FRESH_INPUTS",
          accepted_sha256: ACCEPTED_SEMANTIC_BASELINE_SHA256,
          current_sha256: firstHash,
          reason: "Fresh P1-10 pipeline artifacts are evaluated independently and are not accepted-baseline replacements.",
        };
    const inputValidationSeconds = (performance.now() - inputStarted) / 1000;
    const compatibilityFile = path.join(temporaryRoot, "input-compatibility.json");
    const readinessFile = path.join(temporaryRoot, "metric-readiness.json");
    const operationalFile = path.join(temporaryRoot, "operational-metrics.json");
    const resultsFile = path.join(temporaryRoot, "evaluation-results.jsonl");
    const reproducibilityFile = path.join(temporaryRoot, "reproducibility.json");
    atomicWrite(compatibilityFile, stableJson(compatibility));
    atomicWrite(readinessFile, stableJson(readiness.map(({ result, ...entry }) => entry)));
    atomicWrite(operationalFile, stableJson(operational));
    atomicWrite(resultsFile, readiness.map((entry) => `${JSON.stringify(canonical(entry.result))}\n`).join(""));
    atomicWrite(reproducibilityFile, stableJson({ status: "PASS", semantic_protocol_revision: SEMANTIC_PROTOCOL_REVISION, replay_count: 2, normalized_sha256: firstHash, excluded_nondeterministic_fields: ["timestamps", "wall_clock_runtime", "output_run_name", "source_repository_revision"], accepted_baseline_comparison: acceptedBaselineComparison }));
    const baselineReference = { schema_version: "1.0.0", ...(inputMode === "FRESH_PIPELINE" ? { reference_kind: "FRESH_PIPELINE_EVALUATION_NOT_ACCEPTED" } : {}), baseline_id: inputMode === "ACCEPTED_BASELINE" ? "baseline:p1-09:site03-scenario007:p1-04-through-p1-08" : `candidate:p1-10:${runName}`, immutability_policy: "NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE", protocol_compatibility_required_for_comparison: true, inputs: baselineInputs, evaluation_scope: compatibility.resolved_scope, metric_registry_sha256: sha256(stableJson(readiness.map(({ result, ...entry }) => entry))), normalized_evaluation_sha256: firstHash, operational_results: operational, scientific_status: "NOT_EVALUATED", limitations: ["No compatible scientific accuracy metric is computed.", "Physical synchronization is UNVERIFIED.", "P2-03 global spatial fusion is not implemented.", ...(inputMode === "FRESH_PIPELINE" ? ["This fresh-run reference is not an accepted semantic baseline."] : [])] };
    const baselineFile = path.join(temporaryRoot, "baseline-reference.json");
    atomicWrite(baselineFile, stableJson(baselineReference));
    const visualizations = writeEvaluationVisualizations({ outputRoot: path.join(temporaryRoot, "visualizations"), readiness, operational, associationDiagnostics });
    const entries = [
      outputArtifact(repoRoot, compatibilityFile, `artifact:p1-09:${runName}:compatibility`, "https://smartstore.local/artifacts/evaluation-compatibility-1.0.0", "1.0.0"),
      outputArtifact(repoRoot, readinessFile, `artifact:p1-09:${runName}:readiness`, "https://smartstore.local/artifacts/metric-readiness-1.0.0", "1.0.0", readiness.length),
      outputArtifact(repoRoot, operationalFile, `artifact:p1-09:${runName}:operational`, "https://smartstore.local/artifacts/operational-metrics-1.0.0", "1.0.0", operational.length),
      outputArtifact(repoRoot, resultsFile, `artifact:p1-09:${runName}:evaluation-results`, "https://smartstore.local/schemas/evaluation-result-1.0.0.schema.json", "1.0.0", readiness.length),
      outputArtifact(repoRoot, groundTruthFile, groundTruthRef.artifact_id, groundTruthRef.schema_id, groundTruthRef.schema_version, gt.records.length),
      outputArtifact(repoRoot, baselineFile, `artifact:p1-09:${runName}:baseline-reference`, "https://smartstore.local/artifacts/baseline-reference-1.0.0", "1.0.0"),
      outputArtifact(repoRoot, reproducibilityFile, `artifact:p1-09:${runName}:reproducibility`, "https://smartstore.local/artifacts/evaluation-reproducibility-1.0.0", "1.0.0"),
      ...Object.entries(visualizations).map(([key, file]) => outputArtifact(repoRoot, file, `artifact:p1-09:${runName}:visualization:${key}`, "https://smartstore.local/artifacts/evaluation-visualization-svg-1.0.0", "1.0.0")),
    ];
    const replaceTemporary = (value) => value.replaceAll(path.basename(temporaryRoot), runName);
    for (const entry of entries) entry.relative_path = replaceTemporary(entry.relative_path);
    const producer = evaluatorProducer(configHash);
    const artifactManifest = { schema_version: "1.0.0", manifest_type: "EVALUATION_BUNDLE", artifact_id: `artifact:p1-09:${runName}:bundle`, dataset_scope: config.dataset_scope, artifact_status: "COMPLETE", entries, producer, write_policy: { partial_write_handling: "TEMPORARY_DIRECTORY_THEN_ATOMIC_RENAME", overwrite_policy: "FORBIDDEN" } };
    validateEvaluationBundleManifest(artifactManifest, config.limits.maximum_output_artifacts);
    const artifactManifestFile = path.join(temporaryRoot, "evaluation-artifact-manifest.json");
    atomicWrite(artifactManifestFile, stableJson(artifactManifest));
    const manifestRef = outputArtifact(repoRoot, artifactManifestFile, artifactManifest.artifact_id, "https://smartstore.local/artifacts/evaluation-bundle-manifest-1.0.0", "1.0.0");
    manifestRef.relative_path = replaceTemporary(manifestRef.relative_path);
    const experiment = {
      schema_version: "1.0.0", experiment_id: inputMode === "ACCEPTED_BASELINE" ? "experiment:p1-09:baseline" : `experiment:p1-10:${runName}:evaluation`, experiment_type: "EVALUATION", purpose: inputMode === "ACCEPTED_BASELINE" ? "Reproducible compatibility audit and operational evaluation of accepted P1-04 through P1-08 artifacts without changing inference or fabricating scientific accuracy." : "Operational evaluation of one freshly executed P1-10 vertical slice; this does not accept or replace the P1-09 semantic baseline and does not fabricate scientific accuracy.",
      dataset_selection: { scope: config.dataset_scope, split: "UNSPLIT", camera_ids: config.prediction_scope.camera_ids, sensor_ids: config.prediction_scope.sensor_ids, frame_selection: { method: "RANGE", start_inclusive: 0, end_exclusive: 100, stride: 1 } },
      source_snapshot: sourceSnapshot(repoRoot), components: [{ component_role: "EVALUATOR", applicability: "APPLICABLE", producer, contract_ref: { artifact_id: `config:${config.config_id}`, schema_id: "https://smartstore.local/configs/evaluation-1.0.0", schema_version: "1.0.0", relative_path: "configs/evaluation/p1-09-baseline-1.0.0.json", sha256: configHash } }],
      configuration: { requested: config, resolved: config, actual: config, fallback_events: [] }, random_seed: { status: "NOT_APPLICABLE" },
      environment: { os: os.platform(), architecture: os.arch(), runtime_versions: { node: process.version }, hardware: { cpu_model: os.cpus()[0]?.model ?? "unknown", logical_cpu_count: os.cpus().length }, dependency_lock_refs: ["package-lock.json", "requirements/cv.lock.txt"] },
      input_artifacts: [...Object.values(refs), { artifact_id: embeddingRef.artifact_id, schema_id: embeddingRef.schema_id, schema_version: embeddingRef.schema_version, relative_path: embeddingRef.relative_path, sha256: embeddingRef.sha256 }, groundTruthRef],
      output_artifacts: [{
        artifact_id: manifestRef.artifact_id,
        schema_id: manifestRef.schema_id,
        schema_version: manifestRef.schema_version,
        relative_path: manifestRef.relative_path,
        sha256: manifestRef.sha256,
      }, ...entries.filter((entry) => ["evaluation-results", "baseline-reference", "reproducibility"].some((token) => entry.artifact_id.includes(token))).map(({ size_bytes, record_count, ...entry }) => entry)],
      data_mode_policy: { input_modes: ["GROUND_TRUTH", "PREDICTED"], output_mode: "PREDICTED", ground_truth_used_as_prediction: false },
      execution: { status: "COMPLETED", scientific_acceptance: "INSUFFICIENT_EVIDENCE", started_at: new Date(Date.now() - (performance.now() - started)).toISOString(), finished_at: new Date().toISOString() },
    };
    const experimentValidation = validateExperimentContract(experiment);
    if (!experimentValidation.ok) throw new EvaluationHarnessError("EVALUATION_EXPERIMENT_INVALID", "Experiment Contract 1.0.0 validation failed.", experimentValidation);
    const experimentFile = path.join(temporaryRoot, "experiment-contract.json");
    atomicWrite(experimentFile, stableJson(experiment));
    const report = {
      report_version: "1.0.0", task: "P1-09", ...(inputMode === "FRESH_PIPELINE" ? { input_mode: inputMode, baseline_acceptance_status: "NOT_ACCEPTED_FRESH_RUN" } : {}), implementation_status: "PASS", operational_evaluation_status: "EVALUATED", scientific_evaluation_status: "NOT_EVALUATED", dataset_scope: config.dataset_scope,
      evaluation_scope: compatibility, input_integrity: { predictions: baselineInputs.predictions, ground_truth: baselineInputs.ground_truth },
      metric_summary: { registry_size: readiness.length, evaluated_scientific_metrics: 0, incompatible_ground_truth: readiness.filter((item) => item.evaluation_status === "INCOMPATIBLE_GROUND_TRUTH").length, insufficient_evidence: readiness.filter((item) => item.evaluation_status === "INSUFFICIENT_EVIDENCE").length },
      operational_metrics: operational, association_diagnostics: associationDiagnostics, reproducibility: { status: "PASS", semantic_protocol_revision: SEMANTIC_PROTOCOL_REVISION, replay_count: 2, normalized_sha256: firstHash, accepted_baseline_comparison: acceptedBaselineComparison }, performance: { input_validation_and_evaluation_seconds: inputValidationSeconds, harness_end_to_end_seconds: (performance.now() - started) / 1000, historical_stage_measurements: performanceInventory },
      artifacts: { evaluation_manifest: path.join(finalRoot, "evaluation-artifact-manifest.json"), experiment_contract: path.join(finalRoot, "experiment-contract.json"), compatibility_report: path.join(finalRoot, "input-compatibility.json"), metric_readiness: path.join(finalRoot, "metric-readiness.json"), operational_metrics: path.join(finalRoot, "operational-metrics.json"), evaluation_results: path.join(finalRoot, "evaluation-results.jsonl"), normalized_ground_truth: path.join(finalRoot, "normalized-ground-truth.jsonl"), baseline_reference: path.join(finalRoot, "baseline-reference.json"), reproducibility: path.join(finalRoot, "reproducibility.json"), visualizations: Object.fromEntries(Object.entries(visualizations).map(([key, file]) => [key, path.join(finalRoot, "visualizations", path.basename(file))])) },
      limitations: ["No compatible scientific accuracy metric is computed.", "Operational ratios are diagnostics, not accuracy.", "Publisher source-frame alignment is computational; physical synchronization is UNVERIFIED.", "P2-03 fused global trajectories are not implemented.", "Filesystem authorization is not claimed TOCTOU-proof."],
    };
    const reportFile = path.join(temporaryRoot, "run-report.json");
    atomicWrite(reportFile, stableJson(report));
    fs.renameSync(temporaryRoot, finalRoot);
    return { ...report, report_path: path.join(finalRoot, "run-report.json") };
  } catch (error) {
    if (fs.existsSync(temporaryRoot)) fs.rmSync(temporaryRoot, { recursive: true, force: true });
    throw error;
  }
}

export function validateEvaluationBundleManifest(manifest, maximumEntries = 100) {
  if (manifest?.schema_version !== "1.0.0" || manifest?.manifest_type !== "EVALUATION_BUNDLE" || manifest?.artifact_status !== "COMPLETE" || !Array.isArray(manifest.entries) || manifest.entries.length > maximumEntries) throw new EvaluationHarnessError("EVALUATION_BUNDLE_MANIFEST_INVALID", "Evaluation bundle manifest structure is invalid.");
  if (!manifest.entries.length || !SCOPE_KEYS.every((key) => typeof manifest.dataset_scope?.[key] === "string" && manifest.dataset_scope[key])) throw new EvaluationHarnessError("EVALUATION_BUNDLE_MANIFEST_INVALID", "Evaluation bundle scope or entries are invalid.");
  const paths = new Set();
  for (const entry of manifest.entries) {
    if (!entry.artifact_id || !entry.relative_path || !/^[0-9a-f]{64}$/.test(entry.sha256) || !Number.isInteger(entry.size_bytes) || entry.size_bytes < 0) throw new EvaluationHarnessError("EVALUATION_BUNDLE_MANIFEST_INVALID", "Evaluation bundle entry is invalid.");
    if (path.isAbsolute(entry.relative_path) || entry.relative_path.includes("..") || entry.relative_path.includes("\\") || paths.has(entry.relative_path)) throw new EvaluationHarnessError("EVALUATION_BUNDLE_MANIFEST_INVALID", "Evaluation bundle path is unsafe or duplicated.");
    paths.add(entry.relative_path);
  }
  return manifest;
}
