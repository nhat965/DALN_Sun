import { useState } from 'react';
import { AlertTriangle, Bookmark, RotateCcw } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../../ui/primitives';
import { PlanView } from '../../../scene/PlanView';
import type { ShelfMarkers, LayoutPreview } from '../../../scene/spatialModel';
import { asDate, fmt, type Query } from '../contract';
import { Filter } from '../Catalog';
import { useSpatial, sameRevision, type Readiness } from './api';
import type { Layout, Snapshot } from './contracts';
import { simulation, type Plan, type Result } from './layoutContract';
import './comparison.css';

type Props={ready:Readiness;layout:Layout;snapshot:Snapshot};
type Layer='access'|'cameras'|'frustum';
const colors={visible:'#92bddf',occluded:'#bc7046',unknown:'#a6aebb',inaccessible:'#95589b'};
const reasons:Record<string,string>={NO_ACTIVE_PLACEMENT:'Không có vị trí đúng SKU còn hiệu lực tại kệ nguồn.',
  SHELF_SOURCE_CONFLICT:'Các nguồn quan sát tại kệ mâu thuẫn. Kiểm tra tại chỗ trước khi chuyển hàng.',
  HOLD_FOR_REVIEW:'Vị trí đang chờ đối chiếu.',
  NEED_SUFFICIENT_BALANCE:'Số dư cửa hàng không đủ hoặc chưa đáng tin.',NO_ACCESS:'Không tiếp cận được kệ.',
  DUPLICATE_TARGET:'SKU đã có vị trí tại kệ đích.'};
const collisions={OVERLAP:'Chồng lấn',OUTSIDE:'Vượt biên mô hình',WALL:'Chạm tường'};
const cameraText:Record<string,string>={GRAZING:'Nhìn dọc cạnh',OFFLINE:'Mất tín hiệu',OCCLUDED:'Bị che',OUTSIDE_RASTER:'Ngoài khung',
  OUTSIDE_MODEL:'Ngoài mô hình',VISIBLE_CANDIDATE:'Có thể thấy'};
