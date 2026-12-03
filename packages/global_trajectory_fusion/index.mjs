import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { spawnSync } from "node:child_process";
import {
  serializePredictionRecord,
  validateArtifactManifest,
  validateExperimentContract,
  validatePredictionJsonlStream,
  validatePredictionRecord,
} from "../contracts/index.mjs";
import { assignContinuity, fuseCompatibleObservations, smoothWithinContinuity } from "./core.mjs";

const ACCEPTED_BASELINE = "8e8e6c62dff7f5fce9163b18ca0e8e3331acccd85113af169f274ba3bb38e177";
const HISTORICAL_BASELINE = "d61f68990983428d555f8ee326f4f124f23b0566a2d857057cd3c540488dbbb5";
const ASSOCIATION_CONFIG_HASH = "4a17bb8e7e5d4f2787388bdadda3c49f3e2b10bf048621e0963b444027b62c43";
const SEMANTIC_PROTOCOL = "p2-03-semantic-1.1.0";

export class GlobalTrajectoryFusionError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "GlobalTrajectoryFusionError";
    this.code = code;
    this.details = details;
  }
}

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const fileHash = (value) => sha256(fs.readFileSync(value));
const portable = (repoRoot, value) => path.relative(repoRoot, value).replaceAll("\\", "/");
const stableValue = (value) => Array.isArray(value)
  ? value.map(stableValue)
  : value && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]))
    : value;
const stableJson = (value) => JSON.stringify(stableValue(value));

function atomicWrite(filePath, content) {
  const temporary = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  fs.writeFileSync(temporary, content, { encoding: "utf8", flag: "wx" });
  fs.renameSync(temporary, filePath);
}

export function validateRunName(runName) {
  if (typeof runName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(runName)) {
    throw new GlobalTrajectoryFusionError("FUSION_RUN_NAME_INVALID", "Run name must be 1-128 safe ASCII characters.");
  }
  return runName;
}

export function authorizeContainedFile(root, value, maximumBytes = 64 * 1024 * 1024) {
  const canonicalRoot = fs.realpathSync.native(root);
  const candidate = path.resolve(value);
  const relative = path.relative(canonicalRoot, candidate);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new GlobalTrajectoryFusionError("FUSION_INPUT_UNAUTHORIZED", "Path escapes the authorized generated root.");
  const canonical = fs.realpathSync.native(candidate);
  const canonicalRelative = path.relative(canonicalRoot, canonical);
  if (canonicalRelative.startsWith("..") || path.isAbsolute(canonicalRelative)) throw new GlobalTrajectoryFusionError("FUSION_INPUT_UNAUTHORIZED", "Canonical path escapes the authorized generated root.");
  const stat = fs.statSync(canonical);
  if (!stat.isFile() || stat.size > maximumBytes) throw new GlobalTrajectoryFusionError("FUSION_INPUT_BOUNDS_INVALID", "Input is not a bounded regular file.");
  return canonical;
}

function parseJson(filePath) {
  try { return JSON.parse(fs.readFileSync(filePath, "utf8")); }
  catch (error) { throw new GlobalTrajectoryFusionError("FUSION_JSON_INVALID", `Invalid JSON: ${filePath}`, error.message); }
}

function parseJsonl(filePath, maximumRecords = 100_000) {
  const text = fs.readFileSync(filePath, "utf8");
  if (!text.endsWith("\n")) throw new GlobalTrajectoryFusionError("FUSION_JSONL_PARTIAL", "JSONL must end with a newline.");
  const lines = text.length === 0 ? [] : text.slice(0, -1).split("\n");
  if (lines.length > maximumRecords) throw new GlobalTrajectoryFusionError("FUSION_RECORD_LIMIT", "Input record limit exceeded.");
  try { return { text, rows: lines.filter(Boolean).map(JSON.parse) }; }
  catch (error) { throw new GlobalTrajectoryFusionError("FUSION_JSONL_INVALID", "Malformed JSONL input.", error.message); }
}

