import { lazy, Suspense, useRef, useState } from 'react';
import { Boxes, Camera, Crosshair, Layers, Store } from 'lucide-react';
import { StoreScene, type Selection } from '../../../scene/StoreScene';
import { Button, Empty, ErrorState, Loading, Status } from '../../../ui/primitives';
import { Filter } from '../Catalog';
import { asDate, offset, span, type Navigate, type Query } from '../contract';
import { readiness, revision, sameRevision, useSpatial, type Readiness } from './api';
import { layout, replay, type Layout } from './contracts';
import { layerName, mapMarkers, type Layer } from './presentation';
import { CameraPanel } from './CameraPanel';
import { Timeline } from './Timeline';
import { ProductPanel } from './ProductPanel';
import { WorkQueue } from './WorkQueue';
import './spatial.css';

type Props = {params:Query; navigate:Navigate};
type R12 = Props & {ready:Readiness; drawing:Layout};
const LayoutComparison=lazy(()=>import('./LayoutComparison'));

export default function TwinWorkspace(props:Props) {
  const ready=useSpatial('readiness',{},readiness);
  const r=ready.data;
  const drawing=useSpatial('geometry',{source:'r12',version:r?.geometryVersion},layout,r?revision(r):'',!!r,
    x=>!!r && sameRevision(x,r) && x.data.sourceReferences.includes(r.data.registry));
  if(ready.isError || drawing.isError) return <ErrorState error={ready.error??drawing.error}
    onRetry={()=>{void ready.refetch();if(r)void drawing.refetch();}}/>;
  if(!r || !drawing.data) return <Loading label="Đang kiểm tra sơ đồ, hình học và nguồn dữ liệu…"/>;
  return <StoreWorkspace key={revision(r)} ready={r} drawing={drawing.data.data} {...props}/>;
}

