import type { StoreContext, StoreGeometry, StoreSpatial } from '../types';
import { sameStoreScope } from '../api';

export type Selection = { kind: 'zone' | 'camera' | 'sku' | 'fixture' | 'track'; id: string; source?: 'synthetic' | 'real' };
export type SceneContext = Pick<StoreContext,'schemaVersion'|'scope'|'layout'|'geometry'>;
export type ShelfMarkers = Record<string, { symbol: string; label: string; color: string }>;
export type Layers = { coverage: boolean; routes: boolean; people: boolean; heat: boolean; flow?: boolean };
export type SceneLayers = Layers & { offline?: readonly string[]; modelUnits?: boolean };
// Display primitives for an isolated counterfactual. They cannot stand in for registered geometry.
export type LayoutPreview = {
  cameras:{id:string;label:string;position:number[];footprint:Point[]}[];
  furnishings:{id:string;kind:string;label:string;bounds:number[]}[];
  masks:{color:string;runs:number[][]}[];
  gridStep:number;
  route:Point[];
  collisionIds:string[];
};
export type Heatmap = { cellSize: number; cells: { x: number; y: number; personSeconds?: number; count?:number }[]; maxValue?:number; unit?:string };
export type Point = [number, number];
export const defaultLayers: Layers = { coverage: false, routes: false, people: true, heat: false };
export const world = (x: number, y: number, height = 0): [number, number, number] => [x, height, -y];
export const box = ([x0,y0,x1,y1]: readonly number[]): Point[] => [[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
export const scopedGeometry = (context: SceneContext, geometry: StoreGeometry | undefined) =>
  geometry && sameStoreScope(context.scope, geometry.scope) ? geometry : undefined;
export const scopedSpatial = (context: SceneContext, spatial: StoreSpatial | undefined) =>
  spatial && sameStoreScope(context.scope, spatial.scope) ? spatial : undefined;
export const fmt = (value: number) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(value);
export const clock = (seconds: number) => [Math.floor(seconds / 60), Math.floor(seconds % 60)].map(value => String(value).padStart(2, '0')).join(':');

export function actorPose(path: number[][], time: number) {
  if(path.length<2 || time<path[0][0] || time>=path[path.length-1][0])return;
  const next=path.findIndex(([seconds])=>seconds>time);
  const [start,x,y]=path[next-1],[end,ex,ey]=path[next];
  const ratio=(time-start)/(end-start);
  const moving=x!==ex||y!==ey;
  let dx=ex-x,dy=ey-y;
  if(!moving){
    for(let index=next-1;index>=1;index--){
      dx=path[index][1]-path[index-1][1];dy=path[index][2]-path[index-1][2];
      if(dx||dy)break;
    }
  }
  return {point:[x+(ex-x)*ratio,y+(ey-y)*ratio] as Point,heading:Math.atan2(dx,-dy),moving};
}

export function activePosition(path: number[][],time:number){return actorPose(path,time)?.point;}
export function contains([x,y]: Point, vertices: Point[]) {
  return vertices.reduce((inside, [ax,ay], index) => {
    const [bx,by] = vertices[(index + 1) % vertices.length];
    return (ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax ? !inside : inside;
  },false);
}

export function flowSegments(paths: number[][][], nodes: StoreContext['layout']['nodes']) {
  const known = new Set(nodes.map(node => node.x + ',' + node.y));
  const edges = new Map<string, { from: Point; to: Point; count: number }>();
  for (const path of paths) for (let index=1; index<path.length; index++) {
    const [,x,y]=path[index-1], [,endX,endY]=path[index];
    const from=x+','+y, to=endX+','+endY;
    if(from===to||!known.has(from)||!known.has(to)) continue;
    const key=from+'>'+to;
    const edge=edges.get(key)??{from:[x,y],to:[endX,endY],count:0};
    edge.count++;
    edges.set(key,edge);
  }
  return [...edges.values()];
}

export function waypointVisits(paths:number[][][],start:number,end:number,zone?:Point[]):Heatmap {
  const cells = new Map<string, Heatmap['cells'][number]>();
  for(const path of paths)for(let index=0;index<path.length;index++){
    const [time,x,y]=path[index];
    const previous=path[index-1];
    if(time<start||time>=end||previous?.[1]===x&&previous?.[2]===y||zone&&!contains([x,y],zone))continue;
    const cellX=Math.floor(x),cellY=Math.floor(y),key=cellX+','+cellY;
    const cell=cells.get(key)??{x:cellX,y:cellY,count:0};
    cell.count=(cell.count??0)+1;
    cells.set(key,cell);
  }
  return {cellSize:1,cells:[...cells.values()],unit:'mốc ghé/ô'};
}
