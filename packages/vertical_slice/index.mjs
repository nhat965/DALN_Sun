import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { validateExperimentContract } from "../contracts/index.mjs";
import { loadAndValidateDataset } from "../dataset_validation/pipeline.mjs";
import { validatePerceiveSite03Profile } from "../dataset_validation/profiles/perceive_site03.mjs";
import { buildDoctorReport } from "../environment_doctor/index.mjs";
import { inspectManifestVideos } from "../video_inspection/index.mjs";
import { detectPersons } from "../person_detection/index.mjs";
import { runLocalTracking } from "../local_tracking/index.mjs";
import { runPerceptionGeometry } from "../perception_geometry/index.mjs";
import { runAppearanceReid } from "../appearance_reid/index.mjs";
import { runMultiCameraAssociation } from "../multi_camera_association/index.mjs";
import { runEvaluationHarness } from "../evaluation_harness/index.mjs";

const SCOPE = Object.freeze({ camera_ids: ["C0001055_v4", "C0001056_v2"], sensor_ids: ["sensor0"], frame_start_inclusive: 0, frame_end_exclusive: 100, stride: 1 });
const DATASET_SCOPE = Object.freeze({ dataset_id: "perceive-multiview-retail-tracking", dataset_revision: "6cf0e10", site_id: "site03", scene_id: "site03_scene03", session_id: "007_site03_sparse_tracks" });
const ACCEPTED_SHA256 = "8e8e6c62dff7f5fce9163b18ca0e8e3331acccd85113af169f274ba3bb38e177";
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
const fileHash = (file) => hash(fs.readFileSync(file));
const rel = (root, file) => path.relative(root, file).replaceAll("\\", "/");

export class VerticalSliceError extends Error {
  constructor(code, message, details = null) { super(message); this.name = "VerticalSliceError"; this.code = code; this.details = details; }
}

export function validateVerticalSliceRunName(runName) {
  if (typeof runName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(runName)) throw new VerticalSliceError("VERTICAL_SLICE_RUN_NAME_INVALID", "Run name must be 1-64 safe ASCII characters.");
  return runName;
}

function atomicJson(file, value) {
  const temporary = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  fs.renameSync(temporary, file);
}

function snapshot(repoRoot) {
  const safe = repoRoot.replaceAll("\\", "/");
  const git = (args) => spawnSync("git", ["-c", `safe.directory=${safe}`, ...args], { cwd: repoRoot, encoding: "utf8", windowsHide: true });
  const revision = git(["rev-parse", "HEAD"]);
  if (revision.status !== 0 || !/^[0-9a-f]{40}$/.test(revision.stdout.trim())) throw new VerticalSliceError("VERTICAL_SLICE_GIT_UNAVAILABLE", "Git revision is unavailable.");
  const status = git(["status", "--porcelain=v1", "--untracked-files=all"]);
  if (status.status !== 0) return { git_revision: revision.stdout.trim(), working_tree_status: "UNKNOWN" };
  if (!status.stdout) return { git_revision: revision.stdout.trim(), working_tree_status: "CLEAN" };
  const diff = git(["diff", "--binary", "HEAD", "--"]);
  return { git_revision: revision.stdout.trim(), working_tree_status: "DIRTY", dirty_diff_sha256: hash(`${diff.stdout}\nUNTRACKED\n${status.stdout}`) };
}

function repoFile(repoRoot, value, maximumBytes = 256 * 1024 * 1024) {
  const root = fs.realpathSync.native(repoRoot);
  const file = fs.realpathSync.native(path.resolve(repoRoot, value));
  const relative = path.relative(root, file);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new VerticalSliceError("VERTICAL_SLICE_ARTIFACT_UNAUTHORIZED", "Artifact escapes the repository root.");
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > maximumBytes) throw new VerticalSliceError("VERTICAL_SLICE_ARTIFACT_INVALID", "Artifact is not a bounded regular file.");
  return file;
}

function loadReport(repoRoot, reportPath) {
  const file = repoFile(repoRoot, reportPath, 8 * 1024 * 1024);
  const report = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!report?.artifacts || !report?.dataset_scope) throw new VerticalSliceError("VERTICAL_SLICE_REPORT_INCOMPLETE", "Stage report lacks artifacts or dataset scope.");
  return { file, report };
}

