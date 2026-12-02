import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { runVerticalSlice, validateEvidenceBundle, validateVerticalSliceRunName, VerticalSliceError } from "../packages/vertical_slice/index.mjs";

const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
const scope = { dataset_id: "perceive-multiview-retail-tracking", dataset_revision: "6cf0e10", site_id: "site03", scene_id: "site03_scene03", session_id: "007_site03_sparse_tracks" };

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "p1-10-"));
  for (const directory of ["reports/generated", "datasets/manifests", "datasets/raw/perceive"]) fs.mkdirSync(path.join(root, directory), { recursive: true });
  fs.writeFileSync(path.join(root, "datasets/manifests/perceive-site03-scenario007.json"), "{}\n");
  spawnSync("git", ["init"], { cwd: root });
  spawnSync("git", ["config", "user.email", "test@example.invalid"], { cwd: root });
  spawnSync("git", ["config", "user.name", "P1-10 Test"], { cwd: root });
  fs.writeFileSync(path.join(root, "tracked.txt"), "fixture\n");
  spawnSync("git", ["add", "tracked.txt"], { cwd: root });
  spawnSync("git", ["commit", "-m", "fixture"], { cwd: root });
  return root;
}

function stage(root, directory, runName, primaryKey, extra = {}) {
  const output = path.join(root, "reports/generated", directory, runName);
  fs.mkdirSync(output, { recursive: true });
  const artifact = path.join(output, `${primaryKey}.jsonl`);
  fs.writeFileSync(artifact, "{}\n");
  const digest = sha(fs.readFileSync(artifact));
  const manifest = path.join(output, "prediction-artifact-manifest.json");
  fs.writeFileSync(manifest, `${JSON.stringify({ artifact_status: "COMPLETE", integrity: { sha256: digest } })}\n`);
  const artifacts = { [primaryKey]: artifact, prediction_manifest: manifest };
  for (const [key, content] of Object.entries(extra)) {
    const file = path.join(output, `${key}.jsonl`); fs.writeFileSync(file, content); artifacts[key] = file;
  }
  const report = { report_version: "1.0.0", dataset_scope: scope, artifacts, summary: {} };
  const reportPath = path.join(output, "run-report.json");
  fs.writeFileSync(reportPath, `${JSON.stringify(report)}\n`);
  return { ...report, report_path: reportPath };
}

function dependencies(root, calls, { failDoctor = false } = {}) {
  const preflight = {
    buildDoctorReport: () => ({ summary: { exit_code: failDoctor ? 1 : 0, required_failures: failDoctor ? 1 : 0 }, checks: [{ component: "project-python", version: "3.12.0" }, { component: "ffmpeg", source: "configured project-local tools" }] }),
    loadAndValidateDataset: () => ({ summary: { exit_code: 0 }, issues: [] }),
    inspectManifestVideos: () => ({ inspection_completion: { status: "COMPLETE" }, verification_status: "PASS_WITH_UNVERIFIED_PHYSICAL_SYNCHRONIZATION" }),
  };
  const wrap = (name, fn) => async (options) => { calls.push(name); return fn(options); };
  return {
    ...preflight,
    detectPersons: wrap("detection", ({ runName }) => stage(root, "person-detection", runName, "predictions")),
    runLocalTracking: wrap("tracking", ({ runName }) => stage(root, "local-tracking", runName, "local_tracks")),
    runPerceptionGeometry: wrap("spatial", ({ runName }) => stage(root, "perception-geometry", runName, "spatial_observations")),
    runAppearanceReid: wrap("appearance", ({ runName }) => stage(root, "appearance-reid", runName, "appearance_records", { embeddings: "{}\n" })),
    runMultiCameraAssociation: wrap("association", ({ runName }) => ({ ...stage(root, "multi-camera-association", runName, "association_decisions", { candidate_accounting: "{}\n", local_to_global_mapping: "{}\n", tracklets: "{}\n" }), summary: { matched_candidates: 0, ambiguous_candidates: 2, predicted_global_tracks: 7 } })),
    runEvaluationHarness: wrap("evaluation", ({ runName, inputMode, inputIntegrity }) => {
      assert.equal(inputMode, "FRESH_PIPELINE"); assert.equal(Object.keys(inputIntegrity).length, 5);
      const report = stage(root, "evaluation", runName, "evaluation_results");
      return { ...report, scientific_evaluation_status: "NOT_EVALUATED", reproducibility: { accepted_baseline_comparison: { status: "NOT_COMPARABLE_FRESH_INPUTS" } } };
    }),
  };
}

