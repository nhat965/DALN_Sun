import fs from "node:fs";
import { POLICY } from "../packages/physicalai_source/policy.mjs";
import { predictionFrameFromContext } from "../packages/physicalai_source/index.mjs";

export function context(index=2) {
  return {dataset_scope:POLICY.scope,camera_id:"camera_0361",sensor_id:"camera_0361:rgb",publisher_camera_id:361,source_frame_index:index,timeline_id:POLICY.timeline.timeline_id,video_asset_id:"video:camera_0361",timestamp:{status:"AVAILABLE",source:"PRESENTATION_TIMESTAMP",ticks:index*512,timebase:POLICY.timeline.timebase},image:{width:1920,height:1080,coordinate_space:"MONO_ENCODED_PIXELS"},status:"AVAILABLE",physical_synchronization:"UNVERIFIED",layout:"FULL_MONO_VIEW_NO_CROP"};
}
function frame(index=2) {const c=context(index);return Object.fromEntries(["camera_id","sensor_id","publisher_camera_id","source_frame_index","timeline_id","timestamp"].map(k=>[k,c[k]]));}
export function gtRecord() {
  // Acquired synthetic dataset first raw row; fixture validates wire semantics,
  // not independent annotation completeness or scientific accuracy.
  return {schema_version:"1.0.0",record_type:"PHYSICALAI_GT_OBSERVATION",record_id:"gt:scene041:camera_0361:2:2",data_mode:"GROUND_TRUTH",dataset_scope:structuredClone(POLICY.scope),frame:frame(),source_annotation:{relative_path:"ground_truth.txt",sha256:POLICY.assets["ground_truth.txt"].sha256,revision:POLICY.scope.dataset_revision,normalization:"physicalai-raw-preserving-1.0.0",source_line:1,raw_fields:["361","2","2","918","414","78","216","-6.35622","-6.68688"]},provenance:"synthetic",publisher_object_id:2,camera_scoped_gt_id:`gt:${POLICY.scope.session_id}:camera_0361:2`,raw_box:{xywh:[918,414,78,216],arithmetic_xyxy:[918,414,996,630],coordinate_space:"SOURCE_MONO_ENCODED_PIXELS",endpoint_convention:"UNRESOLVED",boundary_status:"INSIDE",transform:"RAW_XYWH_PRESERVED_ARITHMETIC_EXTENTS_ONLY"},raw_world:{xy:[-6.35622,-6.68688],unit:"unknown",semantics:"PUBLISHER_PROJECTED_BOTTOM_POINT_UNRESOLVED_AXES_ORIGIN_UNIT",world_scoring_enabled:false},evaluation_eligibility:"PROTOCOL_APPROVAL_REQUIRED"};
}
export function availability(index=0,count=0) {
  const r=gtRecord();return {schema_version:r.schema_version,record_type:"PHYSICALAI_ANNOTATION_AVAILABILITY",record_id:`availability:camera_0361:${index}`,data_mode:"GROUND_TRUTH",dataset_scope:r.dataset_scope,frame:frame(index),source_annotation:{relative_path:"ground_truth.txt",sha256:r.source_annotation.sha256,revision:r.source_annotation.revision,normalization:r.source_annotation.normalization},provenance:"synthetic",annotation_status:count?"ANNOTATION_PRESENT_COMPLETENESS_UNRESOLVED":"ANNOTATION_ABSENT_COMPLETENESS_UNRESOLVED",observed_annotation_count:count,completeness:"UNRESOLVED",verified_negative:false,automatic_false_positive_scoring:false};
}
export function prediction() {
  const fixtures=JSON.parse(fs.readFileSync(new URL("./fixtures/contracts/synthetic-contract-fixtures.json",import.meta.url)));
  const r=structuredClone(fixtures.detection);r.schema_version="1.2.0";r.data_mode="PREDICTED";r.dataset_scope=structuredClone(POLICY.scope);r.frame=predictionFrameFromContext(context());
  r.payload.bounding_box={format:"XYXY",coordinate_space:"MONO_ENCODED_PIXELS",edge_convention:"CONTINUOUS_HALF_OPEN",values:[10,10,20,20],image_width:1920,image_height:1080,clipping_policy:"REJECT"};
  if(r.payload.observation_point) {r.payload.observation_point.coordinate_space="MONO_ENCODED_PIXELS";r.payload.observation_point.values=[15,20];}
  return r;
}
export function sourceArtifact() {return {schema_version:"1.0.0",artifact_kind:"GT_OBSERVATIONS",data_mode:"GROUND_TRUTH",dataset_scope:POLICY.scope,relative_path:"gt.jsonl",integrity:{sha256:"0".repeat(64),size_bytes:0,record_count:0},status:"COMPLETE",normalizer:"physicalai-raw-preserving-1.0.0"};}
