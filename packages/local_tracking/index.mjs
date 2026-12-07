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

export const BYTE_TRACK_REVISION = "d1bf0191adff59bc8fcfeaa0b33d3d1642552a99";
export const DEFAULT_TRACKER_CONFIGURATION = Object.freeze({
  high_threshold: 0.25,
  low_threshold: 0.10,
  new_track_threshold: 0.35,
  match_threshold: 0.80,
  low_match_threshold: 0.50,
  unconfirmed_match_threshold: 0.70,
  track_buffer: 30,
  nominal_frame_rate: 15.0,
  maximum_detections_per_frame: 300
});

export class LocalTrackingError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "LocalTrackingError";
    this.code = code;
    this.details = details;
  }
}

function atomicWrite(filePath, content) {
  const temporary = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  fs.writeFileSync(temporary, content, { encoding: "utf8", flag: "wx" });
  fs.renameSync(temporary, filePath);
}

function sha256(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function gitSnapshot(repoRoot) {
  const safe = repoRoot.replaceAll("\\", "/");
  const revision = spawnSync("git", ["-c", `safe.directory=${safe}`, "rev-parse", "HEAD"], {
    cwd: repoRoot, encoding: "utf8", windowsHide: true
  });
  const status = spawnSync("git", ["-c", `safe.directory=${safe}`, "status", "--porcelain=v1"], {
    cwd: repoRoot, encoding: "utf8", windowsHide: true
  });
  if (revision.status !== 0) throw new LocalTrackingError("GIT_REVISION_UNAVAILABLE", "Git revision is required.");
  const snapshot = {
    git_revision: revision.stdout.trim(),
    working_tree_status: status.stdout ? "DIRTY" : "CLEAN"
  };
  if (status.stdout) {
    const diff = spawnSync("git", ["-c", `safe.directory=${safe}`, "diff", "--binary", "HEAD"], {
      cwd: repoRoot, encoding: "utf8", windowsHide: true
    });
    const untracked = spawnSync("git", ["-c", `safe.directory=${safe}`, "ls-files", "--others", "--exclude-standard"], {
      cwd: repoRoot, encoding: "utf8", windowsHide: true
    });
    const evidence = crypto.createHash("sha256");
    evidence.update(status.stdout);
    evidence.update(diff.stdout ?? "");
    for (const relative of String(untracked.stdout ?? "").split(/\r?\n/).filter(Boolean).sort()) {
      const absolute = path.resolve(repoRoot, relative);
      const resolved = path.relative(repoRoot, absolute);
      if (resolved.startsWith(`..${path.sep}`) || path.isAbsolute(resolved)) {
        throw new LocalTrackingError("GIT_UNTRACKED_PATH_INVALID", "Untracked path escapes repository.");
      }
      const stat = fs.lstatSync(absolute);
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      evidence.update(`\0${relative}\0${stat.size}:`);
      evidence.update(sha256(fs.readFileSync(absolute)));
    }
    snapshot.dirty_diff_sha256 = evidence.digest("hex");
  }
  return snapshot;
}

function authorizeGeneratedInput(repoRoot, inputPath, maximumBytes) {
  const base = fs.realpathSync.native(path.join(repoRoot, "reports", "generated"));
  const canonical = fs.realpathSync.native(inputPath);
  const relative = path.relative(base, canonical);
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new LocalTrackingError("TRACKING_INPUT_UNAUTHORIZED", "Input must be an existing generated artifact.");
  }
  const stat = fs.statSync(canonical);
  if (!stat.isFile() || stat.size > maximumBytes) {
    throw new LocalTrackingError("TRACKING_INPUT_SIZE_INVALID", "Tracking input is not a bounded regular file.");
  }
  return canonical;
}

function parseJsonl(filePath, maximumLines) {
  const text = fs.readFileSync(filePath, "utf8");
  if (!text.endsWith("\n")) throw new LocalTrackingError("TRACKING_INPUT_PARTIAL", "JSONL must end with a newline.");
  const lines = text.split("\n").slice(0, -1);
  if (lines.length > maximumLines) throw new LocalTrackingError("TRACKING_INPUT_LIMIT", "JSONL record limit exceeded.");
  try { return lines.map((line) => JSON.parse(line)); }
  catch (error) { throw new LocalTrackingError("TRACKING_INPUT_INVALID", "JSONL contains invalid JSON.", error.message); }
}

