// Selected unrefined tree in anchor optical space, isolated from both the publisher frame and commerce.
import { read } from './spatial_report.mjs';
import { siteInfo, siteSummary, reviewArtifact } from './spatial_review.mjs';
import { check } from '../shopmap/geometry.mjs';
import { freezeEvidence } from '../contracts/evidence_state.mjs';

const rigPin='c98bba2e1556af671bbcf3d0cb6b8a9386f64356a2f7d70f16ff95e0f7a90473';
const surfacePin='68287965c7592d7e8f4ab9f26390ba827ae2bb940a14b651190909f1e975f72b';
const graph=read('rig_consensus',rigPin);
const surface=read('shelf_surface',surfacePin);
const fit=graph.registration.find(m=>m.method==='affine');
const selected=fit.components[0];
const images=Object.keys(surface.trainingImages);
const parent=siteSummary();
const sourceImages=images.map(name=>parent.inputs.find(i=>i.imageId===name));
const sameScope=s=>s.scope.manifestLF===siteInfo.sourceReferences[0] && s.scope.shopMapInput===siteInfo.sourceReferences[1] &&
  s.scope.revision===siteInfo.sourceRevision && s.scope.siteId===siteInfo.storeId && s.scope.sessionId===siteInfo.sessionId &&
  s.scope.datasetId===siteInfo.datasetId && s.scope.license===siteInfo.license && s.releaseState==='RESEARCH_ONLY' &&
  s.evidenceStatus==='MAP_ONLY' && s.binding==='UNBOUND' && s.scaleVerified===false;
check(sameScope(graph) && sameScope(surface) && surface.parent===rigPin && images.length===2 &&
  sourceImages.every(i=>i && surface.trainingImages[i.imageId]===i.sourceChecksum && graph.inputs[i.imageId]===i.sourceChecksum) &&
  surface.calibrationVersion===selected.calibrationVersion && surface.coordinateFrame===selected.coordinateFrame &&
  surface.geometryVersion!==siteInfo.geometryVersion && selected.cameraIds.length===surface.cameras.length &&
  selected.cameraIds.every((id,i)=>surface.cameras[i]===id),'REVIEW_SCOPE');

export const affineInfo=freezeEvidence({...siteInfo,geometryVersion:surface.geometryVersion,
  calibrationVersion:surface.calibrationVersion,sourceReferences:[...siteInfo.sourceReferences,rigPin,surfacePin],
  qualityFlags:['MANUAL_REGIONS','LOCAL_OPTICAL_FRAME','NO_SURVEY','NO_SKU','NO_PHYSICAL_SYNC']});

export function surfaceSummary(){
  const scores=graph.methods.additional;
  return {coordinateFrame:surface.coordinateFrame,sourceReferences:affineInfo.sourceReferences,
    parentGeometryVersion:siteInfo.geometryVersion,
    cameraOrder:parent.coverage.cameras.map(c=>c.cameraId),
    cameras:surface.cameras,anchor:selected.root,images:sourceImages.map(i=>({id:i.imageId,cameraId:i.cameraId,
      checksum:i.sourceChecksum,resolution:i.resolution,frame:i.frame})),
    points:surface.points,fitFrames:graph.fitFrames,testFrames:graph.additional,tree:selected.tree,
    rejectedBranches:fit.components.slice(1).map(c=>c.cameraIds),loops:selected.loops,
    methods:{affine:scores.affine.agreement,refined:scores.refined.agreement},
    pairs:scores.affine.scores.map(r=>({cameras:r.cameras,reference:r.reference.separated,
      candidate:r.candidate?.separated??null})),edgeTests:surface.stereo,
    checks:surface.checks,evaluationFrames:surface.protocol.evaluationFrames,limitPx:surface.protocol.fitTolerancePx,
    candidates:surface.support.candidates,support:surface.support.planeInliers,metrics:surface.metrics,
    excludedNearManual:surface.excludedNearManual,reprojectionPx:surface.support.inlierReprojectionPx,
    scaleVerified:false,physicalAccuracy:null,inventoryBinding:'UNBOUND'};
}

export async function surfaceAsset(root,name,signal){
  check(['affine.gltf','affine.svg','affine-review.json'].includes(name),'REPORT_ARTIFACT');
  const bytes=await reviewArtifact(root,name,surface.artifacts[name],signal);
  if(name!=='affine-review.json')return bytes;
  const g=JSON.parse(bytes);
  check(g.calibrationVersion===affineInfo.calibrationVersion && g.coordinateFrame===surface.coordinateFrame &&
    g.storeId===affineInfo.storeId && g.sessionId===affineInfo.sessionId && g.datasetId===affineInfo.datasetId &&
    g.geometryVersion===affineInfo.geometryVersion && g.sourceReferences.includes(rigPin) &&
    g.cameras.length===surface.cameras.length && g.cameras.every((c,i)=>c.cameraId===surface.cameras[i] &&
    c.coordinateFrame===g.coordinateFrame && c.calibrationVersion===g.calibrationVersion) &&
    g.evidenceStatus==='MAP_ONLY' && !g.scaleVerified && g.bindingStatus==='UNBOUND' && g.floorEvidence===null &&
    g.surface.sourceCamera===sourceImages[0].cameraId && g.surface.targetCamera===sourceImages[1].cameraId &&
    g.cloud.samples.length===surface.points && g.surface.regions.every(a=>a.availability==='UNKNOWN' &&
    a.sku===null && a.shelfOnHand===null && a.placement===null),'REVIEW_SCOPE');
  return g;
}
