import { z } from 'zod';
import { count, hash, id, n, xy, xyz } from './api.ts';
import { source, type Report } from './siteContract.ts';

const four = z.tuple([n,n,n,n]);
const distribution = z.object({n:count,p50:n.nullable(),p90:n.nullable(),p95:n.nullable()});
const pair = z.tuple([id,id]);
const summary = z.object({matches:count,reference:count,candidate:count})
  .refine(s=>s.candidate<=s.matches && s.reference<=s.matches);
const agreement = z.object({allPairs:count,comparablePairs:count,allMatches:count,all:summary,separated:summary});
const transfer = z.object({matches:count,supported:count,invalid:count,transferPx:distribution})
  .refine(s=>s.supported+s.invalid<=s.matches && s.transferPx.n===s.matches-s.invalid);
const trial = z.object({manualPx:distribution,structuralPx:distribution,objectDetailPx:distribution,
  all:transfer,separated:transfer,byFrame:z.array(z.object({frame:count,roi:transfer,separated:transfer}))});
const score = z.object({symmetricEpipolarPx:distribution,accepted:count});
const prediction = z.object({targetPx:xy,errorPx:n.nonnegative()});
const versions = source.extend({geometryVersion:hash,calibrationVersion:hash});
const constrained = (x:number)=>Math.abs(x)<1e5;
const vertex = xyz.refine(v=>v.every(constrained));
const data = z.object({
  coordinateFrame:id,sourceReferences:z.array(hash),parentGeometryVersion:hash,
  cameraOrder:z.array(id).length(6),cameras:z.array(id).min(2).max(6),anchor:id,
  images:z.array(z.object({id,cameraId:id,checksum:hash,resolution:xy,frame:count})).length(2),
  points:count.max(9000),fitFrames:z.array(count),testFrames:z.array(count),tree:z.array(pair),
  rejectedBranches:z.array(z.array(id)),loops:z.array(z.object({pair,rotationDeg:n,directionDeg:n,scaleRatio:n})),
  methods:z.object({affine:agreement,refined:agreement}),
  pairs:z.array(z.object({cameras:pair,reference:score,candidate:score.nullable()})).length(15),
  edgeTests:z.array(z.object({cameras:pair,accepted:z.boolean(),spanning:z.boolean(),
    depthChecks:z.object({incompatible:count,dualAgreement:count,singleAgreement:count}),depthAgreement:count})),
  checks:z.array(z.object({id,label:id,sourcePx:xy,targetPx:xy,
    projected:z.object({plane:prediction,appearance:prediction})})).min(1).max(64),
  evaluationFrames:z.array(count),limitPx:n.positive(),candidates:count,support:count,
  metrics:z.object({plane:trial,appearance:trial}),excludedNearManual:count,reprojectionPx:distribution,
  scaleVerified:z.literal(false),physicalAccuracy:z.null(),inventoryBinding:z.literal('UNBOUND'),
});
export const surface = versions.extend({data}).refine(r=>{
  const v=r.data;
  return v.coordinateFrame==='rig-study:'+r.calibrationVersion && r.geometryVersion!==v.parentGeometryVersion &&
    new Set(v.cameras).size===v.cameras.length && v.cameras.includes(v.anchor) &&
    v.images.every(i=>v.cameras.includes(i.cameraId)) && v.fitFrames.every(f=>!v.testFrames.includes(f)) &&
    v.edgeTests.every(e=>!e.spanning || e.accepted) &&
    v.points===v.edgeTests.reduce((total,e)=>total+(e.accepted?e.depthAgreement:0),0);
});
export type Surface = z.infer<typeof surface>;
export const opticalData = z.object({
  schemaVersion:z.literal('spatial.review.v1'), datasetId:id, storeId:id.nullable(),sessionId:id,
  geometryVersion:hash,calibrationVersion:hash,coordinateFrame:id,releaseState:z.literal('RESEARCH_ONLY'),
  sourceMode:z.literal('reconstructed'),scaleVerified:z.literal(false),physicalAccuracy:z.null(),
  measurementUnit:z.literal('model_unit'),boundaries:z.null(),walkableAreas:z.null(),floorEvidence:z.null(),
  authorizationStatus:z.literal('REVIEW_ONLY'),bindingStatus:z.literal('UNBOUND'),evidenceStatus:z.literal('MAP_ONLY'),
  sourceReferences:z.array(hash).max(48),physicalSyncVerified:z.literal(false),
  cameras:z.array(z.object({cameraId:id,imageId:id,coordinateFrame:id,calibrationVersion:hash,
    resolution:xy.refine(v=>v.every(x=>x>0 && x<=32768)),convention:z.literal('world_to_optical_X_right_Y_down_Z_forward'),
    cameraToWorld:z.array(four).length(4),intrinsicMatrix:z.array(xyz).length(3),
    reprojectionStatistics:distribution,poseConfidence:z.null(),evidenceStatus:id,
  })).min(2).max(32),
  cloud:z.object({displayed:count,samples:z.array(vertex).min(1).max(9000)}),
});
export type OpticalData = z.infer<typeof opticalData>;
export function coherentGeometry(g:OpticalData) {
  const unique=new Set(g.cameras.map(c=>c.cameraId));
  return unique.size===g.cameras.length && g.cloud.samples.length===g.cloud.displayed &&
    g.cameras.every(c=>{
      const M=c.cameraToWorld,K=c.intrinsicMatrix;
      const [a,b,d]=M;
      const det=a[0]*(b[1]*d[2]-b[2]*d[1])-a[1]*(b[0]*d[2]-b[2]*d[0])+a[2]*(b[0]*d[1]-b[1]*d[0]);
      return c.calibrationVersion===g.calibrationVersion && c.coordinateFrame===g.coordinateFrame &&
        Math.abs(det-1)<1e-6 &&
        M.flat().every(constrained) && K.flat().every(constrained) && K[0][0]>=1 && K[1][1]>=1 &&
        M[3].every((x,j)=>Math.abs(x-Number(j===3))<1e-7) &&
        K[2].every((x,j)=>x===Number(j===2)) && K[1][0]===0 &&
        M.slice(0,3).every((a,i)=>M.slice(0,3).every((b,j)=>
          Math.abs(a[0]*b[0]+a[1]*b[1]+a[2]*b[2]-Number(i===j))<1e-6));
    });
}
const pixels=z.array(xy).length(4);
const region=z.object({id,label:id,sourcePx:pixels,componentXYZ:z.array(vertex).length(4),
  targetPx:z.object({plane:pixels,appearance:pixels}),inside:z.object({plane:z.boolean(),appearance:z.boolean()}),
  spreadPx:distribution,placement:z.null(),sku:z.null(),shelfOnHand:z.null(),availability:z.literal('UNKNOWN')});
