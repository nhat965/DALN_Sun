import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const defaultRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const SUITES = Object.freeze({
  unit: {
    classification: "unit",
    files: [
      "tests/dataset_manifest_schema.test.mjs",
      "tests/dataset_validation_semantic.test.mjs",
      "tests/calibration_contract.test.mjs",
      "tests/spatial_localization_contract.test.mjs",
      "tests/multi_camera_iterator.test.mjs",
      "tests/ground_truth.test.mjs",
      "tests/contracts.test.mjs",
      "tests/video_inspection.test.mjs"
    ],
    dependencies: ["Node.js >=20", "npm dependencies from package-lock.json"],
    rawDatasetRequired: false
  },
  synthetic: {
    classification: "synthetic integration",
    files: [
      "tests/dataset_validation_pipeline.test.mjs",
      "tests/dataset_validation_negative.test.mjs",
      "tests/perceive_validation_profile.test.mjs",
      "tests/stl.test.mjs",
      "tests/video_inspection_integration.test.mjs"
    ],
    dependencies: ["Node.js >=20", "writable OS temporary directory"],
    rawDatasetRequired: false
  },
  environment: {
    classification: "environment capability",
    files: ["tests/environment_doctor.test.mjs"],
    dependencies: ["Node.js >=20", "writable OS temporary directory"],
    rawDatasetRequired: false
  },
  security: {
    classification: "platform-specific filesystem security",
    files: ["tests/dataset_validation_filesystem.test.mjs", "tests/video_decoding_security.test.mjs", "tests/calibration_security.test.mjs", "tests/spatial_localization_security.test.mjs", "tests/contracts_security.test.mjs", "tests/ground_truth_security.test.mjs", "tests/person_detection_security.test.mjs", "tests/local_tracking_security.test.mjs", "tests/perception_geometry_security.test.mjs", "tests/appearance_reid_security.test.mjs", "tests/multi_camera_association_security.test.mjs", "tests/evaluation_harness_security.test.mjs", "tests/global_trajectory_fusion_security.test.mjs", "tests/anonymous_spatial_analytics_security.test.mjs", "tests/physicalai_source_security.test.mjs", "tests/physicalai_detection_security.test.mjs"],
    dependencies: ["Node.js >=20", "filesystem symlink and junction capability"],
    rawDatasetRequired: false,
    requireNoSkips: true
  },
  "decoding-unit": {
    classification: "Python decoding unit",
    runner: "pytest",
    marker: "unit",
    files: ["tests/python/test_video_decoding.py"],
    dependencies: ["standard CPython 3.12 project .venv", "NumPy and OpenCV from the locked cv profile"],
    rawDatasetRequired: false
  },
  "decoding-synthetic": {
    classification: "Python synthetic video decoding integration",
    runner: "pytest",
    marker: "synthetic",
    files: ["tests/python/test_video_decoding.py"],
    dependencies: ["standard CPython 3.12 project .venv", "locked cv profile", "working FFmpeg and FFprobe"],
    rawDatasetRequired: false
  },
  "calibration-unit": {
    classification: "Python calibration unit",
    runner: "pytest",
    marker: "calibration_unit",
    files: ["tests/python/test_calibration.py"],
    dependencies: ["standard CPython 3.12 project .venv", "NumPy from the locked cv profile"],
    rawDatasetRequired: false
  },
  "calibration-synthetic": {
    classification: "Python synthetic calibration integration",
    runner: "pytest",
    marker: "calibration_synthetic",
    files: ["tests/python/test_calibration.py"],
    dependencies: ["standard CPython 3.12 project .venv", "NumPy from the locked cv profile"],
    rawDatasetRequired: false
  },
  "calibration-real": {
    classification: "secure Node/Python real calibration integration",
    files: ["tests/calibration_dataset.test.mjs"],
    dependencies: ["Node.js >=20", "project Python cv profile", "approved Perceive Site03 calibration assets"],
    rawDatasetRequired: true
  },
  "spatial-unit": {
    classification: "Python spatial geometry unit",
    runner: "pytest",
    marker: "spatial_unit",
    files: ["tests/python/test_spatial_localization.py"],
    dependencies: ["standard CPython 3.12 project .venv", "NumPy from the locked cv profile"],
    rawDatasetRequired: false
  },
  "spatial-synthetic": {
    classification: "Python synthetic spatial integration",
    runner: "pytest",
    marker: "spatial_synthetic",
    files: ["tests/python/test_spatial_localization.py"],
    dependencies: ["standard CPython 3.12 project .venv", "NumPy from the locked cv profile"],
    rawDatasetRequired: false
  },
  "spatial-real": {
    classification: "secure Node/Python real spatial integration",
    files: ["tests/spatial_localization_dataset.test.mjs"],
    dependencies: ["Node.js >=20", "project Python cv profile", "approved Perceive Site03 assets"],
    rawDatasetRequired: true
  },
  "iterator-unit": {
    classification: "Python metadata-aligned iterator unit",
    runner: "pytest",
    marker: "iterator_unit",
    files: ["tests/python/test_multi_camera_iterator.py"],
    dependencies: ["standard CPython 3.12 project .venv", "NumPy from the locked cv profile"],
    rawDatasetRequired: false
  },
  "iterator-synthetic": {
    classification: "Python bounded multi-camera iterator synthetic",
    runner: "pytest",
    marker: "iterator_synthetic",
    files: ["tests/python/test_multi_camera_iterator.py"],
    dependencies: ["standard CPython 3.12 project .venv", "NumPy from the locked cv profile"],
    rawDatasetRequired: false
  },
  "iterator-real": {
    classification: "secure real Site03 multi-camera iterator",
    files: ["tests/multi_camera_iterator_dataset.test.mjs"],
    dependencies: ["Node.js >=20", "project Python cv profile", "approved Perceive Site03 videos", "working FFmpeg and FFprobe"],
    rawDatasetRequired: true
  },
  "ground-truth": {
    classification: "publisher Ground Truth normalization and integration",
    files: ["tests/ground_truth.test.mjs", "tests/ground_truth_security.test.mjs", "tests/ground_truth_dataset.test.mjs"],
    dependencies: ["Node.js >=20", "approved Perceive Site03 publisher annotations"],
    rawDatasetRequired: true,
    requireNoSkips: true
  },
  "detector-unit": {
    classification: "Python person-detector unit",
    runner: "pytest",
    marker: "detector_unit",
    files: ["tests/python/test_person_detection.py"],
    dependencies: ["CPython 3.12", "NumPy and OpenCV from the locked cv profile"],
    rawDatasetRequired: false
  },
  "detector-security": {
    classification: "person-detector model and output security",
    files: ["tests/person_detection_security.test.mjs"],
    dependencies: ["Node.js >=20", "writable OS temporary directory"],
    rawDatasetRequired: false,
    requireNoSkips: true
  },
  "detector-real": {
    classification: "secure real Site03 person-detector integration",
    files: ["tests/person_detection_dataset.test.mjs"],
    dependencies: ["Node.js >=20", "project Python cv profile", "approved YOLOX-Tiny ONNX", "approved Site03 videos", "working FFmpeg and FFprobe"],
    rawDatasetRequired: true
  },
  "tracker-unit": {
    classification: "Python ByteTrack local-tracker unit",
    runner: "pytest",
    marker: "tracker_unit",
    files: ["tests/python/test_local_tracking.py"],
    dependencies: ["CPython 3.12", "NumPy from the locked cv profile"],
    rawDatasetRequired: false
  },
  "tracker-contract": {
    classification: "local-tracker replay and security contracts",
    files: ["tests/local_tracking.test.mjs", "tests/local_tracking_security.test.mjs"],
    dependencies: ["Node.js >=20", "npm dependencies from package-lock.json"],
    rawDatasetRequired: false,
    requireNoSkips: true
  },
  "geometry-adapter-unit": {
    classification: "Python perception-to-geometry unit",
    runner: "pytest", marker: "geometry_adapter_unit",
    files: ["tests/python/test_perception_geometry.py"],
    dependencies: ["CPython 3.12", "NumPy"], rawDatasetRequired: false
  },
  "geometry-adapter-contract": {
    classification: "perception-to-geometry contracts",
    files: ["tests/perception_geometry.test.mjs"],
    dependencies: ["Node.js >=20", "npm dependencies"], rawDatasetRequired: false
  },
  "geometry-adapter-security": {
    classification: "perception-to-geometry filesystem security",
    files: ["tests/perception_geometry_security.test.mjs"],
    dependencies: ["Node.js >=20"], rawDatasetRequired: false, requireNoSkips: true
  },
  "appearance-reid-unit": {
    classification: "Python OSNet appearance adapter unit",
    runner: "pytest", marker: "appearance_reid_unit",
    files: ["tests/python/test_appearance_reid.py"],
    dependencies: ["CPython 3.12", "NumPy", "OpenCV"], rawDatasetRequired: false
  },
  "appearance-reid-contract": {
    classification: "appearance contracts and security",
    files: ["tests/appearance_reid.test.mjs", "tests/appearance_reid_security.test.mjs"],
    dependencies: ["Node.js >=20"], rawDatasetRequired: false, requireNoSkips: true
  },
  "appearance-reid-real": {
    classification: "actual Site03 OSNet appearance integration",
    files: ["tests/appearance_reid_dataset.test.mjs"],
    dependencies: ["approved P1-05/P1-06 artifacts", "approved OSNet ONNX", "real Site03 videos"], rawDatasetRequired: true
  },
  "association-unit": {
    classification: "Python hybrid association analytical fixtures",
    runner: "pytest", marker: "association_unit",
    files: ["tests/python/test_multi_camera_association.py"],
    dependencies: ["CPython 3.12", "NumPy", "existing deterministic Hungarian assignment"], rawDatasetRequired: false
  },
  "association-contract": {
    classification: "association contracts and security",
    files: ["tests/multi_camera_association.test.mjs", "tests/multi_camera_association_security.test.mjs"],
    dependencies: ["Node.js >=20"], rawDatasetRequired: false, requireNoSkips: true
  },
  "association-real": {
    classification: "actual Site03 hybrid association integration",
    files: ["tests/multi_camera_association_dataset.test.mjs"],
    dependencies: ["accepted P1-05/P1-06/P1-07 artifacts", "accepted P1-08 baseline artifact"], rawDatasetRequired: true
  },
  "evaluation-unit": {
    classification: "evaluation analytical fixtures and contracts",
    files: ["tests/evaluation_harness.test.mjs"],
    dependencies: ["Node.js >=20", "existing Evaluation Result and Experiment Contract 1.0.0"], rawDatasetRequired: false
  },
  "evaluation-security": {
    classification: "evaluation artifact and filesystem security",
    files: ["tests/evaluation_harness_security.test.mjs"],
    dependencies: ["Node.js >=20", "filesystem symlink capability"], rawDatasetRequired: false, requireNoSkips: true
  },
  "evaluation-real": {
    classification: "actual accepted-artifact evaluation replay",
    files: ["tests/evaluation_harness_dataset.test.mjs"],
    dependencies: ["accepted P1-04 through P1-08 artifacts", "approved normalized publisher Ground Truth"], rawDatasetRequired: true
  },
  "vertical-slice": {
    classification: "P1-10 cross-module orchestration and failure-path integration",
    files: ["tests/vertical_slice.test.mjs"],
    dependencies: ["Node.js >=20", "writable OS temporary directory", "Git"],
    rawDatasetRequired: false
  },
  "fusion-unit": {
    classification: "P2-03 analytical fusion, continuity, uncertainty and contract fixtures",
    files: ["tests/global_trajectory_fusion.test.mjs"],
    dependencies: ["Node.js >=20", "Prediction Record 1.0.0 and 1.1.0"],
    rawDatasetRequired: false
  },
  "fusion-real": {
    classification: "P2-03 verified P1-10 saved-artifact integration",
    files: ["tests/global_trajectory_fusion_dataset.test.mjs"],
    dependencies: ["verified P1-10 post-commit evidence bundle"],
    rawDatasetRequired: true
  },
  "analytics-unit": {
    classification: "P2-04 analytical path, occupancy, zone, dwell, transition and contract fixtures",
    files: ["tests/anonymous_spatial_analytics.test.mjs"],
    dependencies: ["Node.js >=20", "Analytics Record 1.0.0"],
    rawDatasetRequired: false
  },
  "analytics-real": {
    classification: "P2-04 verified P2-03 saved-artifact integration",
    files: ["tests/anonymous_spatial_analytics_dataset.test.mjs"],
    dependencies: ["verified P2-03 corrective evidence bundle"],
    rawDatasetRequired: true
  },
  "replay-real": {
    classification: "P2-05 offline replay contracts, timeline, mode isolation, rendering geometry and verified evidence",
    files: ["tests/replay2d.test.mjs"],
    dependencies: ["verified P1-10, P2-03 and P2-04 saved evidence bundles"],
    rawDatasetRequired: true
  },
  dataset: {
    classification: "real-dataset integration",
    files: ["tests/phase0.test.mjs", "tests/video_inspection_dataset.test.mjs", "tests/video_decoding_dataset.test.mjs", "tests/calibration_dataset.test.mjs", "tests/spatial_localization_dataset.test.mjs", "tests/multi_camera_iterator_dataset.test.mjs", "tests/ground_truth_dataset.test.mjs", "tests/person_detection_dataset.test.mjs"],
    dependencies: ["Node.js >=20", "project Python cv profile", "approved Perceive Site03 raw assets", "working FFmpeg and FFprobe"],
    rawDatasetRequired: true
  },
  "physicalai-detection-node": { classification: "model-free detection contracts and saved synthetic replay", files: ["tests/physicalai_detection.test.mjs"], dependencies: ["Node.js >=20", "existing Python/NumPy/OpenCV"], rawDatasetRequired: false },
  "physicalai-detection-python": { classification: "hand-calculated detection metrics and stub mono adapter", runner: "pytest", marker: "physicalai_detection", files: ["tests/python/test_physicalai_detection.py"], dependencies: ["existing Python/NumPy/OpenCV"], rawDatasetRequired: false },
  "physicalai-detection-security": { classification: "detection authorization and artifact boundaries", files: ["tests/physicalai_detection_security.test.mjs"], dependencies: ["Node.js >=20", "existing Python"], rawDatasetRequired: false, requireNoSkips: true },
  "physicalai-contract": { classification: "NVIDIA source contracts and runtime binding", files: ["tests/physicalai_source.test.mjs"], dependencies: ["Node.js >=20", "existing Python/NumPy"], rawDatasetRequired: false },
  "physicalai-python": { classification: "NVIDIA parser, mono streaming and synthetic ByteTrack timing", runner: "pytest", marker: "physicalai_unit", files: ["tests/python/test_physicalai_source.py"], dependencies: ["existing Python/NumPy/FFmpeg"], rawDatasetRequired: true },
  "physicalai-security": { classification: "NVIDIA source isolation and bounded GT security", files: ["tests/physicalai_source_security.test.mjs"], dependencies: ["Node.js >=20"], rawDatasetRequired: false, requireNoSkips: true },
  contracts: {
    classification: "versioned prediction and experiment contracts",
    files: ["tests/contracts.test.mjs", "tests/contracts_security.test.mjs"],
    dependencies: ["Node.js >=20", "npm dependencies from package-lock.json"],
    rawDatasetRequired: false,
    requireNoSkips: true
  }
});