export function assembleReplayFrames(frameAccounting, detections) {
  const detectionById = new Map();
  for (const record of detections) {
    const validation = validatePredictionRecord(record);
    if (!validation.ok || record.record_type !== "DETECTION" || record.data_mode !== "PREDICTED") {
      throw new LocalTrackingError("DETECTION_RECORD_INVALID", "Replay input contains an invalid detection record.", validation);
    }
    if (detectionById.has(record.record_id)) throw new LocalTrackingError("DETECTION_ID_DUPLICATE", "Detection IDs must be unique.");
    detectionById.set(record.record_id, record);
  }
  const seen = new Set();
  const frames = frameAccounting.map((item) => {
    const key = `${item.camera_id}\0${item.sensor_id}\0${item.source_frame_index}`;
    if (seen.has(key)) throw new LocalTrackingError("FRAME_ACCOUNTING_DUPLICATE", "Frame accounting identity is duplicated.");
    seen.add(key);
    if (!["PROCESSED_EMPTY", "PROCESSED_WITH_DETECTIONS", "MISSING", "FAILED"].includes(item.status)) {
      throw new LocalTrackingError("FRAME_ACCOUNTING_STATUS_INVALID", "Frame accounting status is invalid.");
    }
    const frameDetections = item.detection_refs.map((identifier) => {
      const record = detectionById.get(identifier);
      if (!record) throw new LocalTrackingError("DETECTION_REFERENCE_MISSING", "Frame references a missing detection.");
      if (record.frame.camera_id !== item.camera_id
          || record.frame.sensor_id !== item.sensor_id
          || record.frame.source_frame_index !== item.source_frame_index) {
        throw new LocalTrackingError("DETECTION_SCOPE_MISMATCH", "Detection scope differs from frame accounting.");
      }
      return record;
    });
    if ((item.status === "PROCESSED_EMPTY") !== (frameDetections.length === 0)) {
      throw new LocalTrackingError("FRAME_ACCOUNTING_COUNT_MISMATCH", "Empty-frame accounting disagrees with detections.");
    }
    return { ...item, detections: frameDetections };
  });
  const referenced = new Set(frames.flatMap((item) => item.detection_refs));
  if (referenced.size !== detectionById.size) {
    throw new LocalTrackingError("DETECTION_UNACCOUNTED", "Every detection must belong to exactly one accounted frame.");
  }
  return frames.sort((left, right) =>
    left.camera_id.localeCompare(right.camera_id)
    || left.sensor_id.localeCompare(right.sensor_id)
    || left.source_frame_index - right.source_frame_index
  );
}

function runWorker(request, { pythonPath, repoRoot, timeoutMs = 120_000 } = {}) {
  const result = spawnSync(pythonPath, ["-m", "packages.local_tracking.worker"], {
    cwd: repoRoot,
    input: JSON.stringify(request),
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" }
  });
  if (result.status !== 0 || result.error) {
    throw new LocalTrackingError("TRACKER_WORKER_FAILED", "ByteTrack worker failed.", {
      exit_code: result.status,
      error: result.error?.message ?? null,
      stderr: String(result.stderr ?? "").slice(-8000)
    });
  }
  try { return JSON.parse(result.stdout); }
  catch (error) { throw new LocalTrackingError("TRACKER_WORKER_OUTPUT_INVALID", "Worker output is not JSON.", error.message); }
}

function runVisualization(request, { pythonPath, repoRoot, timeoutMs = 120_000 } = {}) {
  const result = spawnSync(pythonPath, ["-m", "packages.local_tracking.visualization"], {
    cwd: repoRoot, input: JSON.stringify(request), encoding: "utf8", timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024, windowsHide: true,
    env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" }
  });
  if (result.status !== 0 || result.error) {
    throw new LocalTrackingError("TRACK_VISUALIZATION_FAILED", "Tracking visualization failed.", {
      exit_code: result.status, error: result.error?.message ?? null,
      stderr: String(result.stderr ?? "").slice(-8000)
    });
  }
  return JSON.parse(result.stdout);
}

function trackerProducer() {
  return {
    producer_id: "tracker:bytetrack-tracking-only-port",
    kind: "TRACKER",
    revision_status: "KNOWN",
    revision: BYTE_TRACK_REVISION,
    artifact_status: "NOT_APPLICABLE",
    license_status: "VERIFIED",
    license_id: "MIT"
  };
}

function prepareOutputRoot(repoRoot, runName) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(runName)) {
    throw new LocalTrackingError("TRACKER_RUN_NAME_INVALID", "Tracker run name is invalid.");
  }
  const base = path.join(repoRoot, "reports", "generated", "local-tracking");
  fs.mkdirSync(base, { recursive: true });
  const target = path.join(fs.realpathSync.native(base), runName);
  if (fs.existsSync(target) && fs.readdirSync(target).length) {
    throw new LocalTrackingError("TRACKER_OUTPUT_NOT_EMPTY", "Tracker output must be new or empty.");
  }
  fs.mkdirSync(target, { recursive: true });
  if (path.dirname(fs.realpathSync.native(target)).toLowerCase() !== fs.realpathSync.native(base).toLowerCase()) {
    throw new LocalTrackingError("TRACKER_OUTPUT_ESCAPE", "Tracker output escapes the generated root.");
  }
  return target;
}

