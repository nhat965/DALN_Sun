// No video or local path is served. Every excerpt owns its optical frame, including excerpts from the same file.
import { read, pinnedJson } from './spatial_report.mjs';
import { freezeEvidence } from '../contracts/evidence_state.mjs';
import { check } from '../shopmap/geometry.mjs';

const reviewPin='4f02309d501198e19d529d9069f98c014453b4045ac3e6cc555fe9f9a710cb7d';
const review=read('motion_review',reviewPin);
const protocol=pinnedJson(new URL('../../configs/research/spatial-public-motion-v1.json',import.meta.url),review.protocolLF);
const {motion_results,motion_confirmation,motion_diagnostic}=review.studiesLF;
const parent=read('motion_results',motion_results);
const diagnostic=read('motion_diagnostic',motion_diagnostic);
const held=read('motion_confirmation',motion_confirmation);
const methods=['SIFT','ORB','AKAZE','WALK_ROOTSIFT'];
check(parent.protocolLF===review.protocolLF && [held,diagnostic].every(r=>
  r.parentLF===motion_results && r.protocolLF===review.focusLF) && [review,parent,diagnostic,held].every(r=>
  r.releaseState==='RESEARCH_ONLY' && r.evidenceStatus==='MAP_ONLY' && r.bindingStatus==='UNBOUND' &&
  !r.scaleVerified && r.physicalAccuracy===null),'MOTION_PARENTS');

