import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  datasetManifestSchema,
  migrateLegacyManifest,
  validateManifestStructure
} from "../packages/dataset_manifest/index.mjs";

const readJson = (filePath) => JSON.parse(fs.readFileSync(filePath, "utf8"));
const legacy = readJson("datasets/manifests/perceive-site03-scenario007.json");
const monocular = readJson("datasets/examples/synthetic-monocular.json");
const multicamera = readJson("datasets/examples/synthetic-multicamera.json");
const stereo = readJson("datasets/examples/synthetic-stereo.json");

function expectInvalid(document, expectedKeyword) {
  const result = validateManifestStructure(document);
  assert.equal(result.ok, false, "manifest unexpectedly passed structural validation");
  assert.ok(result.errors.length > 0);
  if (expectedKeyword) {
    assert.ok(
      result.errors.some((error) => error.keyword === expectedKeyword),
      `expected ${expectedKeyword}; received ${result.errors.map((error) => error.keyword).join(", ")}`
    );
  }
  return result;
}

test("schema is JSON Schema Draft 2020-12 version 1.0.0", () => {
  assert.equal(datasetManifestSchema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(datasetManifestSchema.properties.schema_version.const, "1.0.0");
});

test("legacy Perceive Site03 manifest validates through compatibility adapter without raw data", () => {
  const result = validateManifestStructure(legacy);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.compatibility, "legacy-0.1.0");
  assert.equal(result.normalized.site.site_id, "site03");
  assert.equal(result.normalized.cameras.length, 6);
  assert.deepEqual(result.normalized.extensions.legacy_manifest, legacy);
});

test("legacy migration is deterministic and preserves unknown scene revision explicitly", () => {
  assert.deepEqual(migrateLegacyManifest(legacy), migrateLegacyManifest(legacy));
  assert.equal(migrateLegacyManifest(legacy).site.scene_revision, "unknown");
});

test("synthetic monocular manifest without CAD or ground truth is valid", () => {
  const result = validateManifestStructure(monocular);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.normalized.dataset.provenance, "synthetic");
  assert.equal("spatial_assets" in result.normalized, false);
  assert.equal("ground_truth" in result.normalized, false);
  assert.equal(result.normalized.video_streams[0].metadata_status, "unverified");
});

test("synthetic heterogeneous multi-camera manifest is valid", () => {
  const result = validateManifestStructure(multicamera);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.normalized.cameras.length, 2);
  assert.notDeepEqual(
    result.normalized.video_streams[0].encoded_resolution,
    result.normalized.video_streams[1].encoded_resolution
  );
  assert.notEqual(
    result.normalized.video_streams[0].frame_rate,
    result.normalized.video_streams[1].frame_rate
  );
});

test("synthetic stereo manifest with two sensors is valid", () => {
  const result = validateManifestStructure(stereo);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.normalized.cameras[0].sensors.length, 2);
  assert.deepEqual(result.normalized.cameras[0].stereo.sensor_refs, ["left-sensor", "right-sensor"]);
});

test("missing required field is rejected", () => {
  const invalid = structuredClone(monocular);
  delete invalid.dataset;
  expectInvalid(invalid, "required");
});

test("wrong field type is rejected", () => {
  const invalid = structuredClone(monocular);
  invalid.assets = "not-an-array";
  expectInvalid(invalid, "type");
});

test("unsupported schema version is rejected", () => {
  const invalid = structuredClone(monocular);
  invalid.schema_version = "2.0.0";
  expectInvalid(invalid, "const");
});

test("zero or negative resolution is rejected", () => {
  const invalid = structuredClone(monocular);
  invalid.cameras[0].sensors[0].encoded_resolution.width = 0;
  expectInvalid(invalid, "minimum");
});

test("negative frame count is rejected", () => {
  const invalid = structuredClone(monocular);
  invalid.video_streams[0].frame_count = -1;
  expectInvalid(invalid, "minimum");
});

test("invalid numeric and rational frame rates are rejected", () => {
  const invalidNumeric = structuredClone(monocular);
  invalidNumeric.video_streams[0].frame_rate = 0;
  expectInvalid(invalidNumeric, "oneOf");

  const invalidRational = structuredClone(monocular);
  invalidRational.video_streams[0].frame_rate = { numerator: 30, denominator: 0 };
  expectInvalid(invalidRational, "oneOf");
});

test("malformed SHA-256 is rejected", () => {
  const invalid = structuredClone(monocular);
  invalid.assets[0].sha256 = "not-a-sha256";
  expectInvalid(invalid, "pattern");
});

test("unsupported provenance enum is rejected", () => {
  const invalid = structuredClone(monocular);
  invalid.dataset.provenance = "probably-real";
  expectInvalid(invalid, "enum");
});

test("camera without sensors is rejected", () => {
  const invalid = structuredClone(monocular);
  delete invalid.cameras[0].sensors;
  expectInvalid(invalid, "required");
});

test("stereo camera without stereo configuration is rejected", () => {
  const invalid = structuredClone(stereo);
  delete invalid.cameras[0].stereo;
  expectInvalid(invalid, "required");
});

test("absolute asset paths are rejected structurally", () => {
  const invalid = structuredClone(monocular);
  invalid.assets[0].relative_path = "C:\\private\\video.mp4";
  expectInvalid(invalid, "pattern");
});

test("broken references remain structural-valid and are deferred to P0-04", () => {
  const structurallyValid = structuredClone(monocular);
  structurallyValid.video_streams[0].camera_ref = "missing-camera";
  const result = validateManifestStructure(structurallyValid);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
});
