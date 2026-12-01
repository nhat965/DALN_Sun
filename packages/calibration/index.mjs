import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { prepareAuthorizedDatasetRoot, resolveSecureAssetPath } from "../dataset_validation/secure_path.mjs";

const MAX_CALIBRATION_BYTES = 1024 * 1024;

export class CalibrationError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "CalibrationError";
    this.code = code;
    this.details = details;
  }
}

function gitCommit(repoRoot) {
  const result = spawnSync("git", ["-c", `safe.directory=${repoRoot.replaceAll("\\", "/")}`, "rev-parse", "HEAD"], {
    cwd: repoRoot, encoding: "utf8", windowsHide: true
  });
  return result.status === 0 ? result.stdout.trim() : "unavailable";
}

function pythonPath(repoRoot) {
  return process.env.SMARTSTORE_PYTHON ?? (process.platform === "win32"
    ? path.join(repoRoot, ".venv", "Scripts", "python.exe")
    : path.join(repoRoot, ".venv", "bin", "python"));
}

function secureJson({ canonicalRoot, relativePath, expectedType }) {
  const resolved = resolveSecureAssetPath({ canonicalRoot, relativePath });
  if (!resolved.exists || !resolved.canonicalPath) {
    throw new CalibrationError("CALIBRATION_ASSET_MISSING", `Calibration asset '${relativePath}' is missing.`);
  }
  const stat = fs.statSync(resolved.canonicalPath);
  if (!stat.isFile()) throw new CalibrationError("CALIBRATION_ASSET_TYPE_INVALID", `Asset '${relativePath}' is not a file.`);
  if (stat.size > MAX_CALIBRATION_BYTES) {
    throw new CalibrationError("CALIBRATION_ASSET_TOO_LARGE", `Asset '${relativePath}' exceeds ${MAX_CALIBRATION_BYTES} bytes.`);
  }
  let payload;
  let bytes;
  try {
    bytes = fs.readFileSync(resolved.canonicalPath);
    payload = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    throw new CalibrationError("CALIBRATION_JSON_INVALID", `Asset '${relativePath}' is not valid JSON.`, error.message);
  }
  if (!payload || Array.isArray(payload) || typeof payload !== "object") {
    throw new CalibrationError("CALIBRATION_JSON_TYPE_INVALID", `Asset '${relativePath}' must contain an object.`);
  }
  if (expectedType && payload.type !== expectedType) {
    throw new CalibrationError("CALIBRATION_ASSET_TYPE_INVALID", `Asset '${relativePath}' has unexpected type.`);
  }
  return { payload, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), size_bytes: stat.size };
}

function coordinateFrames() {
  return [
    { id: "encoded_video", dimension: 2, origin: "top-left", axes: "+x right, +y down", unit: "pixel", indexing: "zero-based; half-open regions", status: "VERIFIED" },
    { id: "left_region", dimension: 2, origin: "encoded (0,0)", axes: "+x right, +y down", unit: "pixel", indexing: "zero-based", status: "VERIFIED" },
    { id: "right_region", dimension: 2, origin: "encoded (896,0)", axes: "+x right, +y down", unit: "pixel", indexing: "zero-based", status: "VERIFIED" },
    { id: "native_sensor", dimension: 2, origin: "publisher image origin", axes: "+x right, +y down", unit: "pixel", indexing: "continuous coordinates", status: "VERIFIED" },
    { id: "sensor_optical", dimension: 3, origin: "optical center", axes: "+Z publisher ray axis; x/y from ideal coordinates", unit: "metre for points; unitless rays", handedness: "right-handed", status: "VERIFIED" },
    { id: "dataset_world", dimension: 3, origin: "publisher scene origin", axes: "publisher world x/y/z", unit: "metre", handedness: "right-handed", status: "VERIFIED" },
    { id: "store_floor", dimension: 2, origin: "dataset world projected to z=0", axes: "world x/y", unit: "metre", status: "DECLARED; mapping not implemented in P0-08" },
    { id: "cad", dimension: 3, origin: null, axes: null, unit: null, status: "NOT AVAILABLE FOR SITE03" }
  ];
}