function StoreWorkspace({params,navigate,ready,drawing:g}:R12) {
  const [playing,play]=useState(false);
  const [reviewDay,review]=useState<{at:number;known:number}|null>(null);
  const [layer,setLayer]=useState<Layer>('availability');
  const [coverage,showCoverage]=useState(false);
  const [camera,setCamera]=useState(g.cameras[0].cameraId);
  const [view,setView]=useState<'2d'|'3d'>(params.spView==='3d'?'3d':'2d');
  const map=useRef<HTMLElement>(null);
  const {days,firstDay,scenario}=ready.data;
  const day=Number(params.spDay??'1');
  const valid=Number.isInteger(day) && day>=0 && day<days && (params.spDay===undefined||String(day)===params.spDay);
  const known=reviewDay?.at===day?reviewDay.known:day;
  const retro=known>day;
  const response=useSpatial('inventory',{day:String(day),known:retro?String(known):undefined,review:retro?'1':undefined},
    replay,revision(ready),valid,r=>sameRevision(r,ready) && r.data.index===day && r.data.totalDays===days &&
    r.data.firstDay===firstDay && r.data.date===offset(firstDay,day) && r.data.knownAt===offset(firstDay,known) &&
    r.data.sourceReferences.includes(scenario) && r.data.floorId===g.floorId && r.data.products.every(p=>
      p.locations.every(l=>!l.placement || g.shelves.some(s=>s.shelfId===l.placement?.shelfId &&
        s.zoneId===l.placement.zoneId && s.compartments.includes(l.placement.compartmentId)))));
  const d=response.isError?undefined:response.data?.data;
  const seek=(i:number)=>{review(null);navigate({spDay:String(i)});};
  const sku=params.spSku??'VN-GAO-01';
  const selectionId=params.spFocus??'essentials-shelf';
  const {scene,display,shelves,cameras}=g;
  const fixture=display.furnishings.find(f=>f.id===selectionId);
  const zone=scene.layout.zones.find(z=>z.id===selectionId || z.id===fixture?.zoneId);
  const cam=cameras.find(c=>c.cameraId===selectionId);
  const selected:Selection|null=fixture?{kind:'fixture',id:fixture.id,source:'synthetic'}:cam?
    {kind:'camera',id:cam.cameraId,source:'synthetic'}:zone?{kind:'zone',id:zone.id,source:'synthetic'}:null;
  const pendingSku=d?.products.find(p=>p.sku===sku && p.locations.every(l=>!l.placement));
  const rows=d?.products.flatMap(p=>p.locations.flatMap(l=>
    (fixture?l.placement?.shelfId===fixture.id:zone?l.placement?.zoneId===zone.id:
      selectionId==='unbound' && p.sku===sku && !l.placement)?[{p,l}]:[]))??[];
  const active=rows.find(({p})=>p.sku===sku)??rows[0];
  const changeFocus=(focus:string,product?:string)=>{
    play(false);
    if(cameras.some(c=>c.cameraId===focus))setCamera(focus);
    navigate({spFocus:focus,spSku:product??sku});
  };
  const choose=(product:string,shelfId?:string)=>changeFocus(shelfId??'unbound',product);
  const chooseSku=(product:string)=>{
    const p=d?.products.find(p=>p.sku===product);
    const row=p?.locations.find(l=>l.placement?.shelfId===fixture?.id)??p?.locations[0];
    choose(product,row?.placement?.shelfId);
  };
  const markers=mapMarkers(d,g,layer,cam?.cameraId??camera);
  const legend=[...new Map(Object.values(markers).map(m=>[m.label,m])).values()];
  const focusShelf=shelves.find(s=>s.shelfId===fixture?.id);
  const online=!!d && !d.disconnected.length;
  const simulation=params.spMode==='simulation';
  if(!valid) return <Empty title="Ngày xem không hợp lệ" action={<Button onClick={()=>seek(0)}>Về ngày đầu</Button>}/>;
  return <div className="st-root" data-snapshot={d?.snapshotId}>
    <header className="st-row st-between st-heading">
      <div><h2><Store size={20}/> Cửa hàng R12 <Status tone="warning">Dữ liệu tổng hợp</Status></h2>
        <p>{g.floorId} · Phiên {ready.sessionId} · Chưa kiểm chứng vật lý</p></div>
      <div className="st-row">
        <Button variant="primary" disabled={!simulation && (!d || retro)} onClick={()=>{
          review(null);play(false);navigate({spMode:simulation?undefined:'simulation'},true);
        }}>{simulation?'Về phát lại':'Thử bố trí'}</Button>
        <Button onClick={()=>navigate({tab:'shopmap'},true)}>ShopMap · Site03</Button>
        <Button onClick={()=>navigate({tab:'motion'},true)}>Góc quay thực</Button>
        <Button onClick={()=>navigate({tab:'collect'},true)}>Chuẩn bị pilot</Button>
        <Button onClick={()=>navigate({tab:'shelf',photo:'tray-apple'},true)}><Camera size={16}/> Ảnh AgriShelf</Button>
        <Button onClick={()=>navigate({tab:'spatial'},true)}>Về sổ công khai</Button>
      </div>
    </header>
    {simulation ? response.isError?<ErrorState error={response.error} onRetry={()=>void response.refetch()}/>:
      !d?<Loading label="Đang nạp mốc mô phỏng…"/>:<Suspense fallback={<Loading label="Đang mở mô phỏng…"/>}>
        <LayoutComparison key={d.checksum} ready={ready} layout={g} snapshot={d}/>
      </Suspense>:<>
    <div className="st-layout">
      <section className="iv-panel iv-map st-map" ref={map} aria-label="Bản sao số R12">
        <div className="st-row st-between st-view">
          <div className="st-row"><div className="view-toggle" role="group" aria-label="Góc nhìn">
            {(['2d','3d'] as const).map(v=><button key={v} aria-pressed={view===v}
              onClick={()=>{setView(v);navigate({spView:v});}}>{v.toUpperCase()}</button>)}
          </div>
          <label className="iv-check"><input type="checkbox" checked={coverage} onChange={e=>showCoverage(e.target.checked)}/> Vùng camera</label></div>
          <label className="st-layer"><Layers size={15}/><select aria-label="Lớp hiển thị" value={layer}
            onChange={e=>setLayer(e.target.value as Layer)}>
            {Object.entries(layerName).map(([k,text])=><option key={k} value={k}>{text}</option>)}
          </select></label>
        </div>
        <div className="st-filters">
          <Filter label="Khu vực" empty="Chọn khu vực" value={zone?.id}
            values={Object.fromEntries(scene.layout.zones.map(z=>[z.id,z.label]))} onChange={value=>changeFocus(value||'all')}/>
          <Filter label="Kệ" empty="Chọn kệ" value={focusShelf?.shelfId}
            values={Object.fromEntries(shelves.map(s=>[s.shelfId,s.name]))} onChange={value=>changeFocus(value||'all')}/>
          <Filter label="Sản phẩm" empty="Chọn SKU" value={active?.p.sku}
            values={Object.fromEntries(d?.products.map(p=>[p.sku,p.name])??[])} onChange={v=>v?chooseSku(v):changeFocus('all')}/>
        </div>
        <StoreScene context={scene} geometry={display} selected={selected} shelfMarkers={markers}
          layers={{coverage:!!d && coverage,people:false,routes:false,heat:false,modelUnits:true,
            offline:d?.disconnected??cameras.map(c=>c.cameraId)}} view={view}
          onSelect={s=>changeFocus(s?.id??'all')} compact/>
        <div className="iv-key" aria-label="Chú giải">
          {legend.map(m=><span key={m.label}><b className="iv-sign" style={{background:m.color}}>{m.symbol}</b>{m.label}</span>)}
          {!legend.length && d && <span>{layer==='none'?'Đã ẩn tín hiệu kệ':'Không có dấu tại kệ ở mốc này'}</span>}
        </div>
        <div className="st-row st-between st-camera-choices">
          {cameras.map((c,i)=><button key={c.cameraId} aria-pressed={cam?.cameraId===c.cameraId}
            onClick={()=>changeFocus(c.cameraId)}><Camera size={15}/>CAM {i+1}
            {d?.disconnected.includes(c.cameraId)?' · Mất tín hiệu':''}</button>)}
          {d && <Status tone={online?'neutral':'warning'}>{cameras.length-d.disconnected.length}/{cameras.length} camera theo kịch bản</Status>}
        </div>
        {layer==='camera' && <p>Kiểm tra tâm mặt kệ từ {cameras.find(c=>c.cameraId===camera)?.name}. Chọn camera để đổi góc.</p>}
        <Timeline ready={ready} day={day} known={known} data={d} failed={response.isError} playing={playing} play={play}
          setKnown={k=>review(k===null?null:{at:day,known:k})} seek={seek}/>
      </section>
      <aside className="st-stack" aria-label="Đối tượng đang chọn">
        {response.isError?<ErrorState error={response.error} onRetry={()=>void response.refetch()}/>:
          !d?<Loading label="Đang xác minh trạng thái…"/>:cam?
          <CameraPanel key={cam.cameraId} layout={g} ready={ready} camera={cam}
            offline={d.disconnected.includes(cam.cameraId)} select={changeFocus}/>:<>
            <div className="st-row st-between st-selection"><h3><Crosshair size={15}/>{fixture?.label??zone?.label??
              (selectionId==='unbound'?'Chưa có kệ':'Chọn kệ trên bản đồ')}</h3><small>{asDate(d.date)}</small></div>
            {rows.length>1 && <div className="st-group" role="group" aria-label="Sản phẩm tại vị trí">
              {rows.map(({p,l})=><button key={l.assessmentId} aria-pressed={active?.l===l}
                onClick={()=>choose(p.sku,l.placement?.shelfId)}>{p.name}</button>)}</div>}
            {active?<ProductPanel key={active.p.sku} data={d} layout={g} product={active.p} location={active.l} choose={choose}
              camera={changeFocus} seek={i=>{play(false);seek(i);}}/>:
              <div className="iv-panel st-stack"><h3><Boxes size={17}/> Chưa có vị trí sản phẩm phù hợp</h3>
                <p>Không thể suy ra kệ trống từ việc thiếu ánh xạ. Chọn một SKU để xem trạng thái của nó.</p>
                {d.products.map(p=><button className="st-place" key={p.sku} onClick={()=>chooseSku(p.sku)}>
                  {p.name}<span>{p.locations.some(l=>l.placement)?'Xem vị trí':'Chưa gắn kệ'}</span></button>)}
              </div>}
            {pendingSku && active && active.p!==pendingSku && <Button onClick={()=>chooseSku(sku)}>Xem {pendingSku.name} chưa gắn kệ</Button>}
          </>}
      </aside>
    </div>
    {d && <WorkQueue data={d} layout={g} open={i=>{
      const q=d.queue[i].decision;
      const at=span(firstDay,q.businessDate);
      play(false);review(q.retrospective?{at,known:span(firstDay,q.knowledgeCutoff)}:null);
      navigate({spDay:String(at),spFocus:q.shelfId??'unbound',spSku:q.sku});
      map.current?.scrollIntoView({block:'start'});
    }}/>}
    <details className="iv-panel st-trace"><summary>Nguồn hình học và giới hạn quan sát</summary>
      <p>{g.coordinateFrame} · {ready.geometryVersion} · {g.reconstructionVersion}</p>
      <p>Sơ đồ và chiều cao là giả định của R12. Màu nền chỉ phân khu. Vùng phủ sàn chưa tính che khuất.
        Một ký hiệu trên kệ tóm tắt các SKU tại đó, ưu tiên mâu thuẫn. Tồn kho, tín hiệu và công việc chỉ để diễn tập.</p>
      <p>Phiên này không có dữ liệu khách hoặc hành trình cùng đồng hồ ngày. Không hiển thị mật độ hay luồng di chuyển.</p>
      <p>SHA-256 bản đồ <code>{g.mapChecksum}</code></p>
    </details>
    </>}
  </div>;
}
