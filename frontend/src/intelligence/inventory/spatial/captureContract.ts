// User-selected files stay in this tab. A content hash is an integrity check, never an approval.
import { z } from 'zod';
import { count, hash, n, xy } from './api.ts';
import { coherentGeometry, opticalData } from './opticalContract.ts';

const key=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
const frac=n.min(0).max(1);
const method=z.enum(['SIFT','ORB','AKAZE','AFFINE_ROOTSIFT']);
const pair=z.object({a:key,b:key,matches:count,status:key,eInliers:count,hInliers:count,
  parallaxDeg:n.nonnegative().nullable(),hullFraction:frac,usable:count})
  .refine(p=>p.a!==p.b&&Math.max(p.eInliers,p.hInliers,p.usable)<=p.matches);
const photo=z.object({
  imageId:key,sourceChecksum:hash,rasterChecksum:hash,resolution:xy.refine(v=>v.every(x=>x>0&&x<=1280)),
  duplicateOf:key.nullable(),flags:z.array(key).max(16),registered:z.boolean().optional(),
  intrinsics:z.enum(['ESTIMATED_INTRINSICS','SUPPLIED_INTRINSICS_UNVERIFIED']).optional(),
  maxFeatures:count.optional(),clippedDark:frac,clippedLight:frac,edgeFraction:frac,laplacianVariance:n.nonnegative(),
});
const trial=z.object({registeredImages:z.array(key).max(32),registeredCameras:count.max(32),
  pointCount:count.max(1500),multiViewLandmarks:count.optional(),usableEdges:count,
  reprojectionPx:z.object({p50:n.nullable(),p95:n.nullable()}),summedStageMs:n.nonnegative(),
  evidenceStatus:z.literal('MAP_ONLY'),physicalAccuracy:z.null(),scaleVerified:z.literal(false)});
const artifact=z.object({sha256:hash,bytes:count.positive()});
const status=z.enum(['NO_VALID_IMAGES','NO_VALID_BASELINE','SPARSE_CANDIDATE']);
export const capture=z.object({
  schemaVersion:z.literal('capture.quality.v1'),releaseState:z.literal('RESEARCH_ONLY'),sourceMode:z.literal('real'),
  cameraPosesVerified:z.literal(false),evidenceStatus:z.literal('LOCAL_REVIEW_ONLY'),status,
  submitted:count.positive().max(32),uniqueImages:count.max(32),duplicatesExcluded:count.max(32),
  registrationPerSubmitted:frac,solverImageIds:z.array(key).max(32),images:z.array(photo).max(32),
  intake:z.object({collectionId:key,authorizationStatus:z.literal('LOCAL_REVIEW_ONLY'),manifestChecksum:hash,
    loadMs:n.nonnegative(),failed:z.array(z.object({imageId:key,error:key})).max(32)}),
  artifacts:z.record(z.string().regex(/^[a-z0-9.-]+$/),artifact),
  selected:method.optional(),candidates:z.partialRecord(method,z.object({prefixes:z.array(trial).length(1)})).optional(),
  overlap:z.array(pair).max(496).default([]),graph:z.array(z.array(key).max(32)).max(32).default([]),
  coordinateFrame:z.string().regex(/^sfm:[a-f0-9]{64}$/).nullable().optional(),
  calibrationVersion:hash.nullable().optional(),geometryVersion:hash.optional(),
  scaleStatus:z.literal('RELATIVE_SCALE').optional(),scaleVerified:z.literal(false).optional(),
  runtime:z.object({wallSeconds:n.nonnegative()}),
}).refine(r=>{
  const ids=[...r.images,...r.intake.failed].map(v=>v.imageId);
  const keys=r.images.filter(p=>p.duplicateOf===null).map(p=>p.imageId);
  const sameKeys=(a:string[],b:string[])=>b.length===a.length&&new Set(b).size===b.length&&b.every(k=>a.includes(k));
  if(ids.length!==r.submitted||new Set(ids).size!==ids.length||keys.length!==r.uniqueImages||
    r.images.length!==keys.length+r.duplicatesExcluded||!sameKeys(keys,r.solverImageIds)||
    !sameKeys(keys,r.graph.flat())||r.overlap.length!==keys.length*(keys.length-1)/2||
    new Set(r.overlap.map(p=>[p.a,p.b].sort().join('/'))).size!==r.overlap.length||
    !r.overlap.every(p=>keys.includes(p.a)&&keys.includes(p.b)))return false;
  for(const [i,p] of r.images.entries()){
    if(p.duplicateOf!==null&&!r.images.slice(0,i).some(v=>v.imageId===p.duplicateOf&&v.duplicateOf===null&&
      v.rasterChecksum===p.rasterChecksum&&v.resolution.every((n,j)=>p.resolution[j]===n)))return false;
  }
  const hasCloud=r.status==='SPARSE_CANDIDATE';
  if(hasCloud!==!!r.artifacts['capture-review.json']||hasCloud!==!!r.geometryVersion||
    hasCloud!==!!r.calibrationVersion||hasCloud!==!!r.coordinateFrame)return false;
  if(!keys.length)return r.status==='NO_VALID_IMAGES'&&!r.selected&&!r.candidates&&r.registrationPerSubmitted===0;
  if(!r.selected||!r.candidates||r.scaleVerified!==false||r.scaleStatus!=='RELATIVE_SCALE'||
    r.status==='NO_VALID_IMAGES'||r.graph.some(g=>!g.length))return false;
  const choice=r.candidates[r.selected]?.prefixes[0];
  const registered=r.images.filter(v=>v.registered).map(p=>p.imageId);
  return !!choice&&choice.registeredCameras===registered.length&&sameKeys(registered,choice.registeredImages)&&
    r.registrationPerSubmitted===registered.length/r.submitted&&hasCloud===(choice.pointCount>0)&&
    hasCloud===(registered.length>=2)&&r.images.every(p=>p.duplicateOf!==null||
      p.intrinsics!==undefined&&p.maxFeatures!==undefined&&typeof p.registered==='boolean')&&
    Object.values(r.candidates).every(t=>t&&t.prefixes[0].registeredCameras===t.prefixes[0].registeredImages.length&&
      t.prefixes[0].registeredImages.every(k=>keys.includes(k)));
});
export type Capture=z.infer<typeof capture>;
export const geometry=opticalData.extend({
  scaleSource:z.literal('ESSENTIAL_BASELINE'),scaleStatus:z.literal('RELATIVE_SCALE'),
  coordinateFrame:z.string().regex(/^sfm:[a-f0-9]{64}$/),datasetId:z.literal('local-capture'),storeId:z.null(),
  cameras:z.array(opticalData.shape.cameras.element.extend({evidenceStatus:z.literal('ESTIMATED_RELATIVE_POSE'),
    intrinsicSource:z.enum(['ESTIMATED_INTRINSICS','SUPPLIED_INTRINSICS_UNVERIFIED']),
    worldToCamera:z.array(z.tuple([n,n,n,n])).length(3)})).min(2).max(32),
}).refine(g=>coherentGeometry(g)&&g.cameras.every(c=>c.worldToCamera.every((row,i)=>
  row.every((_,j)=>Math.abs(row.reduce((total,v,k)=>total+v*c.cameraToWorld[k][j],0)-Number(i===j))<1e-6))));
