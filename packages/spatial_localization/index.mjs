import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { buildCalibrationContract } from "../calibration/index.mjs";
import { prepareAuthorizedDatasetRoot, resolveSecureAssetPath } from "../dataset_validation/secure_path.mjs";

const MAX_ANNOTATION_BYTES = 16 * 1024 * 1024;

export class SpatialLocalizationError extends Error {
  constructor(code, message, details = null) {
    super(message); this.name = "SpatialLocalizationError"; this.code = code; this.details = details;
  }
}

function projectPython(repoRoot) {
  return process.env.SMARTSTORE_PYTHON ?? (process.platform === "win32" ? path.join(repoRoot, ".venv", "Scripts", "python.exe") : path.join(repoRoot, ".venv", "bin", "python"));
}

function secureJson(canonicalRoot, relativePath) {
  const resolved = resolveSecureAssetPath({ canonicalRoot, relativePath });
  if (!resolved.exists || !resolved.canonicalPath) throw new SpatialLocalizationError("SPATIAL_ASSET_MISSING", `Asset '${relativePath}' is missing.`);
  const stat = fs.statSync(resolved.canonicalPath);
  if (!stat.isFile() || stat.size > MAX_ANNOTATION_BYTES) throw new SpatialLocalizationError("SPATIAL_ASSET_INVALID", `Asset '${relativePath}' has an invalid type or size.`);
  try { return JSON.parse(fs.readFileSync(resolved.canonicalPath, "utf8")); }
  catch (error) { throw new SpatialLocalizationError("SPATIAL_JSON_INVALID", `Asset '${relativePath}' is not valid JSON.`, error.message); }
}

function exactArray(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

export function buildSpatialContract({ manifestPath, authorizedRoot, repoRoot = process.cwd(), now = () => new Date() }) {
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); }
  catch (error) { throw new SpatialLocalizationError("MANIFEST_INVALID", "Dataset manifest could not be read.", error.message); }
  const calibration = buildCalibrationContract({ manifestPath, authorizedRoot, repoRoot, now });
  if (manifest.site_id !== "site03" || manifest.scene_id !== "site03_scene03") throw new SpatialLocalizationError("CROSS_SITE_CONSTRAINT", "P0-09 constraint is Site03-only.");
  const root = prepareAuthorizedDatasetRoot({ workspaceRoot: repoRoot, authorizedRoot, manifestDatasetRoot: manifest.root ?? "." });
  const groundTruth = secureJson(root.canonicalRoot, manifest.annotation_file);
  const tracks = groundTruth.track_results;
  const scene = calibration.scene.payload;
  const coordinates = manifest.coordinates;
  const expectedBounds = [-6, -3, 3, 10];
  if (!exactArray(scene["hist-aabb"], expectedBounds) || !exactArray(manifest.layout?.floor_extent_m, expectedBounds)) throw new SpatialLocalizationError("FLOOR_EXTENT_MISMATCH", "Scene and manifest histogram extents differ.");
  if (coordinates?.world_unit !== "metre" || coordinates?.ground_plane !== "z=0") throw new SpatialLocalizationError("CONSTRAINT_METADATA_INVALID", "Manifest must explicitly declare the Site03 publisher z=0 plane in metres.");
  if (tracks?.["hist-sz"] !== coordinates.grid_cell_m || !exactArray(tracks?.["top-left"], coordinates.grid_top_left_m) || !exactArray([tracks?.width, tracks?.height], coordinates.grid_size)) throw new SpatialLocalizationError("GRID_METADATA_MISMATCH", "Ground-truth and manifest grid metadata differ.");
  if (scene["cad-model-key"] || Object.keys(scene["known-planes"] ?? {}).length !== 0) throw new SpatialLocalizationError("CONSTRAINT_PROVENANCE_UNEXPECTED", "Site03 evidence unexpectedly declares CAD or known planes.");
  return {
    contract_version: "1.0.0", generated_at: now().toISOString(), calibration,
    constraint: {
      constraint_id: "site03_scene03_v1:publisher-localization-plane-z0",
      revision: "prcv-multiview:7e334db96ca7ab685628365a2eaa2d5e8117eac3",
      site_id: "site03", scene_id: "site03_scene03", semantic_type: "publisher_localization_plane",
      physical_floor_claim: "NOT VERIFIED", frame: "dataset_world", unit: "metre",
      equation: "n dot p + offset = 0", normal: [0, 0, 1], offset: 0,
      valid_region_xy: expectedBounds, verified: true,
      provenance: {
        asset_classification: "real_privacy_processed",
        scene_asset: manifest.scene_calibration_file,
        annotation_asset: manifest.annotation_file,
        publisher_source_commit: "7e334db96ca7ab685628365a2eaa2d5e8117eac3",
        source_symbol: "FloorHistogram::unproject_hist_xyz",
        evidence_scope: "publisher computational localization/grid semantics only"
      },
      grid: { top_left_xy: tracks["top-left"], cell_size_m: tracks["hist-sz"], width: tracks.width, height: tracks.height }
    },
    independent_evidence_inventory: { matched_pixel_world_correspondences: 0, per_camera_boxes: false, surveyed_landmarks: false }
  };
}

