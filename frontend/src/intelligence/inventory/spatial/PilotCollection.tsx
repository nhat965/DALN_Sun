import { useState } from 'react';
import { z } from 'zod';
import { ClipboardCheck, Download, Plus, Trash2 } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../../ui/primitives';
import { type Navigate, type Query } from '../contract';
import { count, hash, header, id, useSpatial } from './api';
import './spatial.css';
import './pilot.css';

const metadata=header.extend({sourceMode:z.literal('metadata'),storeId:z.null(),datasetId:z.null(),
  evidenceStatus:z.literal('UNBOUND'),sourceRevision:z.literal('pilot-handoff-metadata-1.0.0')});
const labels={UNKNOWN:'Chưa có số liệu',INCOMPLETE:'Cần bổ sung',REVIEW:'Cần đối chiếu',BLOCKED:'Đang khóa',TARGET_MET:'Đủ số ảnh'};
const assessment=metadata.extend({data:z.object({
  assessmentId:hash,privateRowsRead:z.literal(0),authorizationStatus:z.literal('BLOCKED_PREFLIGHT'),
  inventoryJoinAllowed:z.literal(false),cameraUseAllowed:z.literal(false),scaleVerified:z.literal(false),
  checklist:z.array(z.object({id,label:id,detail:z.string().max(512),state:z.enum(['UNKNOWN','INCOMPLETE','REVIEW','BLOCKED','TARGET_MET'])})),
  fields:z.array(z.object({key:id,label:id,max:count})),zoneNeeds:z.array(id),
  validation:z.array(z.object({id,label:id,requires:z.array(id)})),
  gate:z.object({status:z.literal('BLOCKED'),materialized:z.literal(false),blockers:z.array(id)}),
})});
const kit=metadata.extend({data:z.object({guide:z.string().max(64000),manifest:z.record(id,z.unknown()),plan:z.record(id,z.unknown()),
  csv:z.array(z.object({name:z.string().regex(/^[a-z_]+\.csv$/),rule:id,header:z.string().regex(/^[a-zA-Z,]+\r\n$/)})).length(13)})});