type Geometry=z.infer<typeof geometry>;

export function fitsCapture(r:Capture,g:Geometry){
  const keys=r.images.filter(p=>p.registered).map(p=>p.imageId);
  const expected=[r.intake.manifestChecksum,...r.images.filter(v=>!v.duplicateOf).map(v=>v.sourceChecksum)];
  return r.selected&&g.sessionId===r.intake.collectionId&&r.coordinateFrame===g.coordinateFrame&&
    r.calibrationVersion===g.calibrationVersion&&r.geometryVersion===g.geometryVersion&&
    g.cloud.displayed===r.candidates?.[r.selected]?.prefixes[0].pointCount&&
    g.sourceReferences.length===expected.length&&expected.every((pin,i)=>pin===g.sourceReferences[i])&&
    g.cameras.length===keys.length&&g.cameras.every(c=>{
      const image=r.images.find(p=>p.imageId===c.cameraId);
      return c.cameraId===c.imageId&&image?.registered&&image.intrinsics===c.intrinsicSource&&
        image.resolution.every((n,i)=>c.resolution[i]===n);
    });
}
export type LocalResult={report:Capture;review?:Geometry;digest:string};
const bad=()=>{throw Error('Chọn đúng tệp JSON do ShopMap xuất. Giữ nguyên tên chứa mã SHA-256 và dùng cùng một lần dựng.');};
async function readFile(file:File,role:string){
  if(!file.size||file.size>1048576||!file.name.endsWith('-capture-'+role+'.json'))return bad();
  const bytes=await file.arrayBuffer();
  const pin=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
  if(file.name!==pin+'-capture-'+role+'.json')return bad();
  const json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  return {pin,json};
}
export async function openCapture(files:File[]):Promise<LocalResult>{
  if(files.length<1||files.length>2)return bad();
  const main=files.find(f=>f.name.endsWith('-capture-results.json'));
  if(!main)return bad();
  const {pin,json}=await readFile(main,'results');
  const report=capture.parse(json);
  if(files.length===1)return {report,digest:pin};
  const other=files.find(f=>f!==main);
  if(!other)return bad();
  const asset=await readFile(other,'review');
  const expected=report.artifacts['capture-review.json'];
  if(!expected||expected.sha256!==asset.pin||expected.bytes!==other.size)return bad();
  const review=geometry.parse(asset.json);
  if(!fitsCapture(report,review))return bad();
  return {report,digest:pin,review};
}