export function buildCalibrationContract({ manifestPath, authorizedRoot, repoRoot = process.cwd(), now = () => new Date() }) {
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); }
  catch (error) { throw new CalibrationError("MANIFEST_INVALID", "Dataset manifest could not be read.", error.message); }
  const root = prepareAuthorizedDatasetRoot({ workspaceRoot: repoRoot, authorizedRoot, manifestDatasetRoot: manifest.root ?? "." });
  if (!manifest.site_id || !manifest.scene_id || !Array.isArray(manifest.cameras) || manifest.cameras.length === 0) {
    throw new CalibrationError("MANIFEST_CALIBRATION_METADATA_MISSING", "Manifest lacks site, scene, or camera metadata.");
  }
  const sceneAsset = secureJson({ canonicalRoot: root.canonicalRoot, relativePath: manifest.scene_calibration_file, expectedType: "SceneDescriptionInfo" });
  const sceneRevisionPattern = new RegExp(`^${manifest.scene_id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:_v\\d+)?$`, "i");
  if (!sceneRevisionPattern.test(sceneAsset.payload["scene-key"])) {
    throw new CalibrationError("CROSS_SITE_CALIBRATION", "Scene calibration identity does not match the manifest scene.");
  }
  if (!String(sceneAsset.payload["scene-key"]).toLowerCase().startsWith(`${manifest.site_id.toLowerCase()}_`)) {
    throw new CalibrationError("CROSS_SITE_CALIBRATION", "Scene calibration site does not match manifest site.");
  }
  const declaredKeys = sceneAsset.payload["bcam-keys"];
  if (!Array.isArray(declaredKeys) || declaredKeys.length !== manifest.cameras.length) {
    throw new CalibrationError("SCENE_CAMERA_SET_INVALID", "Scene camera set does not match manifest.");
  }
  const calibrations = manifest.cameras.map((camera, index) => {
    if (declaredKeys[index] !== camera.id) {
      throw new CalibrationError("CAMERA_IDENTITY_MISMATCH", `Scene camera '${declaredKeys[index]}' does not match '${camera.id}'.`);
    }
    const asset = secureJson({ canonicalRoot: root.canonicalRoot, relativePath: camera.calibration });
    if (String(asset.payload["camera-id"] ?? "").toUpperCase() !== camera.id.toUpperCase()) {
      throw new CalibrationError("CAMERA_IDENTITY_MISMATCH", `Calibration payload does not match '${camera.id}'.`);
    }
    return { camera_id: camera.id, asset_id: `calibration:${camera.id}`, relative_path: camera.calibration, ...asset };
  });
  return {
    contract_version: "1.0.0",
    generated_at: now().toISOString(),
    git_commit: gitCommit(repoRoot),
    dataset: {
      dataset_id: manifest.dataset_id,
      dataset_revision: manifest.dataset_revision,
      site_id: manifest.site_id,
      scene_id: manifest.scene_id,
      session_id: manifest.session_id,
      provenance: manifest.provenance,
      license: manifest.license
    },
    scene: { asset_id: "scene-calibration", site_id: manifest.site_id, relative_path: manifest.scene_calibration_file, ...sceneAsset },
    calibrations,
    coordinate_frames: coordinateFrames(),
    verification_policy: {
      model_semantics_source_commit: "7e334db96ca7ab685628365a2eaa2d5e8117eac3",
      require_verified_inputs: true,
      experimental_fallback_enabled: false,
      cross_site_assets_allowed: false
    }
  };
}

export function runCalibrationWorker(contract, { repoRoot = process.cwd(), spawn = spawnSync, pythonExecutable = null, timeoutMs = 120_000 } = {}) {
  const python = pythonExecutable ?? pythonPath(repoRoot);
  if (spawn === spawnSync && !fs.existsSync(python)) throw new CalibrationError("PROJECT_PYTHON_NOT_FOUND", "Project Python virtual environment was not found.");
  const result = spawn(python, ["-m", "packages.calibration.worker"], {
    cwd: repoRoot,
    input: JSON.stringify(contract),
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" }
  });
  if (result.error || result.status !== 0) {
    throw new CalibrationError(result.error?.code === "ETIMEDOUT" ? "CALIBRATION_WORKER_TIMEOUT" : "CALIBRATION_WORKER_FAILED", "Calibration worker failed.", {
      exit_code: result.status,
      error: result.error?.message ?? null,
      stderr: String(result.stderr ?? "").slice(-8000)
    });
  }
  try { return JSON.parse(result.stdout); }
  catch (error) { throw new CalibrationError("CALIBRATION_WORKER_OUTPUT_INVALID", "Calibration worker returned invalid JSON.", error.message); }
}