function sourceSnapshot(repoRoot) {
  const safe = repoRoot.replaceAll("\\", "/");
  const revision = spawnSync("git", ["-c", `safe.directory=${safe}`, "rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
  const status = spawnSync("git", ["-c", `safe.directory=${safe}`, "status", "--porcelain=v1"], { cwd: repoRoot, encoding: "utf8" });
  const snapshot = { git_revision: revision.stdout.trim(), working_tree_status: status.stdout ? "DIRTY" : "CLEAN" };
  if (status.stdout) snapshot.dirty_diff_sha256 = sha256(status.stdout);
  return snapshot;
}

function verifyFile(expected, generatedRoot, repoRoot) {
  const file = authorizeContainedFile(generatedRoot, path.join(repoRoot, expected.relative_path));
  const size = fs.statSync(file).size;
  const hash = fileHash(file);
  if (size !== expected.size_bytes || hash !== expected.sha256) throw new GlobalTrajectoryFusionError("FUSION_INPUT_INTEGRITY_INVALID", `Integrity mismatch: ${expected.relative_path}`);
  return file;
}

async function loadPredictionArtifact(generatedRoot, repoRoot, reportPath, artifactKey) {
  const reportFile = authorizeContainedFile(generatedRoot, path.join(repoRoot, reportPath), 4 * 1024 * 1024);
  const report = parseJson(reportFile);
  const manifestFile = authorizeContainedFile(generatedRoot, report.artifacts.prediction_manifest, 2 * 1024 * 1024);
  const manifest = parseJson(manifestFile);
  const artifactFile = authorizeContainedFile(generatedRoot, report.artifacts[artifactKey]);
  const parsed = parseJsonl(artifactFile);
  await validatePredictionJsonlStream(Readable.from([parsed.text]), manifest);
  return { report, manifest, artifactFile, parsed };
}

function verifyAuxiliary(filePath, expected, maximumRecords = null) {
  if (fileHash(filePath) !== expected.sha256 || fs.statSync(filePath).size !== expected.size_bytes) throw new GlobalTrajectoryFusionError("FUSION_AUXILIARY_INTEGRITY_INVALID", `Auxiliary artifact integrity mismatch: ${filePath}`);
  if (maximumRecords !== null && parseJsonl(filePath, maximumRecords).rows.length !== expected.record_count) throw new GlobalTrajectoryFusionError("FUSION_AUXILIARY_COUNT_INVALID", `Auxiliary artifact count mismatch: ${filePath}`);
}

function mappingKey(identity) {
  const scope = identity.track_scope;
  return `${scope.dataset_id}/${scope.session_id}/${scope.camera_id}/${scope.sensor_id}/${scope.tracker_run_id}/${identity.local_track_id}`;
}

function canonicalTimestamp(frame) {
  return frame.timestamp;
}

function producer(configHash, revision) {
  return {
    producer_id: "fusion:geometric-late-fusion-baseline",
    kind: "FUSION",
    revision_status: "KNOWN",
    revision,
    artifact_status: "VERIFIED",
    artifact_sha256: configHash,
    license_status: "NOT_APPLICABLE",
  };
}

function artifactManifest({ repoRoot, filePath, content, records, type, scope, producerRef, runName }) {
  return {
    schema_version: "1.1.0",
    artifact_id: `artifact:p2-03:${runName}:${type.toLowerCase()}`,
    record_schema_id: "https://smartstore.local/schemas/prediction-record-1.1.0.schema.json",
    record_schema_version: "1.1.0",
    record_type: type,
    data_mode: "PREDICTED",
    dataset_scope: scope,
    media_type: "application/x-ndjson",
    relative_path: portable(repoRoot, filePath),
    artifact_status: "COMPLETE",
    integrity: { status: "VERIFIED", sha256: sha256(content), size_bytes: Buffer.byteLength(content), record_count: records.length },
    producer: producerRef,
    write_policy: { partial_write_handling: "TEMPORARY_FILE_THEN_ATOMIC_RENAME", ordering: "TIMESTAMP_THEN_RECORD_ID" },
  };
}

function semanticHash(runName, configHash, inputIntegrity, fusedRecords, trajectoryRecords, accounting) {
  const replaceVolatile = (value) => {
    if (Array.isArray(value)) return value.map(replaceVolatile);
    if (typeof value === "string") return value.replaceAll(runName, "<FUSION_RUN>");
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "experiment_ref").map(([key, child]) => [key, replaceVolatile(child)]));
  };
  return sha256(stableJson({ protocol: SEMANTIC_PROTOCOL, configHash, inputIntegrity, fusedRecords: replaceVolatile(fusedRecords), trajectoryRecords: replaceVolatile(trajectoryRecords), accounting }));
}

function validateP110(runReport, evidence) {
  const expected = runReport.invariants;
  if (runReport.execution_mode !== "FRESH_END_TO_END_VERTICAL_SLICE" || runReport.source_snapshot.working_tree_status !== "CLEAN") throw new GlobalTrajectoryFusionError("FUSION_P1_10_PROVENANCE_INVALID", "P1-10 input must be a clean fresh pipeline run.");
  if (evidence.entries.length !== 86) throw new GlobalTrajectoryFusionError("FUSION_P1_10_BUNDLE_COUNT_INVALID", "P1-10 evidence bundle must contain 86 entries.");
  if (evidence.artifact_status !== "COMPLETE" || evidence.write_policy?.overwrite_policy !== "NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE") throw new GlobalTrajectoryFusionError("FUSION_P1_10_BUNDLE_INCOMPLETE", "P1-10 evidence manifest must be complete and immutable by new-run policy.");
  if (expected.accepted_links !== 0 || expected.ambiguous_candidates !== 2 || expected.anonymous_singleton_global_ids !== 7 || expected.scientific_status !== "NOT_EVALUATED") throw new GlobalTrajectoryFusionError("FUSION_P1_10_INVARIANT_INVALID", "P1-10 invariants differ from the authorized evidence run.");
  if (expected.accepted_baseline_sha256 !== ACCEPTED_BASELINE || expected.accepted_baseline_unchanged !== true) throw new GlobalTrajectoryFusionError("FUSION_ACCEPTED_BASELINE_CHANGED", "Accepted P1-09 baseline was not preserved.");
}

