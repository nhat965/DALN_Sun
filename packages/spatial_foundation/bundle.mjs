import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { authorizedFile } from '../replay2d/index.mjs';
import { containsPoint, imageToWorld } from './geometry.mjs';

export const REVISION = '7b2f3a6e2564f179ef33947bf2ef890d82817b02';
export const MODEL_SHA = '427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7';
export const SCOPE = Object.freeze({datasetId:'citic-mtmc',revision:REVISION,siteId:'CITIC',sceneId:'HA',
  sessionId:'capture3',coordinateFrame:'citic_publisher_map',unit:'metre'});
const SIZES = {HallSeg:[720,576],HallWide:[1280,720]};
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const require = (value,code) => { if(!value) throw new Error(code); };
const finite = value => typeof value === 'number' && Number.isFinite(value);
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const keys = (value,allowed) => value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>allowed.includes(key));
const forbiddenMetadata = value => value&&typeof value==='object'&&Object.entries(value).some(([key,child])=>
  /^(ground_?truth|gt|phone|username|account|ble|persistent_?id|face_?id|demographics|person_?identity)$/iu.test(key)||forbiddenMetadata(child));
const boxValid = (box,width,height) => Array.isArray(box) && box.length===4 && box.every(finite) &&
  box[0]>=0 && box[1]>=0 && box[0]<box[2] && box[1]<box[3] && box[2]<=width && box[3]<=height;

// This is an additive product-view adapter, not a replacement for Prediction Record 1.0.0.
// The source worker never receives ground truth, map geometry, account or phone metadata.
export function validateWorkerPredictions(value,{start=0,count=750}={}) {
  require(Number.isInteger(start)&&start>=0&&Number.isInteger(count)&&count>=1&&count<=750&&start+count<=4094,'CITIC_WINDOW');
  require(keys(value,['schemaVersion','source','dataMode','coordinateFrame','timebase','modelSha256','cameras'])&&value?.schemaVersion===1 && value.source==='citic-mtmc-capture3' && value.dataMode==='PREDICTED' &&
    value.coordinateFrame==='MONO_RECTIFIED_ENCODED_PIXELS' && value.modelSha256===MODEL_SHA &&
    equal(value.timebase,{numerator:1,denominator:12800}),'CITIC_PREDICTION_SCOPE');
  require(Array.isArray(value.cameras)&&value.cameras.length===2&&new Set(value.cameras.map(c=>c?.id)).size===2,'CITIC_CAMERAS');
  for(const camera of value.cameras) {
    require(keys(camera,['id','frames'])&&Object.hasOwn(SIZES,camera.id)&&Array.isArray(camera.frames)&&camera.frames.length===count,'CITIC_CAMERA_WINDOW');
    const [width,height]=SIZES[camera.id], lifecycle=new Map();
    for(const [offset,frame] of camera.frames.entries()) {
      require(keys(frame,['index','pts','status','detections','observations'])&&frame.index===start+offset&&frame.pts===frame.index*512,'CITIC_FRAME_PTS');
      require(Array.isArray(frame.detections)&&frame.detections.length<=100&&Array.isArray(frame.observations)&&frame.observations.length<=100,'CITIC_POPULATION_LIMIT');
      require(frame.status===(frame.detections.length?'PROCESSED_WITH_DETECTIONS':'PROCESSED_EMPTY'),'CITIC_FRAME_STATUS');
      const detections=new Map(), observations=new Set(), refs=new Set();
      for(const d of frame.detections) {
        require(keys(d,['detectionRef','xyxy','score'])&&typeof d.detectionRef==='string'&&new RegExp(`^${camera.id}:${frame.index}:[1-9][0-9]*$`).test(d.detectionRef)&&!detections.has(d.detectionRef)&&
          boxValid(d.xyxy,width,height)&&finite(d.score)&&d.score>=.1&&d.score<=1,'CITIC_DETECTION');
        detections.set(d.detectionRef,d);
      }
      for(const o of frame.observations) {
        require(keys(o,['id','segment','state','trackerState','xyxy','score','detectionRef'])&&typeof o.id==='string'&&new RegExp(`^${camera.id}:local-[1-9][0-9]*$`).test(o.id)&&!observations.has(o.id)&&
          Number.isInteger(o.segment)&&o.segment>=1&&['OBSERVED','MISSING','TERMINATED'].includes(o.state),'CITIC_OBSERVATION');
        observations.add(o.id);
        const prior=lifecycle.get(o.id);
        require(!prior || prior.state!=='TERMINATED','CITIC_TERMINATED_REUSE');
        if(o.state==='OBSERVED') {
          const d=detections.get(o.detectionRef);
          require(d&&equal(d.xyxy,o.xyxy)&&d.score===o.score&&!refs.has(o.detectionRef),'CITIC_OBSERVATION_LINEAGE');
          refs.add(o.detectionRef);
          const newSegment=!prior||prior.frame!==frame.index-1||prior.state!=='OBSERVED';
          require(o.segment===(prior?prior.segment+(newSegment?1:0):1),'CITIC_CONTINUITY');
        } else {
          require(prior&&o.segment===prior.segment&&o.xyxy===null&&o.score===null&&o.detectionRef===null,'CITIC_MISSING_POSITION');
        }
        lifecycle.set(o.id,{...o,frame:frame.index});
      }
    }
  }
  return value;
}

