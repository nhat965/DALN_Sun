import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { inspectMp4 } from "../scripts/inspect_mp4.mjs";
import { validateDataset } from "../scripts/validate_dataset.mjs";
import { verifyProjection } from "../scripts/verify_projection.mjs";

const manifest = JSON.parse(fs.readFileSync("datasets/manifests/perceive-site03-scenario007.json", "utf8"));

test("Perceive sample manifest is internally consistent", () => {
  const result = validateDataset();
  assert.equal(result.ok, true, result.checks.filter((check) => !check.ok).map((check) => check.message).join("\n"));
});

test("all six videos are synchronized 500-frame stereo streams", () => {
  const root = path.resolve(manifest.root);
  const metadata = manifest.cameras.map((camera) => inspectMp4(path.resolve(root, camera.video)));
  assert.equal(metadata.length, 6);
  for (const item of metadata) {
    assert.equal(item.width, 1792);
    assert.equal(item.height, 672);
    assert.equal(item.sampleCount, 500);
    assert.ok(Math.abs(item.fps - 15) < 0.01);
  }
});

test("camera central rays intersect the declared site03 floor extent", () => {
  const result = verifyProjection();
  assert.equal(result.cameras.length, 6);
  assert.equal(result.all_inside_floor_extent, true);
  assert.ok(result.cameras.every((camera) => camera.optical_axis_world[2] < 0));
});
