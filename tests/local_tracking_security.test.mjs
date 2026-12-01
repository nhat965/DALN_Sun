import assert from "node:assert/strict";
import test from "node:test";

import { assembleReplayFrames, LocalTrackingError } from "../packages/local_tracking/index.mjs";

test("tracking input rejects unknown frame status", () => {
  assert.throws(
    () => assembleReplayFrames([{
      camera_id: "cam", sensor_id: "sensor0", source_frame_index: 0,
      status: "INJECTED", frame: null, detection_refs: []
    }], []),
    (error) => error instanceof LocalTrackingError && error.code === "FRAME_ACCOUNTING_STATUS_INVALID"
  );
});

test("tracking input rejects duplicate detection IDs before replay", () => {
  const invalid = { record_id: "same" };
  assert.throws(() => assembleReplayFrames([], [invalid, invalid]), /invalid detection/);
});
