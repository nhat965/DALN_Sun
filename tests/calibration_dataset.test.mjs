import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { verifyManifestCalibration } from "../packages/calibration/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("all Site03 camera and sensor calibration chains are ready with honest warnings", { timeout: 120_000 }, () => {
  const report = verifyManifestCalibration({
    manifestPath: path.join(repoRoot, "datasets", "manifests", "perceive-site03-scenario007.json"),
    authorizedRoot: path.join(repoRoot, "datasets", "raw", "perceive"),
    repoRoot
  });
  assert.equal(report.cameras.length, 6);
  assert.equal(report.sensors.length, 12);
  assert.equal(report.readiness.MODEL_SEMANTICS_VERIFIED, "READY");
  assert.equal(report.readiness.SENSOR_IDENTITY_VERIFIED, "READY");
  assert.equal(report.readiness.ENCODED_TO_NATIVE_TRANSFORM_VERIFIED, "READY");
  assert.equal(report.readiness.ENCODED_PIXEL_TO_WORLD_RAY_READY, "READY");
  assert.equal(report.readiness.CALIBRATION_REVISION_MANIFEST_METADATA, "UNVERIFIED");
  assert.equal(report.numerical_verification.status, "READY");
  assert.equal(report.warning_evidence.calibration_revision_warnings.count, 6);
  for (const sensor of report.sensors) {
    assert.equal(sensor.model, "polynomial<8>");
    assert.deepEqual(sensor.native_resolution, [2592, 1944]);
    assert.ok(sensor.roundtrip_max_pixel_error <= 1e-5);
  }
});
