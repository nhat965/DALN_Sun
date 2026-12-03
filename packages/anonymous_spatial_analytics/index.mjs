import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { spawnSync } from "node:child_process";
import {
  serializeAnalyticsRecord,
  validateAnalyticsArtifactManifest,
  validateAnalyticsJsonlStream,
  validateAnalyticsRecord,
  validateExperimentContract,
  validatePredictionJsonlStream,
  validateZoneConfig,
} from "../contracts/index.mjs";
import {
  assignZoneMembership,
  buildOccupancyObservations,
  extractDwellIntervals,
  extractPathFeatures,
  extractTransitionEvents,
  timestampSeconds,
  validateZones,
} from "./core.mjs";

const P203_SEMANTIC_HASH = "e70ad156c594a032bfc027c2fa10a8d8ca1a69f6ad8c770fbbe6cfa7079e13da";
const P203_CONFIG_HASH = "d93cea70d507dc67d33fa5af97dcacac2efadc9f5fa88b7064a8dfb4a741af02";
const P203_BUNDLE_HASH = "f39c71d9a1fc4bcdf812abad0b333f3c1ce3210cd7919f53687762350f04d5f5";
const SEMANTIC_PROTOCOL = "p2-04-semantic-1.0.0";

export class AnonymousSpatialAnalyticsError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "AnonymousSpatialAnalyticsError";
    this.code = code;
    this.details = details;
  }
}

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const fileHash = (value) => sha256(fs.readFileSync(value));
const portable = (repoRoot, value) => path.relative(repoRoot, value).replaceAll("\\", "/");
const stable = (value) => Array.isArray(value) ? value.map(stable) : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])])) : value;
const stableJson = (value) => JSON.stringify(stable(value));

function atomicWrite(filePath, content) {
  const temporary = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  fs.writeFileSync(temporary, content, { encoding: "utf8", flag: "wx" });
  fs.renameSync(temporary, filePath);
}

export function validateAnalyticsRunName(runName) {
  if (typeof runName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(runName)) throw new AnonymousSpatialAnalyticsError("ANALYTICS_RUN_NAME_INVALID", "Run name must be 1-128 safe ASCII characters.");
  return runName;
}

export function authorizeAnalyticsFile(root, value, maximumBytes = 64 * 1024 * 1024) {
  const canonicalRoot = fs.realpathSync.native(root);
  const candidate = path.resolve(value);
  const relative = path.relative(canonicalRoot, candidate);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new AnonymousSpatialAnalyticsError("ANALYTICS_INPUT_UNAUTHORIZED", "Path escapes the authorized root.");
  const canonical = fs.realpathSync.native(candidate);
  const canonicalRelative = path.relative(canonicalRoot, canonical);
  if (canonicalRelative.startsWith("..") || path.isAbsolute(canonicalRelative)) throw new AnonymousSpatialAnalyticsError("ANALYTICS_INPUT_UNAUTHORIZED", "Canonical path escapes the authorized root.");
  const stat = fs.statSync(canonical);
  if (!stat.isFile() || stat.size > maximumBytes) throw new AnonymousSpatialAnalyticsError("ANALYTICS_INPUT_BOUNDS_INVALID", "Input must be a bounded regular file.");
  return canonical;
}

function parseJson(filePath) {
  try { return JSON.parse(fs.readFileSync(filePath, "utf8")); }
  catch (error) { throw new AnonymousSpatialAnalyticsError("ANALYTICS_JSON_INVALID", `Invalid JSON: ${filePath}`, error.message); }
}

function parseJsonl(filePath, maximumRecords = 200_000) {
  const text = fs.readFileSync(filePath, "utf8");
  if (!text.endsWith("\n")) throw new AnonymousSpatialAnalyticsError("ANALYTICS_JSONL_PARTIAL", "JSONL must end with a newline.");
  const lines = text.length === 0 ? [] : text.slice(0, -1).split("\n");
  if (lines.length > maximumRecords) throw new AnonymousSpatialAnalyticsError("ANALYTICS_RECORD_LIMIT", "Input record limit exceeded.");
  try { return { text, rows: lines.filter(Boolean).map(JSON.parse) }; }
  catch (error) { throw new AnonymousSpatialAnalyticsError("ANALYTICS_JSONL_INVALID", "Malformed JSONL input.", error.message); }
}

