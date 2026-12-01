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
  validatePredictionRecord
} from "../contracts/index.mjs";
import { sha256FileStreaming } from "../dataset_validation/physical.mjs";
import {
  prepareAuthorizedDatasetRoot,
  resolveSecureAssetPath
} from "../dataset_validation/secure_path.mjs";
import { validateIteratorRequest } from "../multi_camera_iterator/index.mjs";
import { buildDecodingContract } from "../video_decoding/index.mjs";

const MODEL_CONFIG_RELATIVE = "configs/models/yolox-tiny-0.1.1rc0.json";
const GENERATED_RELATIVE = "reports/generated/person-detection";

export class PersonDetectionError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "PersonDetectionError";
    this.code = code;
    this.details = details;
  }
}

export function validateApprovedModelConfig(model) {
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (/(?:^|[_-])(api[_-]?key|token|password|secret|private[_-]?key|credential)(?:$|[_-])/i.test(key)) {
        throw new PersonDetectionError(
          "MODEL_CONFIG_SENSITIVE_FIELD", `Sensitive model configuration field '${key}' is forbidden.`
        );
      }
      visit(child);
    }
  };
  visit(model);
  const expected = {
    model_id: "yolox-tiny-0.1.1rc0",
    source_repository: "https://github.com/Megvii-BaseDetection/YOLOX",
    adapter_source_revision: "6ddff4824372906469a7fae2dc3206c7aa4bbaee",
    release_tag: "0.1.1rc0",
    release_revision: "e1052df71842031413f6030723c3607b839c80ce",
    artifact_uri: "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx",
    artifact_relative_path: "yolox/0.1.1rc0/yolox_tiny.onnx",
    format: "ONNX",
    loader_policy: "LOCAL_ONLY_NO_AUTO_DOWNLOAD_NO_PICKLE",
    artifact_size_bytes: 20219662,
    artifact_sha256: "427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7",
    checksum_provenance: "LOCALLY_COMPUTED_FROM_OFFICIAL_RELEASE_ASSET",
    publisher_checksum_available: false,
    approval_scope: "LOCAL_NON_COMMERCIAL_RESEARCH_NO_REDISTRIBUTION"
  };
  for (const [field, value] of Object.entries(expected)) {
    if (model[field] !== value) {
      throw new PersonDetectionError(
        "MODEL_CONFIG_UNAPPROVED", `Model field '${field}' differs from the approved baseline.`
      );
    }
  }
  if (model.code_license !== "Apache-2.0"
      || model.input?.width !== 416 || model.input?.height !== 416
      || model.input?.channel_order !== "BGR"
      || model.input?.dtype !== "float32"
      || model.input?.normalization !== "NONE_0_TO_255"
      || model.input?.letterbox_anchor !== "TOP_LEFT"
      || model.input?.padding_value !== 114
      || JSON.stringify(model.output?.shape) !== "[1,3549,85]"
      || model.output?.person_class_index !== 0
      || model.baseline_configuration?.confidence_threshold !== 0.3
      || model.baseline_configuration?.nms_threshold !== 0.45
      || model.baseline_configuration?.device !== "CPU"
      || model.baseline_configuration?.precision !== "FP32"
      || model.baseline_configuration?.batch_size !== 1
      || model.baseline_configuration?.maximum_detections_per_image !== 300) {
    throw new PersonDetectionError(
      "MODEL_CONFIG_UNAPPROVED", "Model tensor or execution configuration is not approved."
    );
  }
  return model;
}

