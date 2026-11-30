import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { verifyManifestSpatial } from "../packages/spatial_localization/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("all Site03 sensors execute the explicit publisher localization constraint", { timeout: 120_000 }, () => {
  const report = verifyManifestSpatial({ manifestPath: path.join(repoRoot, "datasets", "manifests", "perceive-site03-scenario007.json"), authorizedRoot: path.join(repoRoot, "datasets", "raw", "perceive"), repoRoot });
  assert.equal(report.coverage.camera_count, 6);
  assert.equal(report.coverage.sensor_count, 12);
  assert.equal(report.coverage.valid_intersections, 12);
  assert.equal(report.coverage.statuses.VALID_INTERSECTION, 12);
  assert.equal(report.independent_spatial_evidence.sample_count, 0);
  assert.equal(report.independent_spatial_evidence.result, "NOT EVALUATED");
  assert.equal(report.semantic_classification.physical_floor, "NOT VERIFIED");
  assert.equal(report.domain_rejection_samples.length, 12);
  assert.ok(report.domain_rejection_samples.every((sample) => sample.status === "OUTSIDE_CALIBRATED_DOMAIN"));
  for (const sample of report.samples) {
    assert.equal(sample.transform_chain[0], "encoded_video_crop_to_sensor_region");
    assert.equal(sample.intersection.status, "VALID_INTERSECTION");
    assert.ok(sample.intersection.point[0] >= -6 && sample.intersection.point[0] <= 3);
    assert.ok(sample.intersection.point[1] >= -3 && sample.intersection.point[1] <= 10);
    assert.ok(Math.abs(sample.intersection.point[2]) <= 1e-9);
  }
});
