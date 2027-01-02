import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assertEvidenceData, evidenceChecksum, evidenceId, freezeEvidence, requireEvidence } from './evidence_state.mjs';
import { isDay } from './inventory_source.mjs';
import { validateImageNote } from './shelf_image_note.mjs';

export const shelfObservationVersion='shelf.observation.1';
export const availabilityStates=Object.freeze(['AVAILABLE_OBSERVED','EMPTY_OBSERVED','LOW_AVAILABILITY_CANDIDATE',
  'EMPTY_CANDIDATE','PARTIALLY_OCCLUDED','FULLY_OCCLUDED','NOT_VISIBLE','STALE_OBSERVATION','UNKNOWN']);
const check=(v,code='SHELF_OBSERVATION')=>requireEvidence(v,code,'Invalid shelf observation or evidence scope.');
const valid=new WeakSet();
const code=v=>typeof v==='string' && /^[a-zA-Z0-9_.-]{1,80}$/.test(v);
const pin=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const sha=v=>createHash('sha256').update(v).digest('hex');
const whitelist=readFileSync(new URL('../../configs/research/inventory-agrishelf-examples-v1.json',import.meta.url));
check(sha(whitelist)==='4e0a907e16e1e85b0a0dcd1e07888c6dc2dac30bcd6c1c6dbf9053d244de55e8','SHELF_REVIEW_PIN');
const examples=new Map(JSON.parse(whitelist).examples.map(e=>[e.id,e]));
const absent={storeId:null,floorId:null,sessionId:null,cameraId:null,imageId:null,frameId:null,timestamp:null,
  availableAt:null,clockDomain:null,shelfId:null,compartmentId:null,placementId:null,productId:null,categoryId:null,
  imageRegion:null,imagePoint:null,visibleObjectCount:null,estimatedVisibleCount:null,shelfAvailability:'UNKNOWN',
  occlusion:null,confidence:null,uncertainty:null,modelVersion:null,calibrationVersion:null,geometryVersion:null,
  mappingVersion:null,coordinateFrame:null,sourceReferences:[],qualityFlags:[]};

function finalize(record){
  const row={...absent,...record,schemaVersion:shelfObservationVersion};
  assertEvidenceData(row);
  const observationId=evidenceId('shelf',row);
  const result=freezeEvidence({...row,observationId,checksum:evidenceChecksum([observationId,row])});
  valid.add(result);
  return result;
}

export function isShelfObservation(value){ return valid.has(value); }

// Typed intake of an explicit local image note, never a pilot handoff or an inventory event.
// Counts and visibility are reviewer assertions. No physical camera, SKU, shelf or clock is known.
export function unboundImageReview(expected,note){
  assertEvidenceData(expected);
  assertEvidenceData(note);
  const validated=validateImageNote(expected,note);
  const {source,marks}=validated;
  const {datasetId,sourceRevision,sessionId,imageId,sourceChecksum,geometryVersion,calibrationVersion}=source;
  return finalize({datasetId,sourceRevision,sessionId,imageId,sourceChecksum,geometryVersion,calibrationVersion,
    sourceId:'local-image-review',observationType:'REGION_REVIEW',bindingStatus:'UNBOUND',
    evidenceClass:'UNVERIFIED_MANUAL',coordinateFrame:'IMAGE_XY',imageRegion:marks.polygon,
    fullCompartmentClaim:marks.entireCompartment,visibilityClaim:marks.visibility,manualLabel:marks.label,
    visibleObjectCount:marks.count,sourceReferences:[sourceRevision,sourceChecksum,evidenceChecksum(validated)],
    qualityFlags:['UNVERIFIED_MANUAL','NO_CLOCK','NO_SKU','NO_PHYSICAL_PLACEMENT','NO_AVAILABILITY_INFERENCE']});
}