export type Region = z.infer<typeof region>;
export const affine = versions.extend({data:opticalData.extend({
  scaleStatus:z.literal('ASSUMED_SCALE'),scaleSource:z.literal('STEREO_DEPTH'),
  surface:z.object({sourceCamera:id,targetCamera:id,annotationOrigin:z.literal('MANUAL_IMAGE_REVIEW'),
    componentGeometry:z.literal('RECONSTRUCTED_GEOMETRY'),regions:z.array(region).min(1).max(64)}),
})}).refine(r=>r.geometryVersion===r.data.geometryVersion && r.calibrationVersion===r.data.calibrationVersion &&
  r.sessionId===r.data.sessionId && r.storeId===r.data.storeId && r.datasetId===r.data.datasetId &&
  r.data.cameras.every(c=>c.evidenceStatus==='LOCAL_STEREO_CANDIDATE') && coherentGeometry(r.data));
export function matchesStudy(r:Report,s:Surface) {
  return s.sourceRevision===r.sourceRevision && r.geometryVersion===s.data.parentGeometryVersion &&
    s.data.cameraOrder.every((id,i)=>id===r.data.coverage.cameras[i]?.cameraId) &&
    s.data.images.every(img=>r.data.inputs.some(v=>v.imageId===img.id && v.cameraId===img.cameraId &&
      v.sourceChecksum===img.checksum && img.resolution.every((n,j)=>v.resolution[j]===n)));
}
export function matchesSurface(s:Surface,g:z.infer<typeof affine>) {
  const a=g.data,d=s.data;
  return s.sourceRevision===g.sourceRevision && s.geometryVersion===g.geometryVersion &&
    s.calibrationVersion===g.calibrationVersion && a.coordinateFrame===d.coordinateFrame &&
    a.cloud.displayed===d.points && a.cameras.length===d.cameras.length &&
    a.cameras.every((c,i)=>c.cameraId===d.cameras[i]) && a.surface.sourceCamera===d.images[0].cameraId &&
    a.surface.targetCamera===d.images[1].cameraId && a.sourceReferences.includes(d.sourceReferences[2]);
}
