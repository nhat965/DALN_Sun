import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { validatePredictionRecord } from "../packages/contracts/index.mjs";

const config = JSON.parse(fs.readFileSync(path.join(process.cwd(), "configs/association/hybrid-spatiotemporal-1.0.0.json"), "utf8"));

test("association configuration pins one provisional deterministic baseline", () => {
  assert.equal(config.calibration_status, "PROVISIONAL_UNCALIBRATED");
  assert.equal(config.timeline.physical_synchronization_status, "UNVERIFIED");
  assert.equal(config.assignment.method, "DETERMINISTIC_HUNGARIAN_WITH_PRIVATE_UNMATCHED_COLUMNS");
  assert.equal(config.fusion.status, "NOT_APPLICABLE_P2_03");
  assert.equal(config.cost.geometry_weight + config.cost.appearance_weight, 1);
});

test("additive association fields validate in Prediction Record 1.0.0", () => {
  const scope = { dataset_id: "d", dataset_revision: "r", site_id: "s", scene_id: "c", session_id: "session" };
  const record = {
    schema_version: "1.0.0", record_type: "ASSOCIATION_DECISION", record_id: "association:fixture:1", data_mode: "SYNTHETIC", dataset_scope: scope,
    producer: { producer_id: "fixture:association", kind: "FIXTURE", revision_status: "KNOWN", revision: "1", artifact_status: "NOT_APPLICABLE", license_status: "NOT_APPLICABLE" },
    provenance: { classification: "SYNTHETIC", source_artifact_refs: ["observation:a"] },
    payload: {
      candidate_observation_refs: ["observation:a"], decision: "AMBIGUOUS", evidence_refs: ["spatial:a"], anonymous_global_track_ref: "global:fixture:1",
      local_track_identity: { local_track_id: "1", track_scope: { tracker_run_id: "run", dataset_id: "d", session_id: "session", camera_id: "camera", sensor_id: "sensor0" } },
      candidate_track_refs: ["track:b"], decision_reasons: ["COMPETING_CANDIDATE_WITHIN_AMBIGUITY_MARGIN"], configuration_ref: "hybrid-spatiotemporal-association-1.0.0",
      timeline_id: "fixture", physical_synchronization_status: "UNVERIFIED", merge_status: "SINGLETON",
    },
  };
  assert.equal(validatePredictionRecord(record).ok, true);
});
