// User-selected files stay in this tab. A content hash is an integrity check, never an approval.
import { z } from 'zod';
import { count, hash, n, xy } from './api.ts';
import { coherentGeometry, opticalData } from './opticalContract.ts';

const key=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
const frac=n.min(0).max(1);
const method=z.enum(['SIFT','ORB','AKAZE','AFFINE_ROOTSIFT','WALK_ROOTSIFT']);
const pair=z.object({a:key,b:key,matches:count,status:key,eInliers:count,hInliers:count,
  parallaxDeg:n.nonnegative().nullable(),hullFraction:frac,usable:count})
  .refine(p=>p.a!==p.b&&Math.max(p.eInliers,p.hInliers,p.usable)<=p.matches);
const photo=z.object({
  imageId:key,sourceChecksum:hash,rasterChecksum:hash,resolution:xy.refine(v=>v.every(x=>x>0&&x<=1280)),
  originalSize:xy.refine(v=>v.every(x=>Number.isInteger(x)&&x>=64)&&v[0]*v[1]<=32000000).optional(),
  orientation:count.min(1).max(8).optional(),
  duplicateOf:key.nullable(),flags:z.array(key).max(16),registered:z.boolean().optional(),
  intrinsics:z.enum(['ESTIMATED_INTRINSICS','SUPPLIED_INTRINSICS_UNVERIFIED']).optional(),
  maxFeatures:count.optional(),clippedDark:frac,clippedLight:frac,edgeFraction:frac,laplacianVariance:n.nonnegative(),
});
const trial=z.object({registeredImages:z.array(key).max(32),registeredCameras:count.max(32),
  localizedOnly:z.array(key).max(18).optional(),triangulatingCameras:count.max(20).optional(),
  bundleAdjustment:z.object({status:key,selectedFocalPx:n.positive().optional()}).optional(),
  pointCount:count.max(1500),multiViewLandmarks:count.optional(),usableEdges:count,
  reprojectionPx:z.object({p50:n.nullable(),p95:n.nullable()}),summedStageMs:n.nonnegative(),
  evidenceStatus:z.literal('MAP_ONLY'),physicalAccuracy:z.null(),scaleVerified:z.literal(false)});
