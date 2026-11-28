import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { validateDatasetDocument } from "../packages/dataset_validation/pipeline.mjs";

const readJson = (filePath) => JSON.parse(fs.readFileSync(filePath, "utf8"));
const mono = readJson("datasets/examples/synthetic-monocular.json");
const multi = readJson("datasets/examples/synthetic-multicamera.json");
const stereo = readJson("datasets/examples/synthetic-stereo.json");
const clone = (value) => structuredClone(value);
const validate = (document) => validateDatasetDocument(document, { scope: "semantic" });
const codes = (report) => report.issues.map((item) => item.code);

test("native monocular, multi-camera, and stereo examples pass semantic prerequisites", () => {
  for (const document of [mono, multi, stereo]) {
    const report = validate(document);
    assert.equal(report.summary.exit_code, 0, JSON.stringify(report.issues));
    assert.notEqual(report.layers.semantic, "FAIL");
  }
});

test("duplicate IDs are rejected before lookup maps are built", async (t) => {
  const fixtures = {
    asset: () => { const d = clone(mono); d.assets.push(clone(d.assets[0])); return d; },
    camera: () => { const d = clone(multi); d.cameras[1].camera_id = d.cameras[0].camera_id; return d; },
    sensor: () => { const d = clone(multi); d.cameras[1].sensors[0].sensor_id = d.cameras[0].sensors[0].sensor_id; return d; },
    stream: () => { const d = clone(multi); d.video_streams[1].stream_id = d.video_streams[0].stream_id; return d; },
    calibration: () => { const d = clone(stereo); d.calibrations.push(clone(d.calibrations[0])); return d; },
    coordinate: () => { const d = clone(mono); d.coordinate_systems = [{ coordinate_system_id: "world", units: "metre", handedness: "unknown", verification_status: "unknown" }]; d.coordinate_systems.push(clone(d.coordinate_systems[0])); return d; },
    ground_truth: () => { const d = clone(mono); d.assets.push({ asset_id: "ann", relative_path: "ann.json", asset_type: "annotation", file_format: "json", provenance: "synthetic", availability_status: "not_acquired" }); d.ground_truth = [{ ground_truth_id: "gt", annotation_type: "other", asset_ref: "ann", annotation_format: "json", provenance: "synthetic", verification_status: "unverified" }]; d.ground_truth.push(clone(d.ground_truth[0])); return d; },
    spatial_asset: () => { const d = spatialFixture("1", "synthetic-site-a"); d.spatial_assets.push(clone(d.spatial_assets[0])); return d; }
  };
  for (const [name, make] of Object.entries(fixtures)) {
    await t.test(name, () => assert.ok(codes(validate(make())).includes("DUPLICATE_ID")));
  }
});

test("broken camera and sensor references are rejected", () => {
  const camera = clone(mono);
  camera.video_streams[0].camera_ref = "missing-camera";
  assert.ok(codes(validate(camera)).includes("BROKEN_REFERENCE"));

  const sensor = clone(mono);
  sensor.video_streams[0].sensor_refs = ["missing-sensor"];
  assert.ok(codes(validate(sensor)).includes("BROKEN_REFERENCE"));
});

test("stream sensor must belong to its referenced camera", () => {
  const document = clone(multi);
  document.video_streams[0].sensor_refs = [document.cameras[1].sensors[0].sensor_id];
  assert.ok(codes(validate(document)).includes("SENSOR_OWNERSHIP_MISMATCH"));
});

test("stereo configuration sensor references must belong to the camera", () => {
  const document = clone(stereo);
  document.cameras[0].stereo.sensor_refs[1] = "foreign-sensor";
  assert.ok(codes(validate(document)).includes("STEREO_SENSOR_OWNERSHIP_MISMATCH"));
});

test("calibration must own its camera and sensors", () => {
  const document = clone(stereo);
  document.calibrations[0].camera_ref = "other-camera";
  assert.ok(codes(validate(document)).includes("BROKEN_REFERENCE"));

  const multiCalibration = clone(multi);
  multiCalibration.assets.push({ asset_id: "cal", relative_path: "cal.json", asset_type: "calibration", file_format: "json", provenance: "synthetic", availability_status: "not_acquired" });
  multiCalibration.calibrations = [{ calibration_id: "cal", camera_ref: "wide-camera", sensor_refs: ["detail-sensor"], revision: "1", asset_ref: "cal", camera_model: "unknown", distortion_model: "unknown", verification_status: "unverified" }];
  assert.ok(codes(validate(multiCalibration)).includes("CALIBRATION_OWNERSHIP_MISMATCH"));
});

test("references must target compatible asset types", () => {
  const document = clone(mono);
  document.assets[0].asset_type = "calibration";
  assert.ok(codes(validate(document)).includes("INCOMPATIBLE_ASSET_TYPE"));
});