const MODES = Object.freeze({
  clean: ["unit", "synthetic", "environment", "security"],
  decoding: ["decoding-unit", "decoding-synthetic"],
  calibration: ["calibration-unit", "calibration-synthetic", "calibration-real"],
  spatial: ["spatial-unit", "spatial-synthetic", "spatial-real"],
  iterator: ["iterator-unit", "iterator-synthetic", "iterator-real"],
  "ground-truth": ["ground-truth"],
  detector: ["detector-unit", "detector-security", "detector-real"],
  tracker: ["tracker-unit", "tracker-contract"],
  "geometry-adapter": ["geometry-adapter-unit", "geometry-adapter-contract", "geometry-adapter-security"],
  "appearance-reid": ["appearance-reid-unit", "appearance-reid-contract", "appearance-reid-real"],
  association: ["association-unit", "association-contract", "association-real"],
  evaluation: ["evaluation-unit", "evaluation-security", "evaluation-real"],
  "vertical-slice": ["vertical-slice"],
  fusion: ["fusion-unit", "fusion-real"],
  analytics: ["analytics-unit", "analytics-real"],
  replay: ["replay-real"],
  "physicalai-detection": ["physicalai-detection-node", "physicalai-detection-python", "physicalai-detection-security"],
  physicalai: ["physicalai-contract", "physicalai-python", "physicalai-security"],
  all: ["physicalai-detection-node", "physicalai-detection-python", "physicalai-contract", "physicalai-python","unit", "synthetic", "environment", "security", "decoding-unit", "decoding-synthetic", "calibration-unit", "calibration-synthetic", "spatial-unit", "spatial-synthetic", "iterator-unit", "iterator-synthetic", "detector-unit", "tracker-unit", "tracker-contract", "geometry-adapter-unit", "geometry-adapter-contract", "appearance-reid-unit", "appearance-reid-contract", "appearance-reid-real", "association-unit", "association-contract", "association-real", "evaluation-unit", "evaluation-security", "evaluation-real", "vertical-slice", "fusion-unit", "fusion-real", "analytics-unit", "analytics-real", "replay-real", "dataset"]
});