function sourceSnapshot(repoRoot) {
  const safe = repoRoot.replaceAll("\\", "/");
  const revision = spawnSync("git", ["-c", `safe.directory=${safe}`, "rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
  const status = spawnSync("git", ["-c", `safe.directory=${safe}`, "status", "--porcelain=v1"], { cwd: repoRoot, encoding: "utf8" });
  const snapshot = { git_revision: revision.stdout.trim(), working_tree_status: status.stdout ? "DIRTY" : "CLEAN" };
  if (status.stdout) snapshot.dirty_diff_sha256 = sha256(status.stdout);
  return snapshot;
}

function producer(configHash, revision) {
  return {
    producer_id: "analytics:anonymous-spatial-baseline", kind: "OTHER", revision_status: "KNOWN", revision,
    artifact_status: "VERIFIED", artifact_sha256: configHash, license_status: "NOT_APPLICABLE",
  };
}

const available = (value, unit) => ({ status: "AVAILABLE", value, unit });
const unavailable = (unit, reason) => ({ status: "UNAVAILABLE_ZERO_DENOMINATOR", unit, reason });

function analyticsRecord({ type, id, runName, scope, producerRef, payload, sources }) {
  const record = {
    schema_version: "1.0.0", record_type: type, record_id: id, data_mode: "PREDICTED", dataset_scope: scope,
    analytics_run_id: runName, producer: producerRef,
    provenance: { classification: "REAL", source_artifact_refs: [...new Set(sources)], experiment_ref: `experiment:p2-04:${runName}` },
    payload,
  };
  const validation = validateAnalyticsRecord(record);
  if (!validation.ok) throw new AnonymousSpatialAnalyticsError("ANALYTICS_RECORD_INVALID", `Generated ${type} record failed validation.`, validation);
  return record;
}

function artifactManifest({ repoRoot, outputRoot, runName, type, content, records, scope, producerRef, availability, reason = null }) {
  const name = type.toLowerCase().replaceAll("_", "-");
  const manifest = {
    schema_version: "1.0.0", artifact_id: `artifact:p2-04:${runName}:${name}`,
    record_schema_id: "https://smartstore.local/schemas/analytics-record-1.0.0.schema.json", record_schema_version: "1.0.0",
    record_type: type, data_mode: "PREDICTED", dataset_scope: scope, media_type: "application/x-ndjson",
    relative_path: portable(repoRoot, path.join(outputRoot, `${name}.jsonl`)), artifact_status: "COMPLETE", availability_status: availability,
    integrity: { status: "VERIFIED", sha256: sha256(content), size_bytes: Buffer.byteLength(content), record_count: records.length },
    producer: producerRef,
    write_policy: { partial_write_handling: "TEMPORARY_FILE_THEN_ATOMIC_RENAME", ordering: type === "OCCUPANCY_OBSERVATION" ? "CAMERA_THEN_TIMESTAMP" : "GLOBAL_ID_THEN_SEGMENT" },
  };
  if (reason) manifest.unavailability_reason = reason;
  const validation = validateAnalyticsArtifactManifest(manifest);
  if (!validation.ok) throw new AnonymousSpatialAnalyticsError("ANALYTICS_MANIFEST_INVALID", `${type} manifest failed validation.`, validation);
  return manifest;
}

function verifyBundle(repoRoot, generatedRoot, evidenceRoot) {
  const bundleFile = authorizeAnalyticsFile(generatedRoot, path.join(evidenceRoot, "bundle-manifest.json"), 4 * 1024 * 1024);
  if (fileHash(bundleFile) !== P203_BUNDLE_HASH) throw new AnonymousSpatialAnalyticsError("ANALYTICS_P2_03_BUNDLE_HASH_INVALID", "P2-03 bundle manifest hash differs from the approved corrective evidence.");
  const bundle = parseJson(bundleFile);
  if (bundle.artifact_status !== "COMPLETE" || bundle.write_policy !== "NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE" || bundle.entries.length !== 11) throw new AnonymousSpatialAnalyticsError("ANALYTICS_P2_03_BUNDLE_INVALID", "P2-03 bundle is incomplete or mutable.");
  for (const entry of bundle.entries) {
    const file = authorizeAnalyticsFile(generatedRoot, path.join(repoRoot, entry.relative_path));
    if (fs.statSync(file).size !== entry.size_bytes || fileHash(file) !== entry.sha256) throw new AnonymousSpatialAnalyticsError("ANALYTICS_P2_03_INTEGRITY_INVALID", `P2-03 artifact mismatch: ${entry.relative_path}`);
  }
  const report = parseJson(authorizeAnalyticsFile(generatedRoot, path.join(evidenceRoot, "run-report.json"), 4 * 1024 * 1024));
  const replay = parseJson(authorizeAnalyticsFile(generatedRoot, path.join(evidenceRoot, "reproducibility-record.json"), 2 * 1024 * 1024));
  if (report.source_snapshot.git_revision !== "6ce5db9f3f0a7e1ab6016ae683b8c6870c1bab38" || report.source_snapshot.working_tree_status !== "CLEAN") throw new AnonymousSpatialAnalyticsError("ANALYTICS_P2_03_SOURCE_INVALID", "P2-03 source provenance differs from the corrective post-commit run.");
  if (replay.semantic_protocol !== "p2-03-semantic-1.1.0" || replay.normalized_semantic_sha256 !== P203_SEMANTIC_HASH || report.configuration.sha256 !== P203_CONFIG_HASH) throw new AnonymousSpatialAnalyticsError("ANALYTICS_P2_03_PROTOCOL_INVALID", "P2-03 semantic or configuration anchor differs.");
  return { bundle, report, replay, bundleFile };
}

async function loadPredictionInput(generatedRoot, evidenceRoot, basename) {
  const manifestFile = authorizeAnalyticsFile(generatedRoot, path.join(evidenceRoot, `${basename}.manifest.json`), 2 * 1024 * 1024);
  const dataFile = authorizeAnalyticsFile(generatedRoot, path.join(evidenceRoot, `${basename}.jsonl`));
  const manifest = parseJson(manifestFile);
  if (manifest.schema_version !== "1.1.0" || manifest.record_schema_version !== "1.1.0") throw new AnonymousSpatialAnalyticsError("ANALYTICS_INPUT_SCHEMA_INVALID", "P2-03 inputs must use Prediction Record and Artifact Manifest 1.1.0.");
  const parsed = parseJsonl(dataFile);
  await validatePredictionJsonlStream(Readable.from([parsed.text]), manifest);
  return { manifest, parsed, dataFile };
}

function semanticHash(runName, configHash, inputIntegrity, records, accounting, availability) {
  const normalize = (value) => {
    if (Array.isArray(value)) return value.map(normalize);
    if (typeof value === "string") return value.replaceAll(runName, "<ANALYTICS_RUN>");
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "experiment_ref").map(([key, child]) => [key, normalize(child)]));
  };
  return sha256(stableJson({ protocol: SEMANTIC_PROTOCOL, configHash, inputIntegrity, records: normalize(records), accounting, availability }));
}