export function computeSpatialAnalytics(tracks,timeline,rooms,cameraIds) {
  const ticks=new Map(timeline.frames.map(f=>[f.index,f.ticks]));
  const seconds=t=>t*timeline.timebase.numerator/timeline.timebase.denominator;
  const accepted=p=>p.state==='OBSERVED'&&Array.isArray(p.position)&&p.position.length===3&&p.position.every(finite);
  const zone=p=>rooms.find(r=>containsPoint(p.position.slice(0,2),r.polygon))?.id??null;
  const cameras=[],heat=[];
  for(const id of cameraIds) {
    const subset=tracks.filter(t=>t.cameraId===id), cells=new Map(),visits=[],transitions=[];
    const occupancy=timeline.frames.map(f=>({frame:f.index,count:subset.filter(t=>t.points.some(p=>p.frame===f.index&&accepted(p))).length}));
    let observedSpansSeconds=0;
    for(const track of subset) {
      let previous,visit;
      for(const point of track.points) {
        const dt=previous?seconds(ticks.get(point.frame)-ticks.get(previous.frame)):0;
        const continuous=previous&&accepted(previous)&&accepted(point)&&point.frame===previous.frame+1&&point.segment===previous.segment&&dt>0&&dt<=.0400000001;
        if(!accepted(point)) {previous=point;visit=undefined;continue;}
        const currentZone=zone(point);
        if(!continuous||!visit||visit.zoneId!==currentZone) {
          if(continuous&&visit&&currentZone&&visit.zoneId) transitions.push({trackId:track.id,frame:point.frame,from:visit.zoneId,to:currentZone});
          visit=currentZone?{trackId:track.id,zoneId:currentZone,startFrame:point.frame,endFrame:point.frame,observedSeconds:0,censored:true}:undefined;
          if(visit)visits.push(visit);
        }
        if(continuous) {
          observedSpansSeconds+=dt;
          const [x,y]=previous.position.map(v=>Math.floor(v/.5)*.5),key=`${x}:${y}`;
          cells.set(key,{x,y,seconds:(cells.get(key)?.seconds??0)+dt});
          if(visit&&zone(previous)===currentZone) {visit.observedSeconds+=dt;visit.endFrame=point.frame;}
        }
        previous=point;
      }
    }
    cameras.push({id,localTrackCount:subset.length,localizedTrackCount:subset.filter(t=>t.points.some(accepted)).length,
      occupancy,peakOccupancy:Math.max(0,...occupancy.map(o=>o.count)),observedSpansSeconds,zoneVisits:visits,zoneTransitions:transitions});
    heat.push({id,cells:[...cells.values()]});
  }
  return {cameras,heatmap:{cellSize:.5,cameras:heat},policy:'CAMERA_LOCAL_OBSERVED_ADJACENT_SPANS_ONLY',
    uniqueCustomers:{status:'UNAVAILABLE',reason:'Cross-camera identities and independent synchronization are unverified.'},
    queue:{status:'UNAVAILABLE',reason:'No verified checkout or queue zone.'}};
}