function DownloadSheet({name,content,label}:{name:string;content:string;label?:string}){
  return <button className="iv-link" onClick={()=>{
    const blob=new Blob([content],{type:name.endsWith('.csv')?'text/csv;charset=utf-8':'text/plain;charset=utf-8'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob);
    a.download=name;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }}><Download size={15}/>{label??name}</button>;
}

function CollectionKit(){
  const q=useSpatial('templates',{},kit);
  if(q.isError)return <ErrorState error={q.error} onRetry={()=>void q.refetch()}/>;
  const d=q.data?.data;
  if(!d)return <Loading label="Đang đọc biểu mẫu…"/>;
  return <div className="iv-panel st-stack st-templates">
    <h3>Biểu mẫu trống</h3>
    <p>Chỉ tải xuống. Giữ tệp đã điền ngoài mã nguồn và ngoài cuộc trò chuyện.</p>
    <div className="st-row">
      <DownloadSheet name="README.md" label="Từ điển cột và ví dụ" content={d.guide}/>
      <DownloadSheet name="store_manifest.json" content={JSON.stringify(d.manifest,null,2)}/>
      <DownloadSheet name="capture_plan.json" content={JSON.stringify(d.plan,null,2)}/>
    </div>
    <div className="st-sheet-list">{d.csv.map(s=><div key={s.name}>
      <DownloadSheet name={s.name} content={s.header}/><p>{s.rule}</p>
    </div>)}</div>
  </div>;
}

type Zone={images:string;linked:string};
const newZone=():Zone=>({images:'',linked:''});
export default function PilotCollection({navigate}:{navigate:Navigate}){
  const [values,set]=useState<Query>({});
  const [areas,zones]=useState<Zone[]>([newZone()]);
  const [sent,submit]=useState<Query>({});
  const [modified,dirty]=useState(false);
  const catalog=useSpatial('pilot',{},assessment);
  const answer=useSpatial('pilot',sent,assessment,'collection',Object.keys(sent).length>0);
  const check=Object.keys(sent).length?answer:catalog;
  const d=check.data?.data;
  if(catalog.isError)return <ErrorState error={catalog.error} onRetry={()=>void catalog.refetch()}/>;
  if(!catalog.data)return <Loading label="Đang kiểm tra quy tắc thu thập…"/>;
  const edit=(z:Zone[])=>{zones(z);dirty(true);};
  return <div className="st-root st-stack">
    <header className="st-heading st-row st-between">
      <div><h2><ClipboardCheck size={20}/> Chuẩn bị một cửa hàng <Status tone="warning">Chưa kết nối</Status></h2>
        <p>Chỉ nhập số tổng hợp. Không gửi ảnh, dữ liệu cá nhân hoặc giao dịch lên biểu mẫu này.</p></div>
      <div className="st-row"><Button onClick={()=>navigate({tab:'shopmap'},true)}>ShopMap · Site03</Button>
        <Button onClick={()=>navigate({tab:'capture'},true)}>Kiểm tra bộ ảnh</Button>
        <Button onClick={()=>navigate({tab:'twin'},true)}>Bản sao số R12</Button></div>
    </header>
    <div className="st-layout">
      <section className="iv-panel st-stack">
        <h3>Kiểm kê dữ liệu</h3>
        <p>Mục tiêu khởi đầu là 15–20 ảnh, 2–4 camera nếu có, 3–5 kệ, 20–50 SKU và 30–60 ngày sổ.
          Có thể kiểm tra từng phần. Bỏ trống khi chưa biết.</p>
        <form className="st-stack st-collection" onSubmit={e=>{
          e.preventDefault();
          const query=Object.fromEntries(Object.entries(values).filter(([,v])=>!!v));
          if(areas.some(z=>z.images||z.linked))query.zones=areas.map(z=>(z.images||'x')+'-'+(z.linked||'x')).join(',');
          submit(query);dirty(false);
        }}>
          <div className="st-field-list">{catalog.data.data.fields.map(f=>
            <label key={f.key}>{f.label}<input type="number" value={values[f.key]??''} min={0} max={f.max} step={1}
              onChange={e=>{set({...values,[f.key]:e.target.value});dirty(true);}}/></label>)}</div>
          <h3>Độ phủ theo vùng</h3>
          <p>Đặt tên vùng trên sổ riêng theo thứ tự Z1, Z2… Một ảnh có thể bao quát nhiều vùng.</p>
          {areas.map((z,i)=><div key={i} className="st-collect-zone">
            {(['images','linked'] as const).map(k=><label key={k}>{'Z'+(i+1)+(k==='images'?' · Số ảnh':' · Góc đã nối')}
              <input type="number" min={0} max={32} step={1} value={z[k]}
                onChange={e=>edit(areas.map((row,j)=>i===j?{...row,[k]:e.target.value}:row))}/></label>)}
            <Button aria-label={'Bỏ vùng Z'+(i+1)} onClick={()=>edit(areas.filter((_,j)=>i!==j))} type="button"><Trash2 size={16}/></Button>
          </div>)}
          <div className="st-row"><Button type="button" disabled={areas.length>=12} onClick={()=>edit([...areas,newZone()])}>
            <Plus size={15}/> Thêm vùng</Button>
            <Button variant="primary" type="submit">Kiểm tra dữ liệu</Button>
            <Button type="button" onClick={()=>{set({});zones([newZone()]);submit({});dirty(false);}}>Đặt lại</Button></div>
        </form>
        <details className="st-trace"><summary>Thứ tự chụp đề xuất</summary>
          <ol><li>Chụp cửa, lối vào và góc đối diện. Giữ máy ổn định, cùng mức thu phóng.</li>
            <li>Bước ngang và giữ phần ảnh chung. Chụp hai đầu lối và mặt kệ từ ba góc.</li>
            <li>Đo đoạn chuẩn và một đoạn đối chứng riêng. Ghi đơn vị, độ bất định và mốc ảnh.</li>
            <li>Tránh người, màn hình, gương và hóa đơn. Kiểm tra ảnh trùng và ảnh nhòe trước khi rời đi.</li></ol>
        </details>
      </section>
      <aside className="iv-panel st-stack" aria-live="polite">
        <h3>Việc cần chuẩn bị</h3>
        <p>Không cấp quyền dùng camera hoặc ghép tồn kho. Chưa kiểm tra đồng bộ, tỷ lệ và bằng chứng hiện trường.</p>
        {modified?<p>Đã thay đổi số liệu. Nhấn kiểm tra để cập nhật.</p>:check.isError?
          <><p role="alert">Kiểm tra số ảnh đã nối, ảnh khác nhau, tổng ảnh và số mã đã gắn vị trí.</p>
            <Button onClick={()=>void check.refetch()}>Thử lại</Button></>:!d?<Loading label="Đang kiểm tra…"/>:<>
          {d.zoneNeeds.length>0 && <p className="st-advice" data-state="conflict">Cần chụp bổ sung hoặc đối chiếu tại {d.zoneNeeds.join(', ')}.</p>}
          {d.checklist.map(c=><div key={c.id} className="st-check-row">
            <div className="st-row st-between"><b>{c.label}</b><Status tone={['BLOCKED','INCOMPLETE'].includes(c.state)?'warning':'neutral'}>
              {labels[c.state]}</Status></div><p>{c.detail}</p>
          </div>)}
          <details className="st-trace"><summary>Điều kiện tiếp nhận</summary>
            {d.validation.map(g=><p key={g.id}><b>{g.label}</b> · {g.requires.join(', ')}</p>)}
            <p>{d.gate.blockers.join(' · ')}</p>
          </details>
        </>}
      </aside>
    </div>
    <CollectionKit/>
  </div>;
}
