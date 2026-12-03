import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { validateContract, validatePredictionRecord } from "../contracts/index.mjs";
import { DEFAULT_TRACKER_CONFIGURATION } from "../local_tracking/index.mjs";
import { loadAndValidateDataset } from "../dataset_validation/pipeline.mjs";
import { resolveSecureAssetPath, validateRelativeAssetPath } from "../dataset_validation/secure_path.mjs";
import { sha256FileStreaming } from "../dataset_validation/physical.mjs";
import { validatePhysicalaiScene041Profile } from "../dataset_validation/profiles/physicalai_scene041.mjs";
import { POLICY, POLICY_SHA256, REPO_ROOT, MANIFEST_PATH, PhysicalaiError, requireMetadata, requireScope, stableJson, sha256, deepFreeze, inspectCalibration } from "./policy.mjs";
export { POLICY, POLICY_SHA256, PhysicalaiError, inspectRawBox, inspectCalibration, requireCapability } from "./policy.mjs";

export function datasetResourceSnapshot(reserveBytes=0) {
  let bytes=0;
  function count(directory) {
    if(!fs.existsSync(directory)) return;
    let entries;try {entries=fs.readdirSync(directory,{withFileTypes:true});}catch(error){if(error.code==="ENOENT")return;throw error;}
    for(const entry of entries) {
      const file=path.join(directory,entry.name);
      if(entry.isSymbolicLink()) continue;
      if(entry.isDirectory()) count(file);else if(entry.isFile()) {try{bytes+=fs.statSync(file).size;}catch(error){if(error.code!=="ENOENT")throw error;}}
    }
  }
  for(const relative of ["datasets/raw/physicalai-smartspaces","reports/generated/p2-01-stage-b","reports/generated/physicalai-integration"]) count(path.join(REPO_ROOT,relative));
  const disk=fs.statfsSync(REPO_ROOT),free=Number(disk.bavail)*Number(disk.bsize);
  requireReport(Number.isSafeInteger(reserveBytes) && reserveBytes>=0 && bytes+reserveBytes<=12000000000 && free>=reserveBytes+1000000000,"SOURCE_DISK_BUDGET_EXCEEDED");
  return {task_bytes:bytes,reserve_bytes:reserveBytes,maximum_bytes:12000000000,drive_free_bytes:free};
}

