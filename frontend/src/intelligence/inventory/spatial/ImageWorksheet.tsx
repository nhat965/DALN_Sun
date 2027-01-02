import { useEffect, useRef, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { Button, Status } from '../../../ui/primitives';
import { imageNote, validateImageNote, type ImageScope, type Marks } from '../../../../../packages/contracts/shelf_image_note.mjs';

const visibility={UNKNOWN:'Chưa đánh giá',CLEAR:'Nhìn rõ',PARTIAL:'Khuất một phần',FULL:'Khuất toàn bộ',NOT_VISIBLE:'Ngoài tầm nhìn'};
const labels={NOT_ASSESSED:'Chưa kết luận',ITEMS_VISIBLE:'Thấy hàng',NONE_VISIBLE:'Không thấy hàng'};
const digest=async (bytes:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
  n=>n.toString(16).padStart(2,'0')).join('');
const suffix='-shelf-note.json';
type Fields=Omit<Marks,'polygon'>;
const blank:Fields={entireCompartment:false,visibility:'UNKNOWN',label:'NOT_ASSESSED',count:null};

export default function ImageWorksheet({source,roi,mark}:{source:ImageScope;roi:Marks['polygon'];mark:(v:Marks['polygon'])=>void}){
  const [values,change]=useState(blank);
  const [message,say]=useState('');
  const [loading,wait]=useState(false);
  const generation=useRef(0);
  const region=JSON.stringify(roi);
  const restored=useRef('');
  useEffect(()=>{
    if(region!==restored.current){change(blank);say('');}
    restored.current='';
    generation.current++;wait(false);
    return ()=>{generation.current++;};
  },[region]);
  const edit=(patch:Partial<Fields>)=>{say('');change(v=>({...v,...patch}));};
  async function save(){
    try{
      const note=imageNote(source,{polygon:roi,...values});
      const bytes=new TextEncoder().encode(JSON.stringify(note,null,2)+'\n');
      const name=await digest(bytes.buffer)+suffix;
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([bytes],{type:'application/json'}));a.download=name;
      try{a.click();}finally{setTimeout(()=>URL.revokeObjectURL(a.href),1000);}say('Đã tạo ghi chú cục bộ. Giữ nguyên tên tệp để mở lại.');
    }catch{say('Kiểm tra bốn góc theo đúng thứ tự và số lượng đã nhập. Chỉ nhập số nguyên từ 0 đến 10.000.');}
  }
  async function restore(f:File){
    const id=++generation.current;
    wait(true);say('');
    try{
      if(f.size>8192||!f.size||!f.name.endsWith(suffix))throw Error();
      const bytes=await f.arrayBuffer();
      if(f.name!==await digest(bytes)+suffix)throw Error();
      const note=validateImageNote(source,JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
      if(id!==generation.current)return;
      const {polygon,...input}=note.marks;
      restored.current=JSON.stringify(polygon);
      mark(polygon);change(input);say('Đã khôi phục ghi chú cùng ảnh và cùng bản dựng. Chưa xác minh độc lập.');
    }catch{if(id===generation.current)say('Không khớp ảnh, phiên bản hoặc nội dung ghi chú. Giữ nguyên các mốc hiện tại.');}
    finally{if(id===generation.current)wait(false);}
  }
  return <details className="st-trace">
    <summary><ClipboardCheck size={16}/> Phiếu xem ảnh · {source.imageId}</summary>
    <div className="st-stack st-sheet">
      <div className="st-row"><Status tone="warning">Chưa thẩm định</Status>
        <span>Ghi nhận trên ảnh đầu. Tình trạng kệ trong hệ thống vẫn là chưa biết.</span></div>
      <p>Chọn bốn góc quanh phần muốn xem. Xác nhận toàn ngăn chỉ khi ranh giới ngăn đã biết và nhìn thấy đủ.
        Đổi vùng sẽ đặt lại ghi chú. Không dùng điểm 3D để đếm sản phẩm.</p>
      <div className="st-row">
        <label>Mức quan sát<select disabled={loading} value={values.visibility} onChange={e=>edit({...blank,
          visibility:e.target.value as Fields['visibility']})}>
          {Object.entries(visibility).map(([v,label])=><option key={v} value={v}>{label}</option>)}
        </select></label>
        <label className="iv-check"><input type="checkbox" checked={values.entireCompartment}
          disabled={loading||values.visibility!=='CLEAR'} onChange={e=>edit({entireCompartment:e.target.checked,
            ...(e.target.checked||values.label!=='NONE_VISIBLE'?{}:{label:'NOT_ASSESSED',count:null})})}/>
          Nhìn rõ toàn ngăn</label>
        <label>Ghi nhận trên ảnh<select disabled={loading||values.visibility!=='CLEAR'} value={values.label}
          onChange={e=>edit({label:e.target.value as Fields['label'],count:null})}>
          {Object.entries(labels).map(([v,label])=><option key={v} value={v}
            disabled={v==='NONE_VISIBLE'&&!values.entireCompartment}>{label}</option>)}
        </select></label>
        <label>Số nhìn thấy nếu biết<input type="number" min={values.label==='ITEMS_VISIBLE'?1:0}
          max={values.label==='NONE_VISIBLE'?0:10000} value={values.count??''}
          disabled={loading||values.label==='NOT_ASSESSED'}
          onChange={e=>edit({count:e.target.value===''?null:e.target.valueAsNumber})}/></label>
      </div>
      <div className="st-row">
        <Button disabled={loading||roi.length!==4} onClick={()=>void save()}>Tải ghi chú</Button>
        <label className="st-files">Mở ghi chú đã lưu cho ảnh đầu<input type="file" accept=".json" disabled={loading}
          onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)void restore(f);}}/></label>
      </div>
      <p>Phiếu chỉ chứa mốc, số liệu tự ghi và mã nguồn ảnh. Không gửi lên máy chủ, không tạo SKU hoặc cảnh báo.</p>
      {message&&<p role="status">{message}</p>}
    </div>
  </details>;
}
