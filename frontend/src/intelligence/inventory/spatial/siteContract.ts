import { z } from 'zod';
import { header, count, hash, n, xy, xyz, id } from './api.ts';

export const source = header.extend({
  datasetId:z.literal('perceive-multiview-retail-tracking'),sourceMode:z.literal('reconstructed'),
  evidenceStatus:z.literal('MAP_ONLY'),storeId:z.literal('site03'),sessionId:z.literal('007_site03_sparse_tracks'),
  mappingVersion:z.null(),snapshotId:z.null(),
});
const metric = z.object({n:count,p50:n.nullable(),p95:n.nullable()});
const stats = z.object({
  assessedRays:count,depthAssessedCells:count,depthAssessedRatio:n,fieldOfViewCells:count,floorCandidateCells:count,
  fovRatio:n,hiddenRays:count,multiViewFloorCells:count,occludedRayFraction:n.nullable(),unknownCells:count,windowCells:count,
}).refine(s=>s.windowCells===s.unknownCells+s.depthAssessedCells && s.assessedRays>=s.hiddenRays);
const capture = z.object({
  cameraId:id,checksumDomain:id,clippedDark:n,clippedLight:n,contrast:n,edgeFraction:n,flags:z.array(id),
  frame:count,imageId:id,laplacianVariance:n,resolution:xy,sourceChecksum:hash,validFraction:n,duplicateOf:id.nullable(),
});
const pair=z.tuple([id,id]);
const method=z.object({perImageFeatures:z.array(count),prefixes:z.array(z.object({
  attemptedImages:count,distinctEdges:z.array(pair),distinctViews:count,eInlierFraction:n.nullable(),featureCount:count,
  crossPoseEInliers:count,crossPoseMatches:count,registeredCameras:count,registeredImages:z.array(id),
  pointCount:count,reprojectionPx:metric,scaleVerified:z.literal(false),summedStageMs:n,
  pairCounts:z.record(id,count),bundleAdjustment:z.object({status:id}),
})).min(1)});
const test=z.object({accepted:count,symmetricEpipolarPx:metric});
export const methodNames=['SIFT','ORB','AKAZE'] as const;
export const report=source.extend({geometryVersion:hash,calibrationVersion:hash,data:z.object({
  selection:z.object({prefixSizes:z.array(count),existingFrames:z.array(count),frames:z.array(count)}),
  inputs:z.array(capture).min(1),methods:z.record(z.enum(methodNames),method),
  stereoGraph:z.object({anchor:id,frame:count,links:z.array(z.object({to:id,matches:count})),
    unusedPairDiagnostics:z.array(z.object({frame:count,cameras:pair,candidate:test,publisher:test}))}),
  graphCameraCount:count,graphPointCount:count,elapsedSeconds:n,
  pairs:z.array(z.object({cameras:pair,difference:z.object({rotationDeg:n,directionDeg:n}),trainFrame:count,trainCount:count,
    tests:z.array(z.object({frame:count,candidate:z.object({all:test}),publisher:z.object({all:test})}))})),
  coverage:z.object({allFrames:stats,firstFrame:stats,leaveOneCameraOut:z.record(id,stats),
    cameras:z.array(z.object({cameraId:id,changedFloorCells:count,changedFovCells:count,union:stats})),
    commonCellConsistency:z.array(z.object({cameras:pair,bothFloor:count,commonCells:count,onlyOneFloor:count})),
    prefixes:z.array(z.object({images:count,coverage:stats,plane:z.object({tiltDeg:n})}))}),
  quality:z.object({scaleVerified:z.literal(false),physicalAccuracy:z.null(),physicalSyncVerified:z.literal(false),
    candidateVoxels:count,displayed:count,geometryVersion:hash,calibrationVersion:hash,
    scope:z.object({license:z.literal('CC-BY-NC-4.0'),revision:id,siteId:id,sessionId:id}),
    existingMaps:z.array(z.object({variant:id,geometryVersion:hash,calibrationVersion:hash,objects:count,shelves:count,
      assumedDepth:count,overlaps:z.array(z.object({objects:pair,iou:n})),quality:z.object({connected:z.boolean(),
        floor_inlier_fraction:n,usable_for_review:z.boolean()})}))}),
  alternativePlane:z.object({proposal:stats,reference:stats,trainPlane:z.object({tiltDeg:n})}),
})}).refine(r=>{
  const {quality:q,coverage:c,methods:m,inputs,selection}=r.data;
  return q.geometryVersion===r.geometryVersion && q.calibrationVersion===r.calibrationVersion &&
    q.scope.revision===r.sourceRevision && q.scope.siteId===r.storeId && q.scope.sessionId===r.sessionId &&
    c.cameras.every(camera=>c.leaveOneCameraOut[camera.cameraId] && selection.frames.every(f=>
      inputs.some(i=>i.frame===f && i.cameraId===camera.cameraId))) &&
    methodNames.every(k=>m[k].perImageFeatures.length===inputs.length &&
      selection.prefixSizes.every(s=>m[k].prefixes.some(p=>p.attemptedImages===s) && c.prefixes.some(p=>p.images===s)));
});
export type Report = z.infer<typeof report>;
const four = z.tuple([n,n,n,n]);
const matrix = z.array(xyz).length(3);
const runs = z.array(z.tuple([count,count,count])).max(12000);
const grid = z.object({shape:xy,bounds:four,cellSize:n.positive(),floor:runs,single:runs,foreground:runs,unknown:runs,
  cameras:z.array(z.object({cameraId:id,occluded:runs,fov:runs,floor:runs,beyond:runs}))});
