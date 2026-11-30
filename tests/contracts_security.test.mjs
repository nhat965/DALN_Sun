import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Readable } from "node:stream";

import {
  ContractValidationError,
  validateArtifactManifest,
  validateContract,
  validateExperimentContract,
  validatePredictionJsonlStream
} from "../packages/contracts/index.mjs";

const fixtures = JSON.parse(fs.readFileSync(new URL("./fixtures/contracts/synthetic-contract-fixtures.json", import.meta.url), "utf8"));
const copy = (value) => structuredClone(value);
const codes = (result) => [...result.structural_errors, ...result.semantic_errors].map((error) => error.code);

test("artifact contract rejects traversal, absolute, and platform-specific paths", () => {
  for (const relativePath of ["../secret.jsonl", "/absolute/data.jsonl", "C:/private/data.jsonl", "artifacts\\data.jsonl"]) {
    const manifest = copy(fixtures.artifact_manifest);
    manifest.relative_path = relativePath;
    assert.equal(validateArtifactManifest(manifest).ok, false, relativePath);
  }
});

test("experiment contracts reject embedded secret-bearing fields", () => {
  const experiment = copy(fixtures.experiment);
  experiment.configuration.actual.api_key = "must-not-enter-contracts";
  assert.ok(codes(validateExperimentContract(experiment)).includes("SENSITIVE_FIELD_FORBIDDEN"));
});

test("stream validator fails closed for malformed and partial JSONL", async () => {
  await assert.rejects(
    () => validatePredictionJsonlStream(Readable.from(["{not-json}\n"]), fixtures.artifact_manifest),
    { code: "JSONL_MALFORMED" }
  );
  await assert.rejects(
    () => validatePredictionJsonlStream(Readable.from([JSON.stringify(fixtures.detection)]), fixtures.artifact_manifest),
    { code: "JSONL_PARTIAL_FINAL_LINE" }
  );
});

test("stream validator enforces bounded records and lines", async () => {
  const validLine = `${JSON.stringify(fixtures.detection)}\n`;
  await assert.rejects(
    () => validatePredictionJsonlStream(Readable.from([validLine]), fixtures.artifact_manifest, { maxLineBytes: 32 }),
    { code: "JSONL_LINE_TOO_LARGE" }
  );
  await assert.rejects(
    () => validatePredictionJsonlStream(Readable.from([validLine]), fixtures.artifact_manifest, { maxRecords: 0 }),
    { code: "JSONL_RECORD_LIMIT" }
  );
});

test("unsupported contract kinds fail explicitly", () => {
  assert.throws(() => validateContract("unknown", {}), (error) => error instanceof ContractValidationError && error.code === "CONTRACT_KIND_UNSUPPORTED");
});