const authorizations = new WeakSet();
const FROZEN_SHA = "4a17bb8e7e5d4f2787388bdadda3c49f3e2b10bf048621e0963b444027b62c43";
function assertAuthorization(auth) {
  if (!authorizations.has(auth)) throw new PhysicalaiError("SOURCE_AUTHORIZATION_REQUIRED", "Use the official manifest and physical profile before source processing.");
}
function requireReport(ok, code, details) { if (!ok) throw new PhysicalaiError(code, code, details); }
export function authorizeSource({ manifestPath = MANIFEST_PATH, authorizedRoot = path.join(REPO_ROOT, POLICY.raw_root) } = {}) {
  if (String(authorizedRoot).split(/[\\/]/).includes("..")) throw new PhysicalaiError("SOURCE_ROOT_INVALID", "Traversal is forbidden in an explicit source root.");
  requireMetadata(JSON.parse(fs.readFileSync(manifestPath, "utf8")));
  const report = loadAndValidateDataset(manifestPath, { scope:"full", workspaceRoot:REPO_ROOT, authorizedRoot, profile:validatePhysicalaiScene041Profile });
  requireReport(report.summary.exit_code === 0, "SOURCE_MANIFEST_GATE_FAILED", report);
  const auth = deepFreeze({ canonicalRoot:fs.realpathSync.native(authorizedRoot), manifest:JSON.parse(fs.readFileSync(manifestPath,"utf8")), report });
  authorizations.add(auth);
  return auth;
}
function toolchain() {
  const extension = process.platform === "win32" ? ".exe" : "";
  const paths = Object.fromEntries(["ffmpeg","ffprobe"].map(name => [name+"_path",path.join(REPO_ROOT,".tools/ffmpeg/bin",name+extension)]));
  for (const value of Object.values(paths)) requireReport(fs.statSync(value).isFile(), "SOURCE_TOOLCHAIN_UNAVAILABLE");
  return paths;
}
function worker(request, { timeoutMs = 300000 } = {}) {
  const python = process.env.SMARTSTORE_PYTHON ?? path.join(REPO_ROOT,".tools/python-embed/python.exe");
  const result = spawnSync(python,["-B","-m","packages.physicalai_source.worker"],{ cwd:REPO_ROOT,input:JSON.stringify(request),encoding:"utf8",timeout:timeoutMs,maxBuffer:32*1024*1024,windowsHide:true,env:{...process.env,PYTHONUTF8:"1",PYTHONDONTWRITEBYTECODE:"1"} });
  if (result.error || result.status !== 0) throw new PhysicalaiError("SOURCE_WORKER_FAILED", "Source worker rejected the request or failed.", {error:result.error?.message,stderr:result.stderr,exit_code:result.status});
  return JSON.parse(result.stdout);
}
export function frameRequest(auth) {
  assertAuthorization(auth);
  // Deliberate allowlist: no GT asset, ID, box, position, label or correspondence.
  return {mode:"FRAMES",dataset_scope:POLICY.scope,policy_sha256:POLICY_SHA256,authorized_root:auth.canonicalRoot,toolchain:toolchain()};
}
const CONTEXT_KEYS = ["dataset_scope","camera_id","sensor_id","publisher_camera_id","source_frame_index","timeline_id","video_asset_id","timestamp","image","status","physical_synchronization","layout","pixel_sha256"];
export function predictionFrameFromContext(context) {
  requireScope(context?.dataset_scope);
  requireReport(Object.keys(context).every(key=>CONTEXT_KEYS.includes(key)),"GT_OR_UNKNOWN_FIELD_IN_FRAME_INPUT");
  const cam=context.camera_id,index=context.source_frame_index;
  requireReport(POLICY.camera_ids.includes(cam) && context.sensor_id===cam+":rgb" && context.publisher_camera_id===Number(cam.split("_")[1]) && context.video_asset_id==="video:"+cam,"SOURCE_CAMERA_BINDING_INVALID");
  requireReport(Number.isInteger(index) && index>=0 && index<300 && context.timeline_id===POLICY.timeline.timeline_id,"SOURCE_FRAME_TIMELINE_INVALID");
  requireReport(context.status==="AVAILABLE" && context.layout==="FULL_MONO_VIEW_NO_CROP" && context.physical_synchronization==="UNVERIFIED","SOURCE_FRAME_UNAVAILABLE");
  requireReport(stableJson(context.image)===stableJson({width:1920,height:1080,coordinate_space:"MONO_ENCODED_PIXELS"}),"SOURCE_MONO_IMAGE_INVALID");
  requireReport(stableJson(context.timestamp)===stableJson({status:"AVAILABLE",source:"PRESENTATION_TIMESTAMP",ticks:index*512,timebase:POLICY.timeline.timebase}),"SOURCE_ACTUAL_TIMESTAMP_INVALID");
  return {camera_id:cam,sensor_id:cam+":rgb",video_asset_id:"video:"+cam,source_frame_index:index,frame_index_scope:"VIDEO_ASSET_ZERO_BASED",sampling:{method:"ALL_FRAMES",stride:1},image:context.image,timestamp:context.timestamp,synchronization_status:"METADATA_ALIGNED"};
}
export function runFrameAdapter(auth) {
  // Each of10 assets has a30s bounded probe and90s decoder timer.
  const result=worker(frameRequest(auth),{timeoutMs:10*(30000+90000)+30000});
  requireReport(result.available===result.requested && result.contexts.length===POLICY.camera_ids.length*300,"SOURCE_FRAME_COVERAGE_INCOMPLETE",result);
  let ordinal=0;
  for(const cam of POLICY.camera_ids) for(let i=0;i<300;i++) {
    const context=result.contexts[ordinal++];predictionFrameFromContext(context);
    requireReport(context.camera_id===cam && context.source_frame_index===i && /^[a-f0-9]{64}$/.test(context.pixel_sha256),"SOURCE_FRAME_ENUMERATION_INVALID");
  }
  return result;
}
export function loadCalibrations(auth) {
  assertAuthorization(auth);
  return POLICY.camera_ids.map(camera=>{
    const relative=camera+"/calibration.json",bytes=fs.readFileSync(path.join(auth.canonicalRoot,relative));
    requireReport(bytes.length===POLICY.assets[relative].size_bytes && sha256(bytes)===POLICY.assets[relative].sha256,"CALIBRATION_RAW_INTEGRITY_CHANGED");
    return {...inspectCalibration(camera,JSON.parse(bytes)),source_asset:{relative_path:relative,sha256:sha256(bytes),dataset_revision:POLICY.scope.dataset_revision,provenance:"synthetic"}};
  });
}
export function resolveTrackerBinding({scope=POLICY.scope,sourceFps=POLICY.timeline.frame_rate}={}) {
  requireScope(scope);
  requireReport(stableJson(sourceFps)===stableJson(POLICY.timeline.frame_rate),"SOURCE_FPS_BINDING_INVALID");
  const bindingPath=path.join(REPO_ROOT,"configs/runtime/physicalai-scene041-30fps-1.0.0.json");
  const bindingBytes=fs.readFileSync(bindingPath),binding=JSON.parse(bindingBytes);
  requireScope(binding.dataset_scope);
  requireReport(stableJson(binding.tracker_overrides)===stableJson({nominal_frame_rate:30}) && binding.one_source_frame_per_update===true && binding.downsample===false && binding.timeline_id===POLICY.timeline.timeline_id && stableJson(binding.source_fps)===stableJson(sourceFps),"SOURCE_TRACKER_OVERRIDES_INVALID");
  const frozenFile=path.join(REPO_ROOT,"configs/association/hybrid-spatiotemporal-1.0.0.json");
  requireReport(sha256FileStreaming(frozenFile)===FROZEN_SHA && binding.frozen_association_sha256===FROZEN_SHA,"FROZEN_CONFIGURATION_CHANGED");
  const configuration={...DEFAULT_TRACKER_CONFIGURATION,...binding.tracker_overrides};
  const actual=worker({mode:"RUNTIME",dataset_scope:POLICY.scope,configuration});
  requireReport(actual.max_time_lost===30,"RUNTIME_BUFFER_IMPLEMENTATION_MISMATCH",actual);
  const resolved={schema_version:"1.0.0",binding_id:binding.binding_id,dataset_scope:POLICY.scope,timeline_id:POLICY.timeline.timeline_id,timestamp_provenance:"ACTUAL_SOURCE_PRESENTATION_TIMESTAMP",timebase:POLICY.timeline.timebase,source_fps:sourceFps,tracker_parameters:configuration,max_time_lost:actual.max_time_lost,expiry_comparison:actual.expiry_comparison,nominal_buffer_threshold_seconds:1,first_expiry_after_absent_updates:31,first_expiry_elapsed_seconds:31/30,kalman_dt:actual.kalman_dt,one_source_frame_per_update:true,downsampling:false,original_frozen_configuration_sha256:FROZEN_SHA,source_binding_configuration_sha256:sha256(bindingBytes),tracker_implementation_sha256:actual.implementation_sha256,association_thresholds_changed:false,scientific_equivalence_to_15fps_baseline:false};
  return {...resolved,resolved_runtime_configuration_sha256:sha256(stableJson(resolved))};
}
export function validateSourcePrediction(record) {
  const errors=[];
  const generic=validatePredictionRecord(record);
  if(!generic.ok) errors.push("PREDICTION_CONTRACT_INVALID");
  if(stableJson(record?.dataset_scope)!==stableJson(POLICY.scope)) errors.push("SOURCE_SESSION_MISMATCH");
  if(record?.data_mode!=="PREDICTED") errors.push("GROUND_TRUTH_FORBIDDEN_IN_PREDICTION");
  if(record?.schema_version!=="1.2.0") errors.push("MONO_PREDICTION_VERSION_REQUIRED");
  if(!["DETECTION","LOCAL_TRACK_OBSERVATION","APPEARANCE_EVIDENCE"].includes(record?.record_type)) errors.push("WORLD_OR_UNAPPROVED_PREDICTION_TYPE_BLOCKED");
  const frame=record?.frame;
  if(frame?.video_asset_id!=="video:"+frame?.camera_id || frame?.frame_index_scope!=="VIDEO_ASSET_ZERO_BASED" || !["METADATA_ALIGNED","UNVERIFIED"].includes(frame?.synchronization_status)) errors.push("PREDICTION_VIDEO_BINDING_INCOMPATIBLE");
  if(!POLICY.camera_ids.includes(frame?.camera_id) || frame?.sensor_id!==frame?.camera_id+":rgb" || frame?.image?.coordinate_space!=="MONO_ENCODED_PIXELS" || frame?.image?.width!==1920 || frame?.image?.height!==1080 || !Number.isInteger(frame?.source_frame_index) || frame.source_frame_index<0 || frame.source_frame_index>=300 || stableJson(frame?.timestamp)!==stableJson({status:"AVAILABLE",source:"PRESENTATION_TIMESTAMP",ticks:frame?.source_frame_index*512,timebase:POLICY.timeline.timebase})) errors.push("PREDICTION_SOURCE_FRAME_INCOMPATIBLE");
  return {ok:errors.length===0,errors,generic_contract:generic};
}
export function assertAnnotationAvailability(record) {
  const validated=validateContract("physicalai_availability",record);
  requireReport(validated.ok,"ANNOTATION_AVAILABILITY_INVALID",validated);
  return {scoring_eligible:false,automatic_false_positive_scoring:false,status:record.annotation_status,reason:"COMPLETENESS_AND_SCORING_PROTOCOL_NOT_APPROVED"};
}
export async function validateSourceArtifact(outputDirectory, manifest) {
  const checked=validateContract("physicalai_artifact",manifest);
  requireReport(checked.ok,"GT_ARTIFACT_CONTRACT_INVALID",checked);
  const relative=validateRelativeAssetPath(manifest.relative_path),root=fs.realpathSync.native(outputDirectory);
  const resolved=resolveSecureAssetPath({canonicalRoot:root,relativePath:relative});
  requireReport(resolved.exists && fs.statSync(resolved.canonicalPath).isFile() && fs.statSync(resolved.canonicalPath).size<=64*1024*1024,"GT_ARTIFACT_SIZE_INVALID");
  const stream=fs.createReadStream(resolved.canonicalPath);let bytes=0,count=0,last=null;const hash=crypto.createHash("sha256"),seen=new Set();
  stream.on("data",chunk=>{bytes+=chunk.length;last=chunk.at(-1);hash.update(chunk);});
  const lines=readline.createInterface({input:stream,crlfDelay:Infinity});
  try {for await(const line of lines) {
    requireReport(Buffer.byteLength(line)<=16384 && ++count<=100000,"GT_NORMALIZED_STREAM_LIMIT");
    const record=JSON.parse(line);const validation=validateContract(manifest.artifact_kind==="GT_OBSERVATIONS"?"physicalai_gt":"physicalai_availability",record);
    requireReport(validation.ok,"NORMALIZED_GT_CONTRACT_INVALID",validation);
    const key=manifest.artifact_kind==="GT_OBSERVATIONS"?`${record.frame.camera_id}:${record.frame.source_frame_index}:${record.publisher_object_id}`:`${record.frame.camera_id}:${record.frame.source_frame_index}`;
    requireReport(!seen.has(key),"NORMALIZED_GT_DUPLICATE");seen.add(key);
    if(manifest.artifact_kind==="ANNOTATION_AVAILABILITY") assertAnnotationAvailability(record);
  }} finally {lines.close();stream.destroy();}
  const integrity={sha256:hash.digest("hex"),size_bytes:bytes,record_count:count};
  requireReport(last===10 && stableJson(integrity)===stableJson(manifest.integrity),"NORMALIZED_GT_INTEGRITY_MISMATCH",integrity);
  return {ok:true,...integrity};
}
export function compatibilityGate({manifest,gtArtifact,prediction=null,availability=null,gtSummary=null}) {
  requireMetadata(manifest);
  const gtValid=validateContract("physicalai_artifact",gtArtifact).ok;
  const predictionCompatibility=prediction?validateSourcePrediction(prediction):{ok:false,errors:["PREDICTION_NOT_PROVIDED"]};
  const annotation=availability?assertAnnotationAvailability(availability):{scoring_eligible:false,reason:"ANNOTATION_POLICY_NOT_APPROVED"};
  const metricReadiness=[
    {metrics:["precision","recall","AP50","AP50:95"],readiness:"BLOCKED_ANNOTATION_AND_BOX_PROTOCOL_APPROVAL",observed_gt_records:gtSummary?.normalized_annotations??null,prediction_denominator:null},
    {metrics:["MOTA","IDF1","HOTA","ID_SWITCHES","FRAGMENTATION"],readiness:"BLOCKED_IMAGE_MATCHING_VISIBILITY_PROTOCOL",observed_gt_tracks:gtSummary?.camera_scoped_tracks??null,annotation_gaps_are_model_fragmentation:false},
    {metrics:["Rank1","Rank5","retrieval_mAP"],readiness:"BLOCKED_QUERY_GALLERY_AND_CROP_CORRESPONDENCE_PROTOCOL",gt_query_opportunities:gtSummary?.potential_crosscamera_queries??null,final_prediction_query_denominator:null},
    {metrics:["association_precision","association_recall","association_F1"],readiness:"BLOCKED_INDEPENDENT_TRACKLET_GT_CORRESPONDENCE",gt_observation_pair_opportunities:gtSummary?.positive_observation_pairs??null,predicted_tracklet_positive_link_population:null},
    {metrics:["localization_error","global_tracking","global_trajectory"],readiness:"BLOCKED_UNRESOLVED_WORLD_SEMANTICS",matched_position_denominator:null},
    {metrics:["official_3d_box_HOTA"],readiness:POLICY.capabilities.official_3d_box_hota}
  ];
  return {dataset_manifest_metadata_valid:true,gt_contract_valid:gtValid,gt_integrity_requires_separate_stream_validation:true,prediction_contract_compatibility:predictionCompatibility,annotation_availability:annotation,box_coordinate_scoring_compatibility:"BLOCKED_ENDPOINT_BOUNDARY_PROTOCOL_PENDING",timeline_compatibility:"SOURCE_SCOPED_ACTUAL_PTS_ONLY",source_session_isolation:"REQUIRED_EXACT_MATCH",metric_readiness:metricReadiness,scientific_evaluation:"NOT_EVALUATED",performance_scoring_enabled:false,world_localization:POLICY.capabilities.world_localization,global_world_scoring:POLICY.capabilities.global_world_scoring,official_3d_box_hota:POLICY.capabilities.official_3d_box_hota};
}
function writeJson(file,value) {fs.writeFileSync(file,JSON.stringify(value,null,2)+"\n",{flag:"wx"});}
export async function integrateSource({runName,manifestPath=MANIFEST_PATH,authorizedRoot=path.join(REPO_ROOT,POLICY.raw_root),verifyDeterminism=true}={}) {
  if(typeof runName!=="string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(runName)) throw new PhysicalaiError("SOURCE_RUN_NAME_INVALID","Use a new safe run name.");
  const auth=authorizeSource({manifestPath,authorizedRoot});
  const resourcePreflight=datasetResourceSnapshot(512*1024*1024);
  const parent=path.join(REPO_ROOT,"reports/generated/physicalai-integration");fs.mkdirSync(parent,{recursive:true});
  const target=path.join(parent,runName);requireReport(!fs.existsSync(target),"SOURCE_RUN_EXISTS");
  const temp=fs.mkdtempSync(path.join(parent,runName+".tmp-"));
  const runtime=resolveTrackerBinding(),calibrations=loadCalibrations(auth),frames=runFrameAdapter(auth);
  fs.writeFileSync(path.join(temp,"frame-contexts.jsonl"),frames.contexts.map(x=>stableJson(x)).join("\n")+"\n",{flag:"wx"});
  const request={mode:"GT",dataset_scope:POLICY.scope,policy_sha256:POLICY_SHA256,authorized_root:auth.canonicalRoot,toolchain:toolchain(),output_directory:temp};
  const normalized=worker(request);
  const validation=[];
  for(const manifest of normalized.artifacts) validation.push(await validateSourceArtifact(temp,manifest));
  let deterministic=null;
  if(verifyDeterminism) {
    const second=path.join(temp,"determinism-check");fs.mkdirSync(second);
    const repeated=worker({...request,output_directory:second});
    for(const manifest of repeated.artifacts) await validateSourceArtifact(second,manifest);
    requireReport(stableJson(normalized)===stableJson(repeated),"GT_NORMALIZATION_NOT_DETERMINISTIC");
    deterministic={ok:true,first:normalized.artifacts.map(x=>x.integrity),second:repeated.artifacts.map(x=>x.integrity)};
  }
  const report={schema_version:"1.0.0",dataset_scope:POLICY.scope,source_policy_sha256:POLICY_SHA256,dataset_manifest_sha256:sha256FileStreaming(manifestPath),manifest_validation:auth.report,resource_preflight:resourcePreflight,frames:{requested:frames.requested,available:frames.available,ordering:frames.ordering,rgb_frames_persisted:0},calibrations,runtime,normalized_ground_truth:normalized,normalized_artifact_validation:validation,determinism:deterministic,evaluation_compatibility:compatibilityGate({manifest:auth.manifest,gtArtifact:normalized.artifacts[0],gtSummary:normalized.summary}),scientific_evaluation:"NOT_EVALUATED",inference_executed:false};
  writeJson(path.join(temp,"run-report.json"),report);
  requireReport(!fs.existsSync(target),"SOURCE_RUN_EXISTS");fs.renameSync(temp,target);
  return {output_directory:target,report};
}
