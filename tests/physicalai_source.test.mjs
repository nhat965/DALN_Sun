import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { validateContract,validateGroundTruthRecord,validatePredictionRecord } from "../packages/contracts/index.mjs";
import { DEFAULT_TRACKER_CONFIGURATION } from "../packages/local_tracking/index.mjs";
import { POLICY,MANIFEST_PATH,requireMetadata,inspectRawBox,inspectCalibration } from "../packages/physicalai_source/policy.mjs";
import { assertAnnotationAvailability,compatibilityGate,predictionFrameFromContext,resolveTrackerBinding,validateSourcePrediction } from "../packages/physicalai_source/index.mjs";
import { availability,context,gtRecord,prediction,sourceArtifact } from "./physicalai_fixtures.mjs";

test("source manifest truthfully uses existing unified1.0.0 with immutable NVIDIA extension",()=>{
  const m=JSON.parse(fs.readFileSync(MANIFEST_PATH));assert.equal(requireMetadata(m),m);assert.equal(m.cameras.length,10);assert.equal(m.assets.length,21);assert.equal(m.coordinate_systems[0].units,"unknown");
});
test("raw-preserving source GT validates independently of Perceive and prediction contracts",()=>{
  const r=gtRecord();assert.equal(validateContract("physicalai_gt",r).ok,true);assert.equal(validateGroundTruthRecord(r).ok,false);assert.equal(validatePredictionRecord(r).ok,false);
});
test("annotation presence and absence both retain unresolved completeness",()=>{
  for(const r of [availability(),availability(2,4)]) {assert.equal(validateContract("physicalai_availability",r).ok,true);const result=assertAnnotationAvailability(r);assert.equal(result.scoring_eligible,false);assert.equal(result.automatic_false_positive_scoring,false);}
});
test("raw box wholly inside image is preserved without an endpoint claim",()=>{const r=inspectRawBox([1,2,3,4]);assert.deepEqual(r.xywh,[1,2,3,4]);assert.deepEqual(r.arithmetic_xyxy,[1,2,4,6]);assert.equal(r.endpoint_convention,"UNRESOLVED");assert.equal(r.boundary_status,"INSIDE");});
test("box touching the numeric image boundary is distinct from out-of-image",()=>{assert.equal(inspectRawBox([1919,1079,1,1]).boundary_status,"TOUCHING_BOUNDARY");});
test("partial box retains all original values and arithmetic extents",()=>{const r=inspectRawBox([-1,4,10,20]);assert.equal(r.boundary_status,"PARTIALLY_OUTSIDE");assert.equal(r.xywh[0],-1);assert.equal(r.arithmetic_xyxy[0],-1);});
test("fully outside box is accounted rather than silently discarded",()=>{assert.equal(inspectRawBox([1920,0,1,1]).boundary_status,"FULLY_OUTSIDE");});
test("degenerate and nonfinite raw boxes are rejected",()=>{for(const b of [[0,0,0,1],[0,0,-1,1],[NaN,0,1,1],[0,Infinity,1,1],[1e308,0,1e308,1]]) assert.throws(()=>inspectRawBox(b));});
test("endpoint edge preserves uncertainty instead of adding an inclusive pixel",()=>{const r=inspectRawBox([0,0,1,1]);assert.deepEqual(r.arithmetic_xyxy,[0,0,1,1]);assert.equal(r.endpoint_convention,"UNRESOLVED");});
test("new prediction1.2 supports mono pixels;1.1 remains strict and unchanged",()=>{const r=prediction();assert.equal(validatePredictionRecord(r).ok,true,JSON.stringify(validatePredictionRecord(r)));assert.equal(validatePredictionRecord({...r,schema_version:"1.1.0"}).ok,false);assert.equal(validateSourcePrediction(r).ok,true);});
test("actual PTS context can become a prediction frame without any GT fields",()=>{const f=predictionFrameFromContext(context(299));assert.equal(f.image.width,1920);assert.equal(f.timestamp.ticks,299*512);assert.equal(f.sensor_id,"camera_0361:rgb");assert.equal(f.synchronization_status,"METADATA_ALIGNED");assert.equal("publisher_object_id" in f,false);});
test("30FPS runtime binding applies scaling once and preserves defaults/frozen reference",()=>{const before=structuredClone(DEFAULT_TRACKER_CONFIGURATION);const r=resolveTrackerBinding();assert.equal(r.max_time_lost,30);assert.equal(r.tracker_parameters.track_buffer,30);assert.equal(r.tracker_parameters.nominal_frame_rate,30);assert.match(r.expiry_comparison,/> max_time_lost$/);assert.equal(r.first_expiry_after_absent_updates,31);assert.deepEqual(DEFAULT_TRACKER_CONFIGURATION,before);assert.equal(before.nominal_frame_rate,15);assert.equal(r.association_thresholds_changed,false);});
test("calibration preserves P/H values while world capabilities remain blocked",()=>{const raw={"camera projection matrix":[[1,0,0,0],[0,1,0,0],[0,0,0,1]],"homography matrix":[[1,0,0],[0,1,0],[0,0,1]],reprojection_error:0};const c=inspectCalibration("camera_0361",raw);assert.deepEqual(c.projection_matrix,raw["camera projection matrix"]);assert.equal(c.world_unit,"unknown");assert.match(c.world_localization,/BLOCKED/);assert.equal(c.intrinsic_extrinsic_decomposition,null);});
test("compatibility gate separates contract validity from scientific scoring readiness",()=>{const report=compatibilityGate({manifest:JSON.parse(fs.readFileSync(MANIFEST_PATH)),gtArtifact:sourceArtifact(),prediction:prediction(),availability:availability()});assert.equal(report.gt_contract_valid,true);assert.equal(report.prediction_contract_compatibility.ok,true);assert.equal(report.performance_scoring_enabled,false);assert.match(report.world_localization,/BLOCKED/);assert.match(report.official_3d_box_hota,/BLOCKED/);assert.equal(report.metric_readiness.length,6);assert.ok(report.metric_readiness.every(m=>m.readiness.startsWith("BLOCKED")));});