function score(row){
  const {probes,assessed,transferred,midReprojectionPx:r}=row.check.separated;
  const {triples,availableTriples}=row.check;
  check(transferred<=assessed && assessed===r.n && assessed<=probes && availableTriples<=triples,'CHECK_SUPPORT');
  return {probes,assessed,transferred,triples,availableTriples,p50:r.p50,p95:r.p95};
}
function prefix({scores,selection},n,i){
  const rows=methods.map(method=>{
    const row=scores[method].prefixes[i];
    const {registeredCameras,pointCount,crossPoseMatches,usableEdges,eInlierFraction,pairCounts}=row;
    check(row.n===n && row.check.triples===n-2,'MOTION_PREFIX');
    return {method,registeredCameras,pointCount,crossPoseMatches,usableEdges,eInlierFraction,
      ambiguous:pairCounts.PLANAR_OR_ROTATION??0,fitPx:row.reprojectionPx.p50,...score(row)};
  });
  check(rows.every(r=>r.probes===rows[0].probes) && methods.includes(selection[i]),'SHARED_PROBES');
  return {n,rows,selected:selection[i]};
}
function compile(c){
  const source=protocol.sources[c.source];
  const d=c.split==='diagnostic'?diagnostic:held;
  const base=c.split==='diagnostic'?parent.clips[c.id]:held.confirmation;
  const trial=d.trials[c.id], last=trial.prefixes.at(-1);
  const {metrics,sample,split}=review.clips[c.id];
  const src=base.source,frameIds=src.frames.filter((_,i)=>i%2===0);
  check(split===c.split && src.datasetId===source.datasetId && src.revision===source.revision &&
    source.sha256===src.sourceChecksum && src.sourceChecksum===trial.sourceChecksum && src.scope===trial.scope &&
    src.sessionId===c.id && src.frames.length===39 && src.frames.every((n,i)=>n===c.first+c.step*i/2) &&
    last.n===20 && base.quality.length===20 && base.quality.every((p,i)=>p.frame===frameIds[i] &&
      p.imageId===base.solverIds[i] && p.imageId==='img-'+p.frame),'MOTION_SCOPE');
  const prefixes=protocol.decode.prefixes.map((n,i)=>prefix(base,n,i));
  const refinements=['WALK_ROOTSIFT','GAUGE','FOCAL','RESECTION'].map(method=>{
    const metric=metrics[method];
    const row=method==='WALK_ROOTSIFT'?base.scores[method].prefixes.at(-1):last.models[method];
    if(!row){
      check(!sample && metric.status==='NOT_RUN' && metric.assessed===0 && metric.transferred===0,'MISSING_MODEL');
      return {method,...metric,p50:null,p95:null,registered:null,adjustment:null};
    }
    const s=score(row);
    check(['probes','assessed','transferred','triples','availableTriples'].every(k=>s[k]===metric[k]),'SCORE_DRIFT');
    const adjustment=row.adjustment?{status:row.adjustment.status,reason:row.adjustment.reason??null,
      focalPx:row.adjustment.selectedFocalPx,initialPx:row.adjustment.initialFocalPx}:null;
    return {method,status:metric.status,registered:row.registered??row.registeredCameras,adjustment,...s};
  });
  const localized=last.localizedOnly??[];
  if(sample){
    const refs=[source.sha256,review.protocolLF,src.scope,...src.maskedGrayDigests.filter((_,i)=>i%2===0),
      review.focusLF,trial.artifacts[c.id+'-refit.json'].sha256];
    check(sample.sessionId===c.id && sample.storeId===null && sample.datasetId===src.datasetId &&
      sample.coordinateFrame===trial.coordinateFrame && sample.calibrationVersion===trial.calibrationVersion &&
      sample.parentGeometryVersion===trial.geometryVersion && sample.geometryVersion!==trial.geometryVersion &&
      sample.sourceReferences.length===refs.length && refs.every((v,i)=>v===sample.sourceReferences[i]) &&
      sample.cloud.displayed===Math.min(384,last.models.RESECTION.points) &&
      sample.cloud.displayed===sample.cloud.samples.length && sample.cameras.length===last.models.RESECTION.registered &&
      sample.cameras.every(p=>base.solverIds.includes(p.imageId) && p.cameraId===p.imageId.replace('img-','view-') &&
        p.coordinateFrame===sample.coordinateFrame && p.calibrationVersion===sample.calibrationVersion &&
        p.intrinsicSource==='ESTIMATED_INTRINSICS' && p.evidenceStatus===(localized.includes(p.imageId)?
          'RESECTED_REVIEW_ONLY':'ESTIMATED_RELATIVE_POSE')) && sample.supportPlane.status==='UNAVAILABLE' &&
      sample.bindingStatus==='UNBOUND' && !sample.scaleVerified && sample.evidenceStatus==='MAP_ONLY' &&
      sample.floorEvidence===null,'MOTION_GEOMETRY');
  }else check(last.status==='NO_VALID_BASELINE','MISSING_SAMPLE');
  const info={sourceMode:'reconstructed',datasetId:src.datasetId,sourceRevision:src.revision,storeId:null,
    sessionId:c.id,geometryVersion:sample?.geometryVersion??null,calibrationVersion:sample?.calibrationVersion??null,
    mappingVersion:null,evidenceStatus:'MAP_ONLY',qualityFlags:[...protocol.assessment.limitations,
      ...(sample?['RELATIVE_SCALE']:['NO_VALID_BASELINE'])]};
  const {title,author,license,licenseReference,provenance,sha256}=source;
  const summary={clip:c.id,split,frameIds,keptRows:src.keptRows,prefixes,refinements,
    quality:base.quality.map(({frame,laplacianVariance,clippedDark,clippedLight,flags})=>
      ({frame,laplacianVariance,clippedDark,clippedLight,flags})),
    poses:last.triangulatingCameras,localized,landmarks:last.models.RESECTION?.points??null,
    displayed:sample?.cloud.displayed??null,scope:src.scope,protocol:review.protocolLF,reviewPin,
    source:{title,author,license,licenseReference,provenance,sha256},bindingStatus:'UNBOUND',
    scaleVerified:false,physicalAccuracy:null};
  return freezeEvidence({info,summary,sample});
}
const studies=protocol.clips.map(compile);
export function motionStudy(clip,version){
  const item=studies.find(x=>x.info.sessionId===clip);
  check(item,'INVALID_QUERY');
  if(version!==undefined)check(item.sample && item.info.geometryVersion===version,'STALE_SELECTION');
  return item;
}
