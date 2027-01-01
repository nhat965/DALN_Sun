// A fit is a plane-specific diagnostic. Physical approval is intentionally outside this module.
import { check, dot, finite, inverse3, multiply, vector } from './geometry.mjs';
import { isId } from './index.mjs';

function normalize(pts) {
  const center = [0,1].map(i => pts.reduce((s,p) => s+p[i]/pts.length,0));
  const rms = Math.sqrt(pts.reduce((s,[x,y]) => s+((x-center[0])**2+(y-center[1])**2)/pts.length,0));
  if (!(rms > 1e-7)) return null;
  const k = Math.SQRT2/rms;
  return [[k,0,-k*center[0]],[0,k,-k*center[1]],[0,0,1]];
}
function mapPoint(h, p) {
  const [x,y,w] = h.map(r => dot(r,[...p,1]));
  return Math.abs(w)>1e-10 && finite(x/w) && finite(y/w) ? [x/w,y/w] : null;
}
function fit(rows) {
  const a = normalize(rows.map(r => r.planeXY)), b = normalize(rows.map(r => r.pixel));
  if (!a || !b) return null;
  const input = [];
  for (const {planeXY,pixel} of rows) {
    const [x,y] = mapPoint(a,planeXY), [u,v] = mapPoint(b,pixel);
    input.push([x,y,1,0,0,0,-u*x,-u*y,u],[0,0,0,x,y,1,-v*x,-v*y,v]);
  }
  const normal = multiply(input[0].slice(0,8).map((_,i) => input.map(r => r[i])),input);
  for(let j=0;j<8;j++){
    let pivot = j;
    for(let i=j+1;i<8;i++) if(Math.abs(normal[i][j])>Math.abs(normal[pivot][j])) pivot=i;
    if(Math.abs(normal[pivot][j])<1e-9) return null;
    [normal[j],normal[pivot]]=[normal[pivot],normal[j]];
    const d = normal[j][j];
    normal[j] = normal[j].map(v=>v/d);
    for(let i=0;i<8;i++) if(i!==j){
      const w = normal[i][j];
      normal[i] = normal[i].map((v,k)=>v-w*normal[j][k]);
    }
  }
  const h = normal.map(r=>r[8]);
  const planeToPixel = multiply(inverse3(b),multiply([h.slice(0,3),h.slice(3,6),[...h.slice(6),1]],a));
  try {
    return {planeToPixel,pixelToPlane:inverse3(planeToPixel)};
  } catch { return null; }
}
function residual(model,row) {
  const p = mapPoint(model.planeToPixel,row.planeXY);
  return p ? Math.hypot(p[0]-row.pixel[0],p[1]-row.pixel[1]) : Infinity;
}
function distribution(values) {
  const a = values.filter(finite).sort((a,b)=>a-b);
  const q = p => {
    if(!a.length) return null;
    const i=(a.length-1)*p, j=Math.floor(i);
    return a[j]+(i-j)*(a[Math.ceil(i)]-a[j]);
  };
  return {valid:a.length, invalid:values.length-a.length, median:q(.5),p90:q(.9),p95:q(.95)};
}
const matches = (scope,row) => ['cameraId','geometryVersion','calibrationVersion','coordinateFrame','planeId','storeId',
  'datasetId','sessionId'].every(k=>typeof scope?.[k]==='string' && scope[k].length>0 && scope[k].length<=128 &&
    scope[k]===row?.scope?.[k]);

