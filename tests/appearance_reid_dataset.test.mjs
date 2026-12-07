import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { runAppearanceReid } from "../packages/appearance_reid/index.mjs";

test("actual P1-05 tracks produce reproducible OSNet appearance evidence",{timeout:300_000},async()=>{
  const repoRoot=process.cwd();const runName=`p1-07-real-test-${process.pid}-${Date.now()}`;
  const report=await runAppearanceReid({repoRoot,trackingReportPath:path.join(repoRoot,"reports/generated/local-tracking/p1-05-baseline-replay-accepted/run-report.json"),spatialReportPath:path.join(repoRoot,"reports/generated/perception-geometry/p1-06-baseline-accepted-atomic/run-report.json"),runName});
  assert.equal(report.summary.input_track_records,197);assert.equal(report.summary.valid_embeddings,189);assert.equal(report.summary.ineligible,8);assert.equal(report.summary.processing_failures,0);assert.equal(report.input_integrity.spatial_context.used_for_eligibility,false);
  const accepted=fs.readFileSync(path.join(repoRoot,"reports/generated/appearance-reid/p1-07-baseline-accepted-verified/embeddings.jsonl"),"utf8").trim().split("\n").map(JSON.parse);const replay=fs.readFileSync(report.artifacts.embeddings,"utf8").trim().split("\n").map(JSON.parse);assert.equal(replay.length,accepted.length);let maximum=0;for(let row=0;row<replay.length;row++)for(let column=0;column<512;column++)maximum=Math.max(maximum,Math.abs(replay[row].values[column]-accepted[row].values[column]));assert.ok(maximum<=1e-6,`maximum replay difference ${maximum}`);
  const experiment=JSON.parse(fs.readFileSync(report.artifacts.experiment_contract,"utf8"));assert.equal(experiment.data_mode_policy.ground_truth_used_as_prediction,false);assert.equal(experiment.components.some(item=>item.component_role==="ASSOCIATOR"),false);
});
