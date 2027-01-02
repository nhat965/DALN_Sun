// Summarise the same six rectified images with and without known intrinsics.
// Local optical solutions must never inherit the publisher's world coordinates.
import { read } from './spatial_report.mjs';
import { reviewArtifact, siteInfo, siteSummary } from './spatial_review.mjs';
import { freezeEvidence } from '../contracts/evidence_state.mjs';
import { check } from '../shopmap/geometry.mjs';

const pin='91c8bd84f94331b20e2a9ffb3cabd541083fbb4c146bdd14ddb0d08b7c96ed22';
const study=read('image_only',pin);
const shots=siteSummary().inputs.filter(p=>study.fit.includes(p.frame));
const modes=['estimated','rectified'];
check(study.releaseState==='RESEARCH_ONLY' && study.evidenceStatus==='MAP_ONLY' &&
  study.scope.sessionId===siteInfo.sessionId && study.scope.siteId===siteInfo.storeId &&
  study.scope.datasetId===siteInfo.datasetId && study.scope.revision===siteInfo.sourceRevision &&
  study.scaleVerified===false && study.bindingStatus==='UNBOUND' && study.inputs===shots.length &&
  shots.every(p=>p.sourceChecksum===study.sourceChecksums[p.imageId]) &&
  !study.evaluate.some(t=>study.fit.includes(t)) && modes.every(m=>study.results[m].geometryVersion!==siteInfo.geometryVersion) &&
  study.results.estimated.geometryVersion!==study.results.rectified.geometryVersion,'STILL_INPUT_SCOPE');

function modeSummary(mode){
  const r=study.results[mode];
  const methods=Object.entries(r.methods).map(([method,p])=>{
    const fit=p.fit.prefixes[0];
    const {all,separated}=p.agreement;
    const pairs=p.pairs.map(({ids,candidate})=>({ids,accepted:candidate.separated.accepted,
      matches:candidate.separated.symmetricEpipolarPx.n}));
    const strongest=pairs.toSorted((a,b)=>b.accepted-a.accepted)[0]??null;
    check(separated.candidate===pairs.reduce((n,row)=>n+row.accepted,0) &&
      separated.matches===pairs.reduce((n,row)=>n+row.matches,0) && fit.physicalAccuracy===null &&
      fit.scaleVerified===false && fit.registeredImages.every(id=>shots.some(p=>p.imageId===id)),'STILL_SCORE');
    return {method,registered:fit.registeredImages,pointCount:fit.pointCount,multiView:fit.multiViewLandmarks,
      reprojection:fit.reprojectionPx,adjustment:fit.bundleAdjustment.status,all,separated,pairs,strongest,
      coordinateFrame:fit.coordinateFrame};
  });
  return {mode,geometryVersion:r.geometryVersion,sessionId:r.intake.collectionId,manifest:r.intake.manifestChecksum,
    selected:r.selected,methods,focal:r.assumedK[0][0]};
}
export const stillInfo=freezeEvidence({...siteInfo,geometryVersion:null,calibrationVersion:null,
  sourceReferences:[...siteInfo.sourceReferences,pin],qualityFlags:['IMAGE_ONLY','SEPARATE_FRAMES','RELATIVE_SCALE']});
export const stillSummary=freezeEvidence({source:pin,parent:siteInfo.geometryVersion,scaleVerified:false,
  binding:'UNBOUND',fit:study.fit,held:study.evaluate,images:shots.map(p=>({id:p.imageId,checksum:p.sourceChecksum})),
  trials:modes.map(modeSummary)});

export async function stillGeometry(root,version,signal){
  const trial=stillSummary.trials.find(t=>t.geometryVersion===version);
  check(trial,'STALE_SELECTION');
  const name=trial.mode+'-review.json';
  const g=JSON.parse(await reviewArtifact(root,name,study.artifacts[name],signal));
  const best=trial.methods.find(m=>m.method===trial.selected);
  const sources=[trial.manifest,...shots.map(p=>p.sourceChecksum)];
  check(g.geometryVersion===version && g.datasetId==='local-capture' && g.sessionId===trial.sessionId &&
    g.storeId===null && g.coordinateFrame===best.coordinateFrame && g.cameras.length===best.registered.length &&
    g.sourceReferences.length===sources.length && sources.every((k,i)=>g.sourceReferences[i]===k) &&
    g.cameras.every((c,i)=>c.cameraId===best.registered[i] && c.imageId===c.cameraId &&
      c.calibrationVersion===g.calibrationVersion && c.coordinateFrame===g.coordinateFrame) &&
    g.cloud.samples.length===best.pointCount && g.evidenceStatus==='MAP_ONLY' && !g.scaleVerified &&
    g.bindingStatus==='UNBOUND' && g.floorEvidence===null,'STILL_GEOMETRY_SCOPE');
  return g;
}
