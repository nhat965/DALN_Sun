import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import {
  serializePredictionRecord,
  validateArtifactManifest,
  validateExperimentContract,
  validatePredictionJsonlStream,
  validatePredictionRecord,
} from "../contracts/index.mjs";

export class MultiCameraAssociationError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "MultiCameraAssociationError";
    this.code = code;
    this.details = details;
  }
}

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const fileHash = (filePath) => sha256(fs.readFileSync(filePath));
const sameScope = (left, right) => ["dataset_id", "dataset_revision", "site_id", "scene_id", "session_id"]
  .every((key) => left?.[key] === right?.[key]);

function atomicWrite(filePath, content) {
  const temporary = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  fs.writeFileSync(temporary, content, { encoding: "utf8", flag: "wx" });
  fs.renameSync(temporary, filePath);
}

export function authorizeContainedFile(root, value, { maximumBytes, code = "ASSOCIATION_INPUT_UNAUTHORIZED" }) {
  const canonicalRoot = fs.realpathSync.native(root);
  const candidate = path.resolve(value);
  const relative = path.relative(canonicalRoot, candidate);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new MultiCameraAssociationError(code, "Path escapes its authorized root.");
  }
  const canonical = fs.realpathSync.native(candidate);
  const canonicalRelative = path.relative(canonicalRoot, canonical);
  if (canonicalRelative.startsWith("..") || path.isAbsolute(canonicalRelative)) {
    throw new MultiCameraAssociationError(code, "Canonical path escapes its authorized root.");
  }
  const stat = fs.statSync(canonical);
  if (!stat.isFile() || stat.size > maximumBytes) {
    throw new MultiCameraAssociationError(code, "Input is not a bounded regular file.");
  }
  return canonical;
}

export function validateRunName(runName) {
  if (typeof runName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(runName)) {
    throw new MultiCameraAssociationError(
      "ASSOCIATION_RUN_NAME_INVALID",
      "Run name must be 1-128 ASCII letters, digits, dots, underscores or hyphens and start with a letter or digit.",
    );
  }
  return runName;
}

function parseJsonl(filePath, maximumRecords) {
  const text = fs.readFileSync(filePath, "utf8");
  if (!text.endsWith("\n")) {
    throw new MultiCameraAssociationError("ASSOCIATION_JSONL_PARTIAL", "JSONL must end with a newline.");
  }
  const lines = text.slice(0, -1).split("\n");
  if (lines.length > maximumRecords) {
    throw new MultiCameraAssociationError("ASSOCIATION_RESOURCE_LIMIT", "JSONL record limit exceeded.");
  }
  try {
    return { text, rows: lines.map(JSON.parse) };
  } catch (error) {
    throw new MultiCameraAssociationError("ASSOCIATION_JSONL_INVALID", "Malformed JSONL.", error.message);
  }
}