export function buildCITICView({predictions,model,start=0,count=750,sourceRefs={}}) {
  validateWorkerPredictions(predictions,{start,count});
  require(Object.entries(SCOPE).every(([k,v])=>model?.scope?.[k]===v),'CITIC_MODEL_SCOPE');
  const timeline={timebase:{numerator:1,denominator:12800},syncStatus:'UNVERIFIED',
    frames:Array.from({length:count},(_,i)=>({index:start+i,ticks:(start+i)*512}))};
  const tracks=new Map(),mappingCounts={},cameras=[];
  for(const stream of predictions.cameras) {
    const geometry=model.cameras.find(c=>c.id===stream.id);
    require(geometry,'CITIC_MISSING_CALIBRATION');
    const frames=[];mappingCounts[stream.id]={accepted:0,rejected:0};
    for(const frame of stream.frames) {
      const trackByDetection=new Map(frame.observations.filter(o=>o.state==='OBSERVED').map(o=>[o.detectionRef,o.id]));
      frames.push({index:frame.index,url:`/twin/citic-media/${stream.id}/${String(frame.index).padStart(6,'0')}.jpg`,
        displayImage:{width:640,height:stream.id==='HallSeg'?512:360,sourceWidth:geometry.imageWidth,sourceHeight:geometry.imageHeight,
          scaleX:640/geometry.imageWidth,scaleY:(stream.id==='HallSeg'?512:360)/geometry.imageHeight},
        boxes:frame.detections.map(d=>({trackId:trackByDetection.get(d.detectionRef)??null,xyxy:d.xyxy,score:d.score}))});
      for(const o of frame.observations) {
        if(!tracks.has(o.id)) tracks.set(o.id,{id:o.id,cameraId:stream.id,identityScope:'CAMERA_LOCAL_SESSION_ONLY',points:[]});
        const projected=o.state==='OBSERVED'?imageToWorld(geometry,[(o.xyxy[0]+o.xyxy[2])/2,o.xyxy[3]]):null;
        const valid=projected?.status==='VALID'&&projected.inPublisherCoverage;
        if(projected)mappingCounts[stream.id][valid?'accepted':'rejected']++;
        tracks.get(o.id).points.push({frame:frame.index,segment:o.segment,state:o.state==='OBSERVED'&&!valid?'MISSING':o.state,
          trackerState:o.trackerState,position:valid?[...projected.point,0]:null,uncertainty:'UNKNOWN',
          mappingStatus:projected?(valid?'VALID':projected.reason??'OUTSIDE_PUBLISHER_COVERAGE'):'NO_OBSERVATION',
          sourceDetectionRef:o.detectionRef});
      }
    }
    cameras.push({...geometry,sensor:'mono0 · ảnh nguồn đầy đủ',width:geometry.imageWidth,height:geometry.imageHeight,frames});
  }
  const list=[...tracks.values()],analytics=computeSpatialAnalytics(list,timeline,model.map.rooms,cameras.map(c=>c.id));
  const view={schemaVersion:1,sourceKind:'CITIC_CAPTURE3',status:'AVAILABLE',mode:'RESEARCH',dataMode:'PREDICTED',provenance:'real',
    scope:{...SCOPE,classification:'REAL_NON_RETAIL_RESEARCH',layoutStatus:'PUBLISHER_SAME_SITE_FLOORPLAN'},units:'metre',
    bounds:model.map.boundsMetres,map:model.map,cameras,timeline,tracks:list,heatmap:analytics.heatmap,analytics,mappingCounts,
    registration:model.registration,sourceRefs,scientific:{localization:'NOT_EVALUATED',association:'NOT_EVALUATED'},
    evidence:{acceptedLinks:0,ambiguousCandidates:0},
    source:{license:'CC-BY-NC-SA-4.0',attribution:'GTEC-UDC / CITIC-MTMC, v2025-11-03_lfs, DOI 10.5281/zenodo.17512043'},
    limitations:['Real research-centre hall; retail business semantics are unavailable.','Camera-local anonymous tracks; no cross-camera linking or unique customer count.',
      'Video-local PTS replay alignment only; physical synchronization UNVERIFIED.','Publisher simplified manually authored map and computational calibration; independent physical accuracy NOT_EVALUATED.',
      'Bottom-centre bounding-box projection is derived localization with UNKNOWN uncertainty.','Native pixel overlays displayed over proportionally resized 640px JPEGs. GT is evaluation-only and excluded from inference.']};
  validateCITICView(view);return view;
}