const artifact=z.object({sha256:hash,bytes:count.positive()});
const status=z.enum(['NO_VALID_IMAGES','NO_VALID_BASELINE','SPARSE_CANDIDATE']);
export const capture=z.object({
  schemaVersion:z.literal('capture.quality.v1'),releaseState:z.literal('RESEARCH_ONLY'),sourceMode:z.enum(['real','synthetic']),
  cameraPosesVerified:z.literal(false),evidenceStatus:z.literal('LOCAL_REVIEW_ONLY'),status,
  submitted:count.positive().max(32),uniqueImages:count.max(32),duplicatesExcluded:count.max(32),
  registrationPerSubmitted:frac,solverImageIds:z.array(key).max(32),images:z.array(photo).max(32),
  intake:z.object({collectionId:key,authorizationStatus:z.literal('LOCAL_REVIEW_ONLY'),manifestChecksum:hash,
    example:z.enum(['R12_WALK','SITE03_FRAME_45','TOKYO_ENDCAP']).optional(),
    origin:z.object({datasetId:key,sourceChecksum:hash,revision:z.string().max(40),scope:hash,clip:z.literal('endcap'),
      author:z.string().max(80),license:z.string().regex(/^[A-Z0-9.-]{1,32}$/),protocol:hash,frames:z.array(count).length(20),
      checksumDomain:z.literal('IN_MEMORY_GRAYSCALE_PNG')}).optional(),
    loadMs:n.nonnegative(),failed:z.array(z.object({imageId:key,error:key})).max(32)}),
  artifacts:z.record(z.string().regex(/^[a-z0-9.-]+$/),artifact),
  selected:method.optional(),candidates:z.partialRecord(method,z.object({prefixes:z.array(trial).length(1)})).optional(),
  protocolWinner:method.optional(), walkProtocol:hash.optional(),
  focusProtocol:hash.optional(),lensAssumption:z.literal('SAME_CAMERA_NO_ZOOM').optional(),
  previewPolicy:z.enum(['PROTOCOL_WINNER','WALK_IF_EQUAL_REGISTRATION']).optional(),
  overlap:z.array(pair).max(496).default([]),graph:z.array(z.array(key).max(32)).max(32).default([]),
  coordinateFrame:z.string().regex(/^sfm:[a-f0-9]{64}$/).nullable().optional(),
  calibrationVersion:hash.nullable().optional(),geometryVersion:hash.optional(),
  scaleStatus:z.literal('RELATIVE_SCALE').optional(),scaleVerified:z.literal(false).optional(),
  runtime:z.object({wallSeconds:n.nonnegative()}),
}).refine(r=>{
  const ids=[...r.images,...r.intake.failed].map(v=>v.imageId);
  if((r.intake.example==='TOKYO_ENDCAP')!==!!r.intake.origin)return false;
  if(r.intake.origin&&(!r.walkProtocol||r.images.length!==20||ids.length!==20||
    r.images.some((v,i)=>v.imageId!=='img-'+r.intake.origin!.frames[i]||v.intrinsics!=='ESTIMATED_INTRINSICS')))return false;
  if(!!r.focusProtocol!==!!r.lensAssumption||r.focusProtocol&&(!r.walkProtocol||r.sourceMode!=='real'||
    r.images.some(v=>!v.duplicateOf&&(v.intrinsics!=='ESTIMATED_INTRINSICS'||
      v.resolution.some((x,j)=>x!==r.images[0].resolution[j])))))return false;
  if((r.sourceMode==='synthetic')!==(r.intake.example==='R12_WALK')||
    (r.sourceMode==='synthetic'&&(r.intake.collectionId!=='simulation-r12-walk'||ids.length!==20||
      !ids.every((k,i)=>k==='simulation-'+String(i).padStart(2,'0')))))return false;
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
  if(r.previewPolicy||r.protocolWinner){
    if(!r.protocolWinner||!r.previewPolicy||!choice)return false;
    const winner=r.candidates[r.protocolWinner]?.prefixes[0];
    if(!winner||choice.registeredCameras!==winner.registeredCameras)return false;
    if(r.previewPolicy==='WALK_IF_EQUAL_REGISTRATION'){
      if(!r.walkProtocol||!r.candidates.WALK_ROOTSIFT||keys.length>20)return false;
      const tied=r.candidates.WALK_ROOTSIFT.prefixes[0].registeredCameras===winner.registeredCameras;
      if(r.selected!==(tied?'WALK_ROOTSIFT':r.protocolWinner))return false;
    }else if(r.selected!==r.protocolWinner)return false;
  }
  const registered=r.images.filter(v=>v.registered).map(p=>p.imageId);
  const walk=r.candidates.WALK_ROOTSIFT?.prefixes[0];
  if(walk?.localizedOnly&&(!r.focusProtocol||!walk.triangulatingCameras||
    walk.triangulatingCameras+walk.localizedOnly.length!==walk.registeredCameras||
    new Set(walk.localizedOnly).size!==walk.localizedOnly.length||
    !walk.localizedOnly.every(k=>walk.registeredImages.includes(k))))return false;
  return !!choice&&choice.registeredCameras===registered.length&&sameKeys(registered,choice.registeredImages)&&
    r.registrationPerSubmitted===registered.length/r.submitted&&hasCloud===(choice.pointCount>0)&&
    hasCloud===(registered.length>=2)&&r.images.every(p=>p.duplicateOf!==null||
      p.intrinsics!==undefined&&p.maxFeatures!==undefined&&typeof p.registered==='boolean')&&
    Object.values(r.candidates).every(t=>t&&t.prefixes[0].registeredCameras===t.prefixes[0].registeredImages.length&&
      t.prefixes[0].registeredImages.every(k=>keys.includes(k)));
});
export type Capture=z.infer<typeof capture>;
const basePlane=z.object({
  sourceFrame:z.string().regex(/^sfm:[a-f0-9]{64}$/),sourceMode:z.literal('reconstructed'),
  assumption:z.literal('UPRIGHT_APPROXIMATELY_LEVEL_CAMERA'),scaleVerified:z.literal(false),
  evidenceStatus:z.literal('MAP_ONLY'),measurementUnit:z.literal('model_unit'),
  boundary:z.null(),walkableAreas:z.null(),supportCandidates:count.max(1500),
});
const row=z.tuple([n,n,n,n]);
export const plane=z.discriminatedUnion('status',[
  basePlane.extend({status:z.literal('UNAVAILABLE'),reason:key}),
  basePlane.extend({status:z.literal('SUPPORT_CANDIDATE'),reason:z.null(),
    sourceToSupport:z.tuple([row,row,row]),coordinateFrame:z.string().regex(/^support:[a-f0-9]{64}$/),
    supportIndices:z.array(count.max(1499)).min(18).max(1500),cameras:count.min(4).max(20),band:n.positive(),
    normal:z.tuple([n,n,n]),offset:n,warning:z.literal('MAY_BE_FURNITURE_OR_OTHER_SURFACE')}),
]);
export type Support=Extract<z.infer<typeof plane>,{status:'SUPPORT_CANDIDATE'}>;
export function planeMatches(p:Support,samples:number[][]){
  const [a,b,c]=p.sourceToSupport;
  const near=(x:number,y:number)=>Math.abs(x-y)<1e-6;
  const det=a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]);
  return near(det,1)&&p.sourceToSupport.every((r,i)=>p.sourceToSupport.every((s,j)=>
    near(r[0]*s[0]+r[1]*s[1]+r[2]*s[2],Number(i===j)))&&Math.abs(r[3])<1e5)&&
    c.every((x,i)=>near(x,i===3?p.offset:p.normal[i]))&&p.supportCandidates<=samples.length&&
    p.supportIndices.length<=p.supportCandidates&&new Set(p.supportIndices).size===p.supportIndices.length&&
    p.supportIndices.every(i=>i<samples.length&&Math.abs(c[0]*samples[i][0]+c[1]*samples[i][1]+c[2]*samples[i][2]+c[3])<=p.band+1e-8);
}
export const relativeOptical=opticalData.extend({
  scaleSource:z.literal('ESSENTIAL_BASELINE'),scaleStatus:z.literal('RELATIVE_SCALE'),
  coordinateFrame:z.string().regex(/^sfm:[a-f0-9]{64}$/),storeId:z.null(),
  supportPlane:plane.optional(),
  cameras:z.array(opticalData.shape.cameras.element.extend({evidenceStatus:z.enum(['ESTIMATED_RELATIVE_POSE','RESECTED_REVIEW_ONLY']),
    intrinsicSource:z.enum(['ESTIMATED_INTRINSICS','SUPPLIED_INTRINSICS_UNVERIFIED']),
    worldToCamera:z.array(z.tuple([n,n,n,n])).length(3)})).min(2).max(32),
}).refine(g=>coherentGeometry(g)&&(!g.supportPlane||g.supportPlane.sourceFrame===g.coordinateFrame&&
  (g.supportPlane.status==='UNAVAILABLE'||g.supportPlane.cameras<=g.cameras.length&&planeMatches(g.supportPlane,g.cloud.samples)))&&
  g.cameras.every(c=>c.worldToCamera.every((row,i)=>
  row.every((_,j)=>Math.abs(row.reduce((total,v,k)=>total+v*c.cameraToWorld[k][j],0)-Number(i===j))<1e-6))));
