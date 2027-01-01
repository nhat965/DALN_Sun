import { z } from 'zod';
import { contextSchema, geometrySchema } from '../../../types.ts';
import { sameStoreScope } from '../../../api.ts';
import { count, date, hash, id, n, synthetic, xy, xyz } from './api.ts';

const scene = contextSchema.pick({schemaVersion:true,scope:true,layout:true,geometry:true});
const target = z.object({ shelfId:id, pixel:xy.nullable(), projection:id,
  face:z.object({center:xyz,pixel:xy.nullable(),projection:z.enum(['OCCLUDED','VISIBLE_CANDIDATE','OUTSIDE_RASTER']),
    roundtripError:n.nullable()}) });
const control = z.object({id,role:z.enum(['FIT','CHECK']),planeXY:xy,pixel:xy});
export const layout = synthetic.extend({ data:z.object({
  scene,display:geometrySchema,coordinateFrame:id,measurementUnit:z.literal('model_unit'),
  scaleVerified:z.literal(false),status:z.literal('SYNTHETIC_ONLY'),floorId:id,
  reconstructionVersion:id,mapChecksum:hash,sourceReferences:z.array(hash),
  shelves:z.array(z.object({shelfId:id,zoneId:id,name:id,height:n,compartments:z.array(id)})).min(1),
  cameras:z.array(z.object({cameraId:id,name:id,position:xyz,controls:z.array(control),
    footprint:z.array(xy),targets:z.array(target)})).min(1),
}) }).refine(({data:d,storeId,geometryVersion}) => sameStoreScope(d.scene.scope,d.display.scope) &&
  d.scene.scope.storeId===storeId && d.scene.scope.floorId===d.floorId && d.scene.scope.layoutVersion===geometryVersion &&
  d.scene.geometry.scope.coordinateFrame===d.coordinateFrame &&
  d.cameras.every(c=>d.scene.geometry.cameras.some(cam=>cam.id===c.cameraId)) &&
  d.shelves.every(s=>d.display.furnishings.some(f=>s.shelfId===f.id && s.zoneId===f.zoneId)));
export type Layout = z.infer<typeof layout>['data'];

const residual = z.object({median:n.nullable(),p90:n.nullable(),p95:n.nullable(),valid:count,invalid:count});
export const fit = synthetic.extend({data:z.object({
  scope:z.object({cameraId:id,planeKind:z.literal('FLOOR'),geometryVersion:id,calibrationVersion:id}),
  status:z.literal('CANDIDATE_ONLY'),scaleVerified:z.literal(false),physicalAccuracy:z.null(),inlierRatio:n,
  checkResidualPx:residual,fitResidualPx:residual,checkCount:count,inlierIds:z.array(id),thresholdPx:n,
  planeToPixel:z.array(xyz).length(3),pixelToPlane:z.array(xyz).length(3),
})});

const simulation = z.literal('SIMULATION_ONLY');
const placement = z.object({
  storeId:id,floorId:id,sessionId:id,geometryVersion:id,mappingVersion:id,calibrationVersion:hash,
  datasetId:z.literal('synthetic'),productId:id,placementId:id,zoneId:id,shelfId:id,compartmentId:id,
  availableAt:date,effectiveFrom:date,effectiveTo:date.nullable(),authorizationStatus:z.literal('AUTHORIZED_SIMULATION'),
  sourceReferences:z.array(id),evidenceStatus:z.literal('SYNTHETIC_GEOMETRY'),
});
const availability = z.enum(['AVAILABLE_OBSERVED','EMPTY_OBSERVED','LOW_AVAILABILITY_CANDIDATE','EMPTY_CANDIDATE',
  'PARTIALLY_OCCLUDED','FULLY_OCCLUDED','NOT_VISIBLE','STALE_OBSERVATION','UNKNOWN']);
const observation = z.object({
  observationId:id,sourceId:id,cameraId:id.nullable(),timestamp:date,availableAt:date,visibleObjectCount:count.nullable(),
  shelfAvailability:availability,imageRegion:z.array(n).length(4).nullable(),sourceReferences:z.array(id),
  sourceChecksum:hash,confidence:n.nullable(),productId:id,placementId:id,storeId:id,shelfId:id,sessionId:id,
  datasetId:z.literal('synthetic'),geometryVersion:id,calibrationVersion:id,mappingVersion:id,
});
const view = z.object({
  status:availability,coverage:id,candidates:z.array(id),offline:z.array(id),lastObservedAt:date.nullable(),
  lastObservation:z.object({timestamp:date,sourceIds:z.array(id),references:z.array(id),availability:id}).nullable(),
  observations:z.array(observation),visibleObjectCount:count.nullable(),shelfOnHand:z.null(),confidence:n.nullable(),
});
const task = z.object({sku:id,shelfId:id.nullable(),caseReference:id,storeId:id,evidenceStatus:simulation});
const decision = task.extend({decisionId:id,priority:id,reasonCode:id,recommendation:id,state:id,
  evidenceReferences:z.array(id),createdEventTime:date,businessDate:date,knowledgeCutoff:date,retrospective:z.boolean()});
