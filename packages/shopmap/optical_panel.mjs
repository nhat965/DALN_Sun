// Offline or browser-local postprocessing of a sparse optical review.
// Never treats a point projected inside a photo as an observed, unoccluded feature.
import { area, check, dot, inverse3, multiply, vector } from './geometry.mjs';
import { apply, convex, estimate, guards, inside } from './panel_fit.mjs';
export { pixelHull } from './panel_fit.mjs';

export const panelVersion='shopmap.optical.panel.1';
const matrix=(m,h,w)=>Array.isArray(m)&&m.length===h&&m.every(r=>vector(r,w)&&r.every(x=>Math.abs(x)<1e5));
const pin=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const unique=values=>new Set(values).size===values.length;
const scopeKeys=['datasetId','sessionId','coordinateFrame','geometryVersion','calibrationVersion'];
const inRaster=(camera,p)=>vector(p,2)&&p.every((v,i)=>v>=0&&v<camera.resolution[i]);
const close=(a,b)=>Math.abs(a-b)<1e-6;
const bounded=p=>vector(p,3)&&p.every(v=>Math.abs(v)<1e5);

export function panelScope(g){
  check(g?.schemaVersion==='spatial.review.v1'&&g.sourceMode==='reconstructed'&&
    g.evidenceStatus==='MAP_ONLY'&&g.bindingStatus==='UNBOUND'&&g.storeId===null&&
    g.authorizationStatus==='REVIEW_ONLY'&&g.releaseState==='RESEARCH_ONLY'&&
    g.scaleVerified===false&&g.scaleStatus==='RELATIVE_SCALE'&&g.measurementUnit==='model_unit'&&
    scopeKeys.every(k=>typeof g[k]==='string'&&g[k].length>0&&g[k].length<=160)&&
    pin(g.geometryVersion)&&pin(g.calibrationVersion)&&/^sfm:[a-f0-9]{64}$/.test(g.coordinateFrame)&&
    Array.isArray(g.sourceReferences)&&g.sourceReferences.length<=48&&g.sourceReferences.length>0&&
    g.sourceReferences.every(pin)&&Array.isArray(g.cameras)&&g.cameras.length>=2&&g.cameras.length<=32&&
    unique(g.cameras.map(c=>c.cameraId))&&Array.isArray(g.cloud?.samples)&&g.cloud.samples.length>0&&
    g.cloud.samples.length===g.cloud.displayed&&g.cloud.displayed<=1500&&g.cloud.samples.every(bounded),
  'OPTICAL_SCENE');
  return Object.fromEntries(scopeKeys.map(k=>[k,g[k]]));
}
function camera(g,id){
  const c=g.cameras.find(v=>v.cameraId===id);
  check(c&&c.coordinateFrame===g.coordinateFrame&&c.calibrationVersion===g.calibrationVersion&&
    ['ESTIMATED_RELATIVE_POSE','RESECTED_REVIEW_ONLY'].includes(c.evidenceStatus)&&
    c.convention==='world_to_optical_X_right_Y_down_Z_forward'&&
    vector(c.resolution,2)&&c.resolution.every(v=>Number.isInteger(v)&&v>=1&&v<=32768)&&
    matrix(c.intrinsicMatrix,3,3)&&matrix(c.worldToCamera,3,4)&&matrix(c.cameraToWorld,4,4),
  'OPTICAL_CAMERA');
  const [a,b,d,last]=c.cameraToWorld;
  const K=c.intrinsicMatrix;
  const det=a[0]*(b[1]*d[2]-b[2]*d[1])-a[1]*(b[0]*d[2]-b[2]*d[0])+a[2]*(b[0]*d[1]-b[1]*d[0]);
  check(close(det,1)&&last.every((v,j)=>v===Number(j===3))&&K[0][0]>=1&&K[1][1]>=1&&K[1][0]===0&&
    K[2].every((x,j)=>x===Number(j===2))&&c.worldToCamera.every((r,i)=>r.slice(0,3).every((x,j)=>
      close(x,c.cameraToWorld[j][i])))&&multiply(c.worldToCamera,c.cameraToWorld)
      .every((r,i)=>r.every((v,j)=>close(v,Number(i===j)))),'OPTICAL_TRANSFORM');
  return c;
}
// Browser-boundary validation uses the same transform guards as projection.
export function canProjectPanels(g){
  try{
    panelScope(g);
    for(const c of g.cameras)camera(g,c.cameraId);
    return true;
  }catch{return false;}
}
function project(c,p){
  const optical=apply(c.worldToCamera,[...p,1]);
  if(optical[2]<=1e-8)return null;
  const pixel=apply(c.intrinsicMatrix,optical).slice(0,2).map(v=>v/optical[2]);
  return inRaster(c,pixel)?{optical,pixel}:null;
}
export function projectPanelPoints(g,id){
  panelScope(g);
  const c=camera(g,id);
  return g.cloud.samples.flatMap((p,index)=>{
    const hit=project(c,p);
    return hit?[{index,...hit}]:[];
  });
}
function lift(anchor,roi,pixels,q){
  const inv=inverse3(anchor.intrinsicMatrix);
  return pixels.map(p=>{
    const ray=apply(inv,[...p,1]),denom=dot(ray,q);
    if(denom<=1e-8||!inside(roi,p))return null;
    const world=apply(anchor.cameraToWorld,[...ray.map(x=>x/denom),1]).slice(0,3);
    return bounded(world)?world:null;
  });
}
export function transferPanel(g,panel,targetId,pixels){
  const scope=panelScope(g);
  check(scopeKeys.every(k=>panel.scope?.[k]===scope[k])&&panel.schemaVersion===panelVersion&&
    panel.status==='SURFACE_CANDIDATE'&&bounded(panel.plane)&&Array.isArray(pixels)&&pixels.length<=64,
  'PANEL_SCOPE');
  const a=camera(g,panel.anchorId),b=camera(g,targetId);
  check(pixels.every(p=>inRaster(a,p)),'PANEL_RASTER');
  return lift(a,panel.roi,pixels,panel.plane).map(p=>p?project(b,p)?.pixel??null:null);
}
function checkMarks(rows,c,single){
  return Array.isArray(rows)&&rows.length>=3&&rows.length<=12&&rows.every(row=>Array.isArray(row)&&
    row.length===(single?1:2)&&row.every(p=>inRaster(c,p))&&(single||
      Math.hypot(row[0][0]-row[1][0],row[0][1]-row[1][1])>=2))&&
    (!single||rows.length===4&&convex(rows.flat()));
}
export function fitPanel(g,request){
  const scope=panelScope(g);
  const {method,anchorId,roi,marks}=request;
  check(scopeKeys.every(k=>request.scope?.[k]===scope[k])&&['FRONT','PLANE','GUIDED'].includes(method),
    'PANEL_SCOPE');
  const anchor=camera(g,anchorId);
  check(Array.isArray(roi)&&roi.length===4&&roi.every(p=>inRaster(anchor,p))&&convex(roi)&&
    area(roi)>=guards.minimumProjectedAreaFraction*anchor.resolution[0]*anchor.resolution[1],
  'PANEL_ROI');
  let guide;
  if(method==='GUIDED'){
    check(marks&&marks.guideId!==anchorId&&['POINTS','LINES'].includes(marks.kind),'PANEL_GUIDE');
    guide=camera(g,marks.guideId);
    const single=marks.kind==='POINTS'&&marks.anchor?.[0]?.length===1;
    check(checkMarks(marks.anchor,anchor,single)&&checkMarks(marks.guide,guide,single)&&
      marks.anchor.length===marks.guide.length&&marks.anchor.flat().every(p=>inside(roi,p)),'PANEL_MARKS');
  }else check(marks===undefined,'PANEL_UNEXPECTED_GUIDE');
  const points=projectPanelPoints(g,anchorId).filter(v=>inside(roi,v.pixel));
  const {q,indices,reason,...evidence}=estimate(points,roi,anchor,guide,marks,method);
  const common={schemaVersion:panelVersion,releaseState:'RESEARCH_ONLY',scope,anchorId,method,
    sourceReferences:[...g.sourceReferences],roi:structuredClone(roi),annotation:'USER_ANNOTATED_GEOMETRY',
    sourceMode:'reconstructed',bindingStatus:'UNBOUND',authorizationStatus:'REVIEW_ONLY',
    measurementUnit:'model_unit',scaleVerified:false,evidenceStatus:'MAP_ONLY',physicalAccuracy:null,
    productId:null,shelfId:null,availability:'UNKNOWN',shelfOnHand:null,evidence,
    guide:marks?structuredClone(marks):null};
  const missing=reason=>({...common,status:'UNAVAILABLE',reason,plane:null,vertices:null});
  if(reason)return missing(reason);
  if(!bounded(q))return missing('UNBOUNDED_PLANE');
  // Homogeneous image equations alone cannot distinguish a positive depth
  // from its reflection behind the guide. Check each mark used in that fit.
  const facesGuide=(solution,omit=-1)=>!guide||lift(anchor,roi,
    marks.anchor.filter((_,i)=>i%4!==omit).flat(),solution)
    .every(p=>p&&dot(guide.worldToCamera[2],[...p,1])>1e-8);
  if(!facesGuide(q))return missing('BEHIND_GUIDE_CAMERA');
  const vertices=lift(anchor,roi,roi,q);
  if(vertices.includes(null))return missing('UNBOUNDED_PROJECTION');
  const sensitivity=[];
  for(let i=0;i<4;i++){
    const fit=estimate(points,roi,anchor,guide,marks,method,i);
    if(fit.reason||!bounded(fit.q)||!facesGuide(fit.q,i))continue;
    const corners=lift(anchor,roi,roi,fit.q);
    if(corners.includes(null))continue;
    sensitivity.push(Math.max(...corners.map((p,j)=>Math.hypot(...p.map((x,k)=>x-vertices[j][k])))));
  }
  return {...common,status:'SURFACE_CANDIDATE',reason:null,
    plane:q,vertices,supportIndices:indices,model:'q dot anchor_optical_X = 1',
    sensitivity:{refits:sensitivity.length,attempted:4,maxCornerShift:sensitivity.length?Math.max(...sensitivity):null}};
}