export function validateCITICView(value) {
  require(keys(value,['schemaVersion','sourceKind','status','mode','dataMode','provenance','scope','units','bounds','map','cameras','timeline','tracks','heatmap','analytics','mappingCounts','registration','sourceRefs','scientific','evidence','source','limitations'])&&!forbiddenMetadata(value),'CITIC_VIEW_METADATA');
  require(value?.schemaVersion===1&&value.sourceKind==='CITIC_CAPTURE3'&&value.status==='AVAILABLE'&&value.mode==='RESEARCH'&&value.dataMode==='PREDICTED'&&value.provenance==='real'&&
    Object.entries(SCOPE).every(([k,v])=>value.scope?.[k]===v)&&value.scope.classification==='REAL_NON_RETAIL_RESEARCH'&&value.units==='metre','CITIC_VIEW_SCOPE');
  require(value.map?.normalYAxis===false&&value.map.pixelsPerMetre===25&&equal(value.bounds,[0,0,30.6,16.2])&&value.timeline?.syncStatus==='UNVERIFIED','CITIC_VIEW_COORDINATES');
  const frames=value.timeline.frames;
  require(Array.isArray(frames)&&frames.length>0&&frames.length<=750&&equal(value.timeline.timebase,{numerator:1,denominator:12800})&&
    frames.every((f,i)=>Number.isInteger(f.index)&&f.index>=0&&f.index<4094&&f.ticks===f.index*512&&(!i||f.index===frames[i-1].index+1)),'CITIC_VIEW_TIMELINE');
  require(Array.isArray(value.cameras)&&value.cameras.length===2&&new Set(value.cameras.map(c=>c.id)).size===2,'CITIC_VIEW_CAMERAS');
  for(const c of value.cameras) {
    require(Object.hasOwn(SIZES,c.id)&&equal([c.width,c.height],SIZES[c.id])&&c.frames.length===frames.length,'CITIC_VIEW_CAMERA');
    for(const [i,f] of c.frames.entries())require(f.index===frames[i].index&&f.url===`/twin/citic-media/${c.id}/${String(f.index).padStart(6,'0')}.jpg`&&
      Array.isArray(f.boxes)&&f.boxes.length<=100&&f.boxes.every(b=>boxValid(b.xyxy,c.width,c.height)),'CITIC_VIEW_MEDIA');
  }
  require(Array.isArray(value.tracks)&&value.tracks.length<=2000&&new Set(value.tracks.map(t=>t.id)).size===value.tracks.length,'CITIC_VIEW_TRACKS');
  for(const t of value.tracks) {
    require(Object.hasOwn(SIZES,t.cameraId)&&new RegExp(`^${t.cameraId}:local-[1-9][0-9]*$`).test(t.id)&&Array.isArray(t.points)&&t.points.length<=frames.length,'CITIC_VIEW_TRACK');
    const camera=value.cameras.find(c=>c.id===t.cameraId);
    for(const [i,p] of t.points.entries())require(frames.some(f=>f.index===p.frame)&&(!i||p.frame>t.points[i-1].frame)&&Number.isInteger(p.segment)&&p.segment>=1&&
      (p.state==='OBSERVED'?Array.isArray(p.position)&&p.position.length===3&&p.position.every(finite)&&p.position[2]===0&&containsPoint(p.position.slice(0,2),camera.coveragePolygon):
        ['MISSING','TERMINATED'].includes(p.state)&&p.position===null),'CITIC_VIEW_POINT');
  }
  require(value.scientific?.localization==='NOT_EVALUATED'&&value.scientific?.association==='NOT_EVALUATED','CITIC_SCIENTIFIC_CLAIM');
  return value;
}

