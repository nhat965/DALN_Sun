// Estimate q.X=1 in the anchor's optical frame. Units follow the relative baseline.
// Keep all thresholds versioned so UI imports and the offline measurement use the same rule.
import { area, check, dot, inverse3, multiply } from './geometry.mjs';

export const guards=Object.freeze({minCandidates:12,minSupport:12,minHullFractionOfRoi:.15,
  minSupportFraction:.35,depthBand:.01,minimumProjectedAreaFraction:.005,seed:20270102,
  iterations:800,limitPx:3});
export const apply=(matrix,x)=>matrix.map(row=>dot(row,x));
export const turn=([x,y],[u,v],[a,b])=>(u-x)*(b-y)-(v-y)*(a-x);
export function convex(polygon){
  const signs=polygon.map((a,i)=>Math.sign(turn(a,polygon[(i+1)%4],polygon[(i+2)%4])));
  return !!signs[0] && signs.every(s=>s===signs[0]);
}
export function inside(polygon,pixel){
  const sign=Math.sign(turn(...polygon.slice(0,3)));
  return polygon.every((p,i)=>sign*turn(p,polygon[(i+1)%4],pixel)>=-1e-8);
}
export function pixelHull(points){
  const ordered=[...points].sort(([x,y],[u,v])=>x-u||y-v);
  function chain(seq){
    const result=[];
    for(const p of seq){
      while(result.length>1 && turn(result.at(-2),result.at(-1),p)<=0)result.pop();
      result.push(p);
    }
    return result.slice(0,-1);
  }
  return [...chain(ordered),...chain(ordered.reverse())];
}
function leastSquares(rows,rhs){
  // 3x3 normal equations with column scaling. Do not accept a near-singular ray system.
  const scale=[0,1,2].map(i=>Math.hypot(...rows.map(r=>r[i])));
  if(scale.some(v=>v<1e-10))return null;
  const cols=scale.map((v,i)=>rows.map(r=>r[i]/v));
  const gram=cols.map(v=>cols.map(w=>dot(v,w)));
  let inv;
  try{inv=inverse3(gram);}catch{return null;}
  if(inv.flat().some(x=>Math.abs(x)>1e7))return null;
  return apply(inv,apply(cols,rhs)).map((n,i)=>n/scale[i]);
}
function support(points,q,band){
  if(!q)return null;
  const length=Math.hypot(...q);
  if(length<1e-9||!Number.isFinite(length))return null;
  const kept=[];
  let cost=0;
  for(const p of points){
    const [x,y,z]=p.optical;
    const distance=(x*q[0]+y*q[1]+z*q[2]-1)/length;
    if(Math.abs(distance)<=band){
      cost+=distance*distance;
      kept.push(p);
    }
  }
  return {q,cost,kept};
}
function ransac(points,band){
  let state=guards.seed;
  const draw=()=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return points[Math.floor(points.length*state/4294967296)].optical;
  };
  let best;
  for(let i=0;i<guards.iterations;i++){
    const rows=[draw(),draw(),draw()];
    if(new Set(rows).size!==3)continue;
    let q;
    try{q=apply(inverse3(rows),[1,1,1]);}catch{continue;}
    const fit=support(points,q,band);
    if(fit&&(!best||fit.kept.length>best.kept.length||
      fit.kept.length===best.kept.length&&fit.cost<best.cost))best=fit;
  }
  if(!best||best.kept.length<guards.minSupport)return null;
  return leastSquares(best.kept.map(p=>p.optical),best.kept.map(()=>1));
}

export function line([a,b]){
  const x=a[1]-b[1],y=b[0]-a[0],length=Math.hypot(x,y);
  check(length>=2,'SHORT_RAIL');
  return [x/length,y/length,(-a[0]*x-a[1]*y)/length];
}

function guided(anchor,guide,marks,omit){
  // Let l be a line through the guide mark. l.K2 (R + t q^T) K1^-1 u = 0
  // is linear in q. A point provides two independent lines; a rail provides one per endpoint.
  const T=multiply(guide.worldToCamera,anchor.cameraToWorld);
  const projection=multiply(guide.intrinsicMatrix,T);
  const t=projection.map(row=>row[3]);
  if(Math.hypot(...T.map(row=>row[3]))<1e-6)return null;
  const back=inverse3(anchor.intrinsicMatrix);
  const rows=[],rhs=[];
  for(const [i,rail] of marks.anchor.entries()){
    if(i%4===omit)continue;
    for(const [j,p] of rail.entries()){
      const [u,v]=marks.guide[i][j];
      const lines=marks.kind==='POINTS'?[[1,0,-u],[0,1,-v]]:[line(marks.guide[i])];
      const ray=apply(back,[...p,1]);
      for(const l of lines){
        const factor=dot(l,t);
        rows.push(ray.map(x=>factor*x));
        rhs.push(-dot(l,apply(projection,[...ray,0])));
      }
    }
  }
  return leastSquares(rows,rhs);
}

export function estimate(points,roi,anchor,guide,marks,method,omit=-1){
  const rows=method==='GUIDED'?points:points.filter(p=>p.index%4!==omit);
  const evidence={candidates:rows.length,support:0,hullFraction:0};
  if(rows.length<guards.minCandidates)return {...evidence,reason:'INSUFFICIENT_POINTS'};
  const z=rows.map(p=>p.optical[2]).sort((a,b)=>a-b);
  const median=(z[Math.floor(z.length/2)]+z[Math.floor((z.length-1)/2)])/2;
  const band=guards.depthBand*median;
  const q=method==='PLANE'?ransac(rows,band):method==='FRONT'?[0,0,1/median]:guided(anchor,guide,marks,omit);
  const fit=support(rows,q,band);
  if(!fit)return {...evidence,reason:'NO_STABLE_SOLUTION'};
  const hullFraction=area(pixelHull(fit.kept.map(p=>p.pixel)))/area(roi);
  const enough=fit.kept.length>=guards.minSupport && fit.kept.length>=guards.minSupportFraction*rows.length &&
    hullFraction>=guards.minHullFractionOfRoi;
  return {candidates:rows.length,support:fit.kept.length,hullFraction,band,
    reason:enough?null:'LIMITED_SURFACE_SUPPORT',q,indices:fit.kept.map(p=>p.index)};
}
