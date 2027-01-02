import { z } from 'zod';
import { count, hash, header, id, n, xy, xyz } from './api.ts';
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
  registered:count.max(20).nullable(),adjustment:z.object({
    status:z.enum(['REFINED','RETAINED_ORIGINAL']),reason:id.nullable(),initialPx:n.positive(),focalPx:n.positive(),
  }).refine(v=>v.status==='REFINED'||v.reason!==null&&v.initialPx===v.focalPx).nullable()});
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
    d.refinements.every((s,i)=>s.method===modes[i]&&consistent(s,pool,18)&&!!s.adjustment===(solved&&i>0)&&
      (solved?s.status==='SPARSE_CANDIDATE'&&s.registered===(i===3?ids.length:d.poses.length):
        s.assessed===0&&s.status===(i?'NOT_RUN':'NO_VALID_BASELINE')&&s.registered===(i?null:0)))&&
    new Set(ids).size===ids.length&&ids.every(v=>d.frameIds.some(k=>'img-'+k===v))&&
    solved===!!r.calibrationVersion&&(solved?d.poses.length>=2&&d.landmarks!==null&&
      d.displayed===Math.min(384,d.landmarks):ids.length===0&&d.landmarks===null&&d.displayed===null);
});
export type Study=z.infer<typeof motion>;
const rail=z.tuple([xy,xy]);
const marks=z.object({frame:count,rails:z.array(rail).length(4)});
const trial=z.object({
  status:z.literal('SURFACE_CANDIDATE'),reason:z.null(),checksum:hash,method:z.enum(['FRONT','PLANE','GUIDED']),
  vertices:z.array(xyz.refine(p=>p.every(x=>Math.abs(x)<1e5))).length(4),metric:z.enum(['POINT_EUCLIDEAN_PX','LINE_NORMAL_PX']),
  evidence:z.object({support:count,candidates:count,hullFraction:fractions}),
  sensitivity:z.object({refits:count.max(4),attempted:z.literal(4),maxCornerShift:n.nonnegative().nullable()}),
  predictions:z.array(xy.nullable()).length(8),errors:z.array(n.nonnegative().nullable()).length(8),
  stats:z.object({attempted:z.literal(8),within3px:count,valid:count,p50:n.nullable(),p95:n.nullable()}),
});
export const panels=meta.extend({geometryVersion:hash,calibrationVersion:hash,data:z.object({
  scope:z.object({sessionId:clip,datasetId:id,coordinateFrame:id,calibrationVersion:hash,geometryVersion:hash}),
  annotation:z.literal('USER_ANNOTATED_GEOMETRY'),annotationOrigin:z.literal('IMPLEMENTING_AGENT'),
  pin:hash,protocol:hash,parent:hash,kind:z.enum(['POINTS','LINES']),
  roi:z.array(xy).length(4),anchor:marks,guide:marks,check:marks,limitPx:z.literal(3),
  cases:z.array(trial).length(3),negativePoints:count,availability:z.literal('UNKNOWN'),
  bindingStatus:z.literal('UNBOUND'),shelfOnHand:z.null(),productId:z.null(),
})}).refine(a=>{
  const d=a.data,s=d.scope;
  return a.geometryVersion===s.geometryVersion&&a.calibrationVersion===s.calibrationVersion&&
    s.datasetId===a.datasetId&&s.sessionId===a.sessionId&&
    d.cases.every((m,i)=>m.method===['FRONT','PLANE','GUIDED'][i]&&
      m.evidence.support<=m.evidence.candidates&&m.evidence.candidates<=384&&
      (d.kind==='LINES')===(m.metric==='LINE_NORMAL_PX')&&
      m.stats.within3px===m.errors.filter(x=>x!==null&&x<=d.limitPx).length&&
      m.stats.valid===m.errors.filter(x=>x!==null).length&&
      m.predictions.every((p,j)=>p!==null||m.errors[j]===null));
});
export type Panels=z.infer<typeof panels>;
export function matchesPanel(r:Study,p:Panels){
  const d=p.data;
  const ids=[d.anchor,d.guide,d.check].map(v=>'img-'+v.frame);
  return p.sessionId===r.sessionId&&p.datasetId===r.datasetId&&p.sourceRevision===r.sourceRevision&&
    p.geometryVersion===r.geometryVersion&&p.calibrationVersion===r.calibrationVersion&&
    d.parent===r.data.reviewPin&&new Set(ids).size===3&&ids.every(k=>r.data.poses.includes(k));
}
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
      c.intrinsicMatrix[0][0]===d.refinements[3].adjustment?.focalPx&&
      c.resolution[0]===768&&c.resolution[1]===432&&
      (c.evidenceStatus==='RESECTED_REVIEW_ONLY'?d.localized:d.poses).includes(c.imageId));
}
