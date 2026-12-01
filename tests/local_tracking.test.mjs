import assert from "node:assert/strict";
import test from "node:test";

import { assembleReplayFrames } from "../packages/local_tracking/index.mjs";

function detection(id, frameIndex, camera = "cam-a", sensor = "sensor0") {
  return {
    schema_version: "1.0.0",
    record_type: "DETECTION",
    record_id: id,
    data_mode: "PREDICTED",
    dataset_scope: {
      dataset_id: "synthetic-dataset", dataset_revision: "r1", site_id: "site",
      scene_id: "scene", session_id: "session"
    },
    frame: {
      camera_id: camera, sensor_id: sensor, video_asset_id: `video:${camera}`,
      source_frame_index: frameIndex, frame_index_scope: "VIDEO_ASSET_ZERO_BASED",
      sampling: { method: "ALL_FRAMES", stride: 1 },
      image: { width: 200, height: 100, coordinate_space: "SENSOR_REGION_DISTORTED_PIXELS" },
      timestamp: { status: "AVAILABLE", ticks: frameIndex, timebase: { numerator: 1, denominator: 15, unit: "second" }, source: "PRESENTATION_TIMESTAMP" },
      synchronization_status: "UNVERIFIED"
    },
    producer: {
      producer_id: "fixture:detector", kind: "FIXTURE", revision_status: "KNOWN", revision: "1",
      artifact_status: "NOT_APPLICABLE", license_status: "NOT_APPLICABLE"
    },
    provenance: { classification: "SYNTHETIC", source_artifact_refs: ["fixture:video"] },
    payload: {
      class: { class_id: 0, name_status: "KNOWN", class_name: "person" },
      bounding_box: {
        format: "XYXY", coordinate_space: "SENSOR_REGION_DISTORTED_PIXELS",
        edge_convention: "CONTINUOUS_HALF_OPEN", values: [10, 10, 30, 70],
        image_width: 200, image_height: 100, clipping_policy: "REJECT"
      },
      detection_score: { status: "AVAILABLE", value: 0.9 }, validity_status: "VALID",
      preprocessing: {
        model_input_width: 416, model_input_height: 416,
        input_coordinate_space: "SENSOR_REGION_DISTORTED_PIXELS",
        output_coordinate_space: "SENSOR_REGION_DISTORTED_PIXELS",
        steps: [{ operation: "IDENTITY", parameters: {} }], inverse_mapping_status: "VERIFIED"
      },
      appearance_evidence: { status: "NOT_APPLICABLE" }
    }
  };
}

function accounting(frameIndex, refs = [], camera = "cam-a") {
  const record = detection("unused", frameIndex, camera);
  return {
    camera_id: camera,
    sensor_id: "sensor0",
    source_frame_index: frameIndex,
    status: refs.length ? "PROCESSED_WITH_DETECTIONS" : "PROCESSED_EMPTY",
    reason: null,
    frame: record.frame,
    detection_refs: refs
  };
}

test("replay assembly preserves explicit empty frames and deterministic scope ordering", () => {
  const d0 = detection("d0", 0);
  const d1 = detection("d1", 0, "cam-b");
  const frames = assembleReplayFrames(
    [accounting(1), accounting(0, ["d1"], "cam-b"), accounting(0, ["d0"])],
    [d1, d0]
  );
  assert.deepEqual(frames.map((item) => [item.camera_id, item.source_frame_index]), [
    ["cam-a", 0], ["cam-a", 1], ["cam-b", 0]
  ]);
  assert.equal(frames[1].detections.length, 0);
});

test("replay assembly rejects duplicate frames", () => {
  assert.throws(() => assembleReplayFrames([accounting(0), accounting(0)], []), /duplicated/);
});

test("replay assembly rejects cross-camera detection references", () => {
  const other = detection("other", 0, "cam-b");
  assert.throws(() => assembleReplayFrames([accounting(0, ["other"])], [other]), /scope differs/);
});

test("replay assembly rejects unaccounted detections", () => {
  assert.throws(() => assembleReplayFrames([accounting(0)], [detection("orphan", 1)]), /Every detection/);
});
