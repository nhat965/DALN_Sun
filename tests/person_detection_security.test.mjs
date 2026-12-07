import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  authorizeModelArtifact,
  prepareDetectionArtifactRoot,
  runDetectionWorker,
  validateApprovedModelConfig,
  validateDetectionObservationBudget
} from "../packages/person_detection/index.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..");
const approved = JSON.parse(fs.readFileSync(
  path.join(repoRoot, "configs/models/yolox-tiny-0.1.1rc0.json"), "utf8"
));

test("approved model configuration is exact and rejects path/loader drift", () => {
  assert.equal(validateApprovedModelConfig(structuredClone(approved)).model_id, approved.model_id);
  for (const [field, value] of [
    ["artifact_relative_path", "../outside.onnx"],
    ["artifact_uri", "https://example.invalid/model.onnx"],
    ["loader_policy", "AUTO_DOWNLOAD"],
    ["artifact_sha256", "0".repeat(64)]
  ]) {
    const changed = structuredClone(approved);
    changed[field] = value;
    assert.throws(() => validateApprovedModelConfig(changed), { code: "MODEL_CONFIG_UNAPPROVED" });
  }
  const changedThreshold = structuredClone(approved);
  changedThreshold.baseline_configuration.confidence_threshold = 0.9;
  assert.throws(() => validateApprovedModelConfig(changedThreshold), {
    code: "MODEL_CONFIG_UNAPPROVED"
  });
  const secretBearing = { ...structuredClone(approved), api_key: "must-not-be-present" };
  assert.throws(() => validateApprovedModelConfig(secretBearing), {
    code: "MODEL_CONFIG_SENSITIVE_FIELD"
  });
});

test("model authorization rejects missing, wrong-size, and wrong-hash artifacts", () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-detector-security-"));
  const modelRoot = path.join(temporary, "models");
  const modelDirectory = path.join(modelRoot, "yolox/0.1.1rc0");
  const configPath = path.join(temporary, "model.json");
  fs.mkdirSync(modelDirectory, { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(approved));
  const options = { repoRoot: temporary, modelRoot, configPath };
  assert.throws(() => authorizeModelArtifact(options), { code: "MODEL_ARTIFACT_MISSING" });
  const modelPath = path.join(modelDirectory, "yolox_tiny.onnx");
  fs.writeFileSync(modelPath, "invalid");
  assert.throws(() => authorizeModelArtifact(options), { code: "MODEL_ARTIFACT_SIZE_MISMATCH" });
  fs.truncateSync(modelPath, approved.artifact_size_bytes);
  assert.throws(() => authorizeModelArtifact(options), { code: "MODEL_ARTIFACT_HASH_MISMATCH" });
});

test("artifact run name rejects traversal and absolute forms", () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-detector-output-"));
  for (const name of ["../escape", "a/b", "C:drive", "", ".hidden"]) {
    assert.throws(() => prepareDetectionArtifactRoot(temporary, name), {
      code: "ARTIFACT_RUN_NAME_INVALID"
    });
  }
  const created = prepareDetectionArtifactRoot(temporary, "first-run");
  fs.writeFileSync(path.join(created, "existing.json"), "{}");
  assert.throws(() => prepareDetectionArtifactRoot(temporary, "first-run"), {
    code: "ARTIFACT_ROOT_NOT_EMPTY"
  });
});

test("model authorization rejects a directory-link escape", () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-detector-link-"));
  const modelRoot = path.join(temporary, "models");
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-detector-outside-"));
  fs.mkdirSync(modelRoot);
  fs.mkdirSync(path.join(outside, "0.1.1rc0"));
  fs.symlinkSync(outside, path.join(modelRoot, "yolox"), process.platform === "win32" ? "junction" : "dir");
  const configPath = path.join(temporary, "model.json");
  fs.writeFileSync(configPath, JSON.stringify(approved));
  assert.throws(
    () => authorizeModelArtifact({ repoRoot: temporary, modelRoot, configPath }),
    { code: "PATH_REDIRECTION_ESCAPE" }
  );
});

test("worker wrapper reports process failures without accepting partial output", () => {
  const spawn = () => ({ status: 1, stderr: "structured worker failure", stdout: "{}" });
  assert.throws(
    () => runDetectionWorker({}, { pythonPath: "python", spawn }),
    (error) => error.code === "DETECTION_WORKER_FAILED"
      && error.details.stderr.includes("structured worker failure")
  );
});

test("bounded detector request rejects resource-exhausting observation counts", () => {
  assert.equal(validateDetectionObservationBudget(
    { start: 0, end_exclusive: 401, stride: 100 }, ["a", "b"], ["sensor0"]
  ), 10);
  assert.throws(() => validateDetectionObservationBudget(
    { start: 0, end_exclusive: 1001, stride: 1 }, ["a"], ["sensor0"]
  ), { code: "DETECTION_OBSERVATION_LIMIT" });
});