export function runSpatialWorker(contract, { repoRoot = process.cwd(), spawn = spawnSync, pythonExecutable = null, timeoutMs = 120_000 } = {}) {
  const python = pythonExecutable ?? projectPython(repoRoot);
  if (spawn === spawnSync && !fs.existsSync(python)) throw new SpatialLocalizationError("PROJECT_PYTHON_NOT_FOUND", "Project Python virtual environment was not found.");
  const result = spawn(python, ["-m", "packages.spatial_localization.worker"], { cwd: repoRoot, input: JSON.stringify(contract), encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true, env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" } });
  if (result.error || result.status !== 0) throw new SpatialLocalizationError(result.error?.code === "ETIMEDOUT" ? "SPATIAL_WORKER_TIMEOUT" : "SPATIAL_WORKER_FAILED", "Spatial worker failed.", { exit_code: result.status, stderr: String(result.stderr ?? "").slice(-8000) });
  try { return JSON.parse(result.stdout); }
  catch (error) { throw new SpatialLocalizationError("SPATIAL_WORKER_OUTPUT_INVALID", "Spatial worker returned invalid JSON.", error.message); }
}

export function verifyManifestSpatial(options) {
  return runSpatialWorker(buildSpatialContract(options), { repoRoot: options.repoRoot ?? process.cwd(), timeoutMs: options.timeoutMs });
}

export function renderSpatialMarkdown(report) {
  const statuses = Object.entries(report.coverage.statuses).map(([name, count]) => `| ${name} | ${count} |`).join("\n");
  const readiness = Object.entries(report.readiness).map(([name, status]) => `| ${name} | ${status} |`).join("\n");
  return `# Site03 Scenario007 Spatial Localization Verification\n\nGenerated: ${report.generated_at}. Git commit: \`${report.git_commit}\`.\n\n## Outcome\n\nThe explicit publisher localization constraint and P0-08 pixel-to-world-ray chain are **${report.completion.real_constraint_chain}**. Physical floor/localization accuracy is **${report.completion.physical_accuracy}**.\n\nThe constraint \`${report.constraint.constraint_id}\` is \`n=[0,0,1], offset=0\` in \`dataset_world\` metres, limited to XY ${JSON.stringify(report.constraint.valid_region_xy)}. It represents publisher computational localization/grid semantics and is not an independently surveyed physical floor.\n\n## Coverage\n\n${report.coverage.valid_intersections}/${report.coverage.sensor_count} sensor-center rays produced an in-region forward intersection across ${report.coverage.camera_count} cameras. These samples prove executable coverage only.\n\n| Status | Count |\n|---|---:|\n${statuses}\n\n## Readiness\n\n| Capability | Status |\n|---|---|\n${readiness}\n\n## Independent evidence\n\n**${report.independent_spatial_evidence.result}** (${report.independent_spatial_evidence.sample_count} samples). ${report.independent_spatial_evidence.reason}\n\nNeeded: ${report.independent_spatial_evidence.data_needed}\n\n## Limits\n\n${report.limitations.map((item) => `- ${item}`).join("\n")}\n\n## Reproduce\n\n\`npm run verify:spatial\`\n\`npm run test:spatial\`\n`;
}