export function authorizeModelArtifact({
  repoRoot = process.cwd(),
  modelRoot = path.join(repoRoot, "models"),
  configPath = path.join(repoRoot, MODEL_CONFIG_RELATIVE),
  hashFile = sha256FileStreaming
} = {}) {
  const model = JSON.parse(fs.readFileSync(configPath, "utf8"));
  validateApprovedModelConfig(model);
  if (path.extname(model.artifact_relative_path).toLowerCase() !== ".onnx") {
    throw new PersonDetectionError("MODEL_FORMAT_UNAPPROVED", "Only the approved ONNX artifact is allowed.");
  }
  const root = prepareAuthorizedDatasetRoot({
    workspaceRoot: repoRoot, authorizedRoot: modelRoot, manifestDatasetRoot: "models"
  });
  const resolved = resolveSecureAssetPath({
    canonicalRoot: root.canonicalRoot, relativePath: model.artifact_relative_path
  });
  if (!resolved.exists || !resolved.canonicalPath) {
    throw new PersonDetectionError("MODEL_ARTIFACT_MISSING", "Approved local model artifact is missing.");
  }
  const stat = fs.statSync(resolved.canonicalPath);
  if (!stat.isFile() || stat.size !== model.artifact_size_bytes) {
    throw new PersonDetectionError(
      "MODEL_ARTIFACT_SIZE_MISMATCH", "Model size differs from the approved release asset."
    );
  }
  const actualHash = hashFile(resolved.canonicalPath).toLowerCase();
  if (actualHash !== model.artifact_sha256) {
    throw new PersonDetectionError(
      "MODEL_ARTIFACT_HASH_MISMATCH", "Model SHA-256 differs from the approved local digest."
    );
  }
  return { model, canonicalModelPath: resolved.canonicalPath, actualHash };
}

function gitResult(repoRoot, args) {
  return spawnSync("git", ["-c", `safe.directory=${repoRoot.replaceAll("\\", "/")}`, ...args], {
    cwd: repoRoot, encoding: "utf8", windowsHide: true
  });
}

function sourceSnapshot(repoRoot) {
  const revision = gitResult(repoRoot, ["rev-parse", "HEAD"]);
  if (revision.status !== 0 || !/^[0-9a-f]{40}$/.test(revision.stdout.trim())) {
    throw new PersonDetectionError("GIT_REVISION_UNAVAILABLE", "A Git source revision is required.");
  }
  const status = gitResult(repoRoot, ["status", "--porcelain=v1", "--untracked-files=all"]);
  if (status.status !== 0) {
    return { git_revision: revision.stdout.trim(), working_tree_status: "UNKNOWN" };
  }
  if (!status.stdout) return { git_revision: revision.stdout.trim(), working_tree_status: "CLEAN" };
  const diff = gitResult(repoRoot, ["diff", "--binary", "HEAD"]);
  const untracked = gitResult(repoRoot, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (diff.status !== 0 || untracked.status !== 0) {
    return { git_revision: revision.stdout.trim(), working_tree_status: "UNKNOWN" };
  }
  const evidenceHash = crypto.createHash("sha256");
  evidenceHash.update(status.stdout);
  evidenceHash.update("\0TRACKED_DIFF\0");
  evidenceHash.update(diff.stdout ?? "");
  for (const relativePath of untracked.stdout.split("\0").filter(Boolean).sort()) {
    const absolutePath = path.resolve(repoRoot, relativePath);
    const relative = path.relative(repoRoot, absolutePath);
    if (relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new PersonDetectionError("GIT_UNTRACKED_PATH_INVALID", "Untracked source path escapes repository.");
    }
    const fileStat = fs.lstatSync(absolutePath);
    if (fileStat.isSymbolicLink()) {
      throw new PersonDetectionError(
        "GIT_UNTRACKED_LINK_UNSUPPORTED", "Untracked symbolic links cannot enter source evidence."
      );
    }
    if (!fileStat.isFile()) continue;
    evidenceHash.update(`\0UNTRACKED\0${relativePath}\0`);
    evidenceHash.update(`${fileStat.size}:${sha256FileStreaming(absolutePath)}`);
  }
  return {
    git_revision: revision.stdout.trim(),
    working_tree_status: "DIRTY",
    dirty_diff_sha256: evidenceHash.digest("hex")
  };
}

export function prepareDetectionArtifactRoot(repoRoot, runName) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(runName)) {
    throw new PersonDetectionError("ARTIFACT_RUN_NAME_INVALID", "Artifact run name is invalid.");
  }
  const base = path.resolve(repoRoot, GENERATED_RELATIVE);
  fs.mkdirSync(base, { recursive: true });
  const canonicalBase = fs.realpathSync.native(base);
  const target = path.join(canonicalBase, runName);
  if (fs.existsSync(target)) {
    const targetStat = fs.lstatSync(target);
    if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) {
      throw new PersonDetectionError(
        "ARTIFACT_ROOT_INVALID", "Artifact run target must be a real directory."
      );
    }
    const canonicalTarget = fs.realpathSync.native(target);
    if (path.dirname(canonicalTarget).toLowerCase() !== canonicalBase.toLowerCase()) {
      throw new PersonDetectionError("ARTIFACT_ROOT_ESCAPE", "Artifact directory escapes generated root.");
    }
    if (fs.readdirSync(canonicalTarget).length !== 0) {
      throw new PersonDetectionError(
        "ARTIFACT_ROOT_NOT_EMPTY", "Artifact run target must be new or empty."
      );
    }
  } else {
    fs.mkdirSync(target);
  }
  const canonicalTarget = fs.realpathSync.native(target);
  if (path.dirname(canonicalTarget).toLowerCase() !== canonicalBase.toLowerCase()) {
    throw new PersonDetectionError("ARTIFACT_ROOT_ESCAPE", "Artifact directory escapes generated root.");
  }
  return canonicalTarget;
}

