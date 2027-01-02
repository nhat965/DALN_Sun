import { lazy, Suspense, useState } from 'react';
import { Aperture } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../../ui/primitives';
import { fmt } from '../contract';
import { useSpatial } from './api';
import { OpticalViewer } from './OpticalViewer';
import { sameImages, sameSolution, still, study, type Study } from './stillContract';
import type { Report } from './siteContract';
import './capture.css';
const LocalPanel=lazy(()=>import('./LocalPanel'));

function Compare({s}:{s:Study}){
  const [which,pick]=useState(0);
  const [mark,edit]=useState(false);
  const d=s.data, t=d.trials[which];
  const [key,select]=useState(t.selected);
  const selected=t.methods.find(v=>v.method===key)!;
  const result=useSpatial('geometry',{source:'stills',version:t.geometryVersion},still,s.checksum,true,
    g=>sameSolution(s,t,g));
  const geo=result.data?.data;
  const label=(name:string)=>name==='AFFINE_ROOTSIFT'?'RootSIFT đa góc':name;
  const cameras=(ids:string[])=>ids.map(v=>v.split('_')[0]).join(' – ');
  const {separated:isolated,all,strongest}=selected;
  return <>
    <section className="iv-panel st-stack st-trace">
      <div className="st-row st-between">
        <h2><Aperture size={18}/> Ghép ảnh độc lập <Status>Chỉ một mắt camera</Status></h2>
        <div className="view-toggle" role="group" aria-label="Giả định về ống kính">
          {d.trials.map((v,i)=><button key={v.mode} aria-pressed={i===which} onClick={()=>pick(i)}>
            {i===0?'Ước lượng':'Đã cung cấp'} · {v.focal} px</button>)}
        </div>
      </div>
      <p>{d.images.length} ảnh đã chỉnh méo ở khung {d.fit[0]}, mỗi camera một ảnh.
        Không dùng tư thế công bố hay độ sâu stereo khi ghép. Chọn phương pháp để so sánh độ ổn định.</p>
      <div className="st-capture-trials">
        {t.methods.map(m=><button key={m.method} onClick={()=>select(m.method)}
          aria-pressed={key===m.method} data-selected={key===m.method}>
          <b>{label(m.method)}</b>
          <strong>{m.registered.length}/{d.images.length} góc · {m.pointCount} điểm</strong>
          <span>Trung vị chiếu lại {fmt(m.reprojection.p50,2)} px</span>
          <span>{m.multiView} điểm từ ít nhất ba góc</span>
        </button>)}
      </div>
      <div className="st-layout">
        <div className="st-stack">
          <h3>{label(key)} · {cameras(selected.registered)}</h3>
          <div className="st-facts">
            <span>Điểm cùng hệ trên 4 khung kiểm tra</span><b>{all.matches} / {all.allSlots}</b>
            <span>Đạt kiểm tra hình học trong nhóm này</span><b>{all.candidate} / {all.matches}</b>
            <span>Điểm tách khỏi bước khớp, cùng hệ</span><b>{isolated.matches} / {isolated.allSlots}</b>
            <span>Đạt kiểm tra trong nhóm tách</span><b>{isolated.candidate} / {isolated.matches}</b>
          </div>
          <p>Kiểm trên các khung {d.held.join(', ')} của cùng cảnh. Nhóm tách cách mọi điểm đầu vào hơn 4 px ở cả hai ảnh.
            Mỗi cách ghép có thể nối các cặp camera khác nhau nên mẫu số cũng thay đổi.</p>
          {strongest&&isolated.candidate>0&&<p className="st-advice">
            {strongest.accepted}/{isolated.candidate} điểm đạt ở nhóm tách đến từ {cameras(strongest.ids)}.
            Cần kiểm tra thêm các góc còn lại trước khi dùng để định vị kệ.</p>}
        </div>
        <div className="st-stack">
          <h3>Điểm đạt theo cặp · Nhóm tách</h3>
          {selected.pairs.map(p=><div key={p.ids.join('/')} className="st-row st-between st-pair-row">
            <span>{cameras(p.ids)}</span><b>{p.matches?p.accepted+' / '+p.matches:'Chưa có điểm'}</b>
          </div>)}
          <p>Độ sâu dương, thị sai và sai số chiếu lại chỉ đo độ nhất quán. Chưa có đối chứng vật lý.</p>
          {selected.adjustment==='RETAINED_ORIGINAL'&&<p>Bước tối ưu chưa đủ điều kiện. Giữ nghiệm trước tối ưu.</p>}
        </div>
      </div>
    </section>
    <p>Bản dựng giữ lại · {label(t.selected)} · Tỷ lệ tương đối. Thẻ phương pháp phía trên chỉ thay đổi số liệu so sánh.</p>
    {geo&&<div className="st-row">
      <Button onClick={()=>edit(!mark)}>{mark?'Đóng công cụ mặt kệ':'Đánh dấu trên ảnh Site03'}</Button>
      <span>Đổi giả định ống kính sẽ đóng các mốc tạm.</span>
    </div>}
    {result.isError?<div className="iv-panel st-stack"><p>Máy chưa có bản dựng đúng phiên bản.
      Xem số liệu ở trên hoặc chạy <code>npm run retail:spatial:images</code> khi đã có nguồn Site03.</p>
      <Button onClick={()=>void result.refetch()}>Đọc lại bản dựng</Button></div>:
      geo&&mark?<Suspense fallback={<Loading label="Đang nạp ảnh kệ…"/>}><LocalPanel g={geo} key={geo.geometryVersion}
        media="site03" version={d.parent} r={{sourceMode:'real',sourceRevision:d.source,solverImageIds:d.images.map(p=>p.id),
          images:geo.cameras.map(c=>({imageId:c.imageId,resolution:c.resolution,
            sourceChecksum:d.images.find(p=>p.id===c.imageId)!.checksum}))}}/></Suspense>:
      geo?<OpticalViewer key={geo.geometryVersion} review={geo} order={d.images.map(p=>p.id)}/>:
      <Loading label="Đang kiểm tra bản dựng…"/>}
  </>;
}

export function StillReview({report:r}:{report:Report}){
  const q=useSpatial('image-study',{},study,r.checksum,true,s=>sameImages(r,s));
  if(q.isError)return <ErrorState error={q.error} onRetry={()=>void q.refetch()}/>;
  return q.data?<Compare s={q.data}/>:<Loading label="Đang đọc kết quả ghép ảnh…"/>;
}