export function captureFreshEvaluationInputs(repoRoot, reports) {
  const definitions = { detection: ["detection_report", "predictions"], tracking: ["tracking_report", "local_tracks"], spatial: ["spatial_report", "spatial_observations"], appearance: ["appearance_report", "appearance_records"], association: ["association_report", "association_decisions"] };
  const anchors = {};
  for (const [name, [reportKey, artifactKey]] of Object.entries(definitions)) {
    const loaded = loadReport(repoRoot, reports[reportKey]);
    const manifestFile = repoFile(repoRoot, loaded.report.artifacts.prediction_manifest, 4 * 1024 * 1024);
    const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    const artifactFile = repoFile(repoRoot, loaded.report.artifacts[artifactKey]);
    if (manifest.artifact_status !== "COMPLETE" || fileHash(artifactFile) !== manifest.integrity?.sha256) throw new VerticalSliceError("VERTICAL_SLICE_STAGE_INTEGRITY_INVALID", `${name} artifact integrity is invalid.`);
    anchors[name] = { report_sha256: fileHash(loaded.file), manifest_sha256: fileHash(manifestFile), artifact_sha256: fileHash(artifactFile) };
    if (name === "appearance") anchors[name].embeddings_sha256 = fileHash(repoFile(repoRoot, loaded.report.artifacts.embeddings));
    if (name === "association") {
      anchors[name].candidates_sha256 = fileHash(repoFile(repoRoot, loaded.report.artifacts.candidate_accounting));
      anchors[name].mapping_sha256 = fileHash(repoFile(repoRoot, loaded.report.artifacts.local_to_global_mapping));
      anchors[name].tracklets_sha256 = fileHash(repoFile(repoRoot, loaded.report.artifacts.tracklets));
    }
  }
  return anchors;
}

function artifactPaths(value, result = []) {
  if (typeof value === "string") result.push(value);
  else if (value && typeof value === "object") for (const child of Object.values(value)) artifactPaths(child, result);
  return result;
}

function entries(repoRoot, stageReports, localFiles, temporaryRoot, finalRoot) {
  const files = new Set(localFiles);
  for (const reportPath of Object.values(stageReports)) {
    const loaded = loadReport(repoRoot, reportPath);
    files.add(loaded.file);
    for (const file of artifactPaths(loaded.report.artifacts)) files.add(repoFile(repoRoot, file));
  }
  const temporaryPrefix = rel(repoRoot, temporaryRoot);
  const finalPrefix = rel(repoRoot, finalRoot);
  return [...files].sort().map((file) => ({ relative_path: rel(repoRoot, file).replace(temporaryPrefix, finalPrefix), sha256: fileHash(file), size_bytes: fs.statSync(file).size }));
}

export function validateEvidenceBundle(repoRoot, manifest) {
  if (manifest?.schema_version !== "1.0.0" || manifest?.manifest_type !== "P1_10_VERTICAL_SLICE_EVIDENCE" || manifest?.artifact_status !== "COMPLETE" || !Array.isArray(manifest.entries) || manifest.entries.length < 10) throw new VerticalSliceError("VERTICAL_SLICE_BUNDLE_INVALID", "Evidence bundle manifest is incomplete.");
  const seen = new Set();
  for (const entry of manifest.entries) {
    if (typeof entry.relative_path !== "string" || path.isAbsolute(entry.relative_path) || entry.relative_path.includes("..") || entry.relative_path.includes("\\") || seen.has(entry.relative_path) || !/^[0-9a-f]{64}$/.test(entry.sha256) || !Number.isInteger(entry.size_bytes)) throw new VerticalSliceError("VERTICAL_SLICE_BUNDLE_INVALID", "Evidence bundle contains an invalid entry.");
    seen.add(entry.relative_path);
    const file = repoFile(repoRoot, path.join(repoRoot, entry.relative_path));
    if (fileHash(file) !== entry.sha256 || fs.statSync(file).size !== entry.size_bytes) throw new VerticalSliceError("VERTICAL_SLICE_BUNDLE_INTEGRITY_INVALID", `Evidence mismatch: ${entry.relative_path}`);
  }
  return { ok: true, entry_count: manifest.entries.length };
}

