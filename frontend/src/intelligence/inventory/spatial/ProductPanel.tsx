import { useState } from 'react';
import { CircleAlert, ClipboardCheck, History, Layers, PackageOpen, Truck } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../../ui/primitives';
import { asDate, fmt } from '../contract';
import { useSpatial } from './api';
import { demand, type Layout, type Location, type Product, type Snapshot } from './contracts';
import { missing, priority, stateName } from './presentation';

type Props = {
  product: Product; location: Location; layout:Layout; data:Snapshot;
  choose:(sku:string,shelfId?:string)=>void; camera:(id:string)=>void; seek:(day:number)=>void;
};
const quality:Record<string,string> = {OBSERVED:'Sổ cùng ngày', STALE:'Sổ đã cũ', CONFLICT:'Sổ mâu thuẫn'};
const noCount = 'Chưa biết';
const quantity = (n:number|null)=>n===null?noCount:fmt(n);
function Delivery({product:p,data}:Pick<Props,'product'|'data'>) {
  const [options,setOptions]=useState({quantity:'6',dailyDemand:'1',leadTime:'1'});
  const [input,setInput]=useState(options);
  const result=useSpatial('replenishment',{day:String(data.index),snapshot:data.snapshotId,sku:p.sku,...options},
    demand,data.checksum,!data.retrospective,r=>r.snapshotId===data.snapshotId && r.timestamp===data.date &&
      r.storeId===data.storeId && r.geometryVersion===data.geometryVersion &&
      (r.data.status==='BLOCKED_EVIDENCE' || (r.data.productId===p.sku && r.data.snapshotId===p.inventory.snapshotId &&
        r.data.snapshotChecksum===p.inventory.checksum)));
  const sample=result.data?.data;
  if(data.retrospective) return <p>Thoát hậu kiểm để mô phỏng từ số dư đã biết tại ngày xem.</p>;
  if(sample?.status==='BLOCKED_EVIDENCE') return <p>Thiếu số dư hiện hành đủ tin cậy để mô phỏng.</p>;
  return <div className="st-stack">
    <p>So sánh hai lịch giao trong 7 ngày, cùng số dư khởi điểm. Nhu cầu là giả định nhập tay.</p>
    <form onSubmit={e=>{e.preventDefault();setOptions({...input});}}>
      <div className="st-numeric">{([['quantity','Hàng đặt',1,100],['dailyDemand','Nhu cầu/ngày',0,20],
        ['leadTime','Ngày chờ',1,7]] as const).map(([k,label,min,max])=>
        <label key={k}>{label}<input type="number" required min={min} max={max} step="1" value={input[k]}
          onChange={e=>setInput({...input,[k]:e.target.value})}/></label>)}</div>
      <Button type="submit" variant="primary">So sánh lịch giao</Button>
    </form>
    {result.isError?<ErrorState error={result.error} onRetry={()=>void result.refetch()}/>:!sample?
      <Loading label="Đang mô phỏng…"/>:<div aria-live="polite">
        <p>Đặt {options.quantity} đơn vị · Giả định bán {options.dailyDemand} đơn vị mỗi ngày</p>
        {sample.runs.map(s=><div key={s.id} className="iv-pair"><span>Giao sau {s.lead} ngày</span>
          <b>Còn {fmt(s.endingStock)} · Thiếu {fmt(s.unmet)}</b></div>)}
        <p>Không tạo đơn hàng hay sửa sổ gốc.</p>
      </div>}
  </div>;
}

