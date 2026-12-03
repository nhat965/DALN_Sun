import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import Ajv2020 from 'ajv/dist/2020.js';
import { validatePredictionRecord, validateGroundTruthRecord, validateAnalyticsRecord, validateArtifactManifest, validateAnalyticsArtifactManifest } from '../contracts/index.mjs';
import { REPLAY_VERSION, assertModeRows, seconds, makeTimeline } from './core.mjs';

const P1='reports/generated/vertical-slice/p1-10-postcommit-fe56124';
const P3='reports/generated/global-trajectory-fusion/p2-03-contract-postcommit-6ce5db9';
const P4='reports/generated/anonymous-spatial-analytics/p2-04-postcommit-fa09252';
const DET='reports/generated/person-detection/p1-10-postcommit-fe56124-detection';
const TRK='reports/generated/local-tracking/p1-10-postcommit-fe56124-tracking';
const SPA='reports/generated/perception-geometry/p1-10-postcommit-fe56124-spatial';
const GT='reports/generated/evaluation/p1-10-postcommit-fe56124-evaluation';
const CAMERAS=['C0001055_v4','C0001056_v2'];
const hashes={ p3:'f39c71d9a1fc4bcdf812abad0b333f3c1ce3210cd7919f53687762350f04d5f5', p4:'2db6a748c53c264c4af3363ea69fe4d399c0ad3fdd84ef955ba8b65db9836769', p3semantic:'e70ad156c594a032bfc027c2fa10a8d8ca1a69f6ad8c770fbbe6cfa7079e13da', p4semantic:'06f0f79d07ab63da81d2071e831cf692e2fbf74daba83d2f27608011a170a177', p4config:'2bafb0e5ef3b38067a10510fa6773620b67caf576d8a2252283da67f8a59473d' };
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fail=(code)=>{throw new Error(code)};
const replayValidator=new Ajv2020({strict:false}).compile(JSON.parse(fs.readFileSync(new URL('../../schemas/replay-bundle-1.0.0.schema.json',import.meta.url),'utf8')));
export function validateReplayBundle(bundle){
  if(bundle?.schema_version!=='1.0.0')fail('REPLAY_VERSION_UNSUPPORTED');
  if(!replayValidator(bundle))fail('REPLAY_CONTRACT_INVALID');
  for(const mode of ['PREDICTED','GROUND_TRUTH','SYNTHETIC']){
    const data=bundle.modes[mode];if(data.mode!==mode||data.provenance!==(mode==='SYNTHETIC'?'SYNTHETIC':'REAL'))fail('REPLAY_MODE_MIXING');
    assertModeRows(mode,data.points);assertModeRows(mode,data.detections);assertModeRows(mode,data.tracks);makeTimeline(mode,data.timeline);
    if(mode!=='SYNTHETIC'&&data.zones)fail('REPLAY_SYNTHETIC_ZONE_LEAK');
  }
  return bundle;
}

