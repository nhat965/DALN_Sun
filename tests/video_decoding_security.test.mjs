import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { authorizeVideoAssets } from "../packages/video_decoding/index.mjs";

function fixture(t) {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-decoding-security-"));
  const root = path.join(workspace, "dataset");
  fs.mkdirSync(root);
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  return { workspace, root };
}

function writeManifest(workspace, rootValue, video) {
  const manifestPath = path.join(workspace, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify({
    dataset_id: "synthetic", root: rootValue,
    cameras: [{ id: "camera", video, calibration: "calibration.json", sha256: "fixture-hash" }]
  }));
  return manifestPath;
}

test("decoding authorization blocks traversal before hashing or Python invocation", (t) => {
  const { workspace, root } = fixture(t);
  const manifestPath = writeManifest(workspace, "dataset", "../outside.mp4");
  let hashed = false;
  assert.throws(() => authorizeVideoAssets({
    manifestPath, authorizedRoot: root, repoRoot: workspace, hashFile: () => { hashed = true; return "fixture-hash"; }
  }), (error) => error.code === "PATH_TRAVERSAL");
  assert.equal(hashed, false);
});

test("manifest-declared root cannot authorize a different runtime root", (t) => {
  const { workspace, root } = fixture(t);
  fs.mkdirSync(path.join(workspace, "other"));
  const manifestPath = writeManifest(workspace, "other", "video.mp4");
  assert.throws(() => authorizeVideoAssets({
    manifestPath, authorizedRoot: root, repoRoot: workspace, hashFile: () => "fixture-hash"
  }), (error) => error.code === "MANIFEST_ROOT_UNAUTHORIZED");
});

test("Unicode contained video is authorized and publisher hash is required to match", (t) => {
  const { workspace, root } = fixture(t);
  const relative = path.join("thư mục", "video thử.mp4");
  fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
  fs.writeFileSync(path.join(root, relative), "synthetic");
  const manifestPath = writeManifest(workspace, "dataset", relative);
  const result = authorizeVideoAssets({
    manifestPath, authorizedRoot: root, repoRoot: workspace, hashFile: () => "fixture-hash"
  });
  assert.equal(result.cameras[0].publisher_checksum_verified, true);
  assert.equal(result.cameras[0].canonical_asset_path, fs.realpathSync.native(path.join(root, relative)));
});