export function loadCITICAssets(repoRoot) {
  const read=(relative,max=32*1024*1024)=>readFileSync(authorizedFile(repoRoot,relative,max));
  const selection=JSON.parse(read('configs/spatial/citic-capture3-run.json',8192));
  require(selection.schemaVersion===1&&/^reports\/generated\/citic-spatial\/[a-z0-9-]+$/u.test(selection.runPath)&&/^[a-f0-9]{64}$/u.test(selection.manifestSha256),'CITIC_RUN_SELECTION');
  const manifestBytes=read(`${selection.runPath}/bundle-manifest.json`,1024*1024);
  require(digest(manifestBytes)===selection.manifestSha256,'CITIC_MANIFEST_HASH');
  const manifest=JSON.parse(manifestBytes);
  require(manifest.schemaVersion===1&&manifest.status==='COMPLETE'&&manifest.writePolicy==='NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE'&&Array.isArray(manifest.entries)&&manifest.entries.length<=1505,'CITIC_MANIFEST');
  const runRoot=realpathSync.native(path.join(repoRoot,selection.runPath));
  const assets=new Map(),names=new Set();let total=0,view,predictionBytes,runBytes;
  for(const e of manifest.entries) {
    require(typeof e.path==='string'&&(/^(view|predictions|run)\.json$/u.test(e.path)||e.path==='map.png'||/^(HallSeg|HallWide)\/[0-9]{6}\.jpg$/u.test(e.path))&&
      !names.has(e.path)&&/^[a-f0-9]{64}$/u.test(e.sha256)&&Number.isInteger(e.bytes)&&e.bytes>0&&e.bytes<=32*1024*1024,'CITIC_ENTRY');names.add(e.path);total+=e.bytes;
    require(total<=256*1024*1024,'CITIC_BUNDLE_LIMIT');
    const bytes=readFileSync(authorizedFile(runRoot,e.path,e.bytes));
    require(bytes.length===e.bytes&&digest(bytes)===e.sha256,'CITIC_ASSET_HASH');
    if(e.path==='view.json')view=validateCITICView(JSON.parse(bytes));
    else if(e.path==='map.png')assets.set('/twin/citic-media/map.png',['image/png',bytes]);
    else if(/^(HallSeg|HallWide)\/[0-9]{6}\.jpg$/u.test(e.path))assets.set(`/twin/citic-media/${e.path}`,['image/jpeg',bytes]);
    else if(e.path==='predictions.json')predictionBytes=bytes;
    else if(e.path==='run.json')runBytes=bytes;
    else require(false,'CITIC_ASSET_TYPE');
  }
  require(view&&names.size===view.timeline.frames.length*2+4&&names.has('predictions.json')&&names.has('run.json')&&assets.has('/twin/citic-media/map.png')&&view.cameras.every(c=>c.frames.every(f=>assets.has(f.url))),'CITIC_MEDIA_MISSING');
  return {view,assets,predictionBytes,runBytes,manifestSha256:selection.manifestSha256};
}
