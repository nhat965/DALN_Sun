import { useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { asDate } from '../contract';
import { priority } from './presentation';
import type { Layout, Snapshot } from './contracts';

export function WorkQueue({data:d,layout,open}:{
  data:Snapshot;layout:Layout;open:(i:number)=>void;
}) {
  const [current,filter]=useState(false);
  const rows=d.queue.map((q,i)=>({q,i})).filter(({q})=>!current||q.active).reverse();
  return <section className="iv-panel st-stack">
    <div className="st-row st-between"><h2><ClipboardList size={18}/>Việc kiểm tra còn mở · {d.queue.length}</h2>
      <label className="iv-check"><input type="checkbox" checked={current} onChange={e=>filter(e.target.checked)}/> Chỉ việc có tín hiệu hôm nay</label>
    </div>
    <p>Chọn một việc để xem lại ngày phát hiện. Chưa phân công. Tín hiệu mới không tự đóng việc cũ.</p>
    {!rows.length?<p>Không có việc phù hợp tại mốc này.</p>:<div className="st-work-list">
      {rows.map(({q,i})=>{
        const shelf=layout.shelves.find(s=>s.shelfId===q.decision.shelfId);
        const product=d.products.find(p=>p.sku===q.decision.sku);
        return <button key={q.workItem.workItemId} onClick={()=>open(i)}>
          <span>{asDate(q.opened)}<small>{q.active?'Có tín hiệu':'Đã mở trước đó'}</small></span>
          <b>{product?.name}<small>{shelf?.name??'Chưa gắn kệ'}</small></b>
          <span>{q.decision.recommendation}<small>{priority[q.decision.priority]} · {q.occurrences} lần ghi nhận</small></span>
        </button>;
      })}
    </div>}
  </section>;
}