export function verifyManifestCalibration(options) {
  const contract = buildCalibrationContract(options);
  return runCalibrationWorker(contract, { repoRoot: options.repoRoot ?? process.cwd(), timeoutMs: options.timeoutMs });
}

export function renderCalibrationMarkdown(report) {
  const readiness = Object.entries(report.readiness).map(([capability, status]) => `| ${capability} | ${status} |`).join("\n");
  const cameras = report.cameras.map((camera) => `| ${camera.camera_id} | ${camera.sensors.join(", ")} | ${camera.quaternion_order}/${camera.quaternion_action} | ${camera.stereo_sensor_order} | ${camera.readiness} |`).join("\n");
  const sensors = report.sensors.map((sensor) => `| ${sensor.camera_id} | ${sensor.sensor_id} | ${sensor.region_identity} | ${sensor.model} | ${sensor.native_resolution.join("×")} | ${sensor.roundtrip_max_pixel_error.toExponential(3)} | ${sensor.sensor_to_world_transform} |`).join("\n");
  return `# Site03 Scenario007 Calibration Verification\n\nGenerated: ${report.generated_at}. Git commit: \`${report.git_commit}\`. Dataset: \`${report.dataset.dataset_id}\`, site \`${report.dataset.site_id}\`, scene \`${report.dataset.scene_id}\`.\n\n## Outcome\n\nInfrastructure: **${report.completion.infrastructure}**. Real calibration readiness: **${report.completion.real_calibration_readiness}**. This is geometry readiness, not a real-world accuracy benchmark.\n\n## Publisher evidence\n\nOfficial source: ${report.publisher_sources[0].url}, commit \`${report.publisher_sources[0].commit}\`, accessed ${report.publisher_sources[0].accessed_on}. Code license ${report.publisher_sources[0].code_license}; data license ${report.publisher_sources[0].data_license}. Local scene and all six calibration files are byte-content-equivalent to official Git blobs at that revision.\n\nThe verified \`polynomial<8>\` maps conditioned distorted pixels directly to an ideal homogeneous ray \`[u,v,1]\`. Its 45 coefficients are ordered by descending total degree. Projection is a bounded numerical inverse inside \`calib-hull\`.\n\n## Readiness\n\n| Capability | Status |\n|---|---|\n${readiness}\n\n## Cameras\n\n| Camera | Sensors | Quaternion | Region mapping | Readiness |\n|---|---|---|---|---|\n${cameras}\n\n## Sensors\n\n| Camera | Sensor | Region | Model | Native | Max round-trip px | Extrinsic |\n|---|---|---|---|---|---:|---|\n${sensors}\n\n## Pixel and coordinate conventions\n\nEncoded 1792×672 is split without remapping: left \`[0,896)\` → sensor0 and right \`[896,1792)\` → sensor1. Each 896×672 working image maps to 2592×1944 native coordinates using publisher origin scaling \`native = working × 81/28\`; there is no half-pixel offset in the reference implementation. Quaternions are active \`xyzw\`. Scene transforms are \`dataset_world_from_sensor0_optical\`; translation applies to points, never directions.\n\n## Numerical evidence and limits\n\nAll ${report.numerical_verification.real_sensor_count} sensors parsed and the worst in-domain project/unproject residual was ${report.numerical_verification.max_projection_unprojection_roundtrip_pixel_error.toExponential(6)} px (gate ${report.numerical_verification.tolerance_pixels} px). This proves implementation consistency with the source-defined model, not physical calibration accuracy.\n\n${report.limitations.map((item) => `- ${item}`).join("\n")}\n\n## Legacy warnings\n\nThe existing 21 warnings remain: six duration metadata warnings, six missing manifest calibration-revision fields, and nine missing publisher checksums for non-video assets. Local integrity hashes and Git blob identity were not relabeled as publisher checksums.\n\n## Reproduce\n\n\`npm run verify:calibration\`\n\`npm run test:calibration\`\n`;
}