function CompareMap({plan:v,layout:g,layer,shelf,title,pick,locations,scenario}:{
  plan:Plan;layout:Layout;layer:Layer;shelf:string;title:string;pick:(id:string)=>void;locations?:string[];scenario?:Result;
}) {
  const {coverage:c,reachability:a}=v;
  const ref=a.shelves.find(s=>s.shelfId===shelf);
  const masks=layer==='access'?[{color:colors.inaccessible,runs:a.unreachable}]:layer==='cameras'?
    [{color:colors.visible,runs:c.visible},{color:colors.occluded,runs:c.occluded},{color:colors.unknown,runs:c.unknown}]:[];
  const preview:LayoutPreview={
    gridStep:v.grid.step,route:layer==='access'?ref?.route??[]:[],masks,collisionIds:v.collisions.flatMap(x=>x.objects),
    cameras:v.cameras.map(x=>({id:x.cameraId,label:g.cameras.find(b=>b.cameraId===x.cameraId)!.name,
      position:x.center,footprint:x.footprint})),
    furnishings:v.boxes.map(x=>({id:x.id,kind:x.kind,label:x.label,bounds:x.rect})),
  };
  const markers:ShelfMarkers={};
  if(locations) for(const key of locations)markers[key]={symbol:'P',color:'#2b57a3',label:'Có vị trí SKU'};
  const name=(id:string)=>v.boxes.find(b=>b.id===id)?.label??id;
  return <article className="iv-panel iv-map st-map st-preview">
    <div className="st-row st-between"><h3>{title}</h3>
      <Status tone={v.collisions.length?'danger':'neutral'}>{v.collisions.length?v.collisions.length+' va chạm':'Chưa thấy va chạm'}</Status></div>
    {scenario && <>
      <p>{Object.entries(scenario.input).filter(([key])=>key!=='scenario').map(([key,value])=>
        [label[key]??key,typeof value==='number'?fmt(value):g.cameras.find(c=>c.cameraId===value)?.name??name(value)].filter(Boolean).join(' ')).join(' · ')||
        'Giả định cố định của kịch bản'}</p>
      <StockImpact result={scenario} layout={g}/>
    </>}
    <PlanView context={g.scene} geometry={g.display} preview={preview} selected={{kind:'fixture',id:shelf,source:'synthetic'}}
      shelfMarkers={markers} layers={{modelUnits:true,heat:false,people:false,routes:false,coverage:layer==='frustum',
        offline:v.cameras.filter(x=>!x.online).map(x=>x.cameraId)}}/>
    {v.collisions.map(row=><p role="alert" key={row.type+row.objects.join('/')} className="st-collision">
      <AlertTriangle size={15}/> {collisions[row.type]} · {row.objects.map(name).join(' / ')}</p>)}
    <div className="st-values">
      <div><span>Diện tích tiếp cận</span><b>{fmt(a.reachableArea)} đv²</b><small>Trong {fmt(a.walkableArea)} đv² có thể đi</small></div>
      <div><span>Ô nhìn thấy trên sàn trống</span><b>{c.visibleRatio===null?'Chưa rõ':fmt(c.visibleRatio*100)+'%'}</b>
        <small>{fmt(c.visibleCells)} / {fmt(c.freeCells)} ô</small></div>
    </div>
    <div className="st-facts">
      <span>Tâm mặt kệ có thể thấy</span><b>{c.visibleFaces} / {a.shelves.length}</b>
      <span>Ô bị che / ngoài tầm</span><b>{fmt(c.occludedCells)} / {fmt(c.unknownCells)}</b>
      <span>Kệ không tiếp cận được</span><b>{a.unreachableShelves}</b>
      <span>Đi đến lối ra</span><b>{!a.origins.length?'Chắn lối vào':a.exitAccessible?'Có đường':'Không có đường'}</b>
    </div>
    <div className="st-stack">{a.shelves.map(row=><button key={row.shelfId} className="st-place"
      aria-pressed={row.shelfId===shelf} onClick={()=>pick(row.shelfId)}>
      {name(row.shelfId)}<span>{row.reachable?fmt(row.distance)+' đv':row.reason?'Ngoài mô hình':'Bị chặn'}</span>
    </button>)}</div>
    <p>{ref?.visibility.map(v=>g.cameras.find(c=>c.cameraId===v.cameraId)?.name+' · '+cameraText[v.status]).join(' / ')}</p>
  </article>;
}

const options:Record<string,string[]>={S0:[],S1:['shelf','dx','dy'],S2:['shelf','angle'],S3:['sku','shelf','target'],
  S4:['camera','cx','cy'],S5:['camera'],S6:[],S7:[],S8:['sku','shelf','quantity'],S9:['shelf','dx','dy','camera','cx','cy']};
function values(scenario:string):Record<string,string>{
  return {scenario,shelf:scenario==='S3'?'featured-display':'essentials-shelf',target:'essentials-shelf',
    dx:'0',dy:'2.5',cx:'-2',cy:'0.5',angle:'90',camera:'synthetic-camera-b',quantity:'3',
    sku:scenario==='S3'?'VN-BANH-01':'VN-GAO-01'};
}
function fields(input:Record<string,string>):Query{
  return Object.fromEntries(['scenario',...options[input.scenario]].map(k=>[k,input[k]]));
}
const label:Record<string,string>={dx:'Dịch kệ theo X',dy:'Dịch kệ theo Y',cx:'Dịch camera theo X',cy:'Dịch camera theo Y',quantity:'Số chuyển',
  sku:'SKU',camera:'',shelf:'',target:'Đến',angle:'Góc xoay (°)'};