// Only the 14 reviewed pixel examples can cross into the interactive workspace.
export function centroidReview(annotation){
  const item=examples.get(annotation?.id);
  check(item && annotation.category===item.category && annotation.source===item.source &&
    annotation.frameSha256===item.frameSha256 && annotation.labelSha256===item.textSha256 &&
    annotation.frameOfReference==='IMAGE_XY' && annotation.width===128 && annotation.height===128 &&
    typeof annotation.rgb==='string' && annotation.rgb.length===65536 &&
    sha(Buffer.from(annotation.rgb,'base64'))===item.rgbSha256 &&
    annotation.archiveSha256==='183063f6ac5ed9d72c3999713c2ec3782377ec724d75bd7840da4edc39933dd1',
    'UNREVIEWED_IMAGE');
  assertEvidenceData(annotation.points);
  check(Array.isArray(annotation.points) && annotation.points.length<=128 &&
    sha(JSON.stringify(annotation.points))===item.pointsSha256,'UNREVIEWED_CENTROIDS');
  return finalize({datasetId:'agrishelf',sourceRevision:'s3vc2552sf.4',sourceId:item.source,imageId:item.id,
    categoryId:item.category,observationType:'ANNOTATED_CENTROIDS',bindingStatus:'UNBOUND',
    coordinateFrame:'IMAGE_XY',imageRegion:[0,0,128,128],points:structuredClone(annotation.points),
    annotatedPointCount:annotation.points.length,sourceChecksum:item.frameSha256,
    sourceReferences:[annotation.archiveSha256,item.textSha256],evidenceClass:'PUBLIC_RESEARCH_DATA',
    qualityFlags:['ANNOTATION_ONLY','IMAGE_PIXELS_ONLY','NO_CLOCK','NO_SKU','NO_SHELF_ROI']});
}

const scopeFields=['datasetId','sourceRevision','storeId','sessionId','floorId','geometryVersion','calibrationVersion',
  'mappingVersion','coordinateFrame','clockId','channelId','zoneId','productId','shelfId','compartmentId','placementId'];
const claims=new Set(['AVAILABLE_OBSERVED','EMPTY_OBSERVED']);

// Synthetic evidence only. The adapter that consumes this row must independently resolve a live placement.
export function simulationInspection(placement,input){
  assertEvidenceData(placement);
  assertEvidenceData(input);
  check(placement.datasetId==='synthetic' && placement.authorizationStatus==='AUTHORIZED_SIMULATION' &&
    placement.evidenceStatus==='SYNTHETIC_GEOMETRY' && scopeFields.every(k=>code(placement[k])) &&
    pin(placement.calibrationVersion),'INSPECTION_SCOPE');
  const {sourceId,day,availableAt=day,status,visibleCount=null,cameraId=null,reference=null,region=null}=input;
  check(Object.keys(input).every(k=>['sourceId','day','availableAt','status','visibleCount','cameraId',
    'reference','region'].includes(k)) && code(sourceId) && isDay(day) && isDay(availableAt) && availableAt>=day &&
    availabilityStates.includes(status) && (visibleCount===null || Number.isSafeInteger(visibleCount) &&
    visibleCount>=0 && visibleCount<=10000) && (cameraId===null || code(cameraId)) &&
    (reference===null || code(reference)));
  const clear=claims.has(status);
  if(clear){
    check(reference && (status==='EMPTY_OBSERVED'? visibleCount===null || visibleCount===0
      : visibleCount===null || visibleCount>0),'INVALID_INSPECTION');
  }else check(visibleCount===null,'COUNT_WITHOUT_VISIBILITY');
  if(cameraId){
    check(cameraId===sourceId && (region===null && !clear || Array.isArray(region) && region.length===4 &&
      region.every(n=>Number.isFinite(n) && n>=0) && region[0]<region[2] && region[1]<region[3] &&
      region[2]<=800 && region[3]<=600),'SHELF_ROI');
  }else check(region===null,'SHELF_ROI');
  const row=Object.fromEntries(scopeFields.map(key=>[key,placement[key]]));
  return finalize({...row,sourceId,cameraId,timestamp:day,availableAt,clockDomain:'SYNTHETIC_BUSINESS_DAY',
    observationType:cameraId?'MODELED_CAMERA':'ASSUMED_INSPECTION',evidenceClass:'SYNTHETIC',
    imageRegion:region?.slice()??null,visibleObjectCount:visibleCount,shelfAvailability:status,
    occlusion:clear?'CLEAR':status==='PARTIALLY_OCCLUDED'?'PARTIAL':status==='FULLY_OCCLUDED'?'FULL':null,
    sourceChecksum:evidenceChecksum([row,input]),sourceReferences:reference?[reference]:[],
    qualityFlags:['SIMULATION_ONLY',...(!clear?['INSUFFICIENT_VISIBILITY']:[])]});
}

export function samePlacement(observation,placement){
  return valid.has(observation) && observation.evidenceClass==='SYNTHETIC' && placement?.datasetId==='synthetic' &&
    scopeFields.every(key=>observation[key]===placement[key]);
}
