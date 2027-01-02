import { z } from 'zod';
import { count, hash, header, id, n } from './api.ts';
import { relativeOptical } from './captureContract.ts';

export const clips={
  endcap:'Tokyo · Đầu dãy kệ',shelves:'Tokyo · Dọc kệ',chiller:'Tokyo · Tủ lạnh',
  ceiling:'Mexico · Kết cấu phía trên',bins:'Fairfax · Quầy rau quả','later-check':'Tokyo · Đoạn kiểm tra riêng',
};
const clip=z.enum(Object.keys(clips) as [keyof typeof clips,...(keyof typeof clips)[]]);
const meta=header.extend({datasetId:id,sessionId:clip,sourceMode:z.literal('reconstructed'),storeId:z.null(),
  mappingVersion:z.null(),calibrationVersion:hash.nullable(),geometryVersion:hash.nullable(),
  evidenceStatus:z.literal('MAP_ONLY'),timestamp:z.null()});
const keys=z.array(id).max(20);
const fractions=n.min(0).max(1);
const base=z.object({probes:count,assessed:count,transferred:count,triples:count.max(18),availableTriples:count,
  p50:n.nonnegative().nullable(),p95:n.nonnegative().nullable()});
const raw=['SIFT','ORB','AKAZE','WALK_ROOTSIFT'] as const;
const modes=['WALK_ROOTSIFT','GAUGE','FOCAL','RESECTION'] as const;
const baseline=base.extend({method:z.enum(raw),registeredCameras:count.max(20),pointCount:count,fitPx:n.nullable(),
  crossPoseMatches:count,usableEdges:count,ambiguous:count,eInlierFraction:fractions.nullable()});
const adjustment=base.extend({method:z.enum(modes),status:z.enum(['SPARSE_CANDIDATE','NO_VALID_BASELINE','NOT_RUN']),
  registered:count.max(20).nullable()});
const quality=z.object({frame:count,laplacianVariance:n.nonnegative(),clippedDark:fractions,clippedLight:fractions,
  flags:z.array(id).max(20)});
const version=z.object({title:id,author:id,license:id,sha256:hash,
  licenseReference:z.url({protocol:/^https$/,hostname:/^(commons\.wikimedia\.org|creativecommons\.org)$/}),
  provenance:z.url({protocol:/^https$/,hostname:/^commons\.wikimedia\.org$/})});
function consistent(s:z.infer<typeof base>,pool:number,tripleCount:number){
  return s.probes===pool&&s.assessed<=pool&&s.transferred<=s.assessed&&s.triples===tripleCount&&
    s.availableTriples<=tripleCount&&(s.assessed>0?s.p50!==null&&s.p95!==null&&s.p50<=s.p95:s.p50===null&&s.p95===null);
}
export const motion=meta.extend({data:z.object({
  clip,split:z.enum(['diagnostic','confirmation']),frameIds:z.array(count).length(20),keptRows:count.positive().max(432),
  prefixes:z.array(z.object({n:count,selected:z.enum(raw),rows:z.array(baseline).length(4)})).length(4),
  refinements:z.array(adjustment).length(4),quality:z.array(quality).length(20),poses:keys,localized:keys,
  landmarks:count.positive().nullable(),displayed:count.min(1).max(384).nullable(),scope:hash,protocol:hash,reviewPin:hash,
  source:version,bindingStatus:z.literal('UNBOUND'),scaleVerified:z.literal(false),physicalAccuracy:z.null(),
})}).refine(r=>{
  const d=r.data,solved=!!r.geometryVersion,ids=[...d.poses,...d.localized];
  const pool=d.prefixes[3].rows[3].probes;
  return d.clip===r.sessionId&&(d.split==='confirmation')===(d.clip==='later-check')&&
    d.frameIds.every((v,i)=>d.quality[i].frame===v&&(i===0||v>d.frameIds[i-1]))&&
    d.prefixes.every((p,i)=>p.n===(i+1)*5&&p.rows.every((m,j)=>m.method===raw[j]&&m.registeredCameras<=p.n&&
      consistent(m,p.rows[0].probes,p.n-2)))&&
    d.refinements.every((s,i)=>s.method===modes[i]&&consistent(s,pool,18)&&
      (solved?s.status==='SPARSE_CANDIDATE'&&s.registered===(i===3?ids.length:d.poses.length):
        s.assessed===0&&s.status===(i?'NOT_RUN':'NO_VALID_BASELINE')&&s.registered===(i?null:0)))&&
    new Set(ids).size===ids.length&&ids.every(v=>d.frameIds.some(k=>'img-'+k===v))&&
    solved===!!r.calibrationVersion&&(solved?d.poses.length>=2&&d.landmarks!==null&&
      d.displayed===Math.min(384,d.landmarks):ids.length===0&&d.landmarks===null&&d.displayed===null);
});
export type Study=z.infer<typeof motion>;
export const motionGeometry=meta.extend({geometryVersion:hash,calibrationVersion:hash,
  data:relativeOptical.safeExtend({parentGeometryVersion:hash})});
export function matchesMotion(r:Study,a:z.infer<typeof motionGeometry>){
  const g=a.data,d=r.data;
  return a.sessionId===r.sessionId&&g.sessionId===r.sessionId&&a.sourceRevision===r.sourceRevision&&
    a.datasetId===r.datasetId&&g.datasetId===r.datasetId&&a.geometryVersion===r.geometryVersion&&
    g.geometryVersion===r.geometryVersion&&g.parentGeometryVersion!==g.geometryVersion&&
    a.calibrationVersion===r.calibrationVersion&&g.calibrationVersion===r.calibrationVersion&&
    g.cloud.displayed===d.displayed&&g.sourceReferences[0]===d.source.sha256&&
    g.sourceReferences[1]===d.protocol&&g.sourceReferences[2]===d.scope&&g.supportPlane?.status==='UNAVAILABLE'&&
    g.cameras.length===d.poses.length+d.localized.length&&g.cameras.every(c=>
      c.cameraId===c.imageId.replace('img-','view-')&&c.intrinsicSource==='ESTIMATED_INTRINSICS'&&
      c.resolution[0]===768&&c.resolution[1]===432&&
      (c.evidenceStatus==='RESECTED_REVIEW_ONLY'?d.localized:d.poses).includes(c.imageId));
}