function Inputs({layout:g,snapshot:d,ready,apply}:{apply:(q:Query)=>void}&Props) {
  const [edit,set]=useState(()=>values('S1'));
  const choose=(k:string,v:string)=>set({...edit,[k]:v});
  const shelves=Object.fromEntries(g.shelves.map(s=>[s.shelfId,s.name]));
  const cam=g.cameras.find(c=>c.cameraId===edit.camera)!;
  const names=Object.fromEntries(Object.entries(ready.data.scenarioNames).map(([key,text])=>[key,key+' · '+text]));
  return <form className="st-scenario" onSubmit={e=>{e.preventDefault();apply(fields(edit));}}>
    <Filter label="Kịch bản" value={edit.scenario} values={names} onChange={scenario=>{
      const next=values(scenario);set(next);apply(fields(next));
    }}/>
    {options[edit.scenario].map(k=>{
      const select=(title:string,list:Record<string,string>)=><Filter key={k} label={title} value={edit[k]} values={list}
        onChange={v=>{
          if(k==='shelf' && edit.target===v)set({...edit,shelf:v,target:g.shelves.find(s=>s.shelfId!==v)!.shelfId});
          else choose(k,v);
        }}/>;
      if(k==='shelf')return select('Kệ nguồn',shelves);
      if(k==='target')return select('Kệ đích',Object.fromEntries(Object.entries(shelves).filter(([id])=>id!==edit.shelf)));
      if(k==='angle')return select('Góc xoay',{'90':'90°','180':'180°','270':'270°'});
      if(k==='sku')return select('Sản phẩm',Object.fromEntries(d.products.map(p=>[p.sku,p.name])));
      if(k==='camera')return select('Camera',Object.fromEntries(g.cameras.map(c=>[c.cameraId,c.name])));
      const axis=k.endsWith('x')?0:1;
      const extent=g.scene.layout.bounds[axis+2];
      const [min,max]=k==='quantity'?[1,100]:k.startsWith('c')?[-cam.position[axis],extent-cam.position[axis]]:[-extent,extent];
      return <label key={k}>{label[k]}<input type="number" required step={k==='quantity'?1:.1} min={min} max={max}
        value={edit[k]} onChange={e=>choose(k,e.target.value)}/></label>;
    })}
    {options[edit.scenario].length>0 && <Button variant="primary" type="submit">Áp dụng giả định</Button>}
  </form>;
}

function StockImpact({result:r,layout:g}:{result:Result;layout:Layout}){
  const i=r.inventory;
  if(!i)return null;
  const labels=(ids?:string[])=>ids?.map(id=>g.shelves.find(s=>s.shelfId===id)?.name).join(', ');
  return <article className="st-advice" data-state={i.status==='BLOCKED_EVIDENCE'?'conflict':'neutral'}>
    <b>{i.sku} · Số dư cửa hàng {i.storeOnHand===null?'chưa biết':fmt(i.storeOnHand)} · Tồn riêng tại kệ chưa biết</b>
    {i.reason?<p>{reasons[i.reason]} Chưa áp dụng thay đổi.</p>:i.displayDelta?
      <p>Giả định kho còn đủ và ngăn có chỗ. Chuyển {i.displayDelta} đơn vị lên {labels([i.sourceShelf])},
        số dư cửa hàng vẫn là {i.afterStoreOnHand}. Chưa xác nhận trạng thái sau bổ sung.</p>:
      <p>Vị trí trước · {labels(i.before)}. Sau · {labels(i.after)}. Dấu P đánh dấu vị trí SKU.
        Không chuyển quan sát cũ sang kệ mới.</p>}
  </article>;
}