export const depthRecord=z.object({
  schemaVersion:z.literal('spatial.review.v1'),sessionId:id,storeId:id,geometryVersion:hash,calibrationVersion:hash,
  coordinateFrame:z.literal('dataset_world'),scaleVerified:z.literal(false),boundaries:z.null(),walkableAreas:z.null(),
  bindingStatus:z.literal('UNBOUND'),evidenceStatus:z.literal('MAP_ONLY'),physicalSyncVerified:z.literal(false),
  cameras:z.array(z.object({cameraId:id,calibrationVersion:hash,cameraToWorld:z.array(four).length(4),resolution:xy,
    convention:z.literal('world_to_optical_X_right_Y_down_Z_forward'),intrinsicMatrix:matrix,
    evidenceStatus:z.literal('PUBLISHER_PRIOR_UNVERIFIED'),poseConfidence:z.null()})),
  cloud:z.object({candidateVoxels:count,displayed:count,voxelSize:n.positive(),samples:z.array(four).max(9000)}),
  floorEvidence:grid,
});
export const review=source.extend({geometryVersion:hash,calibrationVersion:hash,data:depthRecord})
  .refine(r=>r.data.geometryVersion===r.geometryVersion && r.data.calibrationVersion===r.calibrationVersion &&
  r.data.storeId===r.storeId && r.data.sessionId===r.sessionId && r.data.cloud.samples.length===r.data.cloud.displayed &&
  r.data.cameras.every(c=>c.calibrationVersion===r.calibrationVersion && r.data.floorEvidence.cameras.some(m=>m.cameraId===c.cameraId)));
const cache=z.object({
  store_id:z.literal('site03'),provenance:z.literal('reconstructed'),validation_status:z.literal('MAP_ONLY'),
  calibration_version:hash,map_version:hash,scale_verified:z.literal(false),
  coordinate_system:z.object({frame_id:id,axes:z.literal('X_RIGHT_Y_BACK_Z_UP'),ground_z:z.literal(0)}),
  floor_geometry:z.object({depth:n.positive(),width:n.positive(),walls:z.array(id),boundary_status:z.literal('reconstruction_extent')}),
  cameras:z.array(z.object({camera_id:id,camera_parameters:z.object({center:xyz,direction:xyz,E:z.array(four).length(3),
    K:matrix,resolution:xy})})),
  camera_visibility:z.array(z.object({camera_id:id,polygon:z.array(xy)})),
  obstacles:z.array(z.object({id,kind:id,rect:four,height:n.positive(),assumed_depth:z.boolean(),views:z.array(id)})).max(512),
});
export const maps=source.extend({geometryVersion:z.null(),calibrationVersion:z.null(),data:z.record(id,cache)});
export type Evidence = z.infer<typeof review>['data'];
export type Cached = z.infer<typeof cache>;
export function matchesReport(r:Report, asset:z.infer<typeof review>) {
  return asset.geometryVersion===r.geometryVersion && asset.calibrationVersion===r.calibrationVersion &&
    asset.sourceRevision===r.sourceRevision && asset.data.cloud.displayed===r.data.quality.displayed &&
    asset.data.floorEvidence.shape[0]*asset.data.floorEvidence.shape[1]===r.data.coverage.allFrames.windowCells &&
    r.data.coverage.cameras.every(c=>asset.data.cameras.some(a=>c.cameraId===a.cameraId));
}
export function matchesMaps(r:Report, asset:z.infer<typeof maps>) {
  return asset.sourceRevision===r.sourceRevision && r.data.quality.existingMaps.every(m=>{
    const v=asset.data[m.variant];
    return m.geometryVersion===v?.map_version && m.calibrationVersion===v?.calibration_version &&
      m.objects===v.obstacles.length;
  });
}
