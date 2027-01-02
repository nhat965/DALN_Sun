import { useId, useMemo, useRef, useState } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import { category, colors, runsPath, cellColors, floorLayers, type SiteProps } from './siteScene';
import type { Evidence } from './siteContract';

function FloorLayer({grid:g,id}:{grid:Evidence['floorEvidence']; id?:string}) {
  const layers=useMemo(()=>{
    const c=g.cameras.find(cam=>cam.cameraId===id);
    const marks=c ? [[colors.unknown,c.fov],[colors.far,c.beyond],[colors.near,c.occluded],[colors.single,c.floor]] as const :
      [[colors.unknown,g.unknown],[colors.near,g.foreground],[colors.single,g.single],[colors.multi,g.floor]] as const;
    return marks.map(([color,rows])=>({color,path:runsPath(rows)}));
  },[g,id]);
  return <g transform={'translate('+g.bounds[0]+','+g.bounds[1]+') scale('+g.cellSize+')'} shapeRendering="crispEdges">
    {layers.map(({color,path})=><path key={color} fill={color} d={path}/>)}
  </g>;
}
export function SitePlan({scene,focus,change,frustum,probes,probe,onProbe}:SiteProps) {
  const [left,bottom,right,top]=scene.bounds;
  const floor=scene.kind==='optical'?scene.displayGrid:undefined;
  const w=right-left,h=top-bottom;
  const name=useId();
  const [zoom,setZoom]=useState(1);
  const [pan,move]=useState([0,0]);
  const drag=useRef<{x:number;y:number;pan:number[];moved:boolean}|null>(null);
  const W=560,H=530;
  const scale=Math.min((W-55)/w,(H-50)/h)*zoom;
  const px=(x:number)=>W/2+pan[0]+(x-left-w/2)*scale;
  const py=(y:number)=>H/2+pan[1]-(y-bottom-h/2)*scale;
  const selected=scene.kind==='cache' && scene.map.camera_visibility.find(c=>c.camera_id===focus.camera);
  const pick=(label:string,active:boolean,click:()=>void)=>({
    tabIndex:0,role:'button','aria-label':label,'aria-pressed':active,
    onClick:()=>{if(!drag.current?.moved)click();},
    onKeyDown:(e:React.KeyboardEvent)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();click();}},
  });
  return <div className="st-visual">
    <svg viewBox={'0 0 '+W+' '+H} aria-label={floor?'Sơ đồ sàn phía trước tủ':scene.kind==='optical'?(scene.support?'Mặt phẳng ứng viên':'Hình chiếu XZ cục bộ'):'Bản vẽ nghiên cứu Site03'} onPointerDown={e=>{
      if(e.button===0)drag.current={x:e.clientX,y:e.clientY,pan,moved:false};
    }} onPointerMove={e=>{
      const state=drag.current;
      if(!state || !(e.buttons&1))return;
      const dx=e.clientX-state.x,dy=e.clientY-state.y;
      if(!state.moved && Math.hypot(dx,dy)<4)return;
      if(!state.moved)e.currentTarget.setPointerCapture(e.pointerId);
      state.moved=true;
      const rect=e.currentTarget.getBoundingClientRect();
      const k=Math.max(W/rect.width,H/rect.height);
      move([state.pan[0]+k*dx,state.pan[1]+k*dy]);
    }} onPointerCancel={()=>{drag.current=null;}} onPointerUp={e=>{
      if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
    }}>
      <defs><pattern id={name} width="10" height="10" patternUnits="userSpaceOnUse">
        <path d="M0 1L10 1" stroke="#fae3c8" strokeWidth={2}/></pattern></defs>
      <rect x={px(left)} y={py(top)} width={w*scale} height={h*scale}
        fill={scene.kind==='depth' && !frustum?colors.far:'#f8fafc'} stroke="#899aab" strokeDasharray="5 4"/>
      {scene.kind==='depth'?<g transform={'translate('+px(0)+' '+py(0)+') scale('+scale+' '+(-scale)+')'}>
        <FloorLayer grid={scene.review.floorEvidence} id={frustum?focus.camera:undefined}/>
      </g>:scene.kind==='optical'?<>
        <path d={scene.samples.map(([x,y])=>'M'+px(x)+' '+py(y)+'h.01').join(' ')}
          stroke="#326897" strokeWidth="3.5" strokeLinecap="round" opacity=".78"/>
        {scene.support&&<path d={Array.from(scene.support,i=>scene.samples[i]).map(([x,y])=>'M'+px(x)+' '+py(y)+'h.01').join(' ')}
          stroke="#d74612" strokeWidth="4.5" strokeLinecap="round"/>}
        {floor&&<g transform={'translate('+px(floor.origin[0])+' '+py(floor.origin[1])+') scale('+scale*floor.step+' '+(-scale*floor.step)+')'}>
          {floorLayers.map(layer=><path key={layer} fill={cellColors[layer]} d={runsPath(floor.patches[layer])}/>)}
        </g>}
        {floor?scene.regions.filter(o=>o.id===focus.object||o.id.endsWith('-1')).map(o=>
          <line key={o.id} x1={px(o.vertices[0][0])} x2={px(o.vertices[1][0])} y1={py(0)} y2={py(0)} strokeWidth={9}
            stroke={focus.object===o.id?colors.selected:'#31676e'} pointerEvents="none"/>):
        scene.regions.map(o=><polygon key={o.id} points={o.vertices.map(([x,y])=>px(x)+','+py(y)).join(' ')}
          {...pick(o.label,focus.object===o.id,()=>change({object:o.id}))}
          fill={focus.object===o.id?colors.selected:'#50b1b6'} fillOpacity=".52" stroke="#233e56" strokeWidth="1.5"/>)}
      </>:<>
        {frustum && selected && <polygon points={selected.polygon.map(([x,y])=>px(x)+','+py(y)).join(' ')}
          stroke="#49809c" fill="#aacddd" fillOpacity=".4" strokeDasharray="5 3"/>}
        {scene.map.obstacles.map(o=>{
          const [x,y,r,t]=o.rect;
          const active=focus.object===o.id;
          const props={x:px(x),y:py(t),width:(r-x)*scale,height:(t-y)*scale};
          return <g key={o.id} {...pick((category[o.kind]??o.kind)+' '+o.id,active,()=>change({object:o.id}))}>
            <rect {...props} fill={active?colors.selected:o.kind==='shelf'?colors.shelf:colors.other}
              fillOpacity=".88" stroke={active?'#813b11':'#364c68'} strokeWidth={active?3:1.1}/>
            {o.assumed_depth && <rect {...props} fill={'url(#'+name+')'} opacity=".8"/>}
            <title>{category[o.kind]??o.kind} {o.id}</title>
            {(r-x)*scale>21 && (t-y)*scale>16 && <text x={px((r+x)/2)} y={py((t+y)/2)+4} textAnchor="middle"
              fill="#fff" fontSize={12}>{o.id}</text>}
          </g>;
        })}
      </>}
      {probes?.map(p=><circle key={p.index} cx={px(p.xy[0])} cy={py(p.xy[1])} r={Math.max(3.5,scale*.045)}
        style={{cursor:'pointer'}} fill="#083d69" stroke="white" strokeWidth=".9"
        onClick={()=>{if(!drag.current?.moved)onProbe?.(p.index);}}><title>Ô {p.index+1}</title></circle>)}
      {probe&&<g pointerEvents="none" transform={'translate('+px(probe.xy[0])+','+py(probe.xy[1])+')'}>
        <circle r="11" fill="none" stroke="white" strokeWidth="6"/>
        <circle r="11" fill="none" stroke="#b0391a" strokeWidth="3"/>
        <path d="M0 -12v-19" stroke="#b0391a" strokeWidth="2"/>
        <rect x="-22" y="-51" width="44" height="22" rx="6" fill="#952e16"/>
        <text textAnchor="middle" y="-36" fontSize="12" fill="white" fontWeight="600">{probe.index+1}</text>
      </g>}
      {scene.cameras.map(c=>{
        const active=focus.camera===c.id;
        const compact=!active&&scene.kind==='optical'&&scene.cameras.length>7;
        const [x,y]=c.center;
        const [a,b]=c.direction;
        const len=Math.hypot(a,b);
        return <g key={c.id} id={active?name+'-active':undefined} transform={'translate('+px(x)+' '+py(y)+')'}
          {...pick('Chọn góc '+c.name,active,()=>change({camera:c.id}))}>
          <title>{c.name} · {c.id}</title>
          {!!len && <path d="M0 -2H24V-8L38 0L24 8V2H0Z" transform={'rotate('+Math.atan2(-b,a)*180/Math.PI+') scale('+(compact?.47:1)+')'}
            fill={active?'#b65316':'#5e507f'}/>}
          <circle r={active?15:compact?6:13} fill={active?'#8d380d':'#283b58'} stroke="white" strokeWidth={compact?1:2}/>
          {!compact&&<text y="4" textAnchor="middle" fill="white" fontSize={12} fontWeight={600}>{c.name}</text>}
        </g>;
      })}
      {scene.kind==='optical'&&scene.cameras.length>7&&focus.camera&&
        <use href={'#'+name+'-active'} aria-hidden="true" pointerEvents="none" focusable="false"/>}
      <path d="M20 66V28l-4 8m4-8 4 8M20 66H58l-8-4m8 4-8 4" stroke="#48596d" fill="none" strokeWidth="2"/>
      <g fill="#48596d" fontSize={13}><text x="15" y="21">{scene.kind==='optical'&&!floor&&!scene.support?'Z':'Y'}</text><text x="63" y="71">X</text></g>
    </svg>
    <div className="sc-map-tools">
      <button aria-label="Phóng to bản vẽ" onClick={()=>setZoom(Math.min(5,zoom*1.25))}><Plus size={16}/></button>
      <button aria-label="Thu nhỏ bản vẽ" onClick={()=>setZoom(Math.max(.6,zoom/1.25))}><Minus size={16}/></button>
      <button aria-label="Đặt lại bản vẽ" onClick={()=>{move([0,0]);setZoom(1);}}><Maximize size={16}/></button>
    </div>
  </div>;
}
