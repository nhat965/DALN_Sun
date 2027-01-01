// Read-only local views. Every asset path is derived from a pinned research report.
import { createHash } from 'node:crypto';
import { read } from './spatial_report.mjs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { freezeEvidence } from '../contracts/evidence_state.mjs';
import { check } from '../shopmap/geometry.mjs';

const digest=b=>createHash('sha256').update(b).digest('hex');
const registration=read('camera_registration_metrics','0080cd5271db14bd9bfa6b6dc5b3e74e4ba66898fd8965634914ad101ce6e702');
const quality=read('geometry_quality','647139deb64353131730eb117379284cd0109a523b3b64ff412ad858fc4a9e19');
const run=read('reconstruction_results','4648f37a607c4b0a0f701da1595a29788039aa552343ec932eb782005f5e68a6');
check([registration,quality].every(x=>x.geometryVersion===run.geometryVersion &&
  x.calibrationVersion===run.calibrationVersion && x.scope.manifestLF===run.scope.manifestLF),'REVIEW_SCOPE');

export const siteInfo=freezeEvidence({sourceMode:'reconstructed',datasetId:run.scope.datasetId,storeId:run.scope.siteId,
  sessionId:run.scope.sessionId,sourceRevision:run.scope.revision,geometryVersion:run.geometryVersion,
  calibrationVersion:run.calibrationVersion,mappingVersion:null,physicalSyncVerified:false,scaleVerified:false,
  evidenceStatus:'MAP_ONLY',license:run.scope.license,sourceReferences:[run.scope.manifestLF,run.scope.shopMapInput]});

export function siteSummary(){
  return {selection:run.selection,inputs:run.inputQuality,methods:run.methodResults,stereoGraph:run.stereoGraph,
    graphCameraCount:run.stereoGraphCameras,graphPointCount:run.stereoGraphPoints,
    pairs:registration.cameraPairs,coverage:registration.stereoCoverage,quality,
    alternativePlane:registration.firstFramePlaneOnLaterFrames,elapsedSeconds:run.runtime.wallSeconds};
}

async function checkedFile(path,maxBytes,pin,signal){
  const info=await lstat(path);
  check(info.isFile() && !info.isSymbolicLink() && info.size>0 && info.size<=maxBytes &&
    resolve(await realpath(path))===resolve(path),'ASSET_PATH');
  const bytes=await readFile(path,{signal});
  check(bytes.length===info.size && digest(bytes)===pin,'ARTIFACT_CHANGED');
  return bytes;
}

export function researchFiles(inventoryRoot,shopMapRoot){
  const root=resolve(inventoryRoot);
  const runs=join(basename(dirname(root))==='inventory-digital-twin-v1'?dirname(root):root,'spatial-intelligence-v1');
  async function artifact(name,signal){
    const spec=run.artifacts[name];
    check(spec && ['site03-review.json','cached-maps.json','site03.svg','site03.gltf'].includes(name)
      && spec.bytes<=524288,'REPORT_ARTIFACT');
    return checkedFile(join(runs,spec.sha256+'-'+name),spec.bytes,spec.sha256,signal);
  }
  async function photo(imageId,signal){
    const view=run.inputQuality.find(v=>v.imageId===imageId && v.checksumDomain==='rectified_png');
    check(view,'UNKNOWN_PHOTO');
    const index=run.intake.cameraOrder.indexOf(view.cameraId);
    check(index>=0 && index<6 && [45,89,400].includes(view.frame),'PHOTO_SCOPE');
    const file='frame'+String(view.frame).padStart(4,'0')+'_'+(index+1)+'.png';
    return checkedFile(join(shopMapRoot,'Site03','Inputs',file),1_500_000,view.sourceChecksum,signal);
  }
  async function geometry(signal){
    const review=JSON.parse(await artifact('site03-review.json',signal));
    check(review.coordinateFrame==='dataset_world' && review.geometryVersion===siteInfo.geometryVersion &&
      review.calibrationVersion===siteInfo.calibrationVersion && review.storeId===siteInfo.storeId &&
      review.sessionId===siteInfo.sessionId && review.evidenceStatus==='MAP_ONLY' && review.scaleVerified===false &&
      review.cameras.length===6 && review.cloud.samples.length<=9000,'REVIEW_SCOPE');
    return review;
  }
  async function maps(signal){
    const scenes=JSON.parse(await artifact('cached-maps.json',signal));
    check(quality.existingMaps.every(m=>scenes[m.variant]?.map_version===m.geometryVersion &&
      scenes[m.variant].validation_status==='MAP_ONLY' &&
      scenes[m.variant].calibration_version===m.calibrationVersion),'CACHE_SCOPE');
    return scenes;
  }
  return {artifact,photo,geometry,maps};
}
