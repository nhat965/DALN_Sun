import { z } from 'zod';
import { count, hash, id, n, xy } from './api.ts';
import { depthRecord, source, type Report } from './siteContract.ts';

const method=z.enum(['publisher','optical','fixed','regularized']);
const trial=z.object({method,separated:z.object({candidate:count,matches:count,reference:count}),
  depth:z.object({matches:count,accepted:count,depthAgreement:count,dualAgreement:count}),
  repeat:z.object({fit:count,held:count,common:count,union:count,jaccard:n.nullable()}).nullable(),heldUnknown:count.nullable()});
const header=source.extend({geometryVersion:hash,calibrationVersion:hash});
const frame=z.string().regex(/^conditional:[a-f0-9]{64}$/);
const pair=z.tuple([id,id]);
export const floorSummary=header.extend({data:z.object({
  selected:z.enum(['fixed','regularized']),coordinateFrame:frame,parentGeometryVersion:hash,
  bindingStatus:z.literal('UNBOUND'),sourceReferences:z.array(hash),cameras:z.array(id).min(3),isolated:z.array(id),
  order:z.array(id).length(6),fit:z.array(count).length(4),held:z.array(count).length(4),trials:z.array(trial).length(4),
  pairs:z.array(z.object({cameras:pair,accepted:count,matches:count,medianPx:n.nullable()})),
  cameraShifts:z.array(z.object({cameraId:id,centre:n,angleDeg:n})),
  edges:z.array(z.object({pair,spanning:z.boolean(),accepted:z.boolean()})),
  floor:z.object({pointCount:count.positive().max(512),repeated:count,stable:count,both:count,
    yaw:n.positive(),band:n.positive(),window:count,unknown:count}),
})}).refine(r=>{
  const v=r.data;
  const chosen=v.trials.find(t=>t.method===v.selected);
  return v.coordinateFrame==='conditional:'+r.calibrationVersion&&r.geometryVersion!==v.parentGeometryVersion&&
    new Set(v.trials.map(t=>t.method)).size===4&&new Set([...v.fit,...v.held]).size===8&&
    v.cameras.length+v.isolated.length===6&&new Set([...v.cameras,...v.isolated]).size===6&&
    v.order.every(id=>v.cameras.includes(id)||v.isolated.includes(id))&&v.edges.every(e=>!e.spanning||e.accepted)&&
    v.pairs.length===v.cameras.length*(v.cameras.length-1)/2&&
    chosen?.repeat?.fit===v.floor.pointCount&&v.trials.every(t=>t.separated.matches===chosen.separated.matches)&&
    v.pairs.reduce((n,r)=>n+r.accepted,0)===chosen.separated.candidate&&
    v.pairs.reduce((n,r)=>n+r.matches,0)===chosen.separated.matches;
});
export type FloorStudy=z.infer<typeof floorSummary>;
const geometry=depthRecord.extend({
  scaleStatus:z.literal('ASSUMED_SCALE'),scaleSource:z.literal('PUBLISHER_CENTRES_AND_STEREO'),
  model:z.enum(['fixed','regularized']),coordinateFrame:frame,
  cameras:z.array(depthRecord.shape.cameras.element.extend({
    evidenceStatus:z.literal('CONDITIONAL_POSE_CANDIDATE'),coordinateFrame:frame,
  })).min(3).max(6),
});
export type ConditionalGeometry=z.infer<typeof geometry>;
const support=z.object({cameraId:id,pixel:xy,
  images:z.array(z.object({imageId:id,sourceChecksum:hash,photo:z.boolean(),frame:count,residual:n,
    stable:z.boolean()})).min(1).max(4)});
export const floorAsset=header.extend({data:z.object({geometry,
  cells:z.array(z.object({index:count,xy,repeatedViews:count,stableViews:count,support:z.array(support).min(2).max(6)}))
    .min(1).max(512),
})}).refine(r=>{
  const {geometry:g,cells}=r.data;
  const [x,y,w,h]=g.floorEvidence.bounds;
  return g.geometryVersion===r.geometryVersion&&g.calibrationVersion===r.calibrationVersion&&
    g.coordinateFrame==='conditional:'+r.calibrationVersion&&g.cloud.displayed===g.cloud.samples.length&&
    g.storeId===r.storeId&&g.sessionId===r.sessionId&&
    g.cameras.every(c=>c.calibrationVersion===r.calibrationVersion&&c.coordinateFrame===g.coordinateFrame&&
      g.floorEvidence.cameras.some(v=>v.cameraId===c.cameraId))&&
    cells.every(({index,xy:[a,b],support,repeatedViews,stableViews},i)=>i===index&&a>=x&&b>=y&&a<w&&b<h&&
      new Set(support.map(v=>v.cameraId)).size===support.length&&
      support.filter(v=>v.images.length>1).length===repeatedViews&&
      support.filter(v=>v.images.some(m=>m.stable)).length===stableViews&&
      support.every(v=>new Set(v.images.map(m=>m.frame)).size===v.images.length&&
        g.cameras.some(c=>c.cameraId===v.cameraId&&v.pixel.every((n,j)=>n>=0&&n<c.resolution[j]))));
});
export type FloorResult=z.infer<typeof floorAsset>;
export function sameStudy(r:Report,s:FloorStudy){
  return r.sourceRevision===s.sourceRevision&&r.geometryVersion===s.data.parentGeometryVersion&&
    s.data.order.every((id,i)=>r.data.coverage.cameras[i]?.cameraId===id)&&
    r.data.selection.frames.every((f,i)=>s.data.fit[i]===f);
}
export function linkedFloor(r:Report,s:FloorStudy,a:FloorResult){
  const {geometry:g,cells}=a.data;
  const f=s.data.floor;
  return sameStudy(r,s)&&s.geometryVersion===a.geometryVersion&&s.calibrationVersion===a.calibrationVersion&&
    s.sourceRevision===a.sourceRevision&&s.data.selected===g.model&&s.data.cameras.length===g.cameras.length&&
    g.cameras.every((c,i)=>c.cameraId===s.data.cameras[i])&&cells.length===f.pointCount&&
    cells.filter(p=>p.repeatedViews>=2).length===f.repeated&&cells.filter(p=>p.stableViews>=2).length===f.stable&&
    cells.filter(p=>p.repeatedViews>=2&&p.stableViews>=2).length===f.both&&
    cells.every(p=>p.support.every(v=>v.images.every(i=>s.data.fit.includes(i.frame)&&Math.abs(i.residual)<=f.band&&
      r.data.inputs.some(photo=>photo.cameraId===v.cameraId&&i.imageId===photo.imageId&&i.sourceChecksum===photo.sourceChecksum&&
        i.frame===photo.frame&&i.photo===(photo.checksumDomain==='rectified_png')))));
}
