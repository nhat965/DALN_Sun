import { z } from 'zod';
import { count, hash, header, id, n } from './api.ts';
import { source, type Report } from './siteContract.ts';
import { geometry } from './captureContract.ts';

const support=z.object({positive:count,matches:count,candidate:count,reference:count,allSlots:count})
  .refine(v=>v.matches<=v.allSlots&&v.candidate<=v.positive&&v.positive<=v.matches&&v.reference<=v.matches);
const pair=z.object({ids:z.tuple([id,id]),accepted:count,matches:count}).refine(v=>v.accepted<=v.matches);
const trial=z.object({
  mode:z.enum(['estimated','rectified']),selected:id,geometryVersion:hash,sessionId:id,manifest:hash,focal:n.positive(),
  methods:z.array(z.object({
    method:z.enum(['SIFT','AKAZE','ORB','AFFINE_ROOTSIFT']),registered:z.array(id).min(2).max(6),
    pointCount:count,multiView:count,reprojection:z.object({p50:n,p95:n}),adjustment:id,
    all:support,separated:support,pairs:z.array(pair).max(15),strongest:pair.nullable(),coordinateFrame:id,
  })).length(4),
}).refine(t=>t.methods.some(m=>m.method===t.selected)&&new Set(t.methods.map(m=>m.method)).size===4&&
  t.methods.every(m=>m.registered.length===new Set(m.registered).size&&m.multiView<=m.pointCount&&
    m.separated.candidate===m.pairs.reduce((s,p)=>s+p.accepted,0)&&
    m.separated.matches===m.pairs.reduce((s,p)=>s+p.matches,0)&&
    m.pairs.every(p=>p.ids.every(i=>m.registered.includes(i)))));
export const study=source.extend({geometryVersion:z.null(),calibrationVersion:z.null(),data:z.object({
  source:hash,parent:hash,scaleVerified:z.literal(false),binding:z.literal('UNBOUND'),fit:z.array(count).length(1),
  held:z.array(count).length(4),images:z.array(z.object({id,checksum:hash})).length(6),trials:z.array(trial).length(2),
})}).refine(s=>new Set([...s.data.fit,...s.data.held]).size===5&&
  s.data.trials[0].mode==='estimated'&&s.data.trials[1].mode==='rectified'&&
  s.data.trials[0].geometryVersion!==s.data.trials[1].geometryVersion);
export type Study=z.infer<typeof study>;
export function sameImages(r:Report,s:Study) {
  return r.sourceRevision===s.sourceRevision&&r.geometryVersion===s.data.parent&&
    s.data.images.every(p=>r.data.inputs.some(x=>x.imageId===p.id&&x.frame===s.data.fit[0]&&x.sourceChecksum===p.checksum));
}
export const still=header.extend({
  evidenceStatus:z.literal('MAP_ONLY'),sourceMode:z.literal('reconstructed'),
  datasetId:z.literal('local-capture'),storeId:z.null(),sessionId:id,geometryVersion:hash,calibrationVersion:hash,
  mappingVersion:z.null(),data:geometry,
}).refine(r=>r.data.geometryVersion===r.geometryVersion&&r.calibrationVersion===r.data.calibrationVersion&&
  r.sessionId===r.data.sessionId);
export function sameSolution(s:Study,t:Study['data']['trials'][number],g:z.infer<typeof still>){
  const sources=[t.manifest,...s.data.images.map(p=>p.checksum)];
  const best=t.methods.find(m=>m.method===t.selected)!;
  return s.sourceRevision===g.sourceRevision&&g.sessionId===t.sessionId&&g.geometryVersion===t.geometryVersion&&
    g.data.coordinateFrame===best.coordinateFrame&&g.data.cloud.displayed===best.pointCount&&
    g.data.cameras.length===best.registered.length&&g.data.cameras.every((c,i)=>c.imageId===best.registered[i]&&
      c.cameraId===c.imageId&&c.intrinsicMatrix[0][0]===t.focal&&c.intrinsicSource===
        (t.mode==='estimated'?'ESTIMATED_INTRINSICS':'SUPPLIED_INTRINSICS_UNVERIFIED'))&&
    g.data.sourceReferences.length===sources.length&&sources.every((pin,i)=>pin===g.data.sourceReferences[i]);
}