function parseTapSummary(output) {
  const number = (label) => Number(new RegExp(`^# ${label} (\\d+)$`, "m").exec(output)?.[1] ?? 0);
  const duration = Number(/^# duration_ms ([0-9.]+)$/m.exec(output)?.[1] ?? 0);
  return {
    total: number("tests"),
    passed: number("pass"),
    failed: number("fail"),
    skipped: number("skipped"),
    duration_ms: duration
  };
}

function gitCommit(repoRoot) {
  const safeDirectory = repoRoot.replaceAll("\\", "/");
  const result = spawnSync("git", ["-c", `safe.directory=${safeDirectory}`, "rev-parse", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8"
  });
  return result.status === 0 ? result.stdout.trim() : "unavailable";
}

function rawDatasetAvailable(repoRoot) {
  try {
    const legacy = JSON.parse(fs.readFileSync(path.join(
      repoRoot,
      "datasets/manifests/perceive-site03-scenario007.json"
    ), "utf8"));
    const root = path.resolve(repoRoot, legacy.root);
    const required = [
      legacy.manifest_file,
      legacy.annotation_file,
      legacy.scene_calibration_file,
      ...legacy.cameras.flatMap((camera) => [camera.video, camera.calibration])
    ];
    return required.every((relativePath) => fs.existsSync(path.resolve(root, relativePath)));
  } catch {
    return false;
  }
}

function physicalAiPytestBase(repoRoot) {
  let generated = repoRoot;
  for (const segment of ["reports", "generated"]) {
    generated = path.join(generated, segment);
    if (!fs.existsSync(generated)) {
      try {
        fs.mkdirSync(generated);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    }
    const info = fs.lstatSync(generated);
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new Error("PhysicalAI fixture parent must be an unlinked project directory");
    }
  }
  return path.join(generated, `pytest-physicalai-${randomUUID()}`);
}

function runSuite(name, repoRoot) {
  const definition = SUITES[name];
  const started = performance.now();
  const pythonPath = process.env.SMARTSTORE_PYTHON || (process.platform === "win32"
    ? path.join(repoRoot, ".venv", "Scripts", "python.exe")
    : path.join(repoRoot, ".venv", "bin", "python"));
  const executable = definition.runner === "pytest" ? pythonPath : process.execPath;
  const prohibitedFiles = process.env.SMARTSTORE_FORBID_MODEL_INFERENCE === "1"
    ? definition.files.filter(file => ["tests/appearance_reid_dataset.test.mjs", "tests/person_detection_dataset.test.mjs"].includes(file)) : [];
  const activeFiles = definition.files.filter(file => !prohibitedFiles.includes(file));
  // The historical fixture producer authorizes generated output only inside its project.
  // Give pytest a fresh child path and leave the full project budget scan in force.
  const pytestBaseTemp = name === "physicalai-detection-python"
    ? physicalAiPytestBase(repoRoot)
    : null;
  const pytestTempArgs = pytestBaseTemp ? ["--basetemp", pytestBaseTemp] : [];
  const args = definition.runner === "pytest"
    ? ["-m", "pytest", "-q", "-m", definition.marker, ...pytestTempArgs, ...activeFiles]
    : ["--test", "--test-reporter=tap", ...activeFiles];
  const child = activeFiles.length === 0 ? {status:0,stdout:"",stderr:""} : spawnSync(executable, args, {
    cwd: repoRoot,
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" }
  });
  let tests;
  if (definition.runner === "pytest") {
    const output = `${child.stdout ?? ""}\n${child.stderr ?? ""}`;
    const count = (label) => Number(new RegExp(`(\\d+) ${label}`).exec(output)?.[1] ?? 0);
    const passed = count("passed");
    const failed = count("failed") + count("error(?:s)?");
    const skipped = count("skipped");
    tests = { total: passed + failed + skipped, passed, failed, skipped, duration_ms: Number((performance.now() - started).toFixed(3)) };
  } else {
    tests = parseTapSummary(child.stdout ?? "");
  }
  if (tests.duration_ms === 0) tests.duration_ms = Number((performance.now() - started).toFixed(3));
  const skippedSecurityChecks = definition.requireNoSkips ? tests.skipped : 0;
  const processFailed = child.status !== 0 || child.error || tests.failed > 0;
  return {
    suite_name: name,
    execution_root: repoRoot,
    ...(pytestBaseTemp ? { pytest_base_temp: pytestBaseTemp } : {}),
    classification: definition.classification,
    files: definition.files,
    executed_files: activeFiles,
    blocked_model_inference_files: prohibitedFiles,
    required_external_dependencies: definition.dependencies,
    raw_dataset_required: definition.rawDatasetRequired,
    platform_capabilities: name === "security"
      ? { real_symlink_and_junction_tests_required: true, executed_without_skips: tests.skipped === 0 }
      : null,
    ...tests,
    blocked_checks: skippedSecurityChecks + prohibitedFiles.length,
    exit_code: processFailed || skippedSecurityChecks > 0 || prohibitedFiles.length > 0 ? 1 : 0,
    diagnostics: prohibitedFiles.length > 0 ? `BLOCKED_UNAUTHORIZED_MODEL_INFERENCE: ${prohibitedFiles.join(", ")}. No inference process was launched for these files.` : processFailed
      ? `${child.error?.message ?? ""}\n${child.stdout ?? ""}\n${child.stderr ?? ""}`.trim().slice(0, 8000)
      : null
  };
}

function runManifestCheck(repoRoot) {
  const manifests = [
    "datasets/manifests/perceive-site03-scenario007.json",
    "datasets/examples/synthetic-monocular.json",
    "datasets/examples/synthetic-multicamera.json",
    "datasets/examples/synthetic-stereo.json",
    "datasets/manifests/physicalai-smartspaces-scene041.json"
  ];
  const started = performance.now();
  const child = spawnSync(process.execPath, [
    "scripts/validate_manifest_schema.mjs",
    "--scope",
    "semantic",
    "--json",
    ...manifests
  ], { cwd: repoRoot, encoding: "utf8", windowsHide: true });
  return {
    check_name: "tracked-manifest-metadata",
    scope: "structural and semantic; no physical assets",
    raw_dataset_required: false,
    duration_ms: Number((performance.now() - started).toFixed(3)),
    exit_code: child.status ?? 1,
    diagnostics: child.status === 0 ? null : `${child.stdout ?? ""}\n${child.stderr ?? ""}`.trim().slice(0, 8000)
  };
}

export function runTestMode(mode, { root = defaultRepoRoot } = {}) {
  const repoRoot = path.resolve(root);
  const suiteNames = SUITES[mode] ? [mode] : MODES[mode];
  if (!suiteNames) throw new Error(`Unknown test suite or mode '${mode}'.`);
  const suites = suiteNames.map((name) => runSuite(name, repoRoot));
  const checks = ["clean", "all"].includes(mode) ? [runManifestCheck(repoRoot)] : [];
  const summary = suites.reduce((result, suite) => ({
    total: result.total + suite.total,
    passed: result.passed + suite.passed,
    failed: result.failed + suite.failed,
    skipped: result.skipped + suite.skipped,
    blocked_checks: result.blocked_checks + suite.blocked_checks,
    duration_ms: result.duration_ms + suite.duration_ms
  }), { total: 0, passed: 0, failed: 0, skipped: 0, blocked_checks: 0, duration_ms: 0 });
  const exitCode = suites.some((suite) => suite.exit_code !== 0)
    || checks.some((check) => check.exit_code !== 0) ? 1 : 0;
  return {
    report_version: "1.0.0",
    mode,
    commit_hash: gitCommit(repoRoot),
    platform: { os: process.platform, architecture: process.arch, node: process.version },
    raw_dataset_available: rawDatasetAvailable(repoRoot),
    scope_statement: mode === "clean"
      ? "No real-dataset verification is included. Security acceptance requires zero skipped checks."
      : null,
    suites,
    checks,
    summary: { ...summary, duration_ms: Number(summary.duration_ms.toFixed(3)), exit_code: exitCode }
  };
}

function render(report) {
  const rows = report.suites.map((suite) =>
    `${suite.suite_name}: ${suite.passed}/${suite.total} passed, ${suite.failed} failed, ${suite.skipped} skipped, ${suite.blocked_checks} blocked, exit ${suite.exit_code}`
  );
  for (const check of report.checks) rows.push(`${check.check_name}: exit ${check.exit_code}`);
  return [
    `SmartStore test report (${report.mode})`,
    `Commit: ${report.commit_hash}`,
    `Raw dataset available: ${report.raw_dataset_available}`,
    ...rows,
    `TOTAL: ${report.summary.passed}/${report.summary.total} passed, ${report.summary.failed} failed, ${report.summary.skipped} skipped, ${report.summary.blocked_checks} blocked`,
    report.scope_statement ?? ""
  ].filter(Boolean).join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const args = process.argv.slice(2);
    const positional = args.filter((argument) => !argument.startsWith("-"));
    const unknown = args.filter((argument) => argument.startsWith("-") && argument !== "--json");
    if (positional.length > 1 || unknown.length > 0) throw new Error("Usage: run_test_suites.mjs [unit|synthetic|environment|security|decoding|calibration|spatial|iterator|ground-truth|contracts|detector|tracker|geometry-adapter|appearance-reid|dataset|clean|all] [--json]");
    const mode = positional[0] ?? "all";
    const report = runTestMode(mode);
    process.stdout.write(args.includes("--json") ? `${JSON.stringify(report, null, 2)}\n` : `${render(report)}\n`);
    for (const suite of report.suites) if (suite.diagnostics) process.stderr.write(`${suite.diagnostics}\n`);
    for (const check of report.checks) if (check.diagnostics) process.stderr.write(`${check.diagnostics}\n`);
    process.exitCode = report.summary.exit_code;
  } catch (error) {
    process.stderr.write(`Test suite error: ${error.message}\n`);
    process.exitCode = 2;
  }
}
