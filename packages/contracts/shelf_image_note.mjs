// Browser-safe, image-only worksheet. Possession of a worksheet or its digest grants no authority.
import { area, check, vector } from '../shopmap/geometry.mjs';
import { convex } from '../shopmap/panel_fit.mjs';

export const noteSchema='shelf.image.note.1';
const pin=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(v);
const exact=(obj,keys)=>obj&&Object.getPrototypeOf(obj)===Object.prototype&&
  Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
const sourceKeys=['datasetId','sourceRevision','sessionId','imageId','sourceChecksum','resolution',
  'calibrationVersion','geometryVersion'];
function scope(input){
  check(exact(input,sourceKeys)&&['local-capture','perceive-multiview-retail-tracking'].includes(input.datasetId)&&
    id(input.sessionId)&&id(input.imageId)&&pin(input.sourceRevision)&&pin(input.sourceChecksum)&&
    pin(input.calibrationVersion)&&pin(input.geometryVersion)&&vector(input.resolution,2)&&
    input.resolution.every(v=>Number.isSafeInteger(v)&&v>=64&&v<=1280),'NOTE_SOURCE');
  return Object.fromEntries(sourceKeys.map(k=>[k,structuredClone(input[k])]));
}

export function imageNote(source,marks){
  const s=scope(source);
  check(exact(marks,['polygon','entireCompartment','visibility','label','count']),'NOTE_FIELDS');
  const {polygon,entireCompartment,visibility,label,count}=marks;
  check(Array.isArray(polygon)&&polygon.length===4&&polygon.every(p=>vector(p,2)&&
    p.every((v,i)=>Number.isSafeInteger(v)&&v>=0&&v<s.resolution[i]))&&convex(polygon)&&
    area(polygon)>=1,'NOTE_REGION');
  check(typeof entireCompartment==='boolean'&&['CLEAR','PARTIAL','FULL','NOT_VISIBLE','UNKNOWN'].includes(visibility)&&
    ['NOT_ASSESSED','ITEMS_VISIBLE','NONE_VISIBLE'].includes(label)&&
    (count===null||Number.isSafeInteger(count)&&count>=0&&count<=10000),'NOTE_VALUE');
  check(visibility==='CLEAR'||!entireCompartment&&label==='NOT_ASSESSED'&&count===null,'NOTE_OCCLUSION');
  check(label==='NOT_ASSESSED'?count===null:
    label==='ITEMS_VISIBLE'?count===null||count>0:entireCompartment&&(count===null||count===0),'NOTE_CONTRADICTION');
  return {schemaVersion:noteSchema,source:s,coordinateFrame:'IMAGE_XY',releaseState:'RESEARCH_ONLY',
    bindingStatus:'UNBOUND',evidenceStatus:'UNVERIFIED_MANUAL',authorizationStatus:'REVIEW_ONLY',
    shelfAvailability:'UNKNOWN',marks:{polygon:structuredClone(polygon),entireCompartment,visibility,label,count}};
}

export function validateImageNote(source,record){
  check(record&&typeof record==='object','NOTE_RECORD');
  const note=imageNote(source,record.marks);
  const claimed=scope(record.source);
  check(exact(record,Object.keys(note))&&JSON.stringify(claimed)===JSON.stringify(note.source)&&
    Object.keys(note).every(k=>k==='source'||k==='marks'||note[k]===record[k]),'NOTE_SCOPE');
  return note;
}
