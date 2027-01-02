// Render adapters only. A scene contains exactly one reconstruction frame.
import type { Cached, Evidence } from './siteContract';
import type { OpticalData, Region } from './opticalContract';
import type { ConditionalGeometry } from './floorContract';
import type { Support } from './captureContract';
import type { Display, Grid } from './displayContract';
export type V3=[number,number,number];
export type DisplayRegion=Pick<Region,'id'|'label'|'componentXYZ'>;
export type ViewCamera = {
  id:string; name:string; center:V3; direction:V3; corners:V3[];
};
export type Scene = {
  version:string; bounds:[number,number,number,number]; cameras:ViewCamera[];
} & ({kind:'depth';review:Evidence|ConditionalGeometry}|{kind:'cache';map:Cached}|{
  kind:'optical';samples:V3[];regions:{id:string;label:string;vertices:V3[]}[];midZ:number;span:number;
  support?:Set<number>; displayGrid?:Grid;
});
type Mat=number[][];
function camera(id:string,name:string,center:V3,R:Mat,K:Mat,[w,h]:number[]):ViewCamera {
  // R is optical-from-world. Frustum rays use R transpose and the rectified pixel center convention.
  const corners=[[-.5,-.5],[w-.5,-.5],[w-.5,h-.5],[-.5,h-.5]].map(([u,v])=>{
    const y=(v-K[1][2])/K[1][1];
    const x=(u-K[0][2]-K[0][1]*y)/K[0][0];
    return center.map((a,j)=>a+1.05*(R[0][j]*x+R[1][j]*y+R[2][j])) as V3;
  });
  return {id,name,center,direction:[R[2][0],R[2][1],R[2][2]],corners};
}
export function depthScene(review:Evidence|ConditionalGeometry,order=review.cameras.map(c=>c.cameraId)):Scene {
  return {kind:'depth',version:review.geometryVersion,bounds:review.floorEvidence.bounds,review,
    cameras:review.cameras.map(({cameraId:id,cameraToWorld:M,intrinsicMatrix:K,resolution})=>
      camera(id,'C'+(order.indexOf(id)+1),[M[0][3],M[1][3],M[2][3]],K.map((_,j)=>[M[0][j],M[1][j],M[2][j]]),K,resolution))};
}
export function mapScene(map:Cached):Scene {
  return {kind:'cache',version:map.map_version,bounds:[0,0,map.floor_geometry.width,map.floor_geometry.depth],map,
    cameras:map.cameras.map(({camera_id:id,camera_parameters:p})=>camera(id,id,p.center,p.E,p.K,p.resolution))};
}
// A local optical frame has X right, Y down, Z forward. Present as X,Z,-Y
// in the existing Z-up viewer. Its horizontal slice has no measured ground.
const upright=([x,y,z]:V3):V3=>[x,z,-y];
export function opticalScene(review:OpticalData,order:string[],regions:DisplayRegion[]=[],plane?:Support):Scene {
  const mapped=([x,y,z]:V3,ray=false):V3=>plane?
    plane.sourceToSupport.map(([a,b,c,t])=>a*x+b*y+c*z+(ray?0:t)) as V3:upright([x,y,z]);
  const cameras=review.cameras.map(({cameraId:id,cameraToWorld:M,intrinsicMatrix:K,resolution})=>{
    const c=camera(id,'C'+(order.indexOf(id)+1),[M[0][3],M[1][3],M[2][3]],K.map((_,j)=>[M[0][j],M[1][j],M[2][j]]),K,resolution);
    return {...c,center:mapped(c.center),direction:mapped(c.direction,true),corners:c.corners.map(v=>mapped(v))};
  });
  const samples=review.cloud.samples.map(v=>mapped(v));
  const patches=regions.map(r=>({id:r.id,label:r.label,vertices:r.componentXYZ.map(v=>mapped(v))}));
  const all=[...samples,...cameras.map(c=>c.center),...patches.flatMap(p=>p.vertices)];
  const lo=[0,1,2].map(i=>Math.min(...all.map(p=>p[i])));
  const hi=[0,1,2].map(i=>Math.max(...all.map(p=>p[i])));
  const span=Math.max(.1,...hi.map((v,i)=>v-lo[i]));
  const m=span*.09;
  return {kind:'optical',version:plane?.coordinateFrame??review.geometryVersion,cameras,samples,regions:patches,span,midZ:(hi[2]+lo[2])/2,
    support:plane?new Set(plane.supportIndices):undefined,
    bounds:[lo[0]-m,lo[1]-m,hi[0]+m,hi[1]+m]};
}
export function runsPath(rows:number[][]) {
  return rows.map(([y,a,b])=>'M'+a+' '+y+'h'+(b-a)+'v1H'+a+'Z').join('');
}
export const cellColors={agreement:'#155194',single:'#72adbf',conflict:'#bc5032'};
export const floorLayers=['agreement','single','conflict'] as const;
export function displayScene(g:Display['data']['geometry']):Scene{
  const cameras=g.cameras.map(({cameraId:id,label,cameraToWorld:m,worldToCamera:e,intrinsicMatrix:k,resolution})=>
    camera(id,label,[m[0][3],m[1][3],m[2][3]],e,k,resolution));
  const regions=g.faces.map(f=>({id:f.id,label:'Cột '+f.bay+' · Dải '+f.band,vertices:f.vertices}));
  const {origin:[x,y],shape:[h,w],step}=g.floor;
  const points=[...regions.flatMap(o=>o.vertices),...cameras.map(c=>c.center),
    [x,y,0],[x+w*step,y+h*step,0]];
  const lo=[0,1,2].map(i=>Math.min(...points.map(p=>p[i])));
  const hi=[0,1,2].map(i=>Math.max(...points.map(p=>p[i])));
  const span=Math.max(...hi.map((v,i)=>v-lo[i]));
  return {kind:'optical',version:g.geometryVersion,cameras,regions,samples:[],displayGrid:g.floor,
    span,midZ:(lo[2]+hi[2])/2,bounds:[lo[0]-.04,lo[1]-.04,hi[0]+.04,hi[1]+.04]};
}
export const category:Record<string,string>={shelf:'Kệ',table:'Bàn',chair:'Ghế',box:'Thùng',fixture:'Thiết bị'};
export const colors = {unknown:'#c9d3df',near:'#bb7554',far:'#6e62a4',single:'#63acc6',multi:'#155194',
  selected:'#f1a43c',sensor:'#3a4d65',shelf:'#3676ac',other:'#8494ad',overlap:'#b55a38'};
export type SiteSelection = {camera?:string;object?:string};
export type FloorProbe={index:number;xy:[number,number]};
export type SiteProps = {scene:Scene; focus:SiteSelection; change:(focus:SiteSelection)=>void; frustum:boolean;
  probes?:FloorProbe[]; probe?:FloorProbe; onProbe?:(index:number)=>void};