export const geometry=relativeOptical.safeExtend({datasetId:z.enum(['local-capture','r12-image-walk'])});
export type Geometry=z.infer<typeof geometry>;

export function fitsCapture(r:Capture,g:Geometry){
  const keys=r.images.filter(p=>p.registered).map(p=>p.imageId);
  const selected=r.selected?r.candidates?.[r.selected]?.prefixes[0]:undefined;
  const expected=[r.intake.manifestChecksum,...r.images.filter(v=>!v.duplicateOf).map(v=>v.sourceChecksum)];
  return r.selected&&g.sessionId===r.intake.collectionId&&r.coordinateFrame===g.coordinateFrame&&
    (r.sourceMode==='synthetic')===(g.datasetId==='r12-image-walk')&&(!g.supportPlane||r.selected==='WALK_ROOTSIFT')&&
    r.calibrationVersion===g.calibrationVersion&&r.geometryVersion===g.geometryVersion&&
    g.cloud.displayed===r.candidates?.[r.selected]?.prefixes[0].pointCount&&
    g.sourceReferences.length===expected.length&&expected.every((pin,i)=>pin===g.sourceReferences[i])&&
    g.cameras.length===keys.length&&g.cameras.every(c=>{
      const image=r.images.find(p=>p.imageId===c.cameraId);
      return c.cameraId===c.imageId&&image?.registered&&image.intrinsics===c.intrinsicSource&&
        (c.evidenceStatus==='RESECTED_REVIEW_ONLY')===!!selected?.localizedOnly?.includes(c.imageId)&&
        (selected?.bundleAdjustment?.selectedFocalPx===undefined||
          selected.bundleAdjustment.selectedFocalPx===c.intrinsicMatrix[0][0])&&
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