test("one orchestrator call executes stages in order and publishes a verified complete bundle", async () => {
  const root = fixture(); const calls = [];
  try {
    const result = await runVerticalSlice({ repoRoot: root, runName: "integration", dependencies: dependencies(root, calls), env: { SMARTSTORE_PYTHON: "portable-python" } });
    assert.deepEqual(calls, ["detection", "tracking", "spatial", "appearance", "association", "evaluation"]);
    assert.equal(result.implementation_status, "PASS");
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "reports/generated/vertical-slice/integration/evidence-manifest.json")));
    assert.equal(validateEvidenceBundle(root, manifest).ok, true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("failed preflight stops downstream stages and never publishes a complete bundle", async () => {
  const root = fixture(); const calls = [];
  try {
    await assert.rejects(runVerticalSlice({ repoRoot: root, runName: "blocked", dependencies: dependencies(root, calls, { failDoctor: true }), env: { SMARTSTORE_PYTHON: "portable-python" } }), (error) => error instanceof VerticalSliceError && error.code === "VERTICAL_SLICE_PREFLIGHT_FAILED");
    assert.deepEqual(calls, []);
    assert.equal(fs.existsSync(path.join(root, "reports/generated/vertical-slice/blocked")), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("unsafe run names and evidence tampering fail closed", async () => {
  assert.throws(() => validateVerticalSliceRunName("../escape"), /safe ASCII/);
  const root = fixture(); const calls = [];
  try {
    await runVerticalSlice({ repoRoot: root, runName: "tamper", dependencies: dependencies(root, calls), env: { SMARTSTORE_PYTHON: "portable-python" } });
    const manifestPath = path.join(root, "reports/generated/vertical-slice/tamper/evidence-manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath));
    fs.appendFileSync(path.join(root, manifest.entries[0].relative_path), "tampered");
    assert.throws(() => validateEvidenceBundle(root, manifest), (error) => error.code === "VERTICAL_SLICE_BUNDLE_INTEGRITY_INVALID");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("missing dependency and incomplete evidence fail with actionable codes", async () => {
  const root = fixture();
  try {
    await assert.rejects(runVerticalSlice({ repoRoot: root, runName: "missing", dependencies: {}, env: {} }), (error) => error.code === "VERTICAL_SLICE_DEPENDENCY_MISSING");
    assert.throws(() => validateEvidenceBundle(root, { schema_version: "1.0.0", manifest_type: "P1_10_VERTICAL_SLICE_EVIDENCE", artifact_status: "COMPLETE", entries: [] }), (error) => error.code === "VERTICAL_SLICE_BUNDLE_INVALID");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("invalid upstream scope stops before downstream publication", async () => {
  const root = fixture(); const calls = []; const deps = dependencies(root, calls);
  const original = deps.detectPersons;
  deps.detectPersons = async (options) => ({ ...await original(options), dataset_scope: { ...scope, site_id: "other-site" } });
  try {
    await assert.rejects(runVerticalSlice({ repoRoot: root, runName: "wrong-scope", dependencies: deps, env: { SMARTSTORE_PYTHON: "portable-python" } }), (error) => error.code === "VERTICAL_SLICE_SCOPE_MISMATCH");
    assert.deepEqual(calls, ["detection"]);
    assert.equal(fs.existsSync(path.join(root, "reports/generated/vertical-slice/wrong-scope")), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("missing upstream artifact and pre-existing output are rejected", async () => {
  const root = fixture(); const calls = []; const deps = dependencies(root, calls);
  const original = deps.runAppearanceReid;
  deps.runAppearanceReid = async (options) => { const result = await original(options); fs.rmSync(result.artifacts.embeddings); return result; };
  try {
    await assert.rejects(runVerticalSlice({ repoRoot: root, runName: "missing-artifact", dependencies: deps, env: { SMARTSTORE_PYTHON: "portable-python" } }), /ENOENT/);
    fs.mkdirSync(path.join(root, "reports/generated/vertical-slice/existing"), { recursive: true });
    await assert.rejects(runVerticalSlice({ repoRoot: root, runName: "existing", dependencies: dependencies(root, []), env: { SMARTSTORE_PYTHON: "portable-python" } }), (error) => error.code === "VERTICAL_SLICE_OUTPUT_EXISTS");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
