import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schema = JSON.parse(fs.readFileSync(path.join(repoRoot, "schemas", "calibration-contract-1.0.0.schema.json"), "utf8"));
const validate = new Ajv2020({ strict: true, formats: { "date-time": true } }).compile(schema);

function asset(asset_id) {
  return { asset_id, relative_path: `${asset_id}.json`, payload: {}, sha256: "a".repeat(64), size_bytes: 1 };
}

function contract() {
  return {
    contract_version: "1.0.0", generated_at: "2026-11-30T00:00:00.000Z", git_commit: "fixture",
    dataset: { dataset_id: "synthetic", dataset_revision: "1", site_id: "site01", scene_id: "scene01", session_id: "session", provenance: "synthetic", license: "fixture" },
    scene: asset("scene"), calibrations: [asset("calibration")], coordinate_frames: [{ id: "sensor" }],
    verification_policy: { require_verified_inputs: true }
  };
}

test("calibration contract 1.0.0 accepts a compatible synthetic payload", () => {
  assert.equal(validate(contract()), true, JSON.stringify(validate.errors));
});

test("contract versioning rejects silent incompatible upgrades", () => {
  const value = contract();
  value.contract_version = "2.0.0";
  assert.equal(validate(value), false);
});

test("unknown metadata is not normalized into verified state", () => {
  const value = contract();
  value.dataset.calibration_revision = "verified";
  assert.equal(validate(value), false);
});
