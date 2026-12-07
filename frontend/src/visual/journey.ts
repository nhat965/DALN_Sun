import type { StoreContext } from '../types';
type Zone=StoreContext['layout']['zones'][number];
function inside(x:number,y:number,zone:Zone){return zone.vertices.reduce((hit,[ax,ay],index)=>{const[bx,by]=zone.vertices[(index+1)%zone.vertices.length];return (ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax?!hit:hit;},false);}
// Derived display aggregation: consecutive zone memberships at declared route waypoints.
// Stages keep revisits acyclic; this is neither measured dwell nor a cross-camera identity join.
export function journeyStages(paths:number[][][],zones:Zone[],cutoff:number){
 const nodes=new Map<string,{name:string;zoneId:string;label:string;depth:number}>();const links=new Map<string,{source:string;target:string;value:number}>();let sequences=0;
 for(const path of paths){const visits:string[]=[];for(const [time,x,y]of path){if(time>cutoff)break;const z=zones.find(z=>inside(x,y,z));if(z&&visits.at(-1)!==z.id)visits.push(z.id);}if(visits.length>1)sequences++;
  visits.forEach((zoneId,depth)=>{const name=depth+':'+zoneId;nodes.set(name,{name,zoneId,label:zones.find(z=>z.id===zoneId)?.label??zoneId,depth});if(depth){const source=depth-1+':'+visits[depth-1],key=source+'>'+name;const row=links.get(key)??{source,target:name,value:0};row.value++;links.set(key,row);}});
 }return {nodes:[...nodes.values()],links:[...links.values()],sequences};
}