const alert = task.extend({alertId:id,lifecycle:z.literal('OPEN'),decisionReference:id});
const work = task.extend({workItemId:id,status:z.literal('OPEN'),ownerGroup:z.null(),alertReference:id});
const location = z.object({
  placement:placement.nullable(),view:view.nullable(),conflict:z.boolean(),reason:id,assessmentId:hash,
  status:id,bindingId:id.nullable(),decision:decision.nullable(),alert:alert.nullable(),workItem:work.nullable(),
  explanation:z.object({why:id,next:id,changes:id,priorityReason:id,missing:z.array(id)}),
});
const product = z.object({
  sku:id,name:id,bindingStatus:id,bindingReason:id.nullable(),locations:z.array(location),
  inventory:z.object({storeId:id,datasetId:z.literal('synthetic'),productId:id,knownAt:date,businessDate:date,
    onHand:n.nullable(),sourceQuality:id,inventoryStatus:id,lastObservation:date.nullable(),snapshotId:id,
    checksum:hash,knownSales:n.nullable(),forecast:z.object({salesEstimate:n.nullable(),status:id,observations:count,
      riskProbability:n.nullable(),threshold:n.nullable(),policy:z.object({horizon:count})})}),
  history:z.array(z.object({day:date,stock:n.nullable(),sales:n.nullable(),status:id,knownAt:date,
    locations:z.array(z.object({shelfId:id.nullable(),status:id,reason:id}))})),
});
const queue = z.object({workItem:work,alert,decision,opened:date,lastRaised:date,occurrences:count,active:z.boolean()});
export const replay = synthetic.extend({ snapshotId:id,data:z.object({
  schemaVersion:z.literal('spatial.snapshot.1'),storeId:id,sessionId:id,floorId:id,datasetId:z.literal('synthetic'),
  snapshotId:id,checksum:hash,index:count,totalDays:count,firstDay:date,date,knownAt:date,retrospective:z.boolean(),
  geometryVersion:id,calibrationVersion:hash,mappingVersion:id,disconnected:z.array(id),evidenceStatus:simulation,
  qualityFlags:z.array(id),sourceReferences:z.array(id),products:z.array(product).min(1),queue:z.array(queue),
  timeline:z.array(z.object({day:date,kind:z.array(id),conflictCount:count,affectedShelves:z.array(id)})),
}) }).refine(r=>{
  const d=r.data;
  const same=(p:{storeId:string;sessionId:string;geometryVersion:string;calibrationVersion:string;mappingVersion:string})=>
    p.storeId===r.storeId && p.sessionId===r.sessionId && p.geometryVersion===r.geometryVersion &&
    p.mappingVersion===r.mappingVersion && p.calibrationVersion===r.calibrationVersion;
  return same(d) && d.date===r.timestamp && d.snapshotId===r.snapshotId && d.timeline.length===d.index+1 &&
    d.timeline.at(-1)?.day===d.date && d.knownAt>=d.date && d.retrospective===(d.knownAt>d.date) &&
    d.products.every(p=>p.inventory.storeId===d.storeId && p.inventory.productId===p.sku &&
      p.inventory.businessDate===d.date && p.inventory.knownAt===d.knownAt &&
      p.history.every(h=>h.day<=d.date && h.knownAt<=d.knownAt) &&
      p.locations.every(({placement:m,view:v,decision:q})=>
        (!m || (same(m) && m.productId===p.sku && m.floorId===d.floorId && m.availableAt<=d.knownAt &&
          m.effectiveFrom<=d.date && (!m.effectiveTo || m.effectiveTo>d.date))) &&
        (!q || (q.sku===p.sku && q.storeId===d.storeId && q.knowledgeCutoff===d.knownAt)) &&
        (!v || v.observations.every(o=>same(o) && o.timestamp<=d.date && o.availableAt<=d.knownAt &&
          o.productId===p.sku && o.placementId===m?.placementId && o.shelfId===m.shelfId)))) &&
    d.queue.every(q=>q.opened<=d.knownAt && q.lastRaised<=d.knownAt && q.workItem.storeId===d.storeId &&
      q.alert.alertId===q.workItem.alertReference && q.alert.decisionReference===q.decision.decisionId);
});
export type Snapshot = z.infer<typeof replay>['data'];
export type Product = Snapshot['products'][number];
export type Location = Product['locations'][number];

export const demand = synthetic.extend({data:z.union([
  z.object({status:z.literal('BLOCKED_EVIDENCE'),reason:id}),
  z.object({status:simulation,productId:id,snapshotId:id,outputChecksum:hash,snapshotChecksum:hash,
    runs:z.array(z.object({id,lead:count,endingStock:n,unmet:n})).length(2)}),
])});