function HistoryView({product:p,layout,seek}:Pick<Props,'product'|'layout'|'seek'>) {
  const f=p.inventory.forecast;
  return <div className="st-stack">
    <div className="st-list" aria-label="Số dư đã biết theo ngày">{p.history.map((h,i)=>
      <button type="button" key={h.day} onClick={()=>seek(i)} aria-current={i===p.history.length-1?'date':undefined}>
        <b>{asDate(h.day)}</b><span>Tồn {quantity(h.stock)} · Bán {quantity(h.sales)}</span>
        <small>{h.locations.map(l=>(layout.shelves.find(s=>s.shelfId===l.shelfId)?.name??'Chưa gắn')+' · '+
          (stateName[l.status]??noCount)).join(' / ')}</small>
      </button>)}</div>
    <h3>Dự báo từ sổ cửa hàng</h3>
    <p>{f.salesEstimate===null?'Chưa đủ số kỳ bán hàng để ước lượng.':
      'Ước tính '+fmt(f.salesEstimate)+' đơn vị trong '+f.policy.horizon+' ngày.'} Có {f.observations} kỳ ghi nhận bán hàng.
      {f.riskProbability===null?' Chưa có xác suất thiếu hàng.':' Rủi ro '+fmt(f.riskProbability*100)+'%.'}</p>
  </div>;
}

function Lineage({location:l,data,product:p}:Pick<Props,'location'|'data'|'product'>) {
  const {placement:m,view:v,decision:q}=l;
  return <div className="st-stack st-trace">
    <p>{data.storeId} · {data.floorId} · {data.sessionId}</p>
    {m && <p>Mã vị trí <code>{m.placementId}</code> · {m.shelfId} / {m.compartmentId}<br/>
      Hiệu lực từ {asDate(m.effectiveFrom)} {m.effectiveTo?'đến trước '+asDate(m.effectiveTo):'đến khi thay đổi'}.
      Tiếp nhận {asDate(m.availableAt)}.</p>}
    <h3>Quan sát đã dùng</h3>
    {v?.observations.length ? v.observations.map(o=><article key={o.observationId}>
      <b>{o.sourceId==='manual'?'Kiểm tra thủ công giả định':o.sourceId} · {stateName[o.shelfAvailability]}</b>
      <p>Ngày {asDate(o.timestamp)} · Nhận {asDate(o.availableAt)}</p>
      {o.imageRegion && <p>Vùng ảnh mô hình (px) · {o.imageRegion.map(a=>fmt(a,1)).join(', ')}</p>}
      <code>{o.observationId}</code>
    </article>):<p>Chưa có quan sát phù hợp ở mốc này.</p>}
    {v?.lastObservation && <p>Lần ghi nhận trước · {asDate(v.lastObservation.timestamp)} · {v.lastObservation.sourceIds.join(', ')}
      <br/>{stateName[v.lastObservation.availability]??noCount}. Dữ liệu lịch sử.</p>}
    <p>Độ tin cậy {v?.confidence==null?'chưa được xác minh':fmt(v.confidence)}.</p>
    <h3>Đối chiếu bằng chứng</h3>
    <p>Còn thiếu {l.explanation.missing.map(k=>missing[k]??k).join(', ')}.</p>
    {q && <><p>Quyết định lúc {asDate(q.createdEventTime)} cho ngày {asDate(q.businessDate)}. {l.explanation.priorityReason}</p>
      <p>Mã nguồn dùng trong quyết định</p>{q.evidenceReferences.map(ref=><code key={ref}>{ref}</code>)}</>}
    <details><summary>Mã phiên bản và tham chiếu</summary>
      <p>Hình học · {data.geometryVersion}<br/>Ánh xạ · {data.mappingVersion}<br/>Hiệu chuẩn · {data.calibrationVersion}</p>
      {[data.snapshotId,p.inventory.snapshotId,l.bindingId,q?.decisionId,l.alert?.alertId,l.workItem?.workItemId]
        .map(id=>id && <code key={id}>{id}</code>)}
    </details>
  </div>;
}

