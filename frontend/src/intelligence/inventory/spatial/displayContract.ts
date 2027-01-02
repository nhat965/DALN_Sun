import {z} from 'zod';
import {count,hash,id,n,xy,xyz} from './api.ts';
import {source,type Report} from './siteContract.ts';

const rows=z.array(z.tuple([count,count,count])).max(2048);
const stats=z.object({n:count,p50:n.nullable(),p95:n.nullable()});
const score=z.object({within:count,total:count,assessed:count,unavailable:count,errorPx:stats})
  .refine(v=>v.assessed+v.unavailable===v.total && v.within<=v.assessed && v.assessed===v.errorPx.n);
const method=z.object({status:z.literal('FITTED'),transfer:z.object({
  junctions:score,distant:score,details:score,rug:score,
}),temporal:z.record(id,z.object({all:score}))});
const view=z.enum(['C2','C4','C5']);
const lines=z.array(z.tuple([xy,xy])).min(2).max(16);
const camera=z.object({cameraId:id,label:view,imageId:id,coordinateFrame:id,calibrationVersion:hash,
  sourceChecksum:hash,worldToCamera:z.array(z.tuple([n,n,n,n])).length(3),
  cameraToWorld:z.array(z.tuple([n,n,n,n])).length(4),resolution:xy,
  intrinsicMatrix:z.array(xyz).length(3),reprojectionStatistics:stats,poseConfidence:z.null(),
  evidenceStatus:z.literal('USER_ASSISTED_RELATIVE_POSE'),
  convention:z.literal('world_to_optical_X_right_Y_down_Z_forward')});
const face=z.object({id,bay:count.min(1).max(5),band:count.min(1).max(2),vertices:z.array(xyz).length(4),
  projections:z.array(z.object({cameraId:id,pixelVertices:z.array(xy).length(4),cornersInRaster:count.max(4),
    visibility:z.literal('NOT_ASSESSED')})).length(3),geometryClass:z.literal('RECONSTRUCTED_GEOMETRY'),
  availability:z.literal('UNKNOWN'),productId:z.null(),compartmentId:z.null(),shelfOnHand:z.null(),
  inventoryBinding:z.literal('UNBOUND')});
const grid=z.object({step:n.positive(),shape:z.tuple([count.positive().max(512),count.positive().max(512)]),
  origin:xy,patches:z.object({agreement:rows,single:rows,conflict:rows}),boundary:z.null(),walkableAreas:z.null(),
  counts:z.object({agreement:count,single:count,conflict:count,unknown:count})})
  .refine(v=>{
    const [h,w]=v.shape;
    if(h*w>40000)return false;
    const seen=new Set<number>();
    for(const group of ['agreement','single','conflict'] as const){
      const before=seen.size;
      for(const [y,a,b] of v.patches[group]){
        if(y>=h||a>=b||b>w)return false;
        for(let i=a;i<b;i++){
          if(seen.has(y*w+i))return false;
          seen.add(y*w+i);
        }
      }
      if(seen.size-before!==v.counts[group])return false;
    }
    return seen.size+v.counts.unknown===h*w;
  });
const geometry=z.object({schemaVersion:z.literal('shopmap.display.geometry.1'),calibrationVersion:hash,geometryVersion:hash,
  datasetId:id,sessionId:id,storeId:id,coordinateFrame:id,axes:z.literal('X_RIGHT_Y_INTO_DISPLAY_Z_UP'),
  scaleStatus:z.literal('RELATIVE_SCALE'),scaleSource:z.literal('DISPLAY_WIDTH_GAUGE'),scaleVerified:z.literal(false),
  bindingStatus:z.literal('UNBOUND'),evidenceStatus:z.literal('MAP_ONLY'),authorizationStatus:z.literal('REVIEW_ONLY'),
  width:z.literal(1),depth:z.null(),faces:z.array(face).length(10),cameras:z.array(camera).length(3),floor:grid});
export const display=source.extend({geometryVersion:hash,calibrationVersion:hash,data:z.object({
  pin:hash,protocol:hash,geometry,fit:count,limit:n.positive(),photoGeometry:hash,checks:z.array(count).length(2),
  segments:z.record(view,z.object({rails:lines,uprights:lines})),
  methods:z.object({publisher:method,conditional:method,manual:method,edges:method}),
  stability:z.object({attempted:count,successful:count,perturbationPx:n,transferShiftPx:stats}),
})}).refine(r=>{
  const {geometry:g,fit,checks,methods}=r.data;
  return r.sessionId===g.sessionId && r.storeId===g.storeId && r.datasetId===g.datasetId &&
    g.calibrationVersion===r.calibrationVersion && g.geometryVersion===r.geometryVersion &&
    g.coordinateFrame==='display:'+g.calibrationVersion && new Set([fit,...checks]).size===3 &&
    checks.every(f=>methods.manual.temporal[f]&&methods.edges.temporal[f]) &&
    new Set(g.faces.map(f=>f.id)).size===10 && new Set(g.cameras.map(c=>c.label)).size===3 &&
    new Set(g.cameras.map(c=>c.cameraId)).size===3 &&
    g.cameras.every((c,i)=>c.calibrationVersion===g.calibrationVersion && c.coordinateFrame===g.coordinateFrame &&
      c.resolution[0]===640 && c.resolution[1]===480 && g.faces.every(f=>f.projections[i].cameraId===c.cameraId &&
        f.id==='bay-'+f.bay+'-band-'+f.band && f.vertices.every(([x,y,z])=>y===0 && x>=0 && x<=1 && z>=0)));
});
export type Display=z.infer<typeof display>;
export type Grid=z.infer<typeof grid>;
export function sameRasters(r:Report,s:Display){
  return r.geometryVersion===s.data.photoGeometry && r.sourceRevision===s.sourceRevision &&
    s.data.geometry.cameras.every(c=>r.data.inputs.some(i=>i.cameraId===c.cameraId && i.imageId===c.imageId &&
      i.sourceChecksum===c.sourceChecksum && i.frame===s.data.fit && i.checksumDomain==='rectified_png'));
}
