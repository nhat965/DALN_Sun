// Render adapters only. A scene contains exactly one reconstruction frame.
import type { Cached, Evidence } from './siteContract';
export type V3=[number,number,number];
export type ViewCamera = {
  id:string; name:string; center:V3; direction:V3; corners:V3[];
};
export type Scene = {
  version:string; bounds:[number,number,number,number]; cameras:ViewCamera[];
} & ({kind:'depth';review:Evidence}|{kind:'cache';map:Cached});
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
export function depthScene(review:Evidence):Scene {
  return {kind:'depth',version:review.geometryVersion,bounds:review.floorEvidence.bounds,review,
    cameras:review.cameras.map(({cameraId:id,cameraToWorld:M,intrinsicMatrix:K,resolution},i)=>
      camera(id,'C'+(i+1),[M[0][3],M[1][3],M[2][3]],K.map((_,j)=>[M[0][j],M[1][j],M[2][j]]),K,resolution))};
}
export function mapScene(map:Cached):Scene {
  return {kind:'cache',version:map.map_version,bounds:[0,0,map.floor_geometry.width,map.floor_geometry.depth],map,
    cameras:map.cameras.map(({camera_id:id,camera_parameters:p})=>camera(id,id,p.center,p.E,p.K,p.resolution))};
}
export function runsPath(rows:number[][]) {
  return rows.map(([y,a,b])=>'M'+a+' '+y+'h'+(b-a)+'v1H'+a+'Z').join('');
}
export const category:Record<string,string>={shelf:'Kệ',table:'Bàn',chair:'Ghế',box:'Thùng',fixture:'Thiết bị'};
export const colors = {unknown:'#c9d3df',near:'#bb7554',far:'#6e62a4',single:'#63acc6',multi:'#155194',
  selected:'#f1a43c',sensor:'#3a4d65',shelf:'#3676ac',other:'#8494ad',overlap:'#b55a38'};
export type SiteSelection = {camera?:string;object?:string};
export type SiteProps = {scene:Scene; focus:SiteSelection; change:(focus:SiteSelection)=>void; frustum:boolean};