export async function runLocalTracking({
  detectionReportPath,
  repoRoot = process.cwd(),
  runName,
  configuration = DEFAULT_TRACKER_CONFIGURATION,
  pythonPath = process.platform === "win32"
    ? path.join(repoRoot, ".venv", "Scripts", "python.exe")
    : path.join(repoRoot, ".venv", "bin", "python"),
  now = () => new Date()
}) {
  const started = performance.now();
  const reportPath = authorizeGeneratedInput(repoRoot, detectionReportPath, 4 * 1024 * 1024);
  const detectionReport = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  const predictionPath = authorizeGeneratedInput(repoRoot, detectionReport.artifacts.predictions, 256 * 1024 * 1024);
  const accountingPath = authorizeGeneratedInput(repoRoot, detectionReport.artifacts.frame_accounting, 256 * 1024 * 1024);
  const detections = parseJsonl(predictionPath, 3_000_000);
  const frameAccounting = parseJsonl(accountingPath, 10_000);
  const frames = assembleReplayFrames(frameAccounting, detections);
  const scopes = new Set(frames.map((item) => `${item.camera_id}\0${item.sensor_id}`));
  const trackerRunId = `tracker-run:p1-05:${runName}`;
  const experimentId = `experiment:p1-05:${runName}`;
  const worker = runWorker({
    frames,
    dataset_scope: detectionReport.dataset_scope,
    tracker_run_id: trackerRunId,
    experiment_id: experimentId,
    configuration
  }, { pythonPath, repoRoot });
  for (const record of worker.records) {
    const validation = validatePredictionRecord(record);
    if (!validation.ok) throw new LocalTrackingError("TRACK_RECORD_INVALID", "Worker emitted an invalid track record.", validation);
  }
  worker.records.sort((left, right) =>
    left.frame.camera_id.localeCompare(right.frame.camera_id)
    || left.frame.sensor_id.localeCompare(right.frame.sensor_id)
    || left.frame.source_frame_index - right.frame.source_frame_index
    || left.record_id.localeCompare(right.record_id)
  );
  const outputRoot = prepareOutputRoot(repoRoot, runName);
  const visualizationStarted = performance.now();
  const visualizations = runVisualization({
    frames,
    records: worker.records,
    output_root: path.join(outputRoot, "visualizations")
  }, { pythonPath, repoRoot });
  const visualizationSeconds = (performance.now() - visualizationStarted) / 1000;
  const recordsJsonl = worker.records.map(serializePredictionRecord).join("");
  const tracksPath = path.join(outputRoot, "local-tracks.jsonl");
  atomicWrite(tracksPath, recordsJsonl);
  const recordsDigest = sha256(recordsJsonl);
  const relativeTracksPath = path.relative(repoRoot, tracksPath).replaceAll("\\", "/");
  const artifactManifest = {
    schema_version: "1.0.0",
    artifact_id: `artifact:p1-05:${runName}:local-tracks`,
    record_schema_id: "https://smartstore.local/schemas/prediction-record-1.0.0.schema.json",
    record_schema_version: "1.0.0",
    record_type: "LOCAL_TRACK_OBSERVATION",
    data_mode: "PREDICTED",
    dataset_scope: detectionReport.dataset_scope,
    media_type: "application/x-ndjson",
    relative_path: relativeTracksPath,
    artifact_status: "COMPLETE",
    integrity: {
      status: "VERIFIED",
      sha256: recordsDigest,
      size_bytes: Buffer.byteLength(recordsJsonl),
      record_count: worker.records.length
    },
    producer: trackerProducer(),
    write_policy: {
      partial_write_handling: "TEMPORARY_FILE_THEN_ATOMIC_RENAME",
      ordering: "SOURCE_FRAME_THEN_RECORD_ID"
    }
  };
  const manifestValidation = validateArtifactManifest(artifactManifest);
  if (!manifestValidation.ok) throw new LocalTrackingError("TRACK_ARTIFACT_INVALID", "Track manifest is invalid.", manifestValidation);
  await validatePredictionJsonlStream(Readable.from([recordsJsonl]), artifactManifest);
  const accountingJsonl = worker.frame_accounting.map((item) => `${JSON.stringify(item)}\n`).join("");
  const replayAccountingPath = path.join(outputRoot, "frame-accounting.jsonl");
  atomicWrite(replayAccountingPath, accountingJsonl);
  const startedAt = now().toISOString();
  const experiment = {
    schema_version: "1.0.0",
    experiment_id: experimentId,
    experiment_type: "LOCAL_TRACKING",
    purpose: "P1-05 independent per-camera ByteTrack baseline over continuous real YOLOX detections; no tracking-accuracy metric is claimed.",
    dataset_selection: {
      scope: detectionReport.dataset_scope,
      split: "UNSPLIT",
      camera_ids: [...new Set(frames.map((item) => item.camera_id))].sort(),
      sensor_ids: [...new Set(frames.map((item) => item.sensor_id))].sort(),
      frame_selection: {
        method: "RANGE",
        start_inclusive: Math.min(...frames.map((item) => item.source_frame_index)),
        end_exclusive: Math.max(...frames.map((item) => item.source_frame_index)) + 1,
        stride: 1
      }
    },
    source_snapshot: gitSnapshot(repoRoot),
    components: [
      { component_role: "DETECTOR", applicability: "APPLICABLE", producer: detectionReport.model ? {
        producer_id: "model:yolox-tiny-0.1.1rc0-opencv-dnn", kind: "MODEL",
        revision_status: "KNOWN", revision: detectionReport.model.code_revision,
        artifact_status: "VERIFIED", artifact_sha256: detectionReport.model.artifact_sha256,
        license_status: "VERIFIED", license_id: "Apache-2.0"
      } : trackerProducer() },
      { component_role: "TRACKER", applicability: "APPLICABLE", producer: trackerProducer() }
    ],
    configuration: { requested: configuration, resolved: configuration, actual: configuration, fallback_events: [] },
    random_seed: { status: "NOT_APPLICABLE" },
    environment: {
      os: os.platform(), architecture: os.arch(),
      runtime_versions: { node: process.version },
      hardware: { cpu_model: os.cpus()[0]?.model ?? "unknown", logical_cpu_count: os.cpus().length },
      dependency_lock_refs: ["package-lock.json", "requirements/cv.lock.txt"]
    },
    input_artifacts: [{
      artifact_id: `artifact:p1-05:${runName}:continuous-detections`,
      schema_id: "https://smartstore.local/schemas/prediction-record-1.0.0.schema.json",
      schema_version: "1.0.0",
      relative_path: path.relative(repoRoot, predictionPath).replaceAll("\\", "/"),
      sha256: sha256(fs.readFileSync(predictionPath))
    }],
    output_artifacts: [{
      artifact_id: artifactManifest.artifact_id,
      schema_id: "https://smartstore.local/schemas/prediction-artifact-manifest-1.0.0.schema.json",
      schema_version: "1.0.0",
      relative_path: relativeTracksPath,
      sha256: recordsDigest
    }],
    data_mode_policy: { input_modes: ["PREDICTED"], output_mode: "PREDICTED", ground_truth_used_as_prediction: false },
    execution: { status: "COMPLETED", scientific_acceptance: "NOT_EVALUATED", started_at: startedAt, finished_at: now().toISOString() }
  };
  const experimentValidation = validateExperimentContract(experiment);
  if (!experimentValidation.ok) throw new LocalTrackingError("TRACK_EXPERIMENT_INVALID", "Experiment contract is invalid.", experimentValidation);
  const manifestPath = path.join(outputRoot, "prediction-artifact-manifest.json");
  const experimentPath = path.join(outputRoot, "experiment-contract.json");
  atomicWrite(manifestPath, `${JSON.stringify(artifactManifest, null, 2)}\n`);
  atomicWrite(experimentPath, `${JSON.stringify(experiment, null, 2)}\n`);
  const report = {
    report_version: "1.0.0",
    task: "P1-05",
    tracker: { name: "ByteTrack", revision: BYTE_TRACK_REVISION, license: "MIT", implementation: "ADAPTED_TRACKING_ONLY_NUMPY" },
    tracker_run_id: trackerRunId,
    experiment_id: experimentId,
    dataset_scope: detectionReport.dataset_scope,
    configuration,
    independent_tracker_scopes: scopes.size,
    summary: worker.summary,
    performance: { ...worker.performance, visualization_seconds: visualizationSeconds, orchestration_seconds: (performance.now() - started) / 1000 },
    artifacts: {
      local_tracks: tracksPath,
      prediction_manifest: manifestPath,
      experiment_contract: experimentPath,
      frame_accounting: replayAccountingPath,
      visualizations
    },
    scientific_acceptance: "NOT_EVALUATED",
    limitations: [
      "Scenario 007 has no compatible per-camera local-track bounding-box ground truth.",
      "Local track counts are not unique-customer counts.",
      "Physical camera synchronization remains unverified.",
      "Motion-predicted records carry no fabricated confidence or detection reference."
    ]
  };
  const localReportPath = path.join(outputRoot, "run-report.json");
  atomicWrite(localReportPath, `${JSON.stringify(report, null, 2)}\n`);
  return { ...report, report_path: localReportPath };
}