export default function LayoutComparison(props:Props){
  const {snapshot:d,ready,layout:g}=props;
  const [input,apply]=useState<Query>(()=>fields(values('S1')));
  const [pinned,pin]=useState<Result|null>(null);
  const [layer,toggle]=useState<Layer>('access');
  const [shelf,pick]=useState('essentials-shelf');
  const q=useSpatial('simulation',{day:String(d.index),snapshot:d.snapshotId,...input},simulation,d.checksum,
    !d.retrospective,r=>sameRevision(r,ready) && r.snapshotId===d.snapshotId && r.data.replay.snapshotChecksum===d.checksum &&
      r.data.replay.day===d.index && r.data.input.scenario===input.scenario &&
      [r.data.baseline,r.data.derived].every(plan=>plan.cameras.every(c=>g.cameras.some(k=>k.cameraId===c.cameraId))));
  const r=q.data?.data;
  if(d.retrospective) return <p>Thoát hậu kiểm để mô phỏng.</p>;
  const saved=pinned?.replay.snapshotChecksum===d.checksum?pinned:null;
  return <div className="st-stack st-layout-review">
    <section className="iv-panel st-stack">
      <div className="st-row st-between"><h2>Bố trí và vùng quan sát · {asDate(d.date)}</h2>
        <Status tone="warning">Bản sao mô phỏng</Status></div>
      <Inputs {...props} apply={args=>{apply(args);if(args.shelf)pick(args.shelf);}}/>
      <p>Dịch chuyển theo đơn vị mô hình. X tăng sang phải, Y tăng lên trên. Thay đổi trường số rồi nhấn áp dụng.
        Sổ tồn kho và cấu hình camera gốc được giữ nguyên.</p>
    </section>
    {q.isError?<ErrorState error={q.error} onRetry={()=>void q.refetch()}/>:!r?<Loading label="Đang tính đường đi và tia nhìn…"/>:<>
      <div className="st-row st-between">
        <div className="st-group" role="group" aria-label="Lớp so sánh">{([['access','Tiếp cận'],['cameras','Che khuất'],
          ['frustum','Trường nhìn']] as const).map(([k,v])=><button key={k} aria-pressed={layer===k} onClick={()=>toggle(k)}>{v}</button>)}</div>
        <div className="st-row"><Button disabled={!r.geometryAdmissible || r.inventory?.status==='BLOCKED_EVIDENCE'||r.checksum===saved?.checksum}
          onClick={()=>pin(r)}><Bookmark size={16}/> Giữ phương án bên trái</Button>
          {saved && <Button onClick={()=>pin(null)}><RotateCcw size={16}/> Dùng mốc gốc</Button>}</div>
      </div>
      <p>{layer==='access'?' Tím đậm là đường từ lối vào đến kệ chọn. Vùng tím nhạt không tiếp cận được.':
          layer==='cameras'?' Xanh lam có góc nhìn sàn, nâu bị che, xám ngoài tầm.':' Đường đứt là giới hạn chiếu sàn trước che khuất.'}</p>
      <div className="st-plans">
        <CompareMap layout={g} plan={saved?.derived??r.baseline} layer={layer} shelf={shelf} pick={pick}
          title={saved?'Đã giữ · '+saved.input.scenario+' · '+saved.scenarioName:'S0 · Bố trí tham chiếu'}
          scenario={saved??undefined} locations={saved?saved.inventory?.after:r.inventory?.before}/>
        <CompareMap layout={g} plan={r.derived} layer={layer} shelf={shelf} pick={pick}
          title={r.input.scenario+' · '+r.scenarioName} scenario={r} locations={r.inventory?.after}/>
      </div>
      <details className="iv-panel st-trace"><summary>Phương pháp và phiên bản</summary>
        <p>Lưới {fmt(r.assumptions.grid)} đv, bốn hướng. Khoảng hở giả định {fmt(r.assumptions.clearance)} đv.
          Đích trước tâm mặt kệ {fmt(r.assumptions.approach)} đv. Tia cắt hộp tĩnh.
          Màu khu vực giữ theo bố trí gốc. Đây là phép so sánh hình học, không xác nhận an toàn hoặc doanh thu.</p>
        <p>Trạng thái nguồn <code>{r.replay.snapshotId}</code></p>
        <p>Hình học gốc <code>{r.baseline.geometryChecksum}</code></p>
        <p>Hình học phương án <code>{r.derived.geometryChecksum}</code></p>
        <p>Kết quả <code>{r.checksum}</code></p>
      </details>
    </>}
  </div>;
}
