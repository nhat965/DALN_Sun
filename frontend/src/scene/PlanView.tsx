import { useId, useState, useRef } from 'react';
import type { PointerEvent } from 'react';
import { Camera, Maximize, Minus, Plus } from 'lucide-react';
import type { StoreGeometry } from '../types';
import { activePosition, box, defaultLayers, scopedGeometry, fmt, flowSegments } from './spatialModel';
import { heatColor } from './sceneMaterials';
import { visibleTrail } from '../playback/trajectories';
import { zonePalette } from '../visual/palette';
import type { Selection, ShelfMarkers, Heatmap, SceneLayers as Layers, Point, SceneContext, LayoutPreview } from './spatialModel';
import './scene.css';

export function PlanView({context, geometry, shelfMarkers, paths, heatmap, maxHeat, heatOpacity=.65, activeZoneId, promotionTargetId, onSelect, selected, layers, time, compact, preview}: {
  preview?:LayoutPreview;
  context: SceneContext; geometry?: StoreGeometry; paths?: number[][][]; heatmap?: Heatmap; maxHeat?: number; heatOpacity?: number;
  activeZoneId?: string; promotionTargetId?: string; onSelect?: (selection: Selection | null) => void; selected?: Selection | null;
  shelfMarkers?: ShelfMarkers; layers?: Layers; time?: number; compact?: boolean;
}) {
  const [left,bottom,right,top] = context.layout.bounds;
  const [zoom,setZoom] = useState(1);
  const [pan,setPan] = useState<Point>([0,0]);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{x:number;y:number;pan:Point;moved:boolean} | null>(null);
  const clip = useId();
  const arrow = clip+'-arrow';
  const W = 820, H = 514, scale = Math.min((W-115)/(right-left),(H-90)/(top-bottom))*zoom;
  const point = (x: number, y: number): Point => [W/2+(x-(left+right)/2)*scale+pan[0],H/2-(y-(bottom+top)/2)*scale+pan[1]];
  const poly = (coords: Point[]) => coords.map(xy => point(...xy).join(',')).join(' ');
  const line = (a: Point,b: Point) => {
    const [x1,y1]=point(...a),[x2,y2]=point(...b);
    return {x1,y1,x2,y2};
  };
  const pick = (kind: Selection['kind'], id: string, label: string) => {
    if (!onSelect) return {};
    const selectedId = kind === 'zone' ? activeZoneId ?? (selected?.kind === kind ? selected.id : undefined) : selected?.kind === kind ? selected.id : undefined;
    const activate = () => onSelect({ kind,id,source:'synthetic' });
    return {role:'button',tabIndex:0,'aria-label':label,'aria-pressed':selectedId===id,
      onClick:()=> { if (!drag.current?.moved) activate(); },
      onKeyDown:(event: React.KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } }};
  };
  const start = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button === 0) drag.current = {x:event.clientX,y:event.clientY,pan,moved:false};
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (!current || !(event.buttons & 1)) return;
    const dx=event.clientX-current.x,dy=event.clientY-current.y;
    if (!current.moved && Math.hypot(dx,dy)<5) return;
    if (!current.moved) event.currentTarget.setPointerCapture(event.pointerId);
    current.moved=true;
    const bounds=svg.current!.getBoundingClientRect();
    const k=Math.max(W/bounds.width,H/bounds.height);
    setPan([current.pan[0]+dx*k,current.pan[1]+dy*k]);
  };
  const stop = (event: PointerEvent<SVGSVGElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setTimeout(() => { drag.current=null; },0);
  };
  const layer = layers ?? {...defaultLayers,routes:Boolean(paths),heat:Boolean(heatmap)};
  const display = scopedGeometry(context,geometry);
  const fixtures=preview?.furnishings??display?.furnishings;
  const cameras=preview?.cameras??context.geometry.cameras;
  const floor = box(context.layout.bounds);
  const promotionTarget = context.layout.zones.find(zone=>zone.id===promotionTargetId);
  const peak = maxHeat ?? heatmap?.maxValue ?? Math.max(1,...(heatmap?.cells.map(cell=>cell.count??cell.personSeconds??0)??[]));
  const changeZoom=(factor:number)=>setZoom(old=>Math.max(.65,Math.min(4,old*factor)));
  return <div className={'sc-plan'+(compact?' sc-plan-compact':'')}>
    <svg viewBox={`0 0 ${W} ${H}`} ref={svg} aria-label={layer.modelUnits?'Mặt bằng 2D theo đơn vị mô hình':'Mặt bằng 2D theo hệ tọa độ mét'} onPointerDown={start} onPointerMove={move}
      onPointerUp={stop} onPointerCancel={stop}>
      <defs><clipPath id={clip}><polygon points={poly(floor)}/></clipPath><marker id={arrow} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 10 5 0 10z" fill="#327e76"/></marker></defs>
      <polygon className="sc-plan-floor" points={poly(floor)}/>
      <g className="sc-plan-grid" aria-hidden="true">
        {Array.from({length:Math.floor(right)-Math.ceil(left)+1},(_,i)=>Math.ceil(left)+i).map(x=><line key={x} {...line([x,bottom],[x,top])}/>)}
        {Array.from({length:Math.floor(top)-Math.ceil(bottom)+1},(_,i)=>Math.ceil(bottom)+i).map(y=><line key={y} {...line([left,y],[right,y])}/>)}
      </g>
      {context.layout.zones.map(zone=><g key={zone.id} className={'sc-plan-zone sc-plan-zone-'+zone.kind+(activeZoneId===zone.id?' is-selected':'')} {...pick('zone',zone.id,zone.label)}>
        <polygon points={poly(zone.vertices)} style={{fill:zonePalette[zone.id],fillOpacity:(selected?.id===zone.id||activeZoneId===zone.id)?.39:.19,stroke:zonePalette[zone.id]}}/><title>{zone.label}</title>
      </g>)}
      {layer.heat && <g className="sc-plan-heat" pointerEvents="none" clipPath={`url(#${clip})`}>{heatmap?.cells.map(({x,y,personSeconds,count})=>
        <polygon key={x+','+y} points={poly(box([x,y,x+heatmap.cellSize,y+heatmap.cellSize]))} fill={'#'+heatColor(count??personSeconds??0,peak).getHexString()}
          opacity={heatOpacity}><title>{fmt(count??personSeconds??0)} {heatmap.unit??'người·giây/ô'}</title></polygon>)}</g>}
      {preview && <g transform={'translate('+point(left,bottom).join(' ')+') scale('+scale*preview.gridStep+' '+(-scale*preview.gridStep)+')'}
          pointerEvents="none" shapeRendering="crispEdges" fillOpacity=".57">
        {preview.masks.map(m=><path key={m.color} fill={m.color} d={m.runs.map(([y,a,b])=>'M'+a+' '+y+'h'+(b-a)+'v1H'+a+'Z').join('')}/>)}
      </g>}
      {preview && preview.route.length>1 && <polyline points={poly(preview.route)} fill="none" stroke="#623fa3"
        strokeLinejoin="round" strokeDasharray="9 5" strokeWidth="5" pointerEvents="none"/>}
      {cameras.filter(camera=>!layer.offline?.includes(camera.id) &&
        (layer.coverage||selected?.kind==='camera'&&selected.id===camera.id)).map(camera=><polygon key={camera.id} points={poly(camera.footprint)} className={'sc-plan-cover'+(selected?.id===camera.id?' is-selected':'')} />)}
      {layer.routes && <g className="sc-plan-routes">{paths?.map((path,index)=>time===undefined
        ? <polyline key={index} points={poly(path.map(([,x,y])=>[x,y]))}/>
        : <g key={index}>{visibleTrail(path,time,16).map(({from,to,alpha},segment)=>
          <line key={segment} {...line(from,to)} opacity={.15+.85*alpha}/>)}</g>)}</g>}
      {layer.flow&&paths&&<g className="sc-plan-flow">{flowSegments(paths,context.layout.nodes).map(({from,to,count},index)=>{
        const end: Point=[from[0]+(to[0]-from[0])*.8,from[1]+(to[1]-from[1])*.8];
        return <line key={index} {...line(from,end)} strokeWidth={Math.min(4,1+Math.log2(count))} markerEnd={'url(#'+arrow+')'}/>;
      })}</g>}
      {display?.walls.map(wall=><line key={wall.id} className="sc-plan-wall" {...line(wall.from,wall.to)}/>)}
      {fixtures?.map(fixture=><g key={fixture.id} {...pick('fixture',fixture.id,fixture.label)} data-collision={preview?.collisionIds.includes(fixture.id)} className={'sc-plan-fixture sc-plan-fixture-'+fixture.kind}>
        <polygon points={poly(box(fixture.bounds))}/><title>{fixture.label}</title>
      </g>)}
      {context.layout.zones.map(zone=>{
        const [x,y]=point(...zone.vertices[0]);
        return <text className="sc-plan-zone-label" key={zone.id} x={x+8} y={y-8}>{zone.label}</text>;
      })}
      {shelfMarkers && fixtures?.map(f => {
        const signal = shelfMarkers[f.id];
        if (!signal) return null;
        const [a,b,c,d] = f.bounds;
        const [x,y] = point((a+c)/2,(b+d)/2);
        return <g key={f.id} transform={'translate(' + x + ' ' + (y-34) + ')'}
          {...pick('fixture', f.id, f.label + ' · ' + signal.label)}>
          <circle r={17} fill={signal.color} stroke="white" strokeWidth="2"/>
          <text textAnchor="middle" y="7" fontWeight="bold" fontSize={22} fill="white">{signal.symbol}</text>
        </g>;
      })}
      {layer.people && time !== undefined && paths?.map((path,index)=>{
        const xy=activePosition(path,time);
        if (!xy) return null;
        const [cx,cy]=point(...xy);
        return <circle key={index} className="sc-plan-person" cx={cx} cy={cy} r={5}/>;
      })}
      {cameras.map((camera,index)=>{
        const [x,y]=point(camera.position[0],camera.position[1]);
        return <g key={camera.id} transform={`translate(${x} ${y})`} className="sc-plan-camera" data-offline={layer.offline?.includes(camera.id)}
          {...pick('camera',camera.id,'CAM '+(index+1)+' · '+camera.label+(layer.offline?.includes(camera.id)?' · Mất tín hiệu':''))}>
          {onSelect&&<rect x={-24} y={-15} width={48} height={45} fill="transparent" />}<circle r="15"/><Camera x={-9} y={-9} size={18}/><text x={0} y={26}>CAM {index+1}</text>
        </g>;
      })}
      {promotionTarget&&<g role="img" aria-label={'Vùng trưng bày: '+promotionTarget.label} className="sc-plan-target" pointerEvents="none">
        <polygon points={poly(promotionTarget.vertices)} className="sc-plan-target-halo"/>
        <polygon points={poly(promotionTarget.vertices)} className="sc-plan-target-outline"/>
        <text x={point(...promotionTarget.vertices[0])[0]+8} y={point(...promotionTarget.vertices[0])[1]+29}>Trưng bày</text>
      </g>}
    </svg>
    <div className="sc-map-tools">
      <button type="button" onClick={()=>changeZoom(1.2)} aria-label="Phóng to"><Plus size={16}/></button>
      <button type="button" onClick={()=>changeZoom(1/1.2)} aria-label="Thu nhỏ"><Minus size={16}/></button>
      <button type="button" onClick={()=>{setZoom(1);setPan([0,0]);}} aria-label="Vừa khung"><Maximize size={15}/></button>
    </div>
  </div>;
}