function runPython(moduleName, request, { repoRoot, pythonPath, timeoutMs = 120_000 }) {
  const result = spawnSync(pythonPath, ["-m", moduleName], {
    cwd: repoRoot,
    input: JSON.stringify(request),
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
    timeout: timeoutMs,
    env: { ...process.env, PYTHONPATH: repoRoot, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
  });
  if (result.status !== 0) {
    let diagnostic;
    try { diagnostic = JSON.parse(result.stderr); } catch { diagnostic = { message: result.stderr || result.error?.message }; }
    throw new MultiCameraAssociationError(
      diagnostic.code ?? "ASSOCIATION_WORKER_FAILED",
      diagnostic.message ?? "Association worker failed.",
      diagnostic,
    );
  }
  try { return JSON.parse(result.stdout); } catch (error) {
    throw new MultiCameraAssociationError("ASSOCIATION_WORKER_OUTPUT_INVALID", "Worker returned invalid JSON.", error.message);
  }
}

function sourceSnapshot(repoRoot) {
  const safe = repoRoot.replaceAll("\\", "/");
  const revision = spawnSync("git", ["-c", `safe.directory=${safe}`, "rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
  const status = spawnSync("git", ["-c", `safe.directory=${safe}`, "status", "--porcelain=v1"], { cwd: repoRoot, encoding: "utf8" });
  const snapshot = { git_revision: revision.stdout.trim(), working_tree_status: status.stdout ? "DIRTY" : "CLEAN" };
  if (status.stdout) snapshot.dirty_diff_sha256 = sha256(status.stdout);
  return snapshot;
}

async function loadPredictionArtifact(generatedRoot, reportPath, artifactKey, maximumBytes, maximumRecords) {
  const reportFile = authorizeContainedFile(generatedRoot, reportPath, { maximumBytes: 4 * 1024 * 1024 });
  const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
  const manifestFile = authorizeContainedFile(generatedRoot, report.artifacts.prediction_manifest, { maximumBytes: 2 * 1024 * 1024 });
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const artifactFile = authorizeContainedFile(generatedRoot, report.artifacts[artifactKey], { maximumBytes });
  const parsed = parseJsonl(artifactFile, maximumRecords);
  const actualSize = Buffer.byteLength(parsed.text);
  if (fileHash(artifactFile) !== manifest.integrity.sha256 || actualSize !== manifest.integrity.size_bytes || parsed.rows.length !== manifest.integrity.record_count) {
    throw new MultiCameraAssociationError("ASSOCIATION_ARTIFACT_INTEGRITY_INVALID", `${artifactKey} integrity mismatch.`);
  }
  await validatePredictionJsonlStream(Readable.from([parsed.text]), manifest);
  return { report, manifest, file: artifactFile, parsed };
}

function auxiliaryArtifact(repoRoot, filePath, artifactId, schemaId, schemaVersion, recordCount) {
  return {
    artifact_id: artifactId,
    schema_id: schemaId,
    schema_version: schemaVersion,
    relative_path: path.relative(repoRoot, filePath).replaceAll("\\", "/"),
    sha256: fileHash(filePath),
    size_bytes: fs.statSync(filePath).size,
    record_count: recordCount,
  };
}

function associationProducer(configHash) {
  return {
    producer_id: "associator:hybrid-spatiotemporal-baseline",
    kind: "ASSOCIATOR",
    revision_status: "KNOWN",
    revision: "p1-08-baseline-1.0.0",
    artifact_status: "VERIFIED",
    artifact_sha256: configHash,
    license_status: "NOT_APPLICABLE",
  };
}

function decisionRecords(result, datasetScope, producer, runName, config) {
  const candidatesByTrack = new Map();
  for (const candidate of result.candidates) {
    for (const key of [candidate.source_track_key, candidate.target_track_key]) {
      if (!candidatesByTrack.has(key)) candidatesByTrack.set(key, []);
      candidatesByTrack.get(key).push(candidate);
    }
  }
  const trackletByKey = new Map(result.tracklets.map((tracklet) => [tracklet.track_key, tracklet]));
  return result.mappings.map((mapping, index) => {
    const tracklet = trackletByKey.get(mapping.local_track_key);
    const candidates = candidatesByTrack.get(mapping.local_track_key) ?? [];
    const selectedReasons = [...new Set(candidates.map((candidate) => candidate.decision_reason ?? candidate.rejection_reason))].sort();
    const record = {
      schema_version: "1.0.0",
      record_type: "ASSOCIATION_DECISION",
      record_id: `association-decision:p1-08:${runName}:${index}`,
      data_mode: "PREDICTED",
      dataset_scope: datasetScope,
      producer,
      provenance: {
        classification: "REAL",
        experiment_ref: `experiment:p1-08:${runName}`,
        source_artifact_refs: [...new Set([...tracklet.observation_refs, ...tracklet.evidence_refs])].sort(),
      },
      payload: {
        candidate_observation_refs: tracklet.observation_refs,
        decision: mapping.association_status,
        evidence_refs: tracklet.evidence_refs,
        anonymous_global_track_ref: mapping.anonymous_global_track_id,
        local_track_identity: mapping.local_track_identity,
        candidate_track_refs: [...new Set(candidates.flatMap((candidate) => [candidate.source_track_key, candidate.target_track_key]).filter((key) => key !== mapping.local_track_key))].sort(),
        decision_reasons: selectedReasons,
        configuration_ref: config.config_id,
        timeline_id: config.timeline.timeline_id,
        physical_synchronization_status: config.timeline.physical_synchronization_status,
        merge_status: mapping.merge_status,
      },
    };
    const validation = validatePredictionRecord(record);
    if (!validation.ok) throw new MultiCameraAssociationError("ASSOCIATION_RECORD_INVALID", "Generated decision failed contract.", validation);
    return record;
  });
}

export async function runMultiCameraAssociation({
  repoRoot = process.cwd(),
  trackingReportPath,
  spatialReportPath,
  appearanceReportPath,
  runName,
  pythonPath = process.env.SMARTSTORE_PYTHON || (process.platform === "win32" ? path.join(repoRoot, ".venv", "Scripts", "python.exe") : path.join(repoRoot, ".venv", "bin", "python")),
}) {
  const started = performance.now();
  validateRunName(runName);
  const generatedRoot = fs.realpathSync.native(path.join(repoRoot, "reports", "generated"));
  const associationRoot = path.join(generatedRoot, "multi-camera-association");
  fs.mkdirSync(associationRoot, { recursive: true });
  const outputRoot = path.join(associationRoot, runName);
  fs.mkdirSync(outputRoot, { recursive: false });
  const validationStarted = performance.now();
  const tracking = await loadPredictionArtifact(generatedRoot, trackingReportPath, "local_tracks", 32 * 1024 * 1024, 100_000);
  const spatial = await loadPredictionArtifact(generatedRoot, spatialReportPath, "spatial_observations", 32 * 1024 * 1024, 100_000);
  const appearance = await loadPredictionArtifact(generatedRoot, appearanceReportPath, "appearance_records", 32 * 1024 * 1024, 100_000);
  const scope = tracking.manifest.dataset_scope;
  if (!sameScope(scope, spatial.manifest.dataset_scope) || !sameScope(scope, appearance.manifest.dataset_scope)) {
    throw new MultiCameraAssociationError("ASSOCIATION_SCOPE_MISMATCH", "Input artifact dataset scopes differ.");
  }
  const embeddingRef = appearance.parsed.rows[0]?.payload?.embedding_artifact_ref;
  if (!embeddingRef || appearance.parsed.rows.some((record) => !isDeepStrictEqual(record.payload.embedding_artifact_ref, embeddingRef))) {
    throw new MultiCameraAssociationError("ASSOCIATION_EMBEDDING_REFERENCE_INVALID", "Appearance records do not share one embedding artifact.");
  }
  const embeddingFile = authorizeContainedFile(generatedRoot, path.join(repoRoot, embeddingRef.relative_path), { maximumBytes: 64 * 1024 * 1024 });
  const embeddings = parseJsonl(embeddingFile, 100_000);
  if (fileHash(embeddingFile) !== embeddingRef.sha256) {
    throw new MultiCameraAssociationError("ASSOCIATION_EMBEDDING_INTEGRITY_INVALID", "Embedding artifact hash mismatch.");
  }
  const configFile = path.join(repoRoot, "configs", "association", "hybrid-spatiotemporal-1.0.0.json");
  const config = JSON.parse(fs.readFileSync(configFile, "utf8"));
  const configHash = fileHash(configFile);
  const artifactValidationSeconds = (performance.now() - validationStarted) / 1000;
  const workerResult = runPython("packages.multi_camera_association.worker", {
    tracks: tracking.parsed.rows,
    spatial_records: spatial.parsed.rows,
    appearance_records: appearance.parsed.rows,
    embeddings: embeddings.rows,
    config,
    processing_run_id: runName,
  }, { repoRoot, pythonPath });
  const producer = associationProducer(configHash);
  const contractStarted = performance.now();
  const records = decisionRecords(workerResult, scope, producer, runName, config);
  const recordContent = records.map(serializePredictionRecord).join("");
  const recordsFile = path.join(outputRoot, "association-decisions.jsonl");
  atomicWrite(recordsFile, recordContent);
  const manifest = {
    schema_version: "1.0.0",
    artifact_id: `artifact:p1-08:${runName}:association-decisions`,
    record_schema_id: "https://smartstore.local/schemas/prediction-record-1.0.0.schema.json",
    record_schema_version: "1.0.0",
    record_type: "ASSOCIATION_DECISION",
    data_mode: "PREDICTED",
    dataset_scope: scope,
    media_type: "application/x-ndjson",
    relative_path: path.relative(repoRoot, recordsFile).replaceAll("\\", "/"),
    artifact_status: "COMPLETE",
    integrity: { status: "VERIFIED", sha256: sha256(recordContent), size_bytes: Buffer.byteLength(recordContent), record_count: records.length },
    producer,
    write_policy: { partial_write_handling: "TEMPORARY_FILE_THEN_ATOMIC_RENAME", ordering: "UNSPECIFIED" },
  };
  const manifestValidation = validateArtifactManifest(manifest);
  if (!manifestValidation.ok) throw new MultiCameraAssociationError("ASSOCIATION_MANIFEST_INVALID", "Decision manifest failed validation.", manifestValidation);
  await validatePredictionJsonlStream(Readable.from([recordContent]), manifest);
  const candidateFile = path.join(outputRoot, "candidate-accounting.jsonl");
  const mappingFile = path.join(outputRoot, "local-to-global-mapping.jsonl");
  const trackletFile = path.join(outputRoot, "tracklets.jsonl");
  const accountingFile = path.join(outputRoot, "complete-accounting.json");
  atomicWrite(candidateFile, workerResult.candidates.map((record) => `${JSON.stringify(record)}\n`).join(""));
  atomicWrite(mappingFile, workerResult.mappings.map((record) => `${JSON.stringify(record)}\n`).join(""));
  atomicWrite(trackletFile, workerResult.tracklets.map((record) => `${JSON.stringify(record)}\n`).join(""));
  atomicWrite(accountingFile, `${JSON.stringify(workerResult.accounting, null, 2)}\n`);
  const manifestFile = path.join(outputRoot, "prediction-artifact-manifest.json");
  atomicWrite(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  const contractSeconds = (performance.now() - contractStarted) / 1000;
  const visualizationStarted = performance.now();
  const visualizationRoot = path.join(outputRoot, "visualizations");
  runPython("packages.multi_camera_association.visualization", {
    tracklets: workerResult.tracklets,
    candidates: workerResult.candidates,
    output_root: visualizationRoot,
  }, { repoRoot, pythonPath });
  const visualizations = {
    candidate_evidence_matrix: path.join(visualizationRoot, "candidate-evidence-matrix.png"),
    world_space_association: path.join(visualizationRoot, "world-space-association.png"),
  };
  const visualizationSeconds = (performance.now() - visualizationStarted) / 1000;
  const candidateArtifact = auxiliaryArtifact(repoRoot, candidateFile, `artifact:p1-08:${runName}:candidate-accounting`, "https://smartstore.local/artifacts/association-candidate-accounting-jsonl-1.0.0", "1.0.0", workerResult.candidates.length);
  const mappingArtifact = auxiliaryArtifact(repoRoot, mappingFile, `artifact:p1-08:${runName}:local-global-mapping`, "https://smartstore.local/artifacts/local-global-mapping-jsonl-1.0.0", "1.0.0", workerResult.mappings.length);
  const trackletArtifact = auxiliaryArtifact(repoRoot, trackletFile, `artifact:p1-08:${runName}:tracklets`, "https://smartstore.local/artifacts/tracklet-jsonl-1.0.0", "1.0.0", workerResult.tracklets.length);
  const trackingExperiment = JSON.parse(fs.readFileSync(authorizeContainedFile(generatedRoot, tracking.report.artifacts.experiment_contract, { maximumBytes: 2 * 1024 * 1024 }), "utf8"));
  const experiment = {
    schema_version: "1.0.0",
    experiment_id: `experiment:p1-08:${runName}`,
    experiment_type: "ASSOCIATION",
    purpose: "Offline experimental hybrid association using computational frame alignment, geometry/motion hard gates, optional appearance cost, deterministic assignment and explicit ambiguity; no verified identity claim.",
    dataset_selection: trackingExperiment.dataset_selection,
    source_snapshot: sourceSnapshot(repoRoot),
    components: [...trackingExperiment.components, { component_role: "ASSOCIATOR", applicability: "APPLICABLE", producer, contract_ref: { artifact_id: `config:${config.config_id}`, schema_id: "https://smartstore.local/configs/association-1.0.0", schema_version: "1.0.0", relative_path: "configs/association/hybrid-spatiotemporal-1.0.0.json", sha256: configHash } }],
    configuration: { requested: config, resolved: config, actual: config, fallback_events: [] },
    random_seed: { status: "NOT_APPLICABLE" },
    environment: { os: os.platform(), architecture: os.arch(), runtime_versions: { node: process.version, python: "3.12" }, hardware: { cpu_model: os.cpus()[0]?.model ?? "unknown", logical_cpu_count: os.cpus().length }, dependency_lock_refs: ["package-lock.json", "requirements/cv.lock.txt"] },
    input_artifacts: [
      { artifact_id: tracking.manifest.artifact_id, schema_id: tracking.manifest.record_schema_id, schema_version: tracking.manifest.record_schema_version, relative_path: tracking.manifest.relative_path, sha256: tracking.manifest.integrity.sha256 },
      { artifact_id: spatial.manifest.artifact_id, schema_id: spatial.manifest.record_schema_id, schema_version: spatial.manifest.record_schema_version, relative_path: spatial.manifest.relative_path, sha256: spatial.manifest.integrity.sha256 },
      { artifact_id: appearance.manifest.artifact_id, schema_id: appearance.manifest.record_schema_id, schema_version: appearance.manifest.record_schema_version, relative_path: appearance.manifest.relative_path, sha256: appearance.manifest.integrity.sha256 },
      { artifact_id: embeddingRef.artifact_id, schema_id: embeddingRef.schema_id, schema_version: embeddingRef.schema_version, relative_path: embeddingRef.relative_path, sha256: embeddingRef.sha256 },
    ],
    output_artifacts: [
      { artifact_id: manifest.artifact_id, schema_id: "https://smartstore.local/schemas/prediction-artifact-manifest-1.0.0.schema.json", schema_version: "1.0.0", relative_path: manifest.relative_path, sha256: manifest.integrity.sha256 },
      candidateArtifact,
      mappingArtifact,
      trackletArtifact,
    ].map(({ size_bytes, record_count, ...artifact }) => artifact),
    data_mode_policy: { input_modes: ["PREDICTED"], output_mode: "PREDICTED", ground_truth_used_as_prediction: false },
    execution: { status: "COMPLETED", scientific_acceptance: "NOT_EVALUATED", started_at: new Date(Date.now() - (performance.now() - started)).toISOString(), finished_at: new Date().toISOString() },
  };
  const experimentValidation = validateExperimentContract(experiment);
  if (!experimentValidation.ok) throw new MultiCameraAssociationError("ASSOCIATION_EXPERIMENT_INVALID", "Experiment contract failed validation.", experimentValidation);
  const experimentFile = path.join(outputRoot, "experiment-contract.json");
  atomicWrite(experimentFile, `${JSON.stringify(experiment, null, 2)}\n`);
  const performanceReport = {
    artifact_validation_seconds: artifactValidationSeconds,
    ...workerResult.performance,
    contract_validation_and_artifact_writing_seconds: contractSeconds,
    visualization_seconds: visualizationSeconds,
    end_to_end_seconds: (performance.now() - started) / 1000,
  };
  const report = {
    report_version: "1.0.0",
    task: "P1-08",
    implementation_status: "PASS",
    actual_cross_camera_matching_status: workerResult.accounting.matched_candidates ? "EXPERIMENTAL_MATCHES_NOT_SCIENTIFICALLY_VALIDATED" : "NO_ACCEPTED_MATCHES_AMBIGUITY_RETAINED",
    dataset_scope: scope,
    timeline_audit: config.timeline,
    resolved_configuration: config,
    summary: workerResult.accounting,
    candidates: workerResult.candidates.map(({ source_observation_refs, target_observation_refs, aligned_frames, ...candidate }) => candidate),
    performance: performanceReport,
    hardware: { os: os.platform(), architecture: os.arch(), cpu_model: os.cpus()[0]?.model ?? "unknown", device: "CPU" },
    input_integrity: {
      local_tracks: { path: tracking.file, sha256: tracking.manifest.integrity.sha256, size_bytes: tracking.manifest.integrity.size_bytes, record_count: tracking.manifest.integrity.record_count },
      spatial_observations: { path: spatial.file, sha256: spatial.manifest.integrity.sha256, size_bytes: spatial.manifest.integrity.size_bytes, record_count: spatial.manifest.integrity.record_count },
      appearance_records: { path: appearance.file, sha256: appearance.manifest.integrity.sha256, size_bytes: appearance.manifest.integrity.size_bytes, record_count: appearance.manifest.integrity.record_count },
      embeddings: { path: embeddingFile, sha256: embeddingRef.sha256, size_bytes: fs.statSync(embeddingFile).size, record_count: embeddings.rows.length },
    },
    output_integrity: { decisions: manifest.integrity, candidates: candidateArtifact, mapping: mappingArtifact, tracklets: trackletArtifact },
    artifacts: { association_decisions: recordsFile, prediction_manifest: manifestFile, candidate_accounting: candidateFile, local_to_global_mapping: mappingFile, tracklets: trackletFile, complete_accounting: accountingFile, experiment_contract: experimentFile, ...visualizations },
    global_identity_semantics: "Anonymous predicted technical identifiers scoped to this dataset session and processing run; not unique customers or verified identities.",
    spatial_fusion_status: "NOT_APPLICABLE_P2_03",
    scientific_acceptance: "NOT_EVALUATED",
    limitations: [
      "Physical camera synchronization remains UNVERIFIED; source-frame alignment is an offline computational assumption.",
      "Thresholds and weights are PROVISIONAL_UNCALIBRATED and were not tuned with publisher Ground Truth.",
      "No compatible local-to-global identity labels exist; Global ID accuracy is NOT_EVALUATED.",
      "P2-03 spatial fusion, smoothing and global trajectory generation are not implemented in P1-08.",
    ],
  };
  const reportFile = path.join(outputRoot, "run-report.json");
  atomicWrite(reportFile, `${JSON.stringify(report, null, 2)}\n`);
  return { ...report, report_path: reportFile };
}