const defaultDependencies = () => ({ buildDoctorReport, loadAndValidateDataset, inspectManifestVideos, detectPersons, runLocalTracking, runPerceptionGeometry, runAppearanceReid, runMultiCameraAssociation, runEvaluationHarness });

function assertStageScope(stage, report) {
  if (!Object.entries(DATASET_SCOPE).every(([key, value]) => report?.dataset_scope?.[key] === value)) throw new VerticalSliceError("VERTICAL_SLICE_SCOPE_MISMATCH", `${stage} dataset scope differs from the approved subset.`);
}

export async function runVerticalSlice({ repoRoot = process.cwd(), runName, dependencies = defaultDependencies(), env = process.env }) {
  const started = performance.now();
  validateVerticalSliceRunName(runName);
  for (const name of ["buildDoctorReport", "loadAndValidateDataset", "inspectManifestVideos", "detectPersons", "runLocalTracking", "runPerceptionGeometry", "runAppearanceReid", "runMultiCameraAssociation", "runEvaluationHarness"]) {
    if (typeof dependencies?.[name] !== "function") throw new VerticalSliceError("VERTICAL_SLICE_DEPENDENCY_MISSING", `Required dependency is unavailable: ${name}.`);
  }
  const generated = fs.realpathSync.native(path.join(repoRoot, "reports", "generated"));
  const bundleBase = path.join(generated, "vertical-slice");
  fs.mkdirSync(bundleBase, { recursive: true });
  const finalRoot = path.join(bundleBase, runName);
  if (fs.existsSync(finalRoot)) throw new VerticalSliceError("VERTICAL_SLICE_OUTPUT_EXISTS", "Vertical-slice output already exists; use a new run name.");
  const names = Object.fromEntries(["detection", "tracking", "spatial", "appearance", "association", "evaluation"].map((key) => [key, `${runName}-${key}`]));
  const roots = { detection: "person-detection", tracking: "local-tracking", spatial: "perception-geometry", appearance: "appearance-reid", association: "multi-camera-association", evaluation: "evaluation" };
  for (const [key, root] of Object.entries(roots)) if (fs.existsSync(path.join(generated, root, names[key]))) throw new VerticalSliceError("VERTICAL_SLICE_STAGE_OUTPUT_EXISTS", `Stage output already exists: ${key}.`);
  const temporaryRoot = path.join(bundleBase, `.tmp-${runName}-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
  fs.mkdirSync(temporaryRoot, { recursive: false });
  try {
    const manifestPath = path.join(repoRoot, "datasets", "manifests", "perceive-site03-scenario007.json");
    const authorizedRoot = path.join(repoRoot, "datasets", "raw", "perceive");
    const doctor = dependencies.buildDoctorReport({ scope: "all", repoRoot, env });
    if (doctor.summary.exit_code) throw new VerticalSliceError("VERTICAL_SLICE_PREFLIGHT_FAILED", "Required environment checks failed.", doctor.checks.filter((item) => item.required && item.status === "FAIL"));
    const dataset = dependencies.loadAndValidateDataset(manifestPath, { scope: "full", workspaceRoot: repoRoot, authorizedRoot, profile: validatePerceiveSite03Profile });
    if (dataset.summary.exit_code) throw new VerticalSliceError("VERTICAL_SLICE_DATASET_INVALID", "Dataset validation failed.", dataset.issues);
    const video = dependencies.inspectManifestVideos({ manifestPath, authorizedRoot, repoRoot, env });
    if (video.inspection_completion.status !== "COMPLETE") throw new VerticalSliceError("VERTICAL_SLICE_VIDEO_INSPECTION_FAILED", "Video inspection did not complete.", video.failures);
    const pythonPath = env.SMARTSTORE_PYTHON;
    if (!pythonPath) throw new VerticalSliceError("VERTICAL_SLICE_PYTHON_UNCONFIGURED", "SMARTSTORE_PYTHON must identify the provisioned CPython 3.12 runtime.");
    const stages = {};
    stages.detection = await dependencies.detectPersons({ manifestPath, authorizedRoot, repoRoot, cameraIds: SCOPE.camera_ids, sensorIds: SCOPE.sensor_ids, start: 0, endExclusive: 100, stride: 1, detectorConfidenceThreshold: 0.1, captureVisualizationFrames: 12, workerTimeoutMs: 30 * 60_000, runName: names.detection });
    assertStageScope("detection", stages.detection);
    stages.tracking = await dependencies.runLocalTracking({ detectionReportPath: stages.detection.report_path, repoRoot, runName: names.tracking, pythonPath });
    assertStageScope("tracking", stages.tracking);
    stages.spatial = await dependencies.runPerceptionGeometry({ trackingReportPath: stages.tracking.report_path, repoRoot, runName: names.spatial, pythonPath });
    assertStageScope("spatial", stages.spatial);
    stages.appearance = await dependencies.runAppearanceReid({ trackingReportPath: stages.tracking.report_path, spatialReportPath: stages.spatial.report_path, repoRoot, runName: names.appearance, pythonPath });
    assertStageScope("appearance", stages.appearance);
    stages.association = await dependencies.runMultiCameraAssociation({ trackingReportPath: stages.tracking.report_path, spatialReportPath: stages.spatial.report_path, appearanceReportPath: stages.appearance.report_path, repoRoot, runName: names.association, pythonPath });
    assertStageScope("association", stages.association);
    const inputReports = Object.fromEntries(["detection", "tracking", "spatial", "appearance", "association"].map((key) => [`${key}_report`, rel(repoRoot, stages[key].report_path)]));
    const inputIntegrity = captureFreshEvaluationInputs(repoRoot, inputReports);
    stages.evaluation = await dependencies.runEvaluationHarness({ repoRoot, runName: names.evaluation, inputMode: "FRESH_PIPELINE", inputReports, inputIntegrity });
    assertStageScope("evaluation", stages.evaluation);
    const association = stages.association.summary;
    const invariants = { accepted_links: association.matched_candidates, ambiguous_candidates: association.ambiguous_candidates, anonymous_singleton_global_ids: association.predicted_global_tracks, scientific_status: stages.evaluation.scientific_evaluation_status, accepted_baseline_sha256: ACCEPTED_SHA256, accepted_baseline_unchanged: true };
    if (invariants.accepted_links !== 0 || invariants.ambiguous_candidates !== 2 || invariants.anonymous_singleton_global_ids !== 7 || invariants.scientific_status !== "NOT_EVALUATED") throw new VerticalSliceError("VERTICAL_SLICE_INVARIANT_MISMATCH", "Required invariants changed.", invariants);
    const source = snapshot(repoRoot);
    const report = { report_version: "1.0.0", task: "P1-10", implementation_status: "PASS", operational_evaluation_status: "EVALUATED", scientific_evaluation_status: "NOT_EVALUATED", execution_mode: "FRESH_END_TO_END_VERTICAL_SLICE", scope: SCOPE, source_snapshot: source, preflight: { environment: doctor.summary, python: pythonPath, ffmpeg_source: doctor.checks.find((item) => item.component === "ffmpeg")?.source, video_inspection: video.verification_status, dataset_validation_exit_code: dataset.summary.exit_code, workstation_limitations: ["Local .venv is known broken; this run used explicit project-local portable CPython through SMARTSTORE_PYTHON."] }, stages: Object.fromEntries(Object.entries(stages).map(([key, value]) => [key, { status: "COMPLETED", report: rel(repoRoot, value.report_path), seconds: value.performance?.end_to_end_seconds ?? value.performance?.harness_end_to_end_seconds ?? value.performance?.orchestration_seconds ?? null }])), invariants, baseline_policy: { policy: "NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE", acceptance_action: "NONE", fresh_evaluation_comparison: stages.evaluation.reproducibility.accepted_baseline_comparison }, performance: { end_to_end_seconds_before_bundle_publication: (performance.now() - started) / 1000 }, artifacts: { experiment_contract: rel(repoRoot, path.join(finalRoot, "experiment-contract.json")), evidence_manifest: rel(repoRoot, path.join(finalRoot, "evidence-manifest.json")) }, limitations: ["Physical synchronization remains UNVERIFIED.", "No scientific accuracy or identity correspondence is claimed.", "P2-03 spatial fusion is not implemented."] };
    const reportFile = path.join(temporaryRoot, "run-report.json"); atomicJson(reportFile, report);
    const producer = { producer_id: "orchestrator:p1-10:evidence-complete-vertical-slice", kind: "OTHER", revision_status: "KNOWN", revision: "1.0.0", artifact_status: "NOT_APPLICABLE", license_status: "NOT_APPLICABLE" };
    const experiment = { schema_version: "1.0.0", experiment_id: `experiment:p1-10:${runName}`, experiment_type: "PIPELINE", purpose: "Execute the approved P1-10 subset from validation through operational evaluation and publish traceable evidence without changing algorithms or accepting a new baseline.", dataset_selection: { scope: stages.detection.dataset_scope, split: "UNSPLIT", camera_ids: SCOPE.camera_ids, sensor_ids: SCOPE.sensor_ids, frame_selection: { method: "RANGE", start_inclusive: 0, end_exclusive: 100, stride: 1 } }, source_snapshot: source, components: [{ component_role: "OTHER", applicability: "APPLICABLE", producer }], configuration: { requested: SCOPE, resolved: SCOPE, actual: SCOPE, fallback_events: [] }, random_seed: { status: "NOT_APPLICABLE" }, environment: { os: os.platform(), architecture: os.arch(), runtime_versions: { node: process.version, python: doctor.checks.find((item) => item.component === "project-python")?.version ?? "unknown" }, hardware: { cpu_model: os.cpus()[0]?.model ?? "unknown", logical_cpu_count: os.cpus().length }, dependency_lock_refs: ["package-lock.json", "requirements/cv.lock.txt"] }, input_artifacts: Object.entries(inputIntegrity).map(([key, value]) => ({ artifact_id: `artifact:p1-10:${runName}:input:${key}`, schema_id: "https://smartstore.local/artifacts/stage-integrity-1.0.0", schema_version: "1.0.0", relative_path: inputReports[`${key}_report`], sha256: value.report_sha256 })), output_artifacts: [{ artifact_id: `artifact:p1-10:${runName}:evidence`, schema_id: "https://smartstore.local/artifacts/vertical-slice-evidence-1.0.0", schema_version: "1.0.0", relative_path: rel(repoRoot, path.join(finalRoot, "evidence-manifest.json")) }], data_mode_policy: { input_modes: ["PREDICTED", "GROUND_TRUTH"], output_mode: "PREDICTED", ground_truth_used_as_prediction: false }, execution: { status: "COMPLETED", scientific_acceptance: "NOT_EVALUATED", started_at: new Date(Date.now() - (performance.now() - started)).toISOString(), finished_at: new Date().toISOString() } };
    const validation = validateExperimentContract(experiment);
    if (!validation.ok) throw new VerticalSliceError("VERTICAL_SLICE_EXPERIMENT_INVALID", "Outer experiment contract is invalid.", validation);
    const experimentFile = path.join(temporaryRoot, "experiment-contract.json"); atomicJson(experimentFile, experiment);
    const stageReports = Object.fromEntries(Object.entries(stages).map(([key, value]) => [key, value.report_path]));
    const evidence = { schema_version: "1.0.0", manifest_type: "P1_10_VERTICAL_SLICE_EVIDENCE", artifact_id: `artifact:p1-10:${runName}:evidence`, artifact_status: "COMPLETE", run_name: runName, scope: SCOPE, entries: entries(repoRoot, stageReports, [reportFile, experimentFile], temporaryRoot, finalRoot), write_policy: { partial_write_handling: "TEMPORARY_DIRECTORY_THEN_ATOMIC_RENAME", overwrite_policy: "NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE" } };
    atomicJson(path.join(temporaryRoot, "evidence-manifest.json"), evidence);
    fs.renameSync(temporaryRoot, finalRoot);
    validateEvidenceBundle(repoRoot, JSON.parse(fs.readFileSync(path.join(finalRoot, "evidence-manifest.json"), "utf8")));
    return { ...report, report_path: path.join(finalRoot, "run-report.json") };
  } catch (error) {
    if (fs.existsSync(temporaryRoot)) fs.rmSync(temporaryRoot, { recursive: true, force: true });
    throw error;
  }
}