export function validateDetectionObservationBudget(selection, cameraIds, sensorIds) {
  if (!Array.isArray(cameraIds) || cameraIds.length === 0
      || !Array.isArray(sensorIds) || sensorIds.length === 0) {
    throw new PersonDetectionError(
      "DETECTION_SELECTION_REQUIRED", "Explicit camera and sensor selections are required."
    );
  }
  const groups = Math.ceil((selection.end_exclusive - selection.start) / selection.stride);
  const observations = groups * cameraIds.length * sensorIds.length;
  if (observations > 1000) {
    throw new PersonDetectionError(
      "DETECTION_OBSERVATION_LIMIT",
      `Request contains ${observations} observations; the P1-04 limit is 1000.`
    );
  }
  return observations;
}

function atomicWrite(filePath, content) {
  const temporary = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  fs.writeFileSync(temporary, content, { encoding: "utf8", flag: "wx" });
  fs.renameSync(temporary, filePath);
}

function producer(model) {
  return {
    producer_id: "model:yolox-tiny-0.1.1rc0-opencv-dnn",
    kind: "MODEL",
    revision_status: "KNOWN",
    revision: model.adapter_source_revision,
    artifact_status: "VERIFIED",
    artifact_sha256: model.artifact_sha256,
    license_status: "VERIFIED",
    license_id: model.code_license
  };
}

export function runDetectionWorker(request, {
  pythonPath, repoRoot = process.cwd(), timeoutMs = 15 * 60_000, spawn = spawnSync
} = {}) {
  const result = spawn(pythonPath, ["-m", "packages.person_detection.worker"], {
    cwd: repoRoot,
    input: JSON.stringify(request),
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" }
  });
  if (result.error || result.status !== 0) {
    const timedOut = result.error?.code === "ETIMEDOUT";
    throw new PersonDetectionError(
      timedOut ? "DETECTION_WORKER_TIMEOUT" : "DETECTION_WORKER_FAILED",
      timedOut ? "Person detection worker timed out." : "Person detection worker failed.",
      {
        exit_code: result.status,
        error: result.error?.message ?? null,
        stderr: String(result.stderr ?? "").slice(-8000)
      }
    );
  }
  try { return JSON.parse(result.stdout); }
  catch (error) {
    throw new PersonDetectionError(
      "DETECTION_WORKER_OUTPUT_INVALID", "Person detection worker returned invalid JSON.", error.message
    );
  }
}

