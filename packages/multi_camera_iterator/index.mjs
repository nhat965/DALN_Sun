import { spawnSync } from "node:child_process";
import { buildDecodingContract, VideoDecodingError } from "../video_decoding/index.mjs";

export class MultiCameraIteratorError extends Error {
  constructor(code, message, details = null) { super(message); this.name = "MultiCameraIteratorError"; this.code = code; this.details = details; }
}

export function validateIteratorRequest({ start = 0, endExclusive, stride = 1, cameraIds = null, sensorIds = null }) {
  if (!Number.isInteger(start) || start < 0 || !Number.isInteger(endExclusive) || endExclusive <= start) throw new MultiCameraIteratorError("FRAME_RANGE_INVALID", "A bounded integer range with endExclusive > start is required.");
  if (!Number.isInteger(stride) || stride < 1) throw new MultiCameraIteratorError("SAMPLING_INVALID", "stride must be a positive integer.");
  if (Math.ceil((endExclusive - start) / stride) > 10_000) throw new MultiCameraIteratorError("FRAME_GROUP_LIMIT", "Request exceeds 10000 frame groups.");
  for (const [name, values] of [["cameraIds", cameraIds], ["sensorIds", sensorIds]]) if (values !== null && (!Array.isArray(values) || values.length === 0 || new Set(values).size !== values.length || values.some((value) => typeof value !== "string" || !value))) throw new MultiCameraIteratorError("SELECTION_INVALID", `${name} must be null or a non-empty unique string array.`);
  return { start, end_exclusive: endExclusive, stride };
}

export function runIteratorWorker(request, { pythonPath, repoRoot = process.cwd(), timeoutMs = 5 * 60_000, spawn = spawnSync } = {}) {
  const result = spawn(pythonPath, ["-m", "packages.multi_camera_iterator.worker"], { cwd: repoRoot, input: JSON.stringify(request), encoding: "utf8", timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true, env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" } });
  if (result.error || result.status !== 0) throw new MultiCameraIteratorError(result.error?.code === "ETIMEDOUT" ? "ITERATOR_WORKER_TIMEOUT" : "ITERATOR_WORKER_FAILED", "Multi-camera iterator worker failed.", { exit_code: result.status, stderr: String(result.stderr ?? "").slice(-8000) });
  try { return JSON.parse(result.stdout); } catch (error) { throw new MultiCameraIteratorError("ITERATOR_OUTPUT_INVALID", "Iterator worker returned invalid JSON.", error.message); }
}

export function iterateManifestFrames(options) {
  const selection = validateIteratorRequest(options);
  let built;
  try { built = buildDecodingContract(options); } catch (error) { if (error instanceof VideoDecodingError) throw error; throw error; }
  const knownCameras = new Set(built.contract.cameras.map((item) => item.camera_id));
  if (options.cameraIds?.some((item) => !knownCameras.has(item))) throw new MultiCameraIteratorError("CAMERA_ID_INVALID", "Unknown camera identity requested.");
  if (options.sensorIds?.some((item) => !["sensor0", "sensor1"].includes(item))) throw new MultiCameraIteratorError("SENSOR_ID_INVALID", "Unknown sensor identity requested.");
  return runIteratorWorker({ decoding_contract: built.contract, selection, camera_ids: options.cameraIds, sensor_ids: options.sensorIds }, { pythonPath: built.python.path, repoRoot: options.repoRoot, timeoutMs: options.workerTimeoutMs });
}
