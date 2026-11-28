import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { validateDatasetDocument } from "../packages/dataset_validation/pipeline.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(repoRoot, "scripts", "validate_manifest_schema.mjs");
const datasetCli = path.join(repoRoot, "scripts", "validate_dataset.mjs");
const mono = JSON.parse(fs.readFileSync(path.join(repoRoot, "datasets/examples/synthetic-monocular.json"), "utf8"));
const legacy = JSON.parse(fs.readFileSync(path.join(repoRoot, "datasets/manifests/perceive-site03-scenario007.json"), "utf8"));
const clone = (value) => structuredClone(value);

async function withTempDirectory(callback) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-negative-độc-lập-"));
  try {
    return await callback(directory);
  } finally {
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(`${path.resolve(os.tmpdir())}${path.sep}`));
    fs.rmSync(resolved, { recursive: true, force: true });
  }
}

function runNode(script, args, cwd) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: "utf8",
    windowsHide: true
  });
}

test("ground-truth failures expose stable semantic issue fields", async (t) => {
  const baseGroundTruth = {
    ground_truth_id: "synthetic-ground-truth",
    annotation_type: "other",
    asset_ref: "missing-annotation",
    annotation_format: "json",
    coordinate_system_ref: "missing-world",
    frame_reference: "frame_index",
    provenance: "synthetic",
    verification_status: "unverified"
  };

  await t.test("broken asset and coordinate references", () => {
    const document = clone(mono);
    document.ground_truth = [baseGroundTruth];
    const report = validateDatasetDocument(document, { scope: "semantic" });
    const assetIssue = report.issues.find((item) => item.json_path === "/ground_truth/0/asset_ref");
    const coordinateIssue = report.issues.find((item) => item.json_path === "/ground_truth/0/coordinate_system_ref");
    assert.deepEqual(
      [assetIssue.code, assetIssue.layer, assetIssue.severity, assetIssue.entity_id],
      ["BROKEN_REFERENCE", "semantic", "FAIL", "synthetic-ground-truth"]
    );
    assert.equal(coordinateIssue.code, "BROKEN_REFERENCE");
    assert.equal(report.dataset_readiness, "NOT EVALUATED");
    assert.equal(report.summary.exit_code, 1);
  });

  await t.test("wrong asset entity type", () => {
    const document = clone(mono);
    document.ground_truth = [{ ...baseGroundTruth, asset_ref: document.assets[0].asset_id, coordinate_system_ref: undefined }];
    const report = validateDatasetDocument(document, { scope: "semantic" });
    const issue = report.issues.find((item) => item.code === "INCOMPATIBLE_ASSET_TYPE");
    assert.equal(issue.entity_type, "ground_truth");
    assert.equal(issue.json_path, "/ground_truth/0/asset_ref");
  });
});

test("legacy normalization cannot bypass secure path validation", () => withTempDirectory((root) => {
  const document = clone(legacy);
  document.root = ".";
  document.manifest_file = "../outside.json";
  const report = validateDatasetDocument(document, {
    scope: "full",
    workspaceRoot: root,
    authorizedRoot: root
  });
  const issue = report.issues.find((item) => item.code === "PATH_TRAVERSAL");
  assert.equal(issue.layer, "physical");
  assert.equal(issue.entity_id, "source-manifest");
  assert.equal(issue.json_path, "/assets/0/relative_path");
  assert.equal(report.dataset_readiness, "NOT READY");
  assert.equal(report.summary.exit_code, 1);
}));

test("dataset profile cannot run after common physical validation blocks", () => withTempDirectory((root) => {
  const document = clone(mono);
  document.dataset_root = ".";
  let profileCalls = 0;
  const report = validateDatasetDocument(document, {
    scope: "full",
    workspaceRoot: root,
    authorizedRoot: root,
    profile: () => { profileCalls += 1; return { issues: [] }; }
  });
  assert.equal(profileCalls, 0);
  assert.equal(report.layers.physical, "BLOCKED");
  assert.equal(report.dataset_readiness, "NOT READY");
  assert.equal(report.summary.exit_code, 1);
}));

test("CLI process exit codes distinguish usage, input, validation, and success", async (t) => withTempDirectory(async (root) => {
  await t.test("unsupported scope is usage error 2", () => {
    const result = runNode(cli, ["--scope", "unsupported"], root);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--scope must be one of/);
  });

  await t.test("missing manifest is input error 2", () => {
    const result = runNode(cli, ["--json", path.join(root, "missing.json")], root);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Dataset validation error/);
  });

  await t.test("malformed JSON is input error 2", () => {
    const manifest = path.join(root, "malformed.json");
    fs.writeFileSync(manifest, "{ not json", "utf8");
    const result = runNode(cli, ["--json", manifest], root);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Dataset validation error/);
  });

  await t.test("structural validation failure is exit 1 with JSON report", () => {
    const manifest = path.join(root, "invalid.json");
    fs.writeFileSync(manifest, `${JSON.stringify({ schema_version: "1.0.0" })}\n`, "utf8");
    const result = runNode(cli, ["--json", manifest], root);
    assert.equal(result.status, 1, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.ok, false);
    assert.equal(output.reports[0].layers.structural, "FAIL");
    assert.equal(output.reports[0].summary.exit_code, 1);
  });

  await t.test("metadata-only validation succeeds from another working directory", () => {
    const manifest = path.join(repoRoot, "datasets/examples/synthetic-monocular.json");
    const result = runNode(cli, ["--scope", "semantic", "--json", manifest], root);
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.ok, true);
    assert.equal(output.reports[0].layers.physical, "NOT EVALUATED");
    assert.equal(output.reports[0].dataset_readiness, "NOT EVALUATED");
  });
}));

test("real-dataset command reports BLOCKED when an isolated workspace has no raw assets", () => withTempDirectory((root) => {
  const manifest = path.join(repoRoot, "datasets/manifests/perceive-site03-scenario007.json");
  const result = runNode(datasetCli, [manifest], root);
  assert.equal(result.status, 1, result.stderr);
  const output = JSON.parse(result.stdout);
  const issue = output.report.issues.find((item) => item.code === "AUTHORIZED_ROOT_MISSING");
  assert.equal(output.ok, false);
  assert.equal(issue.severity, "BLOCKED");
  assert.equal(issue.layer, "physical");
  assert.equal(output.report.dataset_readiness, "NOT READY");
  assert.equal(output.report.summary.exit_code, 1);
  assert.equal(fs.existsSync(path.join(root, "datasets/raw/perceive")), false);
}));
