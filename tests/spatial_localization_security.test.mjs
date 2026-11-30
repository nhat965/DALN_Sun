import assert from "node:assert/strict";
import test from "node:test";
import { runSpatialWorker, SpatialLocalizationError } from "../packages/spatial_localization/index.mjs";

test("spatial worker rejects invalid JSON output without trusting it", () => {
  const spawn = () => ({ status: 0, stdout: "not-json", stderr: "" });
  assert.throws(() => runSpatialWorker({}, { repoRoot: process.cwd(), spawn, pythonExecutable: "fixture" }), (error) => error instanceof SpatialLocalizationError && error.code === "SPATIAL_WORKER_OUTPUT_INVALID");
});

test("spatial worker reports timeout as a stable fail-closed status", () => {
  const spawn = () => ({ status: null, stdout: "", stderr: "", error: { code: "ETIMEDOUT", message: "timeout" } });
  assert.throws(() => runSpatialWorker({}, { repoRoot: process.cwd(), spawn, pythonExecutable: "fixture" }), (error) => error instanceof SpatialLocalizationError && error.code === "SPATIAL_WORKER_TIMEOUT");
});
