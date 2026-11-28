import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { validatePerceiveSite03Profile } from "../packages/dataset_validation/profiles/perceive_site03.mjs";

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value)}\n`, "utf8");
}

function withProfileFixture(sceneKey, callback) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-profile-"));
  const cameraId = "CAM_v1";
  try {
    writeJson(path.join(root, "source.json"), {
      "scene-key": "site03_scene03",
      epoch: "epoch",
      videos: [{ camera: cameraId, fps: 15, timestamp: "epoch" }]
    });
    writeJson(path.join(root, "scene.json"), {
      "scene-key": sceneKey,
      "cad-model-key": "",
      "bcam-keys": [cameraId]
    });
    writeJson(path.join(root, "ground-truth.json"), {
      track_results: {
        tracks: [{ id: "synthetic" }],
        "frame-duration": 1 / 15,
        "hist-sz": 0.1,
        "top-left": [0, 0],
        width: 10,
        height: 10
      }
    });
    writeJson(path.join(root, "calibration.json"), {
      "camera-id": cameraId,
      sensor0: { model: "polynomial<8>" },
      sensor1: { model: "polynomial<8>" },
      baseline: 0.15
    });
    fs.writeFileSync(path.join(root, "video.mp4"), Buffer.from([0, 0, 0, 12, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0]));
    const document = {
      dataset: { dataset_id: "perceive-multiview-retail-tracking", revision: "6cf0e10" },
      site: { site_id: "site03", scene_id: "site03_scene03" },
      assets: [
        { asset_id: "source-manifest", relative_path: "source.json" },
        { asset_id: "scene-calibration", relative_path: "scene.json" },
        { asset_id: "ground-truth", relative_path: "ground-truth.json" },
        { asset_id: `video:${cameraId}`, relative_path: "video.mp4" },
        { asset_id: `calibration:${cameraId}`, relative_path: "calibration.json" }
      ],
      cameras: [{ camera_id: cameraId }],
      video_streams: [{ camera_ref: cameraId, frame_rate: 15 }],
      coordinate_systems: [{ coordinate_system_id: "world", grid: { resolution: 0.1, origin: [0, 0], size: [10, 10] } }]
    };
    callback({ root, document });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("Perceive profile accepts only the exact evidence-backed scene revision key", () => {
  withProfileFixture("site03_scene03_v1", ({ root, document }) => {
    const result = validatePerceiveSite03Profile(document, { canonicalRoot: fs.realpathSync(root) });
    assert.equal(result.issues.some((item) => item.code === "SCENE_REVISION_MISMATCH"), false);
  });
  withProfileFixture("site03_scene03_v10", ({ root, document }) => {
    const result = validatePerceiveSite03Profile(document, { canonicalRoot: fs.realpathSync(root) });
    assert.ok(result.issues.some((item) => item.code === "SCENE_REVISION_MISMATCH"));
  });
});

test("Perceive profile rejects dataset revision prefix collisions", () => {
  const result = validatePerceiveSite03Profile({
    dataset: { dataset_id: "perceive-multiview-retail-tracking", revision: "6cf0e10-extra" },
    site: { site_id: "site03", scene_id: "site03_scene03" }
  }, { canonicalRoot: process.cwd() });
  assert.ok(result.issues.some((item) => item.code === "PROFILE_IDENTITY_MISMATCH"));
});