export function authorizedFile(root, relative, maxBytes=64*1024*1024) {
  if(typeof relative!=='string'||path.isAbsolute(relative)||relative.includes('\\')||relative.split('/').some(x=>x===''||x==='..'||x==='.')) fail('REPLAY_PATH_INVALID');
  const canonicalRoot=fs.realpathSync.native(root);
  const candidate=path.resolve(canonicalRoot,relative);
  const canonical=fs.realpathSync.native(candidate);
  const inside=path.relative(canonicalRoot,canonical);
  if(inside.startsWith('..')||path.isAbsolute(inside)||inside==='') fail('REPLAY_PATH_UNAUTHORIZED');
  const stat=fs.statSync(canonical);
  if(!stat.isFile()||stat.size>maxBytes) fail('REPLAY_FILE_LIMIT');
  return canonical;
}
function read(root,relative,maxBytes){return fs.readFileSync(authorizedFile(root,relative,maxBytes));}
function json(root,relative){return JSON.parse(read(root,relative,4*1024*1024));}
function jsonl(root,relative,validator,maxRecords=10000){
  const b=read(root,relative); const text=b.toString('utf8');
  if(text && !text.endsWith('\n')) fail('REPLAY_JSONL_PARTIAL');
  const lines=text?text.slice(0,-1).split('\n'):[];
  if(lines.length>maxRecords||lines.some(x=>Buffer.byteLength(x)>1024*1024||!x)) fail('REPLAY_RECORD_LIMIT');
  return lines.map(line=>{const row=JSON.parse(line);if(!validator(row).ok) fail('REPLAY_CONTRACT_INVALID');return row;});
}
function verifyBundle(root,dir,expectedHash,count){
  const rel=`${dir}/bundle-manifest.json`;const bytes=read(root,rel);
  if(sha(bytes)!==expectedHash) fail('REPLAY_BUNDLE_HASH_INVALID');
  const manifest=JSON.parse(bytes);
  if(manifest.artifact_status!=='COMPLETE'||manifest.write_policy!=='NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE'||manifest.entries?.length!==count) fail('REPLAY_BUNDLE_INVALID');
  for(const e of manifest.entries){const b=read(root,e.relative_path);if(b.length!==e.size_bytes||sha(b)!==e.sha256) fail('REPLAY_INPUT_INTEGRITY_INVALID');}
  return manifest;
}
function verifyP1(root){
  const evidence=json(root,`${P1}/evidence-manifest.json`);
  if(evidence.entries?.length!==86||evidence.artifact_status!=='COMPLETE'||evidence.write_policy?.overwrite_policy!=='NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE') fail('REPLAY_P1_INVALID');
  for(const e of evidence.entries){const b=read(root,e.relative_path);if(b.length!==e.size_bytes||sha(b)!==e.sha256) fail('REPLAY_INPUT_INTEGRITY_INVALID');}
  return sha(read(root,`${P1}/evidence-manifest.json`));
}
function verifyArtifact(root,dir,name,records,validator){
  const manifest=json(root,`${dir}/${name}.manifest.json`);
  if(!validator(manifest).ok||manifest.integrity.record_count!==records.length||manifest.relative_path!==`${dir}/${name}.jsonl`) fail('REPLAY_ARTIFACT_MANIFEST_INVALID');
  const bytes=read(root,manifest.relative_path);
  if(bytes.length!==manifest.integrity.size_bytes||sha(bytes)!==manifest.integrity.sha256) fail('REPLAY_ARTIFACT_INTEGRITY_INVALID');
}
function frameInfo(r){const f=r.frame;return {camera:f.camera_id,sensor:f.sensor_id,frame:f.source_frame_index,timestamp:f.timestamp,seconds:seconds(f.timestamp),image:f.image};}
function scopeCheck(rows,scope,mode){for(const r of rows)if(r.data_mode!==mode||r.provenance?.classification!=='REAL'||!same(r.dataset_scope,scope))fail('REPLAY_SCOPE_OR_MODE_INVALID');}
function makePredicted(root,scope){
  const trajectories=jsonl(root,`${P3}/global-trajectory-points.jsonl`,validatePredictionRecord);
  const fused=jsonl(root,`${P3}/fused-positions.jsonl`,validatePredictionRecord);
  const detections=jsonl(root,`${DET}/predictions.jsonl`,validatePredictionRecord);
  const tracks=jsonl(root,`${TRK}/local-tracks.jsonl`,validatePredictionRecord);
  const spatial=jsonl(root,`${SPA}/spatial-observations.jsonl`,validatePredictionRecord);
  const paths=jsonl(root,`${P4}/path-feature.jsonl`,validateAnalyticsRecord);
  const temporal=jsonl(root,`${P4}/temporal-feature.jsonl`,validateAnalyticsRecord);
  const occupancy=jsonl(root,`${P4}/occupancy-observation.jsonl`,validateAnalyticsRecord);
  for(const rows of [trajectories,fused,detections,tracks,spatial,paths,temporal,occupancy])scopeCheck(rows,scope,'PREDICTED');
  verifyArtifact(root,P3,'global-trajectory-points',trajectories,validateArtifactManifest);
  verifyArtifact(root,P3,'fused-positions',fused,validateArtifactManifest);
  for(const [name,rows] of [['path-feature',paths],['temporal-feature',temporal],['occupancy-observation',occupancy]])verifyArtifact(root,P4,name,rows,validateAnalyticsArtifactManifest);
  const byFused=new Map(fused.map(r=>[r.record_id,r]));
  const points=trajectories.map(r=>{
    const f=frameInfo(r);const p=r.payload;const source=p.fused_position_ref?byFused.get(p.fused_position_ref):null;
    if(p.fused_position_ref&&!source)fail('REPLAY_LINEAGE_INVALID');
    if(source&&(source.payload.timeline_id!==p.timeline_id||source.frame.source_frame_index!==f.frame||source.frame.camera_id!==f.camera))fail('REPLAY_LINEAGE_INVALID');
    const pos=source?.payload.position, smooth=source?.payload.smoothed_position;
    if(pos&&(pos.coordinate_frame!=='dataset_world'||pos.unit!=='metre'))fail('REPLAY_COORDINATE_INVALID');
    return {mode:'PREDICTED',provenance:'REAL',id:p.anonymous_global_track_id,record_ref:r.record_id,source_refs:p.source_observation_refs,camera:f.camera,sensor:f.sensor,frame:f.frame,timestamp:f.timestamp,seconds:f.seconds,segment:p.continuity_segment_id,observation_state:p.observation_state,lifecycle_state:p.lifecycle_state,missing_reason:p.missing_reason,position:pos?.values??null,smoothed:smooth?.values??null};
  });
  const globalByLocal=new Map();for(const p of points)for(const ref of p.source_refs)if(ref.startsWith('local-track:'))globalByLocal.set(ref,p.id);
  const footByLocal=new Map();for(const r of spatial)if(r.payload.local_track_ref&&r.payload.observation_point?.status==='AVAILABLE')footByLocal.set(r.payload.local_track_ref,r.payload.observation_point.values);
  const overlay=(rows)=>rows.map(r=>({mode:'PREDICTED',provenance:'REAL',id:r.record_id,camera:r.frame.camera_id,sensor:r.frame.sensor_id,frame:r.frame.source_frame_index,box:r.payload.bounding_box,local_track_id:r.payload.local_track_id??null,global_id:globalByLocal.get(r.record_id)??null,footpoint:footByLocal.get(r.record_id)??null,observation_status:r.payload.observation_status??'DETECTED',detection_ref:r.payload.detection_ref??null}));
  const feature=paths.map(r=>({id:r.payload.anonymous_global_id,segment:r.payload.continuity_segment_id,source_refs:r.payload.source_trajectory_refs,metres:r.payload.observed_path_length.value,seconds:r.payload.observed_duration.value,speed:r.payload.mean_observed_speed.status==='AVAILABLE'?r.payload.mean_observed_speed.value:null,coverage:r.payload.observation_coverage.value,intervals:r.payload.observed_interval_count}));
  const acc=json(root,`${P3}/fusion-accounting.json`);
  if(points.length!==197||acc.output.active_points!==188||acc.output.missing_observation_points!==9||acc.output.terminated_points!==3||acc.output.continuity_segments!==10||acc.output.interpolation_performed!==0||acc.input.accepted_links!==0||acc.input.ambiguous_candidates!==2||acc.input.global_ids!==7||fused.filter(x=>x.payload.fusion_status==='VALID').length!==188||paths.length!==7||temporal.length!==7||occupancy.length!==179)fail('REPLAY_ACCOUNTING_INVALID');
  const availability=json(root,`${P4}/availability-report.json`);
  return {mode:'PREDICTED',provenance:'REAL',scope,timeline:Array.from({length:100},(_,frame)=>({timeline_id:points[0].timestamp&&trajectories[0].payload.timeline_id,scope,frame})),points:assertModeRows('PREDICTED',points),detections:assertModeRows('PREDICTED',overlay(detections)),tracks:assertModeRows('PREDICTED',overlay(tracks)),features:feature,availability,summary:{path_features:paths.length,temporal_features:temporal.length,per_camera_occupancy_groups:occupancy.length,observed_path_metres:feature.reduce((a,x)=>a+x.metres,0),observed_duration_seconds:feature.reduce((a,x)=>a+x.seconds,0),observed_intervals:feature.reduce((a,x)=>a+x.intervals,0),anonymous_singleton_ids:7,accepted_cross_camera_links:0,ambiguous_candidates:2}};
}
function makeGT(root,scope){
  const rows=jsonl(root,`${GT}/normalized-ground-truth.jsonl`,validateGroundTruthRecord);
  for(const r of rows)if(r.data_mode!=='GROUND_TRUTH'||!same(r.dataset_scope,scope)||r.normalized_position.unit!=='metre')fail('REPLAY_GT_SCOPE_INVALID');
  const points=rows.filter(r=>r.frame.source_frame_index<100).map(r=>({mode:'GROUND_TRUTH',provenance:'REAL',id:`publisher-track:${r.source_annotation.publisher_track_id}`,record_ref:r.record_id,source_refs:[r.source_annotation.relative_path],camera:null,sensor:null,frame:r.frame.source_frame_index,timestamp:r.frame.timestamp,seconds:seconds(r.frame.timestamp),segment:`publisher-track:${r.source_annotation.publisher_track_id}`,observation_state:'OBSERVED',lifecycle_state:'UNKNOWN',missing_reason:'NOT_APPLICABLE',position:r.normalized_position.values,smoothed:null}));
  return {mode:'GROUND_TRUTH',provenance:'REAL',scope,timeline:Array.from({length:100},(_,frame)=>({timeline_id:'publisher-ground-truth-session-frames',scope,frame})),points:assertModeRows('GROUND_TRUTH',points),detections:[],tracks:[],features:[],availability:{camera_boxes:'UNAVAILABLE_NO_PUBLISHER_IMAGE_BOXES',predicted_identity_correspondence:'UNAVAILABLE_NO_INDEPENDENT_IDENTITY_EVIDENCE'},summary:{publisher_floor_track_points:points.length}};
}
function makeSynthetic(){
  const scope={dataset_id:'synthetic-replay-fixture',site_id:'synthetic-site',scene_id:'synthetic-scene',session_id:'synthetic-session',dataset_revision:'1.0.0'};
  const points=Array.from({length:20},(_,frame)=>({mode:'SYNTHETIC',provenance:'SYNTHETIC',id:'synthetic-track:A',record_ref:`synthetic:point:${frame}`,source_refs:['synthetic-fixture:p2-05'],camera:'synthetic-camera',sensor:'synthetic-sensor',frame,timestamp:{status:'AVAILABLE',source:'SYNTHETIC',ticks:frame*1024,timebase:{numerator:1,denominator:15360,unit:'second'}},seconds:frame/15,segment:frame<10?'synthetic:segment:0':'synthetic:segment:1',observation_state:frame===10?'MISSING':'OBSERVED',lifecycle_state:frame===19?'TERMINATED':'ACTIVE',missing_reason:frame===10?'SYNTHETIC_MISSING':'NOT_APPLICABLE',position:frame===10||frame===19?null:[-2+frame*.2,1+Math.sin(frame/4),0],smoothed:null}));
  return {mode:'SYNTHETIC',provenance:'SYNTHETIC',scope,timeline:Array.from({length:20},(_,frame)=>({timeline_id:'synthetic-fixture-timeline',scope,frame})),points:assertModeRows('SYNTHETIC',points),detections:[],tracks:[],features:[],zones:[{id:'synthetic-zone:A',polygon:[[-2,0],[0,0],[0,2],[-2,2]],provenance:'SYNTHETIC'}],availability:{zone_geometry:'SYNTHETIC_FIXTURE_ONLY'},summary:{fixture_points:20}};
}
export function prepareReplay(repoRoot){
  const root=fs.realpathSync.native(repoRoot);
  const p1hash=verifyP1(root);
  verifyBundle(root,P3,hashes.p3,11);verifyBundle(root,P4,hashes.p4,19);
  const p3rep=json(root,`${P3}/reproducibility-record.json`),p4rep=json(root,`${P4}/reproducibility-record.json`);
  if(p3rep.normalized_semantic_sha256!==hashes.p3semantic||p4rep.normalized_semantic_sha256!==hashes.p4semantic||sha(read(root,`${P4}/resolved-configuration.json`))!==hashes.p4config)fail('REPLAY_UPSTREAM_SEMANTIC_INVALID');
  const scope=json(root,`${P3}/global-trajectory-points.manifest.json`).dataset_scope;
  const modes={PREDICTED:makePredicted(root,scope),GROUND_TRUTH:makeGT(root,scope),SYNTHETIC:makeSynthetic()};
  for(const [mode,data] of Object.entries(modes))makeTimeline(mode,data.timeline);
  return validateReplayBundle({schema_version:REPLAY_VERSION,contract_id:'smartstore-replay-bundle-1.0.0',coordinate_frame:'dataset_world',unit:'metre',physical_synchronization_status:'UNVERIFIED',scientific_accuracy_status:'NOT_EVALUATED',source_evidence:{p1_manifest_sha256:p1hash,p3_bundle_sha256:hashes.p3,p3_semantic_sha256:hashes.p3semantic,p4_bundle_sha256:hashes.p4,p4_semantic_sha256:hashes.p4semantic},modes});
}
function decodeFrames(root,target,ffmpeg){
  if(!ffmpeg)return {status:'UNAVAILABLE_FFMPEG_NOT_CONFIGURED',count:0};
  const manifest=json(root,'datasets/manifests/perceive-site03-scenario007.json');let count=0;
  for(const camera of CAMERAS){
    const item=manifest.cameras.find(x=>x.id===camera);if(!item)fail('REPLAY_CAMERA_MANIFEST_INVALID');
    const rel=`datasets/raw/perceive/${item.video}`;const input=authorizedFile(root,rel,32*1024*1024);
    if(sha(fs.readFileSync(input))!==item.sha256)fail('REPLAY_VIDEO_INTEGRITY_INVALID');
    const output=path.join(target,'frames',camera);fs.mkdirSync(output,{recursive:true});
    const result=spawnSync(ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-i',input,'-vf','crop=896:672:0:0','-frames:v','100','-q:v','7',path.join(output,'frame-%06d.jpg')],{timeout:120000,encoding:'utf8'});
    if(result.status!==0)fail('REPLAY_FRAME_DECODE_FAILED');
    const files=fs.readdirSync(output);if(files.length!==100)fail('REPLAY_FRAME_COUNT_INVALID');count+=files.length;
  }
  return {status:'AVAILABLE',count};
}
export function publishReplay({repoRoot,runName,ffmpeg=null}){
  if(typeof runName!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(runName))fail('REPLAY_RUN_NAME_INVALID');
  const root=fs.realpathSync.native(repoRoot);const data=prepareReplay(root);
  const parent=path.join(root,'reports/generated/replay2d');fs.mkdirSync(parent,{recursive:true});
  const dest=path.join(parent,runName);if(fs.existsSync(dest))fail('NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE');
  const temp=fs.mkdtempSync(path.join(parent,'.tmp-'));
  try{
    const frames=decodeFrames(root,temp,ffmpeg);
    data.frame_assets=frames;
    validateReplayBundle(data);
    fs.copyFileSync(path.join(root,'packages/replay2d/viewer.html'),path.join(temp,'index.html'));
    fs.copyFileSync(path.join(root,'packages/replay2d/viewer.js'),path.join(temp,'viewer.js'));
    fs.writeFileSync(path.join(temp,'replay-data.js'),`globalThis.REPLAY_DATA=${JSON.stringify(data)};\n`);
    const semantic=sha(JSON.stringify(stable({...data,frame_assets:{status:frames.status,count:frames.count}})));
    const entries=[];const walk=(dir)=>{for(const item of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,item.name);if(item.isDirectory())walk(file);else if(item.name!=='bundle-manifest.json'){const b=fs.readFileSync(file);entries.push({relative_path:path.relative(temp,file).replaceAll('\\','/'),sha256:sha(b),size_bytes:b.length});}}};walk(temp);entries.sort((a,b)=>a.relative_path.localeCompare(b.relative_path));
    const report={schema_version:REPLAY_VERSION,run_name:runName,mode_status:{predicted:'AVAILABLE',ground_truth:'AVAILABLE',synthetic:'AVAILABLE'},physical_synchronization:'UNVERIFIED',scientific_evaluation:'NOT_EVALUATED',frame_assets:frames,semantic_protocol:'p2-05-replay-data-1.0.0',semantic_sha256:semantic,source_evidence:data.source_evidence};
    const git=(args)=>spawnSync('git',['-c',`safe.directory=${root.replaceAll('\\','/')}`,...args],{cwd:root,encoding:'utf8'}).stdout.trim();
    report.source_snapshot={git_revision:git(['rev-parse','HEAD']),working_tree_status:git(['status','--porcelain'])?'DIRTY':'CLEAN'};
    report.camera_transform={sensor_id:'sensor0',source:'MULTI_CAMERA_ITERATOR_SENSOR0_LEFT_REGION',crop_xywh:[0,0,896,672],coordinate_space:'SENSOR_REGION_DISTORTED_PIXELS'};
    fs.writeFileSync(path.join(temp,'run-report.json'),JSON.stringify(report,null,2)+'\n');
    const rb=fs.readFileSync(path.join(temp,'run-report.json'));entries.push({relative_path:'run-report.json',sha256:sha(rb),size_bytes:rb.length});entries.sort((a,b)=>a.relative_path.localeCompare(b.relative_path));
    fs.writeFileSync(path.join(temp,'bundle-manifest.json'),JSON.stringify({schema_version:REPLAY_VERSION,artifact_status:'COMPLETE',write_policy:'NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE',semantic_protocol:report.semantic_protocol,semantic_sha256:semantic,source_evidence:data.source_evidence,entries},null,2)+'\n');
    fs.renameSync(temp,dest);return {directory:dest,...report,entries:entries.length};
  }catch(error){fs.rmSync(temp,{recursive:true,force:true});throw error;}
}
export function verifyPublishedReplay(dir){
  const root=fs.realpathSync.native(dir),manifest=JSON.parse(fs.readFileSync(path.join(root,'bundle-manifest.json')));
  if(manifest.artifact_status!=='COMPLETE'||manifest.write_policy!=='NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE')fail('REPLAY_OUTPUT_INCOMPLETE');
  for(const e of manifest.entries){const b=read(root,e.relative_path);if(b.length!==e.size_bytes||sha(b)!==e.sha256)fail('REPLAY_OUTPUT_INTEGRITY_INVALID');}
  return manifest;
}
