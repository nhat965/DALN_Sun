import assert from "node:assert/strict";
import test from "node:test";

import { MultiCameraIteratorError, runIteratorWorker, validateIteratorRequest } from "../packages/multi_camera_iterator/index.mjs";

test("iterator request accepts a bounded deterministic sample", () => {
  assert.deepEqual(validateIteratorRequest({ start: 2, endExclusive: 8, stride: 2, cameraIds: ["c0"], sensorIds: ["sensor0"] }), { start: 2, end_exclusive: 8, stride: 2 });
});

for (const request of [
  { start: -1, endExclusive: 2, stride: 1 },
  { start: 2, endExclusive: 2, stride: 1 },
  { start: 0, endExclusive: 2, stride: 0 },
  { start: 0, endExclusive: 20_001, stride: 1 },
  { start: 0, endExclusive: 2, stride: 1, cameraIds: [] },
  { start: 0, endExclusive: 2, stride: 1, sensorIds: ["sensor0", "sensor0"] },
]) {
  test(`iterator rejects invalid request ${JSON.stringify(request)}`, () => {
    assert.throws(() => validateIteratorRequest(request), MultiCameraIteratorError);
  });
}

test("worker failure is propagated with bounded diagnostics", () => {
  const spawn = () => ({ status: 1, stderr: "failure", stdout: "" });
  assert.throws(() => runIteratorWorker({}, { pythonPath: "python", spawn }), (error) => error.code === "ITERATOR_WORKER_FAILED" && error.details.stderr === "failure");
});

test("worker output must be JSON", () => {
  const spawn = () => ({ status: 0, stderr: "", stdout: "not-json" });
  assert.throws(() => runIteratorWorker({}, { pythonPath: "python", spawn }), (error) => error.code === "ITERATOR_OUTPUT_INVALID");
});
