// Axis-aligned R12 study. Model units only. Neither a safety nor an evacuation assessment.
import { check, projectFloor, projectXYZ } from '../shopmap/geometry.mjs';
import { enters } from '../shopmap/spatial.mjs';

export const accessModel=Object.freeze({
  grid:0.1, clearance:0.2, approach:0.4, method:'FOUR_NEIGHBOUR_BFS',
  origin:'ALL_FREE_CELLS_AT_WEST_ENTRANCE',visibility:'FLOOR_CELL_CENTER_AND_FRONT_FACING_DISPLAY_CENTER',
  measurementUnit:'model_unit',scaleVerified:false,
});
const round=x=>Math.round(x*1e8)/1e8;
const contained=([x,y],[a,b,c,d],margin=0)=>x>=a-margin-1e-9 && y>=b-margin-1e-9 &&
  x<=c+margin+1e-9 && y<=d+margin+1e-9;
const segment=([x,y],[X,Y])=>[Math.min(x,X),Math.min(y,Y),Math.max(x,X),Math.max(y,Y)];
const touching=([x,y,X,Y],[a,b,A,B])=>Math.min(X,A)>=Math.max(x,a) && Math.min(Y,B)>=Math.max(y,b);
const intersecting=([x,y,X,Y],[a,b,A,B])=>Math.min(X,A)-Math.max(x,a)>1e-9 && Math.min(Y,B)-Math.max(y,b)>1e-9;
function collisions({boxes,walls,bounds}){
  const report=[];
  for(const [i,box] of boxes.entries()){
    if(!contained(box.rect,bounds) || !contained(box.rect.slice(2),bounds)) report.push({type:'OUTSIDE',objects:[box.id]});
    if(box.kind!=='barrier') for(const wall of walls){
      if(touching(segment(wall.from,wall.to),box.rect)) report.push({type:'WALL',objects:[box.id,wall.id]});
    }
    for(const prior of boxes.slice(0,i)) if(intersecting(box.rect,prior.rect))
      report.push({type:'OVERLAP',objects:[prior.id,box.id]});
  }
  return report;
}
function wallBlocks([x,y],wall,margin){
  return contained([x,y],segment(wall.from,wall.to),margin);
}
const occluded=(camera,end,volumes)=>volumes.some(([lo,hi])=>enters(camera.camera_parameters.center,end,lo,hi));
const lines=(cells,columns,value)=>{
  const out=[];
  for(let i=0;i<cells.length;){
    if(cells[i]!==value){i++;continue;}
    const start=i++;
    while(i<cells.length && i%columns!==0 && cells[i]===value)i++;
    out.push([Math.floor(start/columns),start%columns,start%columns+i-start]);
  }
  return out;
};