export function ProductPanel(props:Props) {
  const {product:p,location:l,layout,data,choose,camera}=props;
  const {view:v,placement:m,decision:q,explanation:e}=l;
  const [tab,change]=useState('decision');
  const shelf=layout.shelves.find(s=>s.shelfId===m?.shelfId);
  const zone=layout.scene.layout.zones.find(z=>z.id===shelf?.zoneId);
  const work=data.queue.filter(i=>i.decision.sku===p.sku && i.decision.shelfId===(shelf?.shelfId??null));
  return <section className="iv-panel st-stack st-product" aria-label="Chi tiết sản phẩm">
    <div className="st-row st-between"><h2><PackageOpen size={19}/>{p.name}</h2>
      <Status tone={l.conflict?'danger':q?'warning':'neutral'}>{l.conflict?'Mâu thuẫn':q?priority[q.priority]:'Theo dõi'}</Status></div>
    <p>{p.sku} · {zone?.label??'Chưa gắn vị trí'}{m?' · Ngăn trưng bày':''}</p>
    <div className="st-values">
      <div><span>Tồn toàn cửa hàng</span><b>{quantity(p.inventory.onHand)}</b>
        <small>{quality[p.inventory.sourceQuality]??'Chưa xác định'}{p.inventory.lastObservation?' · '+asDate(p.inventory.lastObservation):''}</small></div>
      <div><span>Tại ngăn này</span><b>{v?stateName[v.status]:'Chưa gắn'}</b>
        <small>{v?.visibleObjectCount!=null?'Thấy '+fmt(v.visibleObjectCount)+' sản phẩm':'Chưa có số đếm'}</small></div>
    </div>
    <div className="st-group" role="group" aria-label="Nội dung sản phẩm">
      {([['decision','Xử lý',ClipboardCheck],['evidence','Bằng chứng',Layers],['history','Lịch sử',History],
        ['delivery','Nhập hàng',Truck]] as const).map(([id,label,Icon])=>
        <button key={id} aria-pressed={tab===id} onClick={()=>change(id)}><Icon size={15}/>{label}</button>)}
    </div>
    {tab==='evidence'?<Lineage {...props}/>:tab==='history'?<HistoryView {...props}/>:tab==='delivery'?
      <Delivery {...props}/>:<>
      <article className="st-advice" data-state={l.conflict?'conflict':q?'action':'neutral'}>
        <b>{e.why}</b><p>{e.next}</p>
        {q && <small>{e.priorityReason}</small>}
      </article>
      {v && <div className="st-facts">
        <span>Quan sát gần nhất</span><b>{v.lastObservedAt?asDate(v.lastObservedAt):'Chưa có'}</b>
        <span>Tồn thực tại kệ</span><b>{quantity(v.shelfOnHand)}</b>
        <span>Góc nhìn dự kiến</span><div>{v.candidates.length?v.candidates.map(id=><button key={id} className="iv-link"
          onClick={()=>camera(id)}>{layout.cameras.find(c=>c.cameraId===id)?.name}{data.disconnected.includes(id)?' · Mất tín hiệu':''}</button>):'Chưa rõ'}</div>
      </div>}
      <p><b>Điều kiện đánh giá lại</b> · {e.changes}</p>
      {!!work.length && <details className="st-work-summary"><summary><CircleAlert size={16}/>{work.length} việc đang mở tại vị trí này</summary>
        {work.map(r=><p key={r.workItem.workItemId}>{asDate(r.opened)} · {r.decision.recommendation}
          <br/><code>{r.workItem.workItemId}</code></p>)}</details>}
      <div className="st-stack">
        <h3>Vị trí của {p.name.toLocaleLowerCase('vi-VN')}</h3>
        {p.locations.map(r=>r.placement && <button type="button" key={r.assessmentId} className="st-place"
          aria-pressed={r.placement.placementId===m?.placementId} onClick={()=>choose(p.sku,r.placement!.shelfId)}>
          {layout.shelves.find(s=>s.shelfId===r.placement?.shelfId)?.name}
          <span>{stateName[r.view?.status??'UNKNOWN']}</span></button>)}
        <p>{shelf?'Số dư cửa hàng chỉ tính một lần. Chưa có phân bổ tồn cho từng kệ.':'Chưa có vị trí đủ bằng chứng tại ngày xem.'}</p>
      </div>
    </>}
  </section>;
}