export function estimatePlaneRegistration(scope, rows) {
  check(Array.isArray(rows) && rows.length<=16 && vector(scope?.resolution,2) &&
    scope.resolution.every(n=>Number.isInteger(n) && n>0 && n<=32768) &&
    ['FLOOR','SHELF'].includes(scope.planeKind), 'REGISTRATION_INPUT');
  const unique = new Set(), xy = new Set(), uv = new Set();
  for (const row of rows) {
    check(matches(scope,row) && row.scope.planeKind === scope.planeKind && isId(row.id) &&
      !unique.has(row.id) && ['FIT','CHECK'].includes(row.role) && vector(row.planeXY,2) &&
      row.planeXY.every(v=>Math.abs(v)<=10000) && vector(row.pixel,2) &&
      row.pixel.every((v,i)=>v>=0 && v<scope.resolution[i]) && vector(row.scope.resolution,2) &&
      row.scope.resolution.every((v,i)=>v===scope.resolution[i]), 'CONTROL_SCOPE');
    const location=row.planeXY.join(','), image=row.pixel.join(',');
    check(!xy.has(location) && !uv.has(image),'DUPLICATE_CONTROL');
    unique.add(row.id); xy.add(location); uv.add(image);
  }
  const train=rows.filter(r=>r.role==='FIT'), test=rows.filter(r=>r.role==='CHECK');
  const n=train.length;
  check(n>=4 && n<=12,'CONTROL_COUNT');
  // All four-point hypotheses, bounded by 495. Selection never sees held-out controls.
  let best=null;
  for(let i=0;i<n-3;i++) for(let j=i+1;j<n-2;j++) for(let k=j+1;k<n-1;k++) for(let l=k+1;l<n;l++){
    const h=fit([train[i],train[j],train[k],train[l]]);
    if(!h) continue;
    const support=train.filter(r=>residual(h,r)<=2);
    const error=support.reduce((s,r)=>s+residual(h,r)**2,0);
    if(support.length>=4 && (!best || support.length>best.support.length ||
        support.length===best.support.length && error<best.error)) best={support,error};
  }
  const model=best && fit(best.support);
  check(model,'DEGENERATE_CONTROLS');
  const support=train.filter(r=>residual(model,r)<=2);
  check(support.length>=4,'UNSTABLE_FIT');
  return {schemaVersion:'registration.plane.v1',scope:structuredClone(scope),status:'CANDIDATE_ONLY',
    scaleVerified:false,physicalAccuracy:null,...model,thresholdPx:2,inlierRatio:support.length/n,
    inlierIds:support.map(r=>r.id),fitResidualPx:distribution(train.map(r=>residual(model,r))),
    checkResidualPx:distribution(test.map(r=>residual(model,r))),checkCount:test.length};
}

// A finite rectangle in 3D is authoritative for the intersection. Reject rays behind the camera,
// parallel to the plane or outside the observed compartment. Never fall back to a footpoint.
export function intersectShelf(camera,pixel,{origin,along,up,width,height}){
  const {K,E,center,resolution,image_space}=camera.camera_parameters;
  check(image_space==='shopmap_input' && vector(pixel,2) && pixel.every((v,i)=>v>=0 && v<resolution[i]) &&
    [origin,along,up].every(v=>vector(v,3)) && [width,height].every(n=>finite(n)&&n>0) &&
    Math.abs(dot(along,up))<1e-8 && Math.abs(dot(along,along)-1)<1e-8 &&
    Math.abs(dot(up,up)-1)<1e-8,'SHELF_PLANE');
  const normal=[0,1,2].map(i=>along[(i+1)%3]*up[(i+2)%3]-along[(i+2)%3]*up[(i+1)%3]);
  const ray=inverse3(K).map(row=>dot(row,[...pixel,1]));
  const direction=[0,1,2].map(i=>dot(E.map(r=>r[i]),ray));
  const denom=dot(direction,normal);
  if(Math.abs(denom)<1e-10) return null;
  const t=dot(origin.map((v,i)=>v-center[i]),normal)/denom;
  if(t<=0) return null;
  const xyz=center.map((v,i)=>v+t*direction[i]);
  const offset=xyz.map((v,i)=>v-origin[i]);
  const local=[dot(offset,along),dot(offset,up)];
  if(local.some((v,i)=>v<0 || v>[width,height][i])) return null;
  return {xyz,local};
}