export async function runGlobalTrajectoryFusion({ repoRoot = process.cwd(), evidenceRunPath, runName }) {
  const startedAt = new Date();
  const started = performance.now();
  validateRunName(runName);
  const generatedRoot = fs.realpathSync.native(path.join(repoRoot, "reports", "generated"));
  const bundleRoot = path.resolve(evidenceRunPath);
  const evidenceFile = authorizeContainedFile(generatedRoot, path.join(bundleRoot, "evidence-manifest.json"), 4 * 1024 * 1024);
  const runReportFile = authorizeContainedFile(generatedRoot, path.join(bundleRoot, "run-report.json"), 4 * 1024 * 1024);
  const evidence = parseJson(evidenceFile);
  const p110 = parseJson(runReportFile);
  validateP110(p110, evidence);
  for (const entry of evidence.entries) verifyFile(entry, generatedRoot, repoRoot);

  const tracking = await loadPredictionArtifact(generatedRoot, repoRoot, p110.stages.tracking.report, "local_tracks");
  const spatial = await loadPredictionArtifact(generatedRoot, repoRoot, p110.stages.spatial.report, "spatial_observations");
  const associationReportFile = authorizeContainedFile(generatedRoot, path.join(repoRoot, p110.stages.association.report), 8 * 1024 * 1024);
  const association = parseJson(associationReportFile);
  const decisions = await loadPredictionArtifact(generatedRoot, repoRoot, p110.stages.association.report, "association_decisions");
  const mappingFile = authorizeContainedFile(generatedRoot, association.artifacts.local_to_global_mapping, 4 * 1024 * 1024);
  const candidateFile = authorizeContainedFile(generatedRoot, association.artifacts.candidate_accounting, 16 * 1024 * 1024);
  const completeAccountingFile = authorizeContainedFile(generatedRoot, association.artifacts.complete_accounting, 2 * 1024 * 1024);
  verifyAuxiliary(mappingFile, association.output_integrity.mapping, 10_000);
  verifyAuxiliary(candidateFile, association.output_integrity.candidates, 100_000);
  const mappings = parseJsonl(mappingFile, 10_000).rows;
  const candidateRows = parseJsonl(candidateFile, 100_000).rows;
  const upstreamAccounting = parseJson(completeAccountingFile);

  const associationConfigFile = path.join(repoRoot, "configs", "association", "hybrid-spatiotemporal-1.0.0.json");
  if (fileHash(associationConfigFile) !== ASSOCIATION_CONFIG_HASH) throw new GlobalTrajectoryFusionError("FUSION_ASSOCIATION_CONFIG_CHANGED", "Frozen P1-08 configuration hash changed.");
  const configFile = path.join(repoRoot, "configs", "fusion", "global-trajectory-fusion-1.1.0.json");
  const config = parseJson(configFile);
  const configHash = fileHash(configFile);
  const scope = spatial.manifest.dataset_scope;

  const mappingByKey = new Map();
  const ownerByGlobal = new Map();
  for (const mapping of mappings) {
    const key = mappingKey(mapping.local_track_identity);
    if (mappingByKey.has(key)) throw new GlobalTrajectoryFusionError("FUSION_MAPPING_OWNERSHIP_CONFLICT", `Duplicate local-track mapping: ${key}`);
    if (mapping.association_status !== "MATCHED" && mapping.merge_status !== "SINGLETON") throw new GlobalTrajectoryFusionError("FUSION_MAPPING_AUTHORITY_INVALID", "Ambiguous/unmatched mappings must remain singleton.");
    mappingByKey.set(key, mapping);
    if (!ownerByGlobal.has(mapping.anonymous_global_track_id)) ownerByGlobal.set(mapping.anonymous_global_track_id, []);
    ownerByGlobal.get(mapping.anonymous_global_track_id).push(mapping);
  }
  for (const [globalId, owners] of ownerByGlobal) {
    if (owners.length > 1 && owners.some((entry) => entry.association_status !== "MATCHED" || entry.merge_status !== "MERGED")) throw new GlobalTrajectoryFusionError("FUSION_GLOBAL_OWNERSHIP_CONFLICT", `Global ID '${globalId}' has unauthorized multiple owners.`);
  }

  const spatialByTrackRef = new Map();
  const sourceRows = [];
  for (const record of spatial.parsed.rows) {
    const identity = record.payload.local_track_identity;
    const mapping = mappingByKey.get(mappingKey(identity));
    if (!mapping) throw new GlobalTrajectoryFusionError("FUSION_MAPPING_MISSING", `No mapping for spatial record '${record.record_id}'.`);
    spatialByTrackRef.set(record.payload.local_track_ref, record);
    sourceRows.push({
      id: record.record_id,
      globalId: mapping.anonymous_global_track_id,
      frameIndex: record.frame.source_frame_index,
      sessionId: record.dataset_scope.session_id,
      valid: record.payload.localization_status === "VALID_INTERSECTION",
      invalidReason: record.payload.localization_status,
      position: record.payload.position?.values,
      coordinateFrame: record.payload.position?.coordinate_frame ?? record.payload.constraint_ref.frame,
      unit: record.payload.position?.unit ?? record.payload.constraint_ref.unit,
      reliability: null,
      uncertainty: null,
      associationStatus: mapping.association_status,
      mergeStatus: mapping.merge_status,
      sourceRecord: record,
    });
  }

  const groups = new Map();
  for (const row of sourceRows) {
    const key = `${row.globalId}\u0000${row.frameIndex}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const producerRef = producer(configHash, config.algorithm_revision);
  const fusedDrafts = [];
  for (const rows of [...groups.values()].sort((a, b) => a[0].globalId.localeCompare(b[0].globalId) || a[0].frameIndex - b[0].frameIndex)) {
    const result = fuseCompatibleObservations(rows);
    const first = rows[0];
    const recordId = `fused-position:p2-03:${runName}:${String(fusedDrafts.length).padStart(6, "0")}`;
    const payload = {
      source_spatial_observation_refs: result.sourceRefs,
      fusion_status: result.status,
      configuration_ref: config.config_id,
      timeline_id: config.timeline.timeline_id,
      physical_synchronization_status: config.timeline.physical_synchronization_status,
      estimate_state: result.status === "VALID" ? (rows.length === 1 ? "OBSERVED_SINGLE_SOURCE" : "DERIVED_MULTI_SOURCE") : "INVALID_SOURCE",
      duplicate_suppression: {
        input_count: result.duplicateSuppression.input_count,
        unique_count: result.duplicateSuppression.unique_count,
        suppressed_count: result.duplicateSuppression.suppressed_count,
        policy: "SOURCE_RECORD_ID_EXACT_DUPLICATE_ONLY",
      },
      reliability: result.reliability,
      uncertainty: result.uncertainty,
      spatial_consistency: result.spatialConsistency,
    };
    if (result.method) payload.fusion_method = result.method;
    if (result.position) payload.position = { values: result.position, coordinate_frame: result.coordinateFrame, unit: result.unit };
    const record = {
      schema_version: "1.1.0", record_type: "FUSED_POSITION", record_id: recordId, data_mode: "PREDICTED", dataset_scope: scope,
      frame: first.sourceRecord.frame,
      producer: producerRef,
      provenance: { classification: "REAL", source_artifact_refs: result.sourceRefs, experiment_ref: `experiment:p2-03:${runName}` },
      payload,
    };
    fusedDrafts.push({ record, globalId: first.globalId, frameIndex: first.frameIndex, position: result.position, sourceOrder: first.id });
  }

  const fusedBySource = new Map();
  for (const draft of fusedDrafts) for (const ref of draft.record.payload.source_spatial_observation_refs) fusedBySource.set(ref, draft);
  let plainPoints = tracking.parsed.rows.map((track) => {
    const identity = { local_track_id: track.payload.local_track_id, track_scope: track.payload.track_scope };
    const mapping = mappingByKey.get(mappingKey(identity));
    if (!mapping) throw new GlobalTrajectoryFusionError("FUSION_TRACK_MAPPING_MISSING", `No mapping for track '${track.record_id}'.`);
    const spatialRecord = spatialByTrackRef.get(track.record_id);
    const fused = spatialRecord ? fusedBySource.get(spatialRecord.record_id) : null;
    const missing = track.payload.observation_status === "PREDICTED" || !fused?.position;
    return {
      globalId: mapping.anonymous_global_track_id,
      frameIndex: track.frame.source_frame_index,
      timestamp: canonicalTimestamp(track.frame),
      frame: track.frame,
      fusedId: fused?.position ? fused.record.record_id : null,
      position: fused?.position ?? null,
      coordinateFrame: fused?.record.payload.position?.coordinate_frame,
      unit: fused?.record.payload.position?.unit,
      lifecycleState: missing ? (track.payload.track_state === "TERMINATED" ? "TERMINATED" : "MISSING") : "ACTIVE",
      observationState: missing ? "MISSING" : (fused.record.payload.estimate_state === "DERIVED_MULTI_SOURCE" ? "DERIVED" : "OBSERVED"),
      missingReason: track.payload.observation_status === "PREDICTED" ? "MOTION_PREDICTED_WITHOUT_SPATIAL_EVIDENCE" : !fused?.position ? "INVALID_SPATIAL_OBSERVATION" : "NOT_APPLICABLE",
      sourceRefs: [...new Set([track.record_id, spatialRecord?.record_id].filter(Boolean))],
      sourceOrder: track.record_id,
      sourceTrackState: track.payload.track_state,
    };
  });
  plainPoints = assignContinuity(plainPoints, { maximumConsecutiveFrameGap: config.continuity.maximum_consecutive_frame_gap });
  plainPoints = smoothWithinContinuity(plainPoints, config.smoothing.window_size);

  const smoothingByFused = new Map(plainPoints.filter((point) => point.smoothing).map((point) => [point.fusedId, point.smoothing]));
  const fusedRecords = fusedDrafts.map(({ record }) => {
    const smoothing = smoothingByFused.get(record.record_id);
    if (smoothing) record.payload.smoothed_position = {
      values: smoothing.values,
      coordinate_frame: record.payload.position.coordinate_frame,
      unit: record.payload.position.unit,
      method: "CENTERED_MOVING_AVERAGE",
      window_size: config.smoothing.window_size,
      temporal_mode: "OFFLINE_CENTERED_WINDOW_USES_FUTURE_OBSERVATIONS",
      accuracy_effect: "NOT_EVALUATED",
      source_fused_position_refs: smoothing.sourceRefs,
    };
    const validation = validatePredictionRecord(record);
    if (!validation.ok) throw new GlobalTrajectoryFusionError("FUSION_RECORD_INVALID", "Generated FUSED_POSITION failed validation.", validation);
    return record;
  });

  const missingRunByGlobal = new Map();
  const trajectoryRecords = plainPoints.map((point, index) => {
    const currentGap = point.observationState === "MISSING" ? (missingRunByGlobal.get(point.globalId) ?? 0) + 1 : 0;
    missingRunByGlobal.set(point.globalId, currentGap);
    const payload = {
      anonymous_global_track_id: point.globalId,
      processing_run_id: runName,
      timestamp: point.timestamp,
      lifecycle_state: point.lifecycleState,
      source_observation_refs: point.sourceRefs,
      timeline_id: config.timeline.timeline_id,
      physical_synchronization_status: config.timeline.physical_synchronization_status,
      continuity_segment_id: point.continuitySegmentId,
      observation_state: point.observationState,
      missing_reason: point.missingReason,
      gap: { duration: currentGap, unit: "frame", interpolation_status: "DISABLED" },
      continuity_break_reason: point.continuityBreakReason,
    };
    if (point.fusedId) payload.fused_position_ref = point.fusedId;
    const record = {
      schema_version: "1.1.0", record_type: "GLOBAL_TRAJECTORY_POINT", record_id: `global-trajectory-point:p2-03:${runName}:${String(index).padStart(6, "0")}`,
      data_mode: "PREDICTED", dataset_scope: scope, frame: point.frame, producer: producerRef,
      provenance: { classification: "REAL", source_artifact_refs: point.sourceRefs, experiment_ref: `experiment:p2-03:${runName}` }, payload,
    };
    const validation = validatePredictionRecord(record);
    if (!validation.ok) throw new GlobalTrajectoryFusionError("FUSION_TRAJECTORY_RECORD_INVALID", "Generated trajectory point failed validation.", validation);
    return record;
  });

  const accounting = {
    input: {
      p1_10_evidence_entries: evidence.entries.length,
      local_track_records: tracking.parsed.rows.length,
      observed_local_track_records: tracking.parsed.rows.filter((row) => row.payload.observation_status === "OBSERVED").length,
      motion_predicted_local_track_records: tracking.parsed.rows.filter((row) => row.payload.observation_status === "PREDICTED").length,
      spatial_observations: spatial.parsed.rows.length,
      valid_spatial_observations: spatial.parsed.rows.filter((row) => row.payload.localization_status === "VALID_INTERSECTION").length,
      invalid_spatial_observations: spatial.parsed.rows.filter((row) => row.payload.localization_status !== "VALID_INTERSECTION").length,
      association_decisions: decisions.parsed.rows.length,
      candidate_pairs: candidateRows.length,
      accepted_links: association.summary.matched_candidates,
      ambiguous_candidates: association.summary.ambiguous_candidates,
      ambiguous_tracklets: association.summary.ambiguous_decisions,
      global_ids: mappings.length,
    },
    output: {
      fused_position_records: fusedRecords.length,
      valid_fused_positions: fusedRecords.filter((row) => row.payload.fusion_status === "VALID").length,
      invalid_fused_positions: fusedRecords.filter((row) => row.payload.fusion_status !== "VALID").length,
      singleton_passthrough_positions: fusedRecords.filter((row) => row.payload.fusion_method === "SINGLE_SOURCE_PASSTHROUGH").length,
      multi_source_fused_positions: fusedRecords.filter((row) => ["EQUAL_WEIGHT_ARITHMETIC_MEAN", "EXPLICIT_RELIABILITY_WEIGHTED_MEAN"].includes(row.payload.fusion_method)).length,
      duplicate_inputs_suppressed: fusedRecords.reduce((sum, row) => sum + row.payload.duplicate_suppression.suppressed_count, 0),
      trajectory_points: trajectoryRecords.length,
      active_points: trajectoryRecords.filter((row) => row.payload.lifecycle_state === "ACTIVE").length,
      missing_observation_points: trajectoryRecords.filter((row) => row.payload.observation_state === "MISSING").length,
      terminated_points: trajectoryRecords.filter((row) => row.payload.lifecycle_state === "TERMINATED").length,
      continuity_segments: new Set(trajectoryRecords.map((row) => row.payload.continuity_segment_id)).size,
      uncertainty_available: fusedRecords.filter((row) => row.payload.uncertainty.status === "AVAILABLE").length,
      uncertainty_unknown: fusedRecords.filter((row) => row.payload.uncertainty.status === "UNKNOWN").length,
      smoothed_positions: fusedRecords.filter((row) => row.payload.smoothed_position).length,
      interpolation_performed: 0,
    },
    invariants: {
      all_global_ids_singleton: mappings.every((row) => row.merge_status === "SINGLETON"),
      ground_truth_used: false,
      physical_synchronization_status: config.timeline.physical_synchronization_status,
      scientific_accuracy_status: "NOT_EVALUATED",
    },
  };
  if (accounting.input.local_track_records !== 197 || accounting.input.observed_local_track_records !== 189 || accounting.input.motion_predicted_local_track_records !== 8 || accounting.input.spatial_observations !== 189 || accounting.input.valid_spatial_observations !== 188 || accounting.input.invalid_spatial_observations !== 1 || accounting.input.candidate_pairs !== 10 || accounting.input.accepted_links !== 0 || accounting.input.ambiguous_candidates !== 2 || accounting.input.ambiguous_tracklets !== 3 || accounting.input.global_ids !== 7 || !accounting.invariants.all_global_ids_singleton) {
    throw new GlobalTrajectoryFusionError("FUSION_REAL_ACCEPTANCE_INVARIANT_INVALID", "Authorized real-data acceptance invariants changed.", accounting.input);
  }

  const inputIntegrity = {
    p1_10_manifest_sha256: fileHash(evidenceFile),
    tracking_sha256: tracking.manifest.integrity.sha256,
    spatial_sha256: spatial.manifest.integrity.sha256,
    association_decisions_sha256: decisions.manifest.integrity.sha256,
    mapping_sha256: association.output_integrity.mapping.sha256,
    candidates_sha256: association.output_integrity.candidates.sha256,
    association_config_sha256: ASSOCIATION_CONFIG_HASH,
  };
  const normalizedHash = semanticHash(runName, configHash, inputIntegrity, fusedRecords, trajectoryRecords, accounting);

  const fusionRoot = path.join(generatedRoot, "global-trajectory-fusion");
  fs.mkdirSync(fusionRoot, { recursive: true });
  const outputRoot = path.join(fusionRoot, runName);
  if (fs.existsSync(outputRoot)) throw new GlobalTrajectoryFusionError("FUSION_OUTPUT_EXISTS", "Output run already exists; a new run name is required.");
  const temporaryRoot = path.join(fusionRoot, `.tmp-${runName}-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
  fs.mkdirSync(temporaryRoot, { recursive: false });
  try {
    const fusedFile = path.join(temporaryRoot, "fused-positions.jsonl");
    const trajectoryFile = path.join(temporaryRoot, "global-trajectory-points.jsonl");
    const fusedContent = fusedRecords.map(serializePredictionRecord).join("");
    const trajectoryContent = trajectoryRecords.map(serializePredictionRecord).join("");
    atomicWrite(fusedFile, fusedContent);
    atomicWrite(trajectoryFile, trajectoryContent);
    const fusedManifest = artifactManifest({ repoRoot, filePath: path.join(outputRoot, "fused-positions.jsonl"), content: fusedContent, records: fusedRecords, type: "FUSED_POSITION", scope, producerRef, runName });
    const trajectoryManifest = artifactManifest({ repoRoot, filePath: path.join(outputRoot, "global-trajectory-points.jsonl"), content: trajectoryContent, records: trajectoryRecords, type: "GLOBAL_TRAJECTORY_POINT", scope, producerRef, runName });
    for (const [manifest, content] of [[fusedManifest, fusedContent], [trajectoryManifest, trajectoryContent]]) {
      const validation = validateArtifactManifest(manifest);
      if (!validation.ok) throw new GlobalTrajectoryFusionError("FUSION_MANIFEST_INVALID", "Output artifact manifest failed validation.", validation);
      await validatePredictionJsonlStream(Readable.from([content]), manifest);
    }
    atomicWrite(path.join(temporaryRoot, "fused-positions.manifest.json"), `${JSON.stringify(fusedManifest, null, 2)}\n`);
    atomicWrite(path.join(temporaryRoot, "global-trajectory-points.manifest.json"), `${JSON.stringify(trajectoryManifest, null, 2)}\n`);
    atomicWrite(path.join(temporaryRoot, "fusion-accounting.json"), `${JSON.stringify(accounting, null, 2)}\n`);
    const continuityAccounting = {
      interpolation_policy: "DISABLED",
      missing_points: trajectoryRecords.filter((row) => row.payload.observation_state === "MISSING").map((row) => ({ record_id: row.record_id, global_id: row.payload.anonymous_global_track_id, frame: row.frame.source_frame_index, reason: row.payload.missing_reason, source_track_state: plainPoints.find((point) => point.sourceRefs[0] === row.payload.source_observation_refs[0])?.sourceTrackState })),
      segments: [...new Set(trajectoryRecords.map((row) => row.payload.continuity_segment_id))].sort(),
    };
    atomicWrite(path.join(temporaryRoot, "missing-continuity-accounting.json"), `${JSON.stringify(continuityAccounting, null, 2)}\n`);
    atomicWrite(path.join(temporaryRoot, "resolved-configuration.json"), `${JSON.stringify(config, null, 2)}\n`);

    const experiment = {
      schema_version: "1.0.0", experiment_id: `experiment:p2-03:${runName}`, experiment_type: "PIPELINE",
      purpose: "Deterministic offline global observation and trajectory fusion over verified P1-10 artifacts without new association or Ground Truth input.",
      dataset_selection: { scope, split: "UNSPLIT", camera_ids: ["C0001055_v4", "C0001056_v2"], sensor_ids: ["sensor0"], frame_selection: { method: "RANGE", start_inclusive: 0, end_exclusive: 100, stride: 1 } },
      source_snapshot: sourceSnapshot(repoRoot),
      components: [{ component_role: "FUSION", applicability: "APPLICABLE", producer: producerRef, contract_ref: { artifact_id: `config:${config.config_id}`, schema_id: "https://smartstore.local/configs/global-trajectory-fusion-1.0.0", schema_version: "1.0.0", relative_path: portable(repoRoot, configFile), sha256: configHash } }],
      configuration: { requested: config, resolved: config, actual: config, fallback_events: [] }, random_seed: { status: "NOT_APPLICABLE" },
      environment: { os: process.platform, architecture: process.arch, runtime_versions: { node: process.version }, hardware: { cpu_model: os.cpus()[0]?.model ?? "unknown", logical_cpu_count: os.cpus().length }, dependency_lock_refs: ["package-lock.json"] },
      input_artifacts: [
        { artifact_id: spatial.manifest.artifact_id, schema_id: spatial.manifest.record_schema_id, schema_version: spatial.manifest.record_schema_version, relative_path: spatial.manifest.relative_path, sha256: spatial.manifest.integrity.sha256 },
        { artifact_id: decisions.manifest.artifact_id, schema_id: decisions.manifest.record_schema_id, schema_version: decisions.manifest.record_schema_version, relative_path: decisions.manifest.relative_path, sha256: decisions.manifest.integrity.sha256 },
        { artifact_id: association.output_integrity.mapping.artifact_id, schema_id: association.output_integrity.mapping.schema_id, schema_version: association.output_integrity.mapping.schema_version, relative_path: association.output_integrity.mapping.relative_path, sha256: association.output_integrity.mapping.sha256 },
      ],
      output_artifacts: [
        { artifact_id: fusedManifest.artifact_id, schema_id: fusedManifest.record_schema_id, schema_version: fusedManifest.record_schema_version, relative_path: fusedManifest.relative_path, sha256: fusedManifest.integrity.sha256 },
        { artifact_id: trajectoryManifest.artifact_id, schema_id: trajectoryManifest.record_schema_id, schema_version: trajectoryManifest.record_schema_version, relative_path: trajectoryManifest.relative_path, sha256: trajectoryManifest.integrity.sha256 },
      ],
      data_mode_policy: { input_modes: ["PREDICTED"], output_mode: "PREDICTED", ground_truth_used_as_prediction: false },
      execution: { status: "COMPLETED", scientific_acceptance: "NOT_EVALUATED", started_at: startedAt.toISOString(), finished_at: new Date().toISOString() },
    };
    const experimentValidation = validateExperimentContract(experiment);
    if (!experimentValidation.ok) throw new GlobalTrajectoryFusionError("FUSION_EXPERIMENT_INVALID", "Experiment Contract failed validation.", experimentValidation);
    atomicWrite(path.join(temporaryRoot, "experiment-contract.json"), `${JSON.stringify(experiment, null, 2)}\n`);

    const evaluation = {
      protocol: "p2-03-operational-1.1.0",
      synthetic_correctness_status: "EVALUATED_BY_TEST_SUITE",
      real_operational_status: "EVALUATED",
      real_multi_camera_fusion_status: "NOT_EVALUATED_ZERO_DENOMINATOR",
      scientific_accuracy_status: "NOT_EVALUATED",
      multi_camera_denominator: accounting.output.multi_source_fused_positions,
      diagnostics: accounting,
      limitations: ["Physical synchronization is UNVERIFIED.", "All seven real Global IDs are singleton.", "No Ground Truth was consumed by fusion or parameter selection.", "Operational ratios are not scientific accuracy."],
    };
    atomicWrite(path.join(temporaryRoot, "evaluation-results.json"), `${JSON.stringify(evaluation, null, 2)}\n`);
    const reproducibility = { semantic_protocol: SEMANTIC_PROTOCOL, normalized_semantic_sha256: normalizedHash, volatile_fields_excluded: ["fusion run name", "record IDs containing fusion run name", "Experiment Contract timestamps", "wall-clock runtime", "source repository revision"], source_provenance_preserved_in_experiment_contract: true, input_integrity: inputIntegrity };
    atomicWrite(path.join(temporaryRoot, "reproducibility-record.json"), `${JSON.stringify(reproducibility, null, 2)}\n`);
    const report = {
      report_version: "1.0.0", task: "P2-03", implementation_status: "PASS", operational_evaluation_status: "EVALUATED", multi_camera_fusion_evaluation_status: "NOT_EVALUATED_ZERO_DENOMINATOR", scientific_evaluation_status: "NOT_EVALUATED",
      run_name: runName, source_snapshot: experiment.source_snapshot, input_evidence: { p1_10_bundle: portable(repoRoot, bundleRoot), entries_verified: evidence.entries.length, integrity: "VERIFIED", accepted_p1_09_sha256: ACCEPTED_BASELINE, historical_p1_09_sha256: HISTORICAL_BASELINE, frozen_p1_08_configuration_sha256: ASSOCIATION_CONFIG_HASH },
      configuration: { id: config.config_id, sha256: configHash, interpolation: "DISABLED", smoothing: config.smoothing, uncertainty: config.uncertainty },
      accounting, reproducibility,
      artifacts: { fused_positions: portable(repoRoot, path.join(outputRoot, "fused-positions.jsonl")), global_trajectory_points: portable(repoRoot, path.join(outputRoot, "global-trajectory-points.jsonl")), fusion_accounting: portable(repoRoot, path.join(outputRoot, "fusion-accounting.json")), continuity_accounting: portable(repoRoot, path.join(outputRoot, "missing-continuity-accounting.json")), experiment_contract: portable(repoRoot, path.join(outputRoot, "experiment-contract.json")), evaluation_results: portable(repoRoot, path.join(outputRoot, "evaluation-results.json")), reproducibility_record: portable(repoRoot, path.join(outputRoot, "reproducibility-record.json")) },
      performance: { end_to_end_seconds_before_publication: (performance.now() - started) / 1000 },
      write_policy: "NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE",
      limitations: evaluation.limitations,
    };
    atomicWrite(path.join(temporaryRoot, "run-report.json"), `${JSON.stringify(report, null, 2)}\n`);
    const bundleFiles = fs.readdirSync(temporaryRoot).sort();
    const bundle = { schema_version: "1.0.0", artifact_id: `artifact:p2-03:${runName}:bundle`, artifact_status: "COMPLETE", write_policy: "NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE", entries: bundleFiles.map((name) => ({ relative_path: portable(repoRoot, path.join(outputRoot, name)), sha256: fileHash(path.join(temporaryRoot, name)), size_bytes: fs.statSync(path.join(temporaryRoot, name)).size })) };
    atomicWrite(path.join(temporaryRoot, "bundle-manifest.json"), `${JSON.stringify(bundle, null, 2)}\n`);
    fs.renameSync(temporaryRoot, outputRoot);
    return { ...report, artifacts: { ...report.artifacts, bundle_manifest: portable(repoRoot, path.join(outputRoot, "bundle-manifest.json")) } };
  } catch (error) {
    if (fs.existsSync(temporaryRoot)) fs.rmSync(temporaryRoot, { recursive: true, force: true });
    throw error;
  }
}
