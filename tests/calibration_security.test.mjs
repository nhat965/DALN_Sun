import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildCalibrationContract, runCalibrationWorker } from "../packages/calibration/index.mjs";

function fixture(t) {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-calibration-security-"));
  const root = path.join(workspace, "dataset");
  fs.mkdirSync(root);
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  return { workspace, root };
}

function writeManifest(workspace, calibration = "camera.json", root = "dataset") {
  const manifestPath = path.join(workspace, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify({
    dataset_id: "synthetic", dataset_revision: "1", site_id: "site01", scene_id: "site01_scene01",
    session_id: "session", provenance: "synthetic", license: "fixture", root,
    scene_calibration_file: "scene.json", cameras: [{ id: "C1_v1", calibration }]
  }));
  return manifestPath;
}

function writeScene(root, key = "site01_scene01_v1") {
  fs.writeFileSync(path.join(root, "scene.json"), JSON.stringify({
    type: "SceneDescriptionInfo", "scene-key": key, "bcam-keys": ["C1_v1"],
    "bcam-transforms": [{ translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: 1 }]
  }));
}

test("calibration traversal is rejected before Python", (t) => {
  const { workspace, root } = fixture(t);
  writeScene(root);
  const manifestPath = writeManifest(workspace, "../outside.json");
  assert.throws(() => buildCalibrationContract({ manifestPath, authorizedRoot: root, repoRoot: workspace }), (error) => error.code === "PATH_TRAVERSAL");
});

test("manifest root cannot authorize another root", (t) => {
  const { workspace, root } = fixture(t);
  writeScene(root);
  const manifestPath = writeManifest(workspace, "camera.json", "other");
  assert.throws(() => buildCalibrationContract({ manifestPath, authorizedRoot: root, repoRoot: workspace }), (error) => error.code === "MANIFEST_ROOT_UNAUTHORIZED");
});

test("cross-site scene is rejected", (t) => {
  const { workspace, root } = fixture(t);
  writeScene(root, "site02_scene01_v1");
  const manifestPath = writeManifest(workspace);
  assert.throws(() => buildCalibrationContract({ manifestPath, authorizedRoot: root, repoRoot: workspace }), (error) => error.code === "CROSS_SITE_CALIBRATION");
});

test("malformed and excessive calibration assets are rejected by Node boundary", (t) => {
  const { workspace, root } = fixture(t);
  writeScene(root);
  const manifestPath = writeManifest(workspace);
  fs.writeFileSync(path.join(root, "camera.json"), "not-json");
  assert.throws(() => buildCalibrationContract({ manifestPath, authorizedRoot: root, repoRoot: workspace }), (error) => error.code === "CALIBRATION_JSON_INVALID");
  fs.writeFileSync(path.join(root, "camera.json"), "x".repeat(1024 * 1024 + 1));
  assert.throws(() => buildCalibrationContract({ manifestPath, authorizedRoot: root, repoRoot: workspace }), (error) => error.code === "CALIBRATION_ASSET_TOO_LARGE");
});

test("Python worker receives JSON contract and no asset path authority", () => {
  const calls = [];
  const result = runCalibrationWorker({ toolchain: {} }, {
    repoRoot: process.cwd(),
    spawn: (executable, args, options) => {
      calls.push({ executable, args, options });
      return { status: 0, stdout: JSON.stringify({ ok: true }), stderr: "" };
    }
  });
  assert.deepEqual(result, { ok: true });
  assert.equal(calls[0].args.at(-1), "packages.calibration.worker");
  assert.equal(calls[0].options.input, JSON.stringify({ toolchain: {} }));
});
