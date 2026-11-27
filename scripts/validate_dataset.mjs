import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function sha256(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function check(condition, code, message, checks) {
  checks.push({ code, ok: Boolean(condition), message });
}

export function validateDataset(manifestPath = "datasets/manifests/perceive-site03-scenario007.json") {
  const workspace = process.cwd();
  const manifest = JSON.parse(fs.readFileSync(path.resolve(workspace, manifestPath), "utf8"));
  const root = path.resolve(workspace, manifest.root);
  const checks = [];
  const resolveAsset = (relativePath) => path.resolve(root, relativePath);

  check(manifest.provenance === "real_privacy_processed", "provenance", "Real data is explicitly privacy processed", checks);
  check(manifest.layout.cad_file === null, "cad_site_consistency", "No unrelated CAD is attached to site03", checks);

  const sourceManifestPath = resolveAsset(manifest.manifest_file);
  const annotationPath = resolveAsset(manifest.annotation_file);
  const scenePath = resolveAsset(manifest.scene_calibration_file);
  for (const [code, filePath] of [["source_manifest", sourceManifestPath], ["annotation", annotationPath], ["scene", scenePath]]) {
    check(fs.existsSync(filePath), code, `${path.relative(workspace, filePath)} exists`, checks);
  }

  if (![sourceManifestPath, annotationPath, scenePath].every(fs.existsSync)) {
    return { ok: false, checks };
  }

  const sourceManifest = JSON.parse(fs.readFileSync(sourceManifestPath, "utf8"));
  const annotation = JSON.parse(fs.readFileSync(annotationPath, "utf8"));
  const scene = JSON.parse(fs.readFileSync(scenePath, "utf8"));
  const sourceCameraIds = sourceManifest.videos.map((video) => video.camera);
  const declaredCameraIds = manifest.cameras.map((camera) => camera.id);
  const sceneCameraIds = scene["bcam-keys"];

  check(sourceManifest["scene-key"] === manifest.scene_id, "scene_id", "Source manifest matches declared scene", checks);
  check(scene["scene-key"].startsWith(manifest.scene_id), "scene_calibration_id", "Scene calibration belongs to declared scene revision", checks);
  check(JSON.stringify(sourceCameraIds) === JSON.stringify(declaredCameraIds), "camera_manifest", "Camera order matches source manifest", checks);
  check(JSON.stringify(sceneCameraIds) === JSON.stringify(declaredCameraIds), "camera_scene", "Camera order matches scene calibration", checks);
  check(new Set(declaredCameraIds).size === declaredCameraIds.length, "camera_unique", "Camera IDs are unique", checks);
  check(sourceManifest.videos.every((video) => video.fps === manifest.timebase.fps), "fps", "Every source video declares 15 FPS", checks);
  check(sourceManifest.videos.every((video) => video.timestamp === sourceManifest.epoch), "sync_epoch", "All videos share the anonymized epoch", checks);
  check(scene["cad-model-key"] === "", "no_site03_cad", "Publisher scene explicitly has an empty CAD model key", checks);

  const tracks = annotation.track_results;
  check(tracks.tracks.length > 0, "ground_truth_tracks", `${tracks.tracks.length} floor tracks are present`, checks);
  check(Math.abs(tracks["frame-duration"] - 1 / manifest.timebase.fps) < 1e-5, "ground_truth_timebase", "Ground-truth timebase matches video FPS", checks);
  check(tracks["hist-sz"] === manifest.coordinates.grid_cell_m, "grid_cell", "Ground-truth grid cell matches manifest", checks);
  check(JSON.stringify(tracks["top-left"]) === JSON.stringify(manifest.coordinates.grid_top_left_m), "grid_origin", "Ground-truth grid origin matches manifest", checks);
  check(tracks.width === manifest.coordinates.grid_size[0] && tracks.height === manifest.coordinates.grid_size[1], "grid_size", "Ground-truth grid dimensions match manifest", checks);

  for (const camera of manifest.cameras) {
    const videoPath = resolveAsset(camera.video);
    const calibrationPath = resolveAsset(camera.calibration);
    check(fs.existsSync(videoPath), `video:${camera.id}`, `${camera.id} video exists`, checks);
    check(fs.existsSync(calibrationPath), `calibration:${camera.id}`, `${camera.id} calibration exists`, checks);
    if (fs.existsSync(videoPath)) {
      const header = fs.readFileSync(videoPath).subarray(4, 12).toString("ascii");
      check(header.includes("ftyp"), `mp4:${camera.id}`, `${camera.id} is an ISO BMFF/MP4 file`, checks);
      check(sha256(videoPath) === camera.sha256, `sha256:${camera.id}`, `${camera.id} matches publisher LFS SHA-256`, checks);
    }
    if (fs.existsSync(calibrationPath)) {
      const calibration = JSON.parse(fs.readFileSync(calibrationPath, "utf8"));
      check(calibration["camera-id"].toUpperCase() === camera.id.toUpperCase(), `calibration_id:${camera.id}`, `${camera.id} calibration ID matches`, checks);
      check(calibration.sensor0.model === "polynomial<8>" && calibration.sensor1.model === "polynomial<8>", `lens_model:${camera.id}`, `${camera.id} declares two polynomial fisheye sensors`, checks);
      check(calibration.baseline > 0.1 && calibration.baseline < 0.2, `stereo_baseline:${camera.id}`, `${camera.id} stereo baseline is plausible in metres`, checks);
    }
  }

  return { ok: checks.every((item) => item.ok), dataset_id: manifest.dataset_id, site_id: manifest.site_id, session_id: manifest.session_id, checks };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const result = validateDataset(process.argv[2]);
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}
