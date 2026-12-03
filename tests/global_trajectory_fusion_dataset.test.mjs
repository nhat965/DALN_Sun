import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { runGlobalTrajectoryFusion } from "../packages/global_trajectory_fusion/index.mjs";

const repoRoot = process.cwd();
const evidenceRun = path.join(repoRoot, "reports", "generated", "vertical-slice", "p1-10-postcommit-fe56124");

function copiedBundle(context, mutate) {
  const root = path.join(repoRoot, "reports", "generated", "global-trajectory-fusion", `.fixture-bundle-${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`);
  fs.mkdirSync(root, { recursive: false });
  for (const name of ["evidence-manifest.json", "run-report.json", "experiment-contract.json"]) fs.copyFileSync(path.join(evidenceRun, name), path.join(root, name));
  const manifestPath = path.join(root, "evidence-manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath));
  mutate(manifest);
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("verified P1-10 artifacts produce honest singleton global trajectories", { timeout: 120_000 }, async (context) => {
  assert.equal(fs.existsSync(evidenceRun), true, "verified P1-10 post-commit evidence is required");
  const runName = `fusion-test-${process.pid}-${Date.now()}`;
  const outputRoot = path.join(repoRoot, "reports", "generated", "global-trajectory-fusion", runName);
  context.after(() => fs.rmSync(outputRoot, { recursive: true, force: true }));
  const report = await runGlobalTrajectoryFusion({ repoRoot, evidenceRunPath: evidenceRun, runName });
  assert.equal(report.implementation_status, "PASS");
  assert.equal(report.accounting.output.fused_position_records, 189);
  assert.equal(report.accounting.output.valid_fused_positions, 188);
  assert.equal(report.accounting.output.invalid_fused_positions, 1);
  assert.equal(report.accounting.output.singleton_passthrough_positions, 188);
  assert.equal(report.accounting.output.multi_source_fused_positions, 0);
  assert.equal(report.accounting.output.trajectory_points, 197);
  assert.equal(report.accounting.output.missing_observation_points, 9);
  assert.equal(report.accounting.invariants.all_global_ids_singleton, true);
  assert.equal(report.scientific_evaluation_status, "NOT_EVALUATED");
  const manifest = JSON.parse(fs.readFileSync(path.join(outputRoot, "bundle-manifest.json")));
  for (const entry of manifest.entries) {
    const bytes = fs.readFileSync(path.join(repoRoot, entry.relative_path));
    assert.equal(bytes.length, entry.size_bytes);
    assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), entry.sha256);
  }
  await assert.rejects(() => runGlobalTrajectoryFusion({ repoRoot, evidenceRunPath: evidenceRun, runName }), { code: "FUSION_OUTPUT_EXISTS" });
});

test("tampered P1-10 evidence hashes fail closed", { timeout: 120_000 }, async (context) => {
  const root = copiedBundle(context, (manifest) => { manifest.entries[0].sha256 = "0".repeat(64); });
  await assert.rejects(() => runGlobalTrajectoryFusion({ repoRoot, evidenceRunPath: root, runName: `tamper-${process.pid}-${Date.now()}` }), { code: "FUSION_INPUT_INTEGRITY_INVALID" });
});

test("incomplete P1-10 evidence manifests fail closed", { timeout: 120_000 }, async (context) => {
  const root = copiedBundle(context, (manifest) => { manifest.artifact_status = "INCOMPLETE"; });
  await assert.rejects(() => runGlobalTrajectoryFusion({ repoRoot, evidenceRunPath: root, runName: `incomplete-${process.pid}-${Date.now()}` }), { code: "FUSION_P1_10_BUNDLE_INCOMPLETE" });
});

test("missing evidence dependencies fail without publishing output", async () => {
  const runName = `missing-${process.pid}-${Date.now()}`;
  const output = path.join(repoRoot, "reports", "generated", "global-trajectory-fusion", runName);
  await assert.rejects(() => runGlobalTrajectoryFusion({ repoRoot, evidenceRunPath: path.join(repoRoot, "reports", "generated", "does-not-exist"), runName }));
  assert.equal(fs.existsSync(output), false);
});
