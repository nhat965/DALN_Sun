import { z } from 'zod';
import { synthetic, id, hash, n, count, date, xy, xyz } from './api.ts';

const box=z.tuple([n,n,n,n]);
const runs=z.array(z.tuple([count,count,count])).max(9600);
const access=z.object({
  geometryChecksum:hash,calibrationChecksum:hash,bounds:box,
  grid:z.object({rows:count,columns:count,step:n.positive()}),
  boxes:z.array(z.object({id,kind:id,label:id,rect:box,height:n.positive(),angle:n})),
  cameras:z.array(z.object({cameraId:id,center:xyz,online:z.boolean(),footprint:z.array(xy)})),
  collisions:z.array(z.object({type:z.enum(['OUTSIDE','WALL','OVERLAP']),objects:z.array(id)})),
  reachability:z.object({origins:z.array(xy),entranceStatus:id,reachableArea:n,walkableArea:n,unreachableShelves:count,exitAccessible:z.boolean(),
    shelves:z.array(z.object({shelfId:id,reachable:z.boolean(),distance:n.nullable(),route:z.array(xy),
      reason:z.literal('OUTSIDE_MODEL').optional(),
      visibility:z.array(z.object({cameraId:id,status:id}))})),
    zones:z.array(z.object({zoneId:id,accessible:z.boolean()})),unreachable:runs}),
  coverage:z.object({
    online:count,freeCells:count,visibleCells:count,occludedCells:count,unknownCells:count,visibleFaces:count,
    visibleRatio:n.nullable(),occludedRatio:n.nullable(),visible:runs,occluded:runs,unknown:runs,
  }),
}).refine(({coverage:c,reachability:a,grid:g})=>
  c.visibleCells+c.occludedCells+c.unknownCells===c.freeCells && a.reachableArea<=a.walkableArea &&
  a.shelves.every(s=>s.reachable===(s.distance!==null)) &&
  [c.visible,c.occluded,c.unknown,a.unreachable].every(rs=>rs.every(([y,x,X])=>y<g.rows && x<X && X<=g.columns)));
const inventory=z.object({
  sku:id,status:z.enum(['BLOCKED_EVIDENCE','SIMULATION_ONLY']),reason:id.optional(),sourceShelf:id,
  storeOnHand:n.nullable(),shelfOnHand:z.null(),targetShelf:id.optional(),before:z.array(id).optional(),after:z.array(id).optional(),
  displayDelta:n.optional(),backroomDelta:n.optional(),afterStoreOnHand:n.optional(),observedStateChanged:z.literal(false),
  observationCarried:z.literal(false).optional(),
});
export const simulation=synthetic.extend({data:z.object({
  schemaVersion:z.literal('spatial.simulation.1'),evidenceStatus:z.literal('SIMULATION_ONLY'),
  geometryAdmissible:z.boolean(),observedStateChanged:z.literal(false),changedObjects:z.array(id),
  input:z.record(id,z.union([n,id])),scenarioName:id,checksum:hash,storeId:id,sessionId:id,datasetId:id,geometryVersion:id,
  mappingVersion:id,calibrationVersion:hash,replay:z.object({day:count,date,snapshotId:id,snapshotChecksum:hash}),
  assumptions:z.object({grid:n,clearance:n,approach:n,scaleVerified:z.literal(false),measurementUnit:z.literal('model_unit')}),
  baseline:access,derived:access,inventory:inventory.nullable(),
})}).refine(r=>r.snapshotId===r.data.replay.snapshotId && r.timestamp===r.data.replay.date &&
  r.data.geometryAdmissible===(r.data.derived.collisions.length===0) &&
  r.storeId===r.data.storeId && r.sessionId===r.data.sessionId && r.datasetId===r.data.datasetId &&
  r.geometryVersion===r.data.geometryVersion && r.calibrationVersion===r.data.calibrationVersion &&
  r.mappingVersion===r.data.mappingVersion);
export type Result = z.infer<typeof simulation>['data'];
export type Plan = Result['baseline'];