export function measureSpatialAccess(model){
  const {grid:h,clearance,approach}=accessModel;
  const {boxes,walls,cameras,bounds:[x0,y0,x1,y1],zones}=model;
  const nx=Math.round((x1-x0)/h),ny=Math.round((y1-y0)/h),size=nx*ny;
  check(x0===0 && y0===0 && nx===120 && ny===80 && boxes.length<=8 && cameras.length===2,'ACCESS_MODEL');
  const point=i=>[round((i%nx+.5)*h),round((Math.floor(i/nx)+.5)*h)];
  const index=([x,y])=>x<0||y<0||x>=x1||y>=y1?-1:Math.floor(y/h+1e-9)*nx+Math.floor(x/h+1e-9);
  const volumes=boxes.map(({rect:[l,b,r,t],height})=>[[l,b,0],[r,t,height]]);
  const online=cameras.filter(c=>c.online);
  const covered=new Uint8Array(size);
  const reach=new Uint8Array(size);
  const mask=new Uint8Array(size);
  const rays=Object.fromEntries(cameras.map(c=>[c.camera_id,{online:c.online,inFov:0,clear:0,occluded:0}]));
  let free=0,walkable=0,inFov=0,visible=0;
  for(let i=0;i<size;i++){
    const xy=point(i);
    if(boxes.some(b=>contained(xy,b.rect))) continue;
    free++;
    if(!boxes.some(b=>contained(xy,b.rect,clearance)) && !walls.some(w=>wallBlocks(xy,w,clearance))){
      walkable++;
      mask[i]=1;
    }
    covered[i]=1; // Free but outside all active rasters.
    const xyz=[...xy,0];
    for(const camera of online){
      if(!projectFloor(camera,xy))continue;
      const stats=rays[camera.camera_id];
      stats.inFov++;
      if(occluded(camera,xyz,volumes)){
        stats.occluded++;
        if(covered[i]!==3) covered[i]=2;
      }else{
        stats.clear++;
        covered[i]=3;
      }
    }
    if(covered[i]>=2)inFov++;
    if(covered[i]===3)visible++;
  }
  const opening=(id,x)=>{
    const ys=zones.find(z=>z.id===id).vertices.filter(p=>p[0]===x).map(p=>p[1]);
    check(ys.length===2,'DOOR_GEOMETRY');
    const indices=[];
    for(let j=0;j<ny;j++){
      const i=j*nx+(x===0?0:nx-1);
      const y=point(i)[1];
      if(mask[i] && y>Math.min(...ys) && y<Math.max(...ys))indices.push(i);
    }
    return indices;
  };
  // The clear part of an opening can be split into disjoint segments by a moved fixture.
  const origins=opening('entrance',x0);
  const distance=new Int32Array(size).fill(-1);
  const prev=new Int32Array(size).fill(-1);
  const queue=new Uint16Array(size);
  let start=0,end=0;
  for(const i of origins) {distance[i]=0;queue[end++]=i;}
  while(start<end){
    const i=queue[start++];
    reach[i]=1;
    for(const step of [1,nx,-1,-nx]){
      const j=i+step;
      if(j<0 || j>=size || !mask[j] || distance[j]>=0 ||
        (Math.abs(step)===1 && (j%nx===0 && step===1 || i%nx===0 && step===-1))) continue;
      distance[j]=distance[i]+1;
      prev[j]=i;queue[end++]=j;
    }
  }
  for(let i=0;i<size;i++) if(mask[i] && !reach[i]) reach[i]=2;
  function route(i){
    if(i<0 || distance[i]<0)return {reachable:false,distance:null,route:[]};
    const path=[];
    let turn=0;
    for(let j=i;j>=0;j=prev[j]){
      const step=j-prev[j];
      if(prev[j]<0 || step!==turn)path.push(point(j));
      turn=step;
    }
    return {reachable:true,distance:round(distance[i]*h),route:path.reverse()};
  }
  const shelves=boxes.filter(b=>b.face).map(b=>{
    const {center,normal}=b.face;
    const outside=!contained(b.rect,model.bounds)||!contained(b.rect.slice(2),model.bounds);
    const goal=normal.map((k,j)=>round(center[j]+approach*k));
    const visibility=cameras.map(c=>{
      const facing=normal.reduce((sum,v,i)=>sum+v*(c.camera_parameters.center[i]-center[i]),0);
      const status=!c.online?'OFFLINE':outside?'OUTSIDE_MODEL':
        !projectXYZ(c,center)?'OUTSIDE_RASTER':Math.abs(facing)<1e-8?'GRAZING':
        facing<0||occluded(c,center,volumes)?'OCCLUDED':'VISIBLE_CANDIDATE';
      return {cameraId:c.camera_id,status};
    });
    const access=outside?{...route(-1),reason:'OUTSIDE_MODEL'}:route(index(goal));
    return {shelfId:b.id,goal,...access,visibility};
  });
  const areas=zones.map(z=>{
    const xs=z.vertices.map(p=>p[0]),ys=z.vertices.map(p=>p[1]);
    const rect=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
    let count=0,access=0;
    for(let i=0;i<size;i++)if(mask[i] && contained(point(i),rect)){
      count++;if(reach[i]===1)access++;
    }
    return {zoneId:z.id,walkableCells:count,reachableCells:access,accessible:access>0};
  });
  const ratio=(a,b)=>b?round(a/b):null;
  return {collisions:collisions(model),grid:{rows:ny,columns:nx,step:h},
    reachability:{origins:origins.map(point),entranceStatus:origins.length?'OPEN':'NO_FREE_ENTRANCE_CELL',
      walkableCells:walkable,reachableCells:end,
      walkableArea:round(walkable*h*h),reachableArea:round(end*h*h),
      exitAccessible:opening('exit',x1).some(i=>reach[i]===1),unreachableShelves:shelves.filter(s=>!s.reachable).length,
      zones:areas,shelves,unreachable:lines(reach,nx,2)},
    coverage:{online:online.length,freeCells:free,visibleCells:visible,fovCells:inFov,occludedCells:inFov-visible,
      unknownCells:free-inFov,visibleRatio:ratio(visible,free),occludedRatio:ratio(inFov-visible,inFov),cameras:rays,
      visibleFaces:shelves.filter(s=>s.visibility.some(v=>v.status==='VISIBLE_CANDIDATE')).length,
      visible:lines(covered,nx,3),occluded:lines(covered,nx,2),unknown:lines(covered,nx,1)}};
}
