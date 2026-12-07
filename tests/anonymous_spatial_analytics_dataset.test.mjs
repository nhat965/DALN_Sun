import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { runAnonymousSpatialAnalytics } from "../packages/anonymous_spatial_analytics/index.mjs";

const repoRoot = process.cwd();
const evidenceRun = path.join(repoRoot, "reports", "generated", "global-trajectory-fusion", "p2-03-contract-postcommit-6ce5db9");
const analyticsRoot = path.join(repoRoot, "reports", "generated", "anonymous-spatial-analytics");

test("verified P2-03 evidence produces honest real analytics and unavailable zone outputs", { timeout: 120_000 }, async (context) => {
  const runName = `analytics-test-${process.pid}-${Date.now()}`;
  const output = path.join(analyticsRoot, runName);
  context.after(() => fs.rmSync(output, { recursive: true, force: true }));
  const report = await runAnonymousSpatialAnalytics({ repoRoot, evidenceRunPath: evidenceRun, runName });
  assert.equal(report.implementation_status, "PASS_WITH_WARNINGS");
  assert.equal(report.accounting.input.trajectory_points, 197);
  assert.equal(report.accounting.input.valid_positions, 188);
  assert.equal(report.accounting.input.missing_observations, 9);
  assert.equal(report.accounting.input.terminated_lifecycle, 3);
  assert.equal(report.accounting.input.fused_uncertainty_unknown, 189);
  assert.equal(report.accounting.output.path_features, 7);
  assert.equal(report.accounting.output.temporal_features, 7);
  assert.equal(report.accounting.output.occupancy_observations, 179);
  assert.equal(report.accounting.output.zone_memberships, 0);
  assert.equal(report.availability.real_zone_membership, "UNAVAILABLE_NO_AUTHORIZED_ZONE_GEOMETRY");
  assert.equal(report.availability.unique_person_occupancy, "UNAVAILABLE_NO_INDEPENDENT_IDENTITY_EVIDENCE");
  const bundle = JSON.parse(fs.readFileSync(path.join(output, "bundle-manifest.json")));
  assert.equal(bundle.entries.length, 19);
  for (const entry of bundle.entries) {
    const bytes = fs.readFileSync(path.join(repoRoot, entry.relative_path));
    assert.equal(bytes.length, entry.size_bytes);
    assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), entry.sha256);
  }
  for (const type of ["zone-membership", "dwell-interval", "transition-event"]) {
    assert.equal(fs.readFileSync(path.join(output, `${type}.jsonl`), "utf8"), "");
    const manifest = JSON.parse(fs.readFileSync(path.join(output, `${type}.manifest.json`)));
    assert.equal(manifest.availability_status, "UNAVAILABLE_NO_AUTHORIZED_ZONE_GEOMETRY");
    assert.equal(manifest.integrity.record_count, 0);
  }
  await assert.rejects(() => runAnonymousSpatialAnalytics({ repoRoot, evidenceRunPath: evidenceRun, runName }), { code: "ANALYTICS_OUTPUT_EXISTS" });
});

test("independent analytics runs reproduce one semantic hash", { timeout: 120_000 }, async (context) => {
  const names = [`analytics-replay-a-${process.pid}-${Date.now()}`, `analytics-replay-b-${process.pid}-${Date.now()}`];
  context.after(() => names.forEach((name) => fs.rmSync(path.join(analyticsRoot, name), { recursive: true, force: true })));
  const reports = [];
  for (const runName of names) reports.push(await runAnonymousSpatialAnalytics({ repoRoot, evidenceRunPath: evidenceRun, runName }));
  assert.equal(reports[0].reproducibility.semantic_protocol, "p2-04-semantic-1.0.0");
  assert.equal(reports[0].reproducibility.normalized_semantic_sha256, reports[1].reproducibility.normalized_semantic_sha256);
});

test("tampered P2-03 bundle manifest fails before analytics publication", async (context) => {
  const fixture = path.join(analyticsRoot, `.tampered-p2-03-${process.pid}-${Date.now()}`);
  fs.mkdirSync(fixture, { recursive: false });
  context.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const bundle = JSON.parse(fs.readFileSync(path.join(evidenceRun, "bundle-manifest.json")));
  bundle.entries[0].sha256 = "0".repeat(64);
  fs.writeFileSync(path.join(fixture, "bundle-manifest.json"), `${JSON.stringify(bundle, null, 2)}\n`);
  const runName = `tampered-${process.pid}-${Date.now()}`;
  await assert.rejects(() => runAnonymousSpatialAnalytics({ repoRoot, evidenceRunPath: fixture, runName }), { code: "ANALYTICS_P2_03_BUNDLE_HASH_INVALID" });
  assert.equal(fs.existsSync(path.join(analyticsRoot, runName)), false);
});

test("missing evidence dependencies fail without publishing output", async () => {
  const runName = `missing-${process.pid}-${Date.now()}`;
  await assert.rejects(() => runAnonymousSpatialAnalytics({ repoRoot, evidenceRunPath: path.join(analyticsRoot, "does-not-exist"), runName }));
  assert.equal(fs.existsSync(path.join(analyticsRoot, runName)), false);
});