test("broken coordinate-system references are rejected", () => {
  const document = clone(stereo);
  document.calibrations[0].coordinate_system_ref = "missing-world";
  assert.ok(codes(validate(document)).includes("BROKEN_REFERENCE"));
});

function spatialFixture(sceneRevision, siteRef) {
  const document = clone(mono);
  document.site.scene_revision = "1";
  document.assets.push({ asset_id: "cad", relative_path: "layout/store.stl", asset_type: "cad", file_format: "stl", provenance: "synthetic", availability_status: "not_acquired" });
  document.spatial_assets = [{ spatial_asset_id: "layout", kind: "cad", asset_ref: "cad", site_ref: siteRef, scene_revision_ref: sceneRevision, alignment_verification_status: "unverified" }];
  return document;
}

test("scene revision uses exact matching and rejects prefix collisions", () => {
  assert.equal(codes(validate(spatialFixture("1", "synthetic-site-a"))).includes("SCENE_REVISION_MISMATCH"), false);
  assert.ok(codes(validate(spatialFixture("2", "synthetic-site-a"))).includes("SCENE_REVISION_MISMATCH"));
  assert.ok(codes(validate(spatialFixture("1-extra", "synthetic-site-a"))).includes("SCENE_REVISION_MISMATCH"));
});

test("unknown revision is warning, not verified or mismatch", () => {
  const document = spatialFixture("unknown", "synthetic-site-a");
  document.site.scene_revision = "unknown";
  const report = validate(document);
  assert.equal(report.summary.exit_code, 0);
  assert.ok(codes(report).includes("SCENE_REVISION_UNKNOWN"));
});

test("cross-site CAD is rejected", () => {
  assert.ok(codes(validate(spatialFixture("1", "site08"))).includes("CROSS_SITE_ASSET"));
});

test("verified numeric and rational CFR metadata use one-frame or 50ms tolerance", () => {
  for (const rate of [25, { numerator: 30000, denominator: 1001 }]) {
    const document = clone(mono);
    document.video_streams[0].frame_rate = rate;
    const fps = typeof rate === "number" ? rate : rate.numerator / rate.denominator;
    document.video_streams[0].frame_count = 100;
    document.video_streams[0].duration_seconds = 100 / fps;
    document.video_streams[0].metadata_status = "verified";
    assert.equal(codes(validate(document)).includes("FRAME_DURATION_MISMATCH"), false);
  }
});

test("invalid verified CFR relationship fails while unverified/VFR-like metadata is not misreported", () => {
  const invalid = clone(mono);
  invalid.video_streams[0].frame_count = 100;
  invalid.video_streams[0].duration_seconds = 20;
  invalid.video_streams[0].metadata_status = "verified";
  assert.ok(codes(validate(invalid)).includes("FRAME_DURATION_MISMATCH"));

  invalid.video_streams[0].metadata_status = "unverified";
  const unverified = validate(invalid);
  assert.equal(codes(unverified).includes("FRAME_DURATION_MISMATCH"), false);
  assert.ok(codes(unverified).includes("METADATA_CONSISTENCY_UNVERIFIED"));
});

test("invalid stereo region is rejected without assuming a default layout", () => {
  const document = clone(stereo);
  document.cameras[0].configuration = {
    stereo_layout: {
      mode: "side_by_side",
      regions: [
        { sensor_ref: "left-sensor", x: 0, y: 0, width: 1280, height: 720 },
        { sensor_ref: "right-sensor", x: 2000, y: 0, width: 1280, height: 720 }
      ]
    }
  };
  assert.ok(codes(validate(document)).includes("INVALID_STEREO_REGION"));
});

test("verified synchronization requires matching timestamp references", () => {
  const document = clone(multi);
  document.video_streams.forEach((stream, index) => {
    stream.synchronization.verification_status = "verified";
    stream.timestamp_reference = `epoch-${index}`;
  });
  assert.ok(codes(validate(document)).includes("SYNC_TIMESTAMP_MISMATCH"));
});

test("grid coverage must match declared floor extent within scale-aware tolerance", () => {
  const document = clone(mono);
  document.coordinate_systems = [{
    coordinate_system_id: "world",
    units: "metre",
    handedness: "unknown",
    verification_status: "unverified",
    floor_extent: { minimum: [0, 0], maximum: [10, 10] },
    grid: { resolution: 1, origin: [0, 0], size: [9, 10] }
  }];
  assert.ok(codes(validate(document)).includes("GRID_EXTENT_MISMATCH"));
});

test("different camera resolutions and FPS remain valid", () => {
  const report = validate(multi);
  assert.equal(report.summary.exit_code, 0, JSON.stringify(report.issues));
  assert.equal(codes(report).includes("MONOCULAR_RESOLUTION_MISMATCH"), false);
});
