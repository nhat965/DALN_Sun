import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { validateDatasetDocument } from "../packages/dataset_validation/pipeline.mjs";
import { renderValidationConsole } from "../packages/dataset_validation/report.mjs";
import {
  parseValidationArguments,
  runManifestValidation
} from "../scripts/validate_manifest_schema.mjs";

const mono = JSON.parse(fs.readFileSync("datasets/examples/synthetic-monocular.json", "utf8"));
const clone = (value) => structuredClone(value);

test("structural failure prevents semantic and physical evaluation", () => {
  const document = clone(mono);
  delete document.dataset;
  let resolverCalls = 0;
  const report = validateDatasetDocument(document, {
    scope: "full",
    physicalOptions: { resolver: () => { resolverCalls += 1; } }
  });
  assert.equal(report.layers.structural, "FAIL");
  assert.equal(report.layers.semantic, "NOT EVALUATED");
  assert.equal(report.layers.physical, "NOT EVALUATED");
  assert.equal(report.summary.exit_code, 1);
  assert.equal(resolverCalls, 0);
});

test("semantic failure prevents physical access", () => {
  const document = clone(mono);
  document.video_streams[0].camera_ref = "missing-camera";
  let hashCalls = 0;
  const report = validateDatasetDocument(document, {
    scope: "full",
    workspaceRoot: process.cwd(),
    authorizedRoot: process.cwd(),
    physicalOptions: { hashFile: () => { hashCalls += 1; return ""; } }
  });
  assert.equal(report.layers.semantic, "FAIL");
  assert.equal(report.layers.physical, "NOT EVALUATED");
  assert.equal(report.summary.exit_code, 1);
  assert.equal(hashCalls, 0);
});

test("physical scope requires an explicit authorized root", () => {
  const report = validateDatasetDocument(mono, { scope: "physical" });
  assert.equal(report.layers.physical, "BLOCKED");
  assert.equal(report.dataset_readiness, "NOT READY");
  assert.equal(report.summary.exit_code, 1);
  assert.ok(report.issues.some((item) => item.code === "AUTHORIZED_ROOT_REQUIRED"));
});

test("not-acquired assets block full readiness without falling back to semantic", () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-pipeline-"));
  try {
    const document = clone(mono);
    document.dataset_root = ".";
    const report = validateDatasetDocument(document, {
      scope: "full",
      workspaceRoot: temporary,
      authorizedRoot: temporary
    });
    assert.equal(report.layers.structural, "PASS");
    assert.notEqual(report.layers.semantic, "FAIL");
    assert.equal(report.layers.physical, "BLOCKED");
    assert.equal(report.dataset_readiness, "NOT READY");
    assert.equal(report.summary.exit_code, 1);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});

test("semantic scope does not require raw files and exits zero with explicit warnings", () => {
  const report = validateDatasetDocument(mono, { scope: "semantic" });
  assert.equal(report.layers.structural, "PASS");
  assert.equal(report.layers.semantic, "WARNING");
  assert.equal(report.layers.physical, "NOT EVALUATED");
  assert.equal(report.summary.exit_code, 0);
});

test("reports serialize without embedding full normalized manifest", () => {
  const report = validateDatasetDocument(mono, { scope: "semantic" });
  assert.ok(report.normalized_manifest);
  const json = JSON.stringify(report);
  assert.equal(json.includes("normalized_manifest"), false);
  const consoleOutput = renderValidationConsole(report);
  assert.match(consoleOutput, /Structural: PASS/);
  assert.match(consoleOutput, /Dataset readiness: NOT EVALUATED/);
  assert.match(consoleOutput, /Exit code: 0/);
});

test("CLI scopes, JSON mode, and usage errors are deterministic", () => {
  assert.deepEqual(
    parseValidationArguments(["--scope", "semantic", "--json", "manifest.json"]),
    { scope: "semantic", authorizedRoot: null, profile: null, json: true, help: false, paths: ["manifest.json"] }
  );
  assert.throws(() => parseValidationArguments(["--scope", "invalid"]), /must be one of/);
  assert.throws(() => parseValidationArguments(["--profile", "perceive-site03"]), /require --scope full/);
  const result = runManifestValidation(["--scope", "semantic", "--json", "datasets/examples/synthetic-monocular.json"]);
  assert.equal(result.exitCode, 0);
  assert.equal(JSON.parse(result.output).ok, true);
});
