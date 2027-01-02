// One review, one relative width gauge. Never reuse a floor homography on the upright display.
import {freezeEvidence} from '../contracts/evidence_state.mjs';
import {cameraParameters, check, floorProjection, inverse3, projectXYZ} from '../shopmap/geometry.mjs';
import {read, pinnedJson} from './spatial_report.mjs';
import {siteInfo, siteSummary} from './spatial_review.mjs';

const pin='cc9b53ac8417d8c205fb62ef6695e5d942855a29d159c0a1351106c6da93c230';
const r=read('display_review',pin);
const plan=pinnedJson(new URL('../../configs/research/spatial-site03-display-v1.json',import.meta.url),r.protocolLF);
const g=r.geometry;
const {inputs}=siteSummary();
check(g.coordinateFrame==='display:'+g.calibrationVersion && r.scope.manifestLF===siteInfo.sourceReferences[0] &&
  r.scope.revision===siteInfo.sourceRevision && plan.fit===r.fit && g.reconstructionVersion===plan.schemaVersion &&
  ['storeId','datasetId','sessionId','evidenceStatus'].every(k=>g[k]===plan[k] && g[k]===siteInfo[k]) &&
  g.bindingStatus==='UNBOUND' && g.scaleVerified===false && g.physicalAccuracy===null &&
  g.authorizationStatus==='REVIEW_ONLY' && g.depth===null && g.floor.walkableAreas===null &&
  g.floor.boundary===null && g.scaleStatus==='RELATIVE_SCALE' && r.views.length===g.cameras.length,
  'DISPLAY_SCOPE');
const cameras=g.cameras.map((c,i)=>{
  const source=inputs.find(v=>v.imageId===c.imageId);
  check(c.label===plan.views[i] && c.label===r.views[i] && c.coordinateFrame===g.coordinateFrame &&
    c.calibrationVersion===g.calibrationVersion && source?.sourceChecksum===c.sourceChecksum &&
    source.cameraId===c.cameraId && source.frame===plan.fit && source.checksumDomain==='rectified_png' &&
    r.sourceChecksums[c.imageId]===source.sourceChecksum && c.distortionModel==='RECTIFIED_PINHOLE',
    'DISPLAY_IMAGE');
  const K=c.intrinsicMatrix, E=c.worldToCamera, H=floorProjection(K,E);
  return {camera_parameters:cameraParameters({K,E,resolutions:[c.resolution],
    camera_xyz:c.cameraToWorld.slice(0,3).map(row=>row[3]),floor_to_pixel:H,pixel_to_floor:inverse3(H)})};
});
for(const face of g.faces){
  check(face.inventoryBinding==='UNBOUND' && face.productId===null && face.compartmentId===null &&
    face.shelfOnHand===null && face.availability==='UNKNOWN' && face.projections.length===cameras.length,
    'DISPLAY_BINDING');
  for(const [i,mark] of face.projections.entries()){
    const pixels=face.vertices.map(point=>projectXYZ(cameras[i],point));
    check(mark.cameraId===g.cameras[i].cameraId && pixels.filter(Boolean).length===mark.cornersInRaster &&
      pixels.every((p,j)=>!p || p.every((v,d)=>Math.abs(v-mark.pixelVertices[j][d])<1e-6)), 'DISPLAY_PROJECTION');
  }
}
export const displayInfo=freezeEvidence({...siteInfo,geometryVersion:g.geometryVersion,
  calibrationVersion:g.calibrationVersion,qualityFlags:['HAND_MARKED_LINES','LOCAL_GAUGE','NO_SURVEY','NO_SKU']});
export const displayReview=freezeEvidence({pin,photoGeometry:siteInfo.geometryVersion,
  geometry:g,fit:r.fit,segments:plan.segments,checks:r.frameChecks,limit:r.pxLimit,
  methods:r.methods,stability:r.stability,protocol:r.protocolLF});
