import fs from "node:fs";
import { issue, SEVERITY } from "../report.mjs";
import { resolveSecureAssetPath } from "../secure_path.mjs";

export const PERCEIVE_SITE03_PROFILE = Object.freeze({
  profile_id: "perceive-site03-scenario007",
  dataset_id: "perceive-multiview-retail-tracking",
  dataset_revision: "6cf0e10",
  site_id: "site03",
  scene_id: "site03_scene03",
  publisher_scene_revision_key: "site03_scene03_v1",
  mapping_evidence: "Tracked publisher source manifest and scene calibration inspected on 2026-11-28"
});

function profileIssue(code, entityType, entityId, jsonPath, message, remediation) {
  return issue({
    code,
    severity: SEVERITY.FAIL,
    layer: "physical",
    entityType,
    entityId,
    jsonPath,
    message,
    remediation
  });
}

function exactArray(left, right) {
  return Array.isArray(left) && Array.isArray(right)
    && left.length === right.length
    && left.every((value, index) => value === right[index]);
}

export function validatePerceiveSite03Profile(document, { canonicalRoot }) {
  const issues = [];
  const profile = PERCEIVE_SITE03_PROFILE;
  if (document.dataset.dataset_id !== profile.dataset_id
    || document.dataset.revision !== profile.dataset_revision
    || document.site.site_id !== profile.site_id
    || document.site.scene_id !== profile.scene_id) {
    issues.push(profileIssue(
      "PROFILE_IDENTITY_MISMATCH",
      "dataset",
      document.dataset.dataset_id,
      "/dataset",
      "Manifest identity does not match the explicitly selected Perceive Site03 profile.",
      "Select a matching dataset-specific profile; profiles are never chosen by fuzzy filename matching."
    ));
    return { issues };
  }

  const assets = new Map(document.assets.map((asset) => [asset.asset_id, asset]));
  const readJsonAsset = (assetId) => {
    const asset = assets.get(assetId);
    if (!asset) throw new Error(`Profile asset '${assetId}' is missing.`);
    const resolved = resolveSecureAssetPath({ canonicalRoot, relativePath: asset.relative_path });
    if (!resolved.exists) throw new Error(`Profile asset '${assetId}' is missing.`);
    return JSON.parse(fs.readFileSync(resolved.canonicalPath, "utf8"));
  };
  const resolveAsset = (assetId) => {
    const asset = assets.get(assetId);
    if (!asset) throw new Error(`Profile asset '${assetId}' is missing.`);
    const resolved = resolveSecureAssetPath({ canonicalRoot, relativePath: asset.relative_path });
    if (!resolved.exists) throw new Error(`Profile asset '${assetId}' is missing.`);
    return resolved.canonicalPath;
  };

  let sourceManifest;
  let scene;
  let annotation;
  try {
    sourceManifest = readJsonAsset("source-manifest");
    scene = readJsonAsset("scene-calibration");
    annotation = readJsonAsset("ground-truth");
  } catch (error) {
    issues.push(profileIssue(
      "PROFILE_ASSET_READ_FAILED",
      "dataset",
      document.dataset.dataset_id,
      "/assets",
      error.message,
      "Restore the exact publisher JSON assets inside the authorized root."
    ));
    return { issues };
  }

  if (sourceManifest["scene-key"] !== document.site.scene_id) {
    issues.push(profileIssue("SOURCE_SCENE_MISMATCH", "dataset", document.dataset.dataset_id, "/site/scene_id", "Publisher source manifest scene key does not exactly match the normalized scene ID.", "Use exact scene identity; prefix and substring matches are forbidden."));
  }
  if (scene["scene-key"] !== profile.publisher_scene_revision_key) {
    issues.push(profileIssue("SCENE_REVISION_MISMATCH", "dataset", document.dataset.dataset_id, "/site/scene_revision", `Publisher scene key '${scene["scene-key"]}' does not exactly match mapped key '${profile.publisher_scene_revision_key}'.`, "Review publisher revision evidence; do not add a fuzzy alias."));
  }
  if (scene["cad-model-key"] !== "") {
    issues.push(profileIssue("UNEXPECTED_SITE03_CAD", "dataset", document.dataset.dataset_id, "/spatial_assets", "Publisher Site03 scene unexpectedly declares CAD; the tracked profile expects none.", "Audit the publisher revision before attaching any layout."));
  }

  const declaredCameraIds = document.cameras.map((camera) => camera.camera_id);
  const sourceCameraIds = sourceManifest.videos?.map((video) => video.camera) ?? [];
  if (!exactArray(sourceCameraIds, declaredCameraIds)) {
    issues.push(profileIssue("PROFILE_CAMERA_ORDER_MISMATCH", "dataset", document.dataset.dataset_id, "/cameras", "Camera IDs/order differ from the publisher testcase manifest.", "Preserve exact publisher camera membership and order."));
  }
  if (!exactArray(scene["bcam-keys"], declaredCameraIds)) {
    issues.push(profileIssue("PROFILE_SCENE_CAMERA_MISMATCH", "dataset", document.dataset.dataset_id, "/cameras", "Camera IDs/order differ from the exact publisher scene revision.", "Use the cameras listed by the mapped scene revision."));
  }

  const streamByCamera = new Map(document.video_streams.map((stream) => [stream.camera_ref, stream]));
  for (const sourceVideo of sourceManifest.videos ?? []) {
    const stream = streamByCamera.get(sourceVideo.camera);
    const fps = typeof stream?.frame_rate === "number"
      ? stream.frame_rate
      : stream?.frame_rate?.numerator / stream?.frame_rate?.denominator;
    if (!stream || fps !== sourceVideo.fps) {
      issues.push(profileIssue("PROFILE_FPS_MISMATCH", "camera", sourceVideo.camera, "/video_streams", "Normalized stream FPS does not match publisher-declared FPS.", "Retain the publisher value without rounding or substitution."));
    }
    if (sourceVideo.timestamp !== sourceManifest.epoch) {
      issues.push(profileIssue("PROFILE_TIMESTAMP_MISMATCH", "camera", sourceVideo.camera, "/video_streams", "Publisher video timestamp differs from the testcase epoch.", "Do not claim synchronization when publisher timestamps differ."));
    }
  }

  const world = document.coordinate_systems?.find((coordinate) => coordinate.coordinate_system_id === "world");
  const tracks = annotation.track_results;
  if (!tracks || tracks.tracks?.length === 0) {
    issues.push(profileIssue("PROFILE_GROUND_TRUTH_EMPTY", "ground_truth", "ground-truth:floor-trajectories", "/ground_truth", "Publisher floor-track annotation is empty or malformed.", "Use the exact publisher annotation file."));
  }
  if (world?.grid && tracks) {
    if (world.grid.resolution !== tracks["hist-sz"]
      || !exactArray(world.grid.origin, tracks["top-left"])
      || !exactArray(world.grid.size, [tracks.width, tracks.height])) {
      issues.push(profileIssue("PROFILE_GRID_MISMATCH", "coordinate_system", "world", "/coordinate_systems", "Normalized grid does not exactly match publisher ground truth.", "Preserve publisher grid resolution, origin, width, and height."));
    }
  }
  const referenceFps = document.video_streams[0]
    ? (typeof document.video_streams[0].frame_rate === "number"
        ? document.video_streams[0].frame_rate
        : document.video_streams[0].frame_rate.numerator / document.video_streams[0].frame_rate.denominator)
    : null;
  if (tracks && referenceFps && Math.abs(tracks["frame-duration"] - 1 / referenceFps) > 1e-5) {
    issues.push(profileIssue("PROFILE_GROUND_TRUTH_TIMEBASE_MISMATCH", "ground_truth", "ground-truth:floor-trajectories", "/ground_truth", "Publisher ground-truth frame duration does not match the normalized stream FPS within 1e-5 seconds.", "Preserve exact publisher timebase metadata; do not force an approximate match."));
  }

  document.cameras.forEach((camera, index) => {
    try {
      const videoPath = resolveAsset(`video:${camera.camera_id}`);
      const descriptor = fs.openSync(videoPath, "r");
      try {
        const header = Buffer.alloc(12);
        const bytesRead = fs.readSync(descriptor, header, 0, header.length, 0);
        if (bytesRead < 12 || !header.subarray(4, 12).toString("ascii").includes("ftyp")) {
          issues.push(profileIssue("PROFILE_MP4_HEADER_INVALID", "camera", camera.camera_id, `/cameras/${index}`, "Video does not contain the expected ISO BMFF ftyp header.", "Restore the exact publisher MP4; full decoding remains outside P0-04."));
        }
      } finally {
        fs.closeSync(descriptor);
      }
    } catch (error) {
      issues.push(profileIssue("PROFILE_VIDEO_READ_FAILED", "camera", camera.camera_id, `/cameras/${index}`, error.message, "Restore the exact publisher video inside the authorized root."));
    }
    let calibration;
    try {
      calibration = readJsonAsset(`calibration:${camera.camera_id}`);
    } catch (error) {
      issues.push(profileIssue("PROFILE_CALIBRATION_READ_FAILED", "camera", camera.camera_id, `/cameras/${index}`, error.message, "Restore the exact publisher calibration JSON."));
      return;
    }
    if (String(calibration["camera-id"]).toUpperCase() !== camera.camera_id.toUpperCase()) {
      issues.push(profileIssue("PROFILE_CALIBRATION_CAMERA_MISMATCH", "camera", camera.camera_id, `/cameras/${index}`, "Embedded calibration camera ID does not match the profile camera.", "Do not attach another camera's calibration."));
    }
    if (calibration.sensor0?.model !== "polynomial<8>" || calibration.sensor1?.model !== "polynomial<8>") {
      issues.push(profileIssue("PROFILE_LENS_MODEL_MISMATCH", "camera", camera.camera_id, `/cameras/${index}`, "Perceive profile expects two publisher polynomial<8> sensor models.", "Keep this rule inside the Perceive profile; do not generalize it."));
    }
    if (!(calibration.baseline > 0.1 && calibration.baseline < 0.2)) {
      issues.push(profileIssue("PROFILE_BASELINE_OUT_OF_RANGE", "camera", camera.camera_id, `/cameras/${index}`, "Perceive calibration baseline is outside the audited 0.1–0.2 metre profile range.", "Investigate the publisher calibration revision; do not clamp or normalize it."));
    }
  });
  return { issues };
}
