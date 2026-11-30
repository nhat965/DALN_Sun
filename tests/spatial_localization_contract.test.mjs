import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schema = JSON.parse(fs.readFileSync(path.join(repoRoot, "schemas", "spatial-localization-contract-1.0.0.schema.json"), "utf8"));
const validate = new Ajv2020({ strict: true, formats: { "date-time": true } }).compile(schema);
const fixture = () => ({
  contract_version: "1.0.0", generated_at: "2026-11-30T00:00:00.000Z", calibration: {},
  constraint: { constraint_id: "site03:z0", revision: "fixture", site_id: "site03", scene_id: "site03_scene03", semantic_type: "publisher_localization_plane", physical_floor_claim: "NOT VERIFIED", frame: "dataset_world", unit: "metre", equation: "n dot p + offset = 0", normal: [0, 0, 1], offset: 0, valid_region_xy: [-6, -3, 3, 10], verified: true, provenance: { classification: "real" }, grid: { cell_size_m: 0.1 } },
  independent_evidence_inventory: { matched_pixel_world_correspondences: 0, per_camera_boxes: false, surveyed_landmarks: false }
});

test("spatial contract requires an explicit evidence-bearing plane", () => {
  assert.equal(validate(fixture()), true, JSON.stringify(validate.errors));
});

test("spatial contract rejects a physical-floor claim and missing provenance", () => {
  const value = fixture(); value.constraint.physical_floor_claim = "VERIFIED"; delete value.constraint.provenance;
  assert.equal(validate(value), false);
});