export async function detectPersons({
  manifestPath,
  authorizedRoot,
  repoRoot = process.cwd(),
  modelRoot = path.join(repoRoot, "models"),
  cameraIds,
  sensorIds = ["sensor0"],
  start = 0,
  endExclusive,
  stride = 1,
  detectorConfidenceThreshold = 0.3,
  captureVisualizationFrames = 0,
  runName,
  workerTimeoutMs = 15 * 60_000,
  now = () => new Date()
}) {
  const orchestrationStarted = performance.now();
  const startedAt = now().toISOString();
  const selection = validateIteratorRequest({ start, endExclusive, stride, cameraIds, sensorIds });
  validateDetectionObservationBudget(selection, cameraIds, sensorIds);
  const authorization = authorizeModelArtifact({ repoRoot, modelRoot });
  if (![0.1, 0.3].includes(detectorConfidenceThreshold)) {
    throw new PersonDetectionError(
      "DETECTION_THRESHOLD_UNAPPROVED",
      "Only the accepted 0.30 baseline or explicit 0.10 ByteTrack input threshold is allowed."
    );
  }
  const detectorConfiguration = {
    ...authorization.model.baseline_configuration,
    confidence_threshold: detectorConfidenceThreshold
  };
  if (!Number.isInteger(captureVisualizationFrames)
      || captureVisualizationFrames < 0 || captureVisualizationFrames > 60) {
    throw new PersonDetectionError(
      "VISUALIZATION_FRAME_LIMIT_INVALID", "Visualization capture must be an integer from 0 to 60."
    );
  }
  const artifactRoot = prepareDetectionArtifactRoot(repoRoot, runName);
  const built = buildDecodingContract({
    manifestPath, authorizedRoot, repoRoot, artifactRoot, timeoutSecondsPerAsset: 120
  });
  const knownCameras = new Set(built.contract.cameras.map((item) => item.camera_id));
  if (!cameraIds?.length || cameraIds.some((item) => !knownCameras.has(item))) {
    throw new PersonDetectionError("CAMERA_ID_INVALID", "An unknown camera identity was requested.");
  }
  if (sensorIds.some((item) => !["sensor0", "sensor1"].includes(item))) {
    throw new PersonDetectionError("SENSOR_ID_INVALID", "An unknown sensor identity was requested.");
  }
  const experimentId = `experiment:p1-04:${runName}`;
  const workerStarted = performance.now();
  const worker = runDetectionWorker({
    decoding_contract: built.contract,
    selection,
    camera_ids: cameraIds,
    sensor_ids: sensorIds,
    artifact_root: artifactRoot,
    canonical_model_path: authorization.canonicalModelPath,
    model: authorization.model,
    detector_configuration: detectorConfiguration,
    capture_visualization_frames: captureVisualizationFrames,
    experiment_id: experimentId
  }, {
    pythonPath: built.python.path, repoRoot, timeoutMs: workerTimeoutMs
  });
  const workerSeconds = (performance.now() - workerStarted) / 1000;
  if (worker.summary.failed_observations !== 0) {
    throw new PersonDetectionError(
      "OBSERVATION_PROCESSING_INCOMPLETE", "One or more requested observations failed.",
      worker.summary.failures
    );
  }
  for (const record of worker.records) {
    const validation = validatePredictionRecord(record);
    if (!validation.ok) {
      throw new PersonDetectionError("PREDICTION_RECORD_INVALID", "Worker emitted an invalid record.", validation);
    }
  }
  worker.records.sort((left, right) =>
    left.frame.source_frame_index - right.frame.source_frame_index
    || left.record_id.localeCompare(right.record_id)
  );
  const jsonl = worker.records.map(serializePredictionRecord).join("");
  const predictionPath = path.join(artifactRoot, "predictions.jsonl");
  const predictionWriteStarted = performance.now();
  atomicWrite(predictionPath, jsonl);
  const predictionWriteSeconds = (performance.now() - predictionWriteStarted) / 1000;
  const relativePredictionPath = path.relative(repoRoot, predictionPath).replaceAll("\\", "/");
  const bytes = Buffer.byteLength(jsonl, "utf8");
  const digest = crypto.createHash("sha256").update(jsonl).digest("hex");
  worker.frame_accounting.sort((left, right) =>
    left.source_frame_index - right.source_frame_index
    || left.camera_id.localeCompare(right.camera_id)
    || left.sensor_id.localeCompare(right.sensor_id)
  );
  const frameAccountingJsonl = worker.frame_accounting
    .map((item) => `${JSON.stringify(item)}\n`).join("");
  const frameAccountingPath = path.join(artifactRoot, "frame-accounting.jsonl");
  atomicWrite(frameAccountingPath, frameAccountingJsonl);
  const frameAccountingDigest = crypto.createHash("sha256")
    .update(frameAccountingJsonl).digest("hex");
  const scope = built.contract.dataset;
  const datasetScope = Object.fromEntries(
    ["dataset_id", "dataset_revision", "site_id", "scene_id", "session_id"]
      .map((key) => [key, scope[key]])
  );
  const artifactId = `artifact:p1-04:${runName}:detections`;
  const artifactManifest = {
    schema_version: "1.0.0",
    artifact_id: artifactId,
    record_schema_id: "https://smartstore.local/schemas/prediction-record-1.0.0.schema.json",
    record_schema_version: "1.0.0",
    record_type: "DETECTION",
    data_mode: "PREDICTED",
    dataset_scope: datasetScope,
    media_type: "application/x-ndjson",
    relative_path: relativePredictionPath,
    artifact_status: "COMPLETE",
    integrity: {
      status: "VERIFIED", sha256: digest, size_bytes: bytes, record_count: worker.records.length
    },
    producer: producer(authorization.model),
    write_policy: {
      partial_write_handling: "TEMPORARY_FILE_THEN_ATOMIC_RENAME",
      ordering: "SOURCE_FRAME_THEN_RECORD_ID"
    }
  };
  const artifactValidation = validateArtifactManifest(artifactManifest);
  if (!artifactValidation.ok) {
    throw new PersonDetectionError("ARTIFACT_MANIFEST_INVALID", "Artifact manifest is invalid.", artifactValidation);
  }
  await validatePredictionJsonlStream(Readable.from([jsonl]), artifactManifest);
  const finishedAt = now().toISOString();
  const experiment = {
    schema_version: "1.0.0",
    experiment_id: experimentId,
    experiment_type: "DETECTION",
    purpose: "P1-04 bounded YOLOX-Tiny person-detector correctness baseline on real Site03 sensor regions; no benchmark metric is claimed.",
    dataset_selection: {
      scope: datasetScope,
      split: "UNSPLIT",
      camera_ids: cameraIds,
      sensor_ids: sensorIds,
      frame_selection: {
        method: "RANGE", start_inclusive: start, end_exclusive: endExclusive, stride
      }
    },
    source_snapshot: sourceSnapshot(repoRoot),
    components: [{ component_role: "DETECTOR", applicability: "APPLICABLE", producer: producer(authorization.model) }],
    configuration: {
      requested: { model_id: authorization.model.model_id, device: "CPU", precision: "FP32", batch_size: 1 },
      resolved: detectorConfiguration,
      actual: { ...detectorConfiguration, device: worker.environment.device, precision: worker.environment.precision, batch_size: worker.environment.batch_size },
      fallback_events: []
    },
    random_seed: { status: "NOT_APPLICABLE" },
    environment: {
      os: os.platform(),
      architecture: os.arch(),
      runtime_versions: { node: process.version, python: worker.environment.python, opencv: worker.environment.opencv },
      hardware: { cpu_model: os.cpus()[0]?.model ?? "unknown", logical_cpu_count: os.cpus().length },
      dependency_lock_refs: ["package-lock.json", "requirements/cv.lock.txt"]
    },
    input_artifacts: [{
      artifact_id: "model:yolox-tiny-0.1.1rc0",
      schema_id: "https://smartstore.local/configs/model-artifact-approval-1.0.0",
      schema_version: "1.0.0",
      relative_path: authorization.model.artifact_relative_path,
      sha256: authorization.actualHash
    }, {
      artifact_id: `artifact:p1-04:${runName}:frame-accounting`,
      schema_id: "https://smartstore.local/schemas/detection-frame-accounting-1.0.0",
      schema_version: "1.0.0",
      relative_path: path.relative(repoRoot, frameAccountingPath).replaceAll("\\", "/"),
      sha256: frameAccountingDigest
    }],
    output_artifacts: [{
      artifact_id: artifactId,
      schema_id: "https://smartstore.local/schemas/prediction-artifact-manifest-1.0.0.schema.json",
      schema_version: "1.0.0",
      relative_path: relativePredictionPath,
      sha256: digest
    }],
    data_mode_policy: {
      input_modes: ["PREDICTED"], output_mode: "PREDICTED", ground_truth_used_as_prediction: false
    },
    execution: {
      status: "COMPLETED", scientific_acceptance: "NOT_EVALUATED", started_at: startedAt, finished_at: finishedAt
    }
  };
  const experimentValidation = validateExperimentContract(experiment);
  if (!experimentValidation.ok) {
    throw new PersonDetectionError("EXPERIMENT_CONTRACT_INVALID", "Experiment contract is invalid.", experimentValidation);
  }
  const artifactManifestPath = path.join(artifactRoot, "prediction-artifact-manifest.json");
  const experimentPath = path.join(artifactRoot, "experiment-contract.json");
  const metadataWriteStarted = performance.now();
  atomicWrite(artifactManifestPath, `${JSON.stringify(artifactManifest, null, 2)}\n`);
  atomicWrite(experimentPath, `${JSON.stringify(experiment, null, 2)}\n`);
  const metadataWriteSeconds = (performance.now() - metadataWriteStarted) / 1000;
  const report = {
    report_version: "1.0.0",
    task: "P1-04",
    experiment_id: experimentId,
    model: {
      model_id: authorization.model.model_id,
      code_revision: authorization.model.adapter_source_revision,
      release_revision: authorization.model.release_revision,
      artifact_sha256: authorization.actualHash,
      publisher_checksum_available: authorization.model.publisher_checksum_available,
      approval_scope: authorization.model.approval_scope
    },
    detector_configuration: detectorConfiguration,
    dataset_scope: datasetScope,
    selection: { camera_ids: cameraIds, sensor_ids: sensorIds, ...selection },
    summary: worker.summary,
    performance: {
      ...worker.performance,
      worker_wall_seconds: workerSeconds,
      prediction_artifact_write_seconds: predictionWriteSeconds,
      metadata_artifact_write_seconds: metadataWriteSeconds,
      artifact_write_seconds: predictionWriteSeconds + metadataWriteSeconds,
      orchestration_seconds_before_report_write: (performance.now() - orchestrationStarted) / 1000,
      run_report_write_included: false
    },
    environment: worker.environment,
    artifacts: {
      predictions: predictionPath,
      frame_accounting: frameAccountingPath,
      prediction_manifest: artifactManifestPath,
      experiment_contract: experimentPath,
      visualizations: worker.visualization_paths
    },
    scientific_acceptance: "NOT_EVALUATED",
    limitations: [
      "No independent per-camera 2D person ground truth is available; no accuracy metric is reported.",
      "Site03 physical multi-camera synchronization remains unverified.",
      "The release publisher did not provide a separate checksum or separate checkpoint license statement.",
      "CPU FP32 batch-one measurements are machine-specific and are not a throughput benchmark."
    ]
  };
  const reportPath = path.join(artifactRoot, "run-report.json");
  atomicWrite(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  return { ...report, report_path: reportPath };
}