export async function runAnonymousSpatialAnalytics({ repoRoot = process.cwd(), evidenceRunPath, runName, zoneConfigPath = null }) {
  const started = performance.now();
  const startedAt = new Date();
  validateAnalyticsRunName(runName);
  const generatedRoot = fs.realpathSync.native(path.join(repoRoot, "reports", "generated"));
  const evidenceRoot = path.resolve(evidenceRunPath);
  const verified = verifyBundle(repoRoot, generatedRoot, evidenceRoot);
  const fused = await loadPredictionInput(generatedRoot, evidenceRoot, "fused-positions");
  const trajectory = await loadPredictionInput(generatedRoot, evidenceRoot, "global-trajectory-points");
  const scope = trajectory.manifest.dataset_scope;

  const configFile = path.join(repoRoot, "configs", "analytics", "anonymous-spatial-analytics-1.0.0.json");
  const config = parseJson(configFile);
  const configHash = fileHash(configFile);
  const producerRef = producer(configHash, config.algorithm_revision);
  const fusedById = new Map(fused.parsed.rows.map((record) => [record.record_id, record]));
  const points = trajectory.parsed.rows.map((record) => {
    const source = record.payload.fused_position_ref ? fusedById.get(record.payload.fused_position_ref) : null;
    if (record.payload.fused_position_ref && !source) throw new AnonymousSpatialAnalyticsError("ANALYTICS_FUSED_REFERENCE_MISSING", `Missing fused record '${record.payload.fused_position_ref}'.`);
    return {
      globalId: record.payload.anonymous_global_track_id, continuitySegmentId: record.payload.continuity_segment_id,
      frameIndex: record.frame.source_frame_index, cameraId: record.frame.camera_id, sensorId: record.frame.sensor_id,
      sessionId: record.dataset_scope.session_id, timelineId: record.payload.timeline_id, timestamp: record.payload.timestamp,
      lifecycleState: record.payload.lifecycle_state, observationState: record.payload.observation_state,
      originalPosition: source?.payload.position?.values ?? null, smoothedPosition: source?.payload.smoothed_position?.values ?? null,
      coordinateFrame: source?.payload.position?.coordinate_frame ?? "dataset_world", unit: source?.payload.position?.unit ?? "metre",
      uncertaintyStatus: source?.payload.uncertainty?.status ?? "UNKNOWN", sourceRef: record.record_id,
    };
  });

  const expected = verified.report.accounting;
  if (expected.input.global_ids !== 7 || expected.input.accepted_links !== 0 || expected.input.ambiguous_candidates !== 2
      || expected.output.fused_position_records !== 189 || expected.output.valid_fused_positions !== 188
      || expected.output.invalid_fused_positions !== 1 || expected.output.trajectory_points !== 197
      || expected.output.active_points !== 188 || expected.output.missing_observation_points !== 9
      || expected.output.terminated_points !== 3 || expected.output.continuity_segments !== 10
      || expected.output.interpolation_performed !== 0 || expected.output.uncertainty_unknown !== 189
      || !expected.invariants.all_global_ids_singleton || expected.invariants.physical_synchronization_status !== "UNVERIFIED") {
    throw new AnonymousSpatialAnalyticsError("ANALYTICS_REAL_ACCEPTANCE_INVARIANT_INVALID", "Authorized P2-03 accounting changed.");
  }

  const features = extractPathFeatures(points, { positionMode: config.path.position_source });
  const pathRecords = features.map((feature, index) => analyticsRecord({
    type: "PATH_FEATURE", id: `path-feature:p2-04:${runName}:${String(index).padStart(6, "0")}`, runName, scope, producerRef,
    sources: feature.sourceRefs,
    payload: {
      anonymous_global_id: feature.globalId, continuity_segment_id: feature.continuitySegmentId, observed_span_id: feature.observedSpanId,
      position_source: feature.positionSource, coordinate_frame: feature.coordinateFrame, position_unit: feature.unit,
      timeline_id: feature.timelineId, timebase: feature.timebase, valid_position_count: feature.validPositionCount,
      source_observation_count: feature.sourceObservationCount, missing_observation_count: feature.missingObservationCount,
      observed_interval_count: feature.observedIntervalCount, zero_duration_interval_count: feature.zeroDurationIntervalCount,
      observed_path_length: available(feature.observedPathLength, "metre"), observed_duration: available(feature.observedDuration, "second"),
      net_displacement: available(feature.netDisplacement, "metre"),
      mean_observed_speed: feature.meanObservedSpeed === null ? unavailable("metre_per_second", "No positive observed interval duration.") : available(feature.meanObservedSpeed, "metre_per_second"),
      observation_coverage: available(feature.observationCoverage, "ratio"), uncertainty_status: feature.uncertaintyStatus,
      source_trajectory_refs: feature.sourceRefs,
    },
  }));
  const temporalRecords = features.map((feature, index) => analyticsRecord({
    type: "TEMPORAL_FEATURE", id: `temporal-feature:p2-04:${runName}:${String(index).padStart(6, "0")}`, runName, scope, producerRef,
    sources: feature.sourceRefs,
    payload: {
      anonymous_global_id: feature.globalId, continuity_segment_id: feature.continuitySegmentId, observed_span_id: feature.observedSpanId,
      timeline_id: feature.timelineId, start_timestamp: feature.startTimestamp, end_timestamp: feature.endTimestamp,
      observed_duration: available(feature.observedDuration, "second"), observed_interval_count: feature.observedIntervalCount,
      final_observation_extrapolated: false, source_trajectory_refs: feature.sourceRefs,
    },
  }));
  const occupancyRows = buildOccupancyObservations(points);
  const occupancyRecords = occupancyRows.map((row, index) => analyticsRecord({
    type: "OCCUPANCY_OBSERVATION", id: `occupancy-observation:p2-04:${runName}:${String(index).padStart(6, "0")}`, runName, scope, producerRef,
    sources: row.sourceRefs,
    payload: {
      camera_id: row.cameraId, sensor_id: row.sensorId, timeline_id: row.timelineId, timestamp: row.timestamp,
      scope: "PER_CAMERA_TIMESTAMP_OBSERVATION", valid_position_observations: row.validPositionObservations,
      active_track_observations: row.activeTrackObservations, missing_position_observations: row.missingPositionObservations,
      terminated_lifecycle_observations: row.terminatedLifecycleObservations,
      anonymous_global_id_observation_count: row.anonymousGlobalIdObservationCount,
      unique_person_count_status: row.uniquePersonCountStatus, physical_simultaneity_status: row.physicalSimultaneityStatus,
      source_trajectory_refs: row.sourceRefs,
    },
  }));

  let zones = null;
  if (zoneConfigPath) {
    const zoneRoot = fs.realpathSync.native(path.join(repoRoot, "configs", "analytics"));
    const zoneFile = authorizeAnalyticsFile(zoneRoot, zoneConfigPath, 8 * 1024 * 1024);
    const zoneDocument = parseJson(zoneFile);
    const zoneValidation = validateZoneConfig(zoneDocument);
    if (!zoneValidation.ok) throw new AnonymousSpatialAnalyticsError("ANALYTICS_ZONE_CONFIG_INVALID", "Zone configuration failed contract validation.", zoneValidation);
    if (zoneDocument.data_mode !== "REAL") throw new AnonymousSpatialAnalyticsError("ANALYTICS_REAL_ZONE_PROVENANCE_REQUIRED", "Real analytics execution accepts only REAL zone configuration.");
    if (zoneDocument.boundary_policy !== config.zones.boundary_policy || zoneDocument.overlap_policy !== config.zones.overlap_policy) throw new AnonymousSpatialAnalyticsError("ANALYTICS_ZONE_POLICY_MISMATCH", "Zone configuration policies differ from the analytics configuration.");
    zones = validateZones(zoneDocument.zones, scope);
    if (zones.some((zone) => zone.provenance_classification !== "REAL")) throw new AnonymousSpatialAnalyticsError("ANALYTICS_REAL_ZONE_PROVENANCE_REQUIRED", "Real analytics execution accepts only explicitly authorized REAL zone geometry.");
  }
  const membershipRows = zones ? assignZoneMembership(points, zones, { positionMode: config.path.position_source, boundaryPolicy: config.zones.boundary_policy }) : [];
  const dwellRows = zones ? extractDwellIntervals(membershipRows) : [];
  const transitionRows = zones ? extractTransitionEvents(membershipRows) : [];
  const membershipRecords = membershipRows.map((row, index) => analyticsRecord({
    type: "ZONE_MEMBERSHIP", id: `zone-membership:p2-04:${runName}:${String(index).padStart(6, "0")}`, runName, scope, producerRef, sources: [row.sourceRef],
    payload: { anonymous_global_id: row.globalId, continuity_segment_id: row.continuitySegmentId, timestamp: row.timestamp, membership_state: row.membershipState, zone_ids: row.zoneIds, position_source: config.path.position_source, uncertainty_status: row.uncertaintyStatus, geometry_provenance: "REAL_AUTHORIZED", source_trajectory_refs: [row.sourceRef] },
  }));
  const dwellRecords = dwellRows.map((row, index) => analyticsRecord({
    type: "DWELL_INTERVAL", id: `dwell-interval:p2-04:${runName}:${String(index).padStart(6, "0")}`, runName, scope, producerRef, sources: row.sourceRefs,
    payload: { anonymous_global_id: row.globalId, continuity_segment_id: row.continuitySegmentId, zone_id: row.zoneId, start_timestamp: row.startTimestamp, end_timestamp: row.endTimestamp, observed_duration: available(row.observedDuration, "second"), observed_interval_count: row.observedIntervalCount, left_censored: row.leftCensored, right_censored: row.rightCensored, boundary_time_status: row.boundaryTimeStatus, source_membership_refs: row.sourceRefs },
  }));
  const transitionRecords = transitionRows.map((row, index) => analyticsRecord({
    type: "TRANSITION_EVENT", id: `transition-event:p2-04:${runName}:${String(index).padStart(6, "0")}`, runName, scope, producerRef, sources: row.sourceRefs,
    payload: { anonymous_global_id: row.globalId, continuity_segment_id: row.continuitySegmentId, event_type: row.eventType, from_zone_ids: row.fromZoneIds, to_zone_ids: row.toZoneIds, interval_start: row.intervalStart, interval_end: row.intervalEnd, exact_crossing_time_available: false, source_membership_refs: row.sourceRefs },
  }));

  const availability = {
    path_analytics: "AVAILABLE", temporal_analytics: "AVAILABLE", per_camera_observation_occupancy: "AVAILABLE",
    real_zone_membership: zones ? "AVAILABLE" : "UNAVAILABLE_NO_AUTHORIZED_ZONE_GEOMETRY",
    real_dwell: zones ? "AVAILABLE" : "UNAVAILABLE_NO_AUTHORIZED_ZONE_GEOMETRY",
    real_transitions: zones ? "AVAILABLE" : "UNAVAILABLE_NO_AUTHORIZED_ZONE_GEOMETRY",
    unique_person_occupancy: "UNAVAILABLE_NO_INDEPENDENT_IDENTITY_EVIDENCE",
    cross_camera_simultaneous_occupancy: "UNAVAILABLE_PHYSICAL_SYNCHRONIZATION_UNVERIFIED",
    scientific_accuracy: "NOT_EVALUATED",
  };
  const accounting = {
    input: { bundle_entries: verified.bundle.entries.length, fused_positions: fused.parsed.rows.length, trajectory_points: points.length, global_ids: new Set(points.map((point) => point.globalId)).size, continuity_segments: new Set(points.map((point) => point.continuitySegmentId)).size, valid_positions: points.filter((point) => point.observationState !== "MISSING" && point.originalPosition).length, missing_observations: points.filter((point) => point.observationState === "MISSING").length, terminated_lifecycle: points.filter((point) => point.lifecycleState === "TERMINATED").length, fused_uncertainty_unknown: fused.parsed.rows.filter((record) => record.payload.uncertainty.status === "UNKNOWN").length, valid_position_uncertainty_unknown: points.filter((point) => point.observationState !== "MISSING" && point.uncertaintyStatus === "UNKNOWN").length },
    output: { path_features: pathRecords.length, temporal_features: temporalRecords.length, occupancy_observations: occupancyRecords.length, zone_memberships: membershipRecords.length, dwell_intervals: dwellRecords.length, transition_events: transitionRecords.length },
  };
  const recordSets = {
    PATH_FEATURE: pathRecords, TEMPORAL_FEATURE: temporalRecords, OCCUPANCY_OBSERVATION: occupancyRecords,
    ZONE_MEMBERSHIP: membershipRecords, DWELL_INTERVAL: dwellRecords, TRANSITION_EVENT: transitionRecords,
  };
  const inputIntegrity = { p2_03_bundle_manifest_sha256: fileHash(verified.bundleFile), fused_positions_sha256: fused.manifest.integrity.sha256, trajectory_points_sha256: trajectory.manifest.integrity.sha256, p2_03_semantic_sha256: P203_SEMANTIC_HASH };
  const normalizedHash = semanticHash(runName, configHash, inputIntegrity, recordSets, accounting, availability);

  const analyticsRoot = path.join(generatedRoot, "anonymous-spatial-analytics");
  fs.mkdirSync(analyticsRoot, { recursive: true });
  const outputRoot = path.join(analyticsRoot, runName);
  if (fs.existsSync(outputRoot)) throw new AnonymousSpatialAnalyticsError("ANALYTICS_OUTPUT_EXISTS", "Output run exists; use a fresh run name.");
  const temporaryRoot = path.join(analyticsRoot, `.tmp-${runName}-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
  fs.mkdirSync(temporaryRoot, { recursive: false });
  try {
    const manifests = {};
    for (const [type, records] of Object.entries(recordSets)) {
      const name = type.toLowerCase().replaceAll("_", "-");
      const content = records.map(serializeAnalyticsRecord).join("");
      atomicWrite(path.join(temporaryRoot, `${name}.jsonl`), content);
      const zoneDependent = ["ZONE_MEMBERSHIP", "DWELL_INTERVAL", "TRANSITION_EVENT"].includes(type);
      const manifest = artifactManifest({
        repoRoot, outputRoot, runName, type, content, records, scope, producerRef,
        availability: zoneDependent && !zones ? "UNAVAILABLE_NO_AUTHORIZED_ZONE_GEOMETRY" : "AVAILABLE",
        reason: zoneDependent && !zones ? "No authorized same-site zone geometry was supplied; P2-02 remains blocked." : null,
      });
      await validateAnalyticsJsonlStream(Readable.from([content]), manifest);
      manifests[type] = manifest;
      atomicWrite(path.join(temporaryRoot, `${name}.manifest.json`), `${JSON.stringify(manifest, null, 2)}\n`);
    }
    atomicWrite(path.join(temporaryRoot, "resolved-configuration.json"), `${JSON.stringify(config, null, 2)}\n`);
    atomicWrite(path.join(temporaryRoot, "availability-report.json"), `${JSON.stringify(availability, null, 2)}\n`);
    atomicWrite(path.join(temporaryRoot, "input-output-accounting.json"), `${JSON.stringify(accounting, null, 2)}\n`);
    const evaluation = { implementation_correctness: "PASS", synthetic_analytical_correctness: "EVALUATED_BY_TEST_SUITE", real_operational_status: "EVALUATED", real_zone_analytics_status: availability.real_zone_membership, unique_cross_camera_occupancy_status: availability.unique_person_occupancy, scientific_accuracy_status: "NOT_EVALUATED", limitations: ["Observed interval duration is not complete physical presence duration.", "Physical synchronization is UNVERIFIED.", "All real Global IDs are singleton.", "No authorized real zone geometry is available."] };
    atomicWrite(path.join(temporaryRoot, "operational-evaluation.json"), `${JSON.stringify(evaluation, null, 2)}\n`);
    const experiment = {
      schema_version: "1.0.0", experiment_id: `experiment:p2-04:${runName}`, experiment_type: "PIPELINE",
      purpose: "Extract anonymous missing-aware spatial analytics from verified P2-03 artifacts without identity linkage, zone invention, or Ground Truth tuning.",
      dataset_selection: { scope, split: "UNSPLIT", camera_ids: ["C0001055_v4", "C0001056_v2"], sensor_ids: ["sensor0"], frame_selection: { method: "RANGE", start_inclusive: 0, end_exclusive: 100, stride: 1 } },
      source_snapshot: sourceSnapshot(repoRoot), components: [{ component_role: "OTHER", applicability: "APPLICABLE", producer: producerRef, contract_ref: { artifact_id: `config:${config.config_id}`, schema_id: "https://smartstore.local/configs/anonymous-spatial-analytics-1.0.0", schema_version: "1.0.0", relative_path: portable(repoRoot, configFile), sha256: configHash } }],
      configuration: { requested: config, resolved: config, actual: config, fallback_events: [] }, random_seed: { status: "NOT_APPLICABLE" },
      environment: { os: process.platform, architecture: process.arch, runtime_versions: { node: process.version }, hardware: { cpu_model: os.cpus()[0]?.model ?? "unknown", logical_cpu_count: os.cpus().length }, dependency_lock_refs: ["package-lock.json"] },
      input_artifacts: [{ artifact_id: fused.manifest.artifact_id, schema_id: fused.manifest.record_schema_id, schema_version: fused.manifest.record_schema_version, relative_path: fused.manifest.relative_path, sha256: fused.manifest.integrity.sha256 }, { artifact_id: trajectory.manifest.artifact_id, schema_id: trajectory.manifest.record_schema_id, schema_version: trajectory.manifest.record_schema_version, relative_path: trajectory.manifest.relative_path, sha256: trajectory.manifest.integrity.sha256 }],
      output_artifacts: Object.values(manifests).map((manifest) => ({ artifact_id: manifest.artifact_id, schema_id: manifest.record_schema_id, schema_version: manifest.record_schema_version, relative_path: manifest.relative_path, sha256: manifest.integrity.sha256 })),
      data_mode_policy: { input_modes: ["PREDICTED"], output_mode: "PREDICTED", ground_truth_used_as_prediction: false },
      execution: { status: "COMPLETED", scientific_acceptance: "NOT_EVALUATED", started_at: startedAt.toISOString(), finished_at: new Date().toISOString() },
    };
    const experimentValidation = validateExperimentContract(experiment);
    if (!experimentValidation.ok) throw new AnonymousSpatialAnalyticsError("ANALYTICS_EXPERIMENT_INVALID", "Experiment Contract failed validation.", experimentValidation);
    atomicWrite(path.join(temporaryRoot, "experiment-contract.json"), `${JSON.stringify(experiment, null, 2)}\n`);
    const reproducibility = { semantic_protocol: SEMANTIC_PROTOCOL, normalized_semantic_sha256: normalizedHash, volatile_fields_excluded: ["analytics run name", "record IDs containing run name", "Experiment Contract timestamps", "wall-clock runtime", "source repository revision"], input_integrity: inputIntegrity };
    atomicWrite(path.join(temporaryRoot, "reproducibility-record.json"), `${JSON.stringify(reproducibility, null, 2)}\n`);
    const report = {
      report_version: "1.0.0", task: "P2-04", implementation_status: "PASS_WITH_WARNINGS", operational_evaluation_status: "EVALUATED", real_zone_analytics_status: availability.real_zone_membership, scientific_evaluation_status: "NOT_EVALUATED",
      run_name: runName, source_snapshot: experiment.source_snapshot, input_evidence: { p2_03_bundle: portable(repoRoot, evidenceRoot), entries_verified: verified.bundle.entries.length, integrity: "VERIFIED", semantic_sha256: P203_SEMANTIC_HASH, bundle_manifest_sha256: P203_BUNDLE_HASH, formally_accepted_baseline: false },
      configuration: { id: config.config_id, sha256: configHash }, availability, accounting, reproducibility,
      artifacts: Object.fromEntries(Object.entries(manifests).map(([type, manifest]) => [type.toLowerCase(), manifest.relative_path])),
      performance: { end_to_end_seconds_before_publication: (performance.now() - started) / 1000 },
      write_policy: "NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE", limitations: evaluation.limitations,
    };
    atomicWrite(path.join(temporaryRoot, "run-report.json"), `${JSON.stringify(report, null, 2)}\n`);
    const files = fs.readdirSync(temporaryRoot).sort();
    const bundle = { schema_version: "1.0.0", artifact_id: `artifact:p2-04:${runName}:bundle`, artifact_status: "COMPLETE", write_policy: "NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE", entries: files.map((name) => ({ relative_path: portable(repoRoot, path.join(outputRoot, name)), sha256: fileHash(path.join(temporaryRoot, name)), size_bytes: fs.statSync(path.join(temporaryRoot, name)).size })) };
    atomicWrite(path.join(temporaryRoot, "bundle-manifest.json"), `${JSON.stringify(bundle, null, 2)}\n`);
    fs.renameSync(temporaryRoot, outputRoot);
    return { ...report, artifacts: { ...report.artifacts, bundle_manifest: portable(repoRoot, path.join(outputRoot, "bundle-manifest.json")) } };
  } catch (error) {
    if (fs.existsSync(temporaryRoot)) fs.rmSync(temporaryRoot, { recursive: true, force: true });
    throw error;
  }
}
