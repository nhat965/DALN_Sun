import { lazy, Suspense, useMemo, useState } from 'react';
import { Aperture, ScanLine } from 'lucide-react';
import { Button, Empty, ErrorState, Loading, Status } from '../../../ui/primitives';
import { fmt, type Navigate, type Query } from '../contract';
import { useSpatial } from './api';
import { clips, matchesMotion, motion, motionGeometry, type Study } from './motionContract';
import { OpticalViewer } from './OpticalViewer';
import type { SiteSelection } from './siteScene';
import '../../../scene/scene.css';
import './spatial.css';
import './site.css';
import './capture.css';
import './motion.css';

const PanelStudy=lazy(()=>import('./PanelStudy'));
const modes={WALK_ROOTSIFT:'RootSIFT',GAUGE:'Cố định tỷ lệ',FOCAL:'Chung tiêu cự',RESECTION:'Thêm góc PnP'};
const percent=(x:number|null)=>x===null?'—':fmt(x*100,1)+'%';
const error=(x:number|null)=>x===null?'Chưa đo':fmt(x,2)+' px';

function Quality({s}:{s:Study}){
  const d=s.data;
  const [index,pick]=useState(3);
  const p=d.prefixes[index];
  return <section className="iv-panel st-stack st-trace">
    <div className="st-row st-between">
      <h2><Aperture size={18}/> Ghép ảnh ban đầu</h2>
      <div className="view-toggle" role="group" aria-label="Số ảnh đầu đoạn">
        {d.prefixes.map((v,i)=><button key={v.n} aria-pressed={index===i} onClick={()=>pick(i)}>{v.n} ảnh</button>)}
      </div>
    </div>
    <p>Dùng {p.n} ảnh đầu, trước khi hiệu chỉnh tiêu cự chung và thêm góc PnP.
      Chọn theo số góc, sau đó theo điểm đa góc và tổng điểm. Kết quả theo quy tắc này là {p.selected==='WALK_ROOTSIFT'?'RootSIFT':p.selected}.
      {p.rows.every(m=>m.registeredCameras===0)&&' Tất cả phương pháp đều thất bại.'}</p>
    <div className="st-capture-trials">
      {p.rows.map(m=><article key={m.method} data-selected={m.method===p.selected&&m.registeredCameras>0}>
        <b>{m.method==='WALK_ROOTSIFT'?'RootSIFT':m.method}</b><br/>
        <strong>{m.registeredCameras}/{p.n} góc · {fmt(m.pointCount)} điểm</strong>
        <p>{fmt(m.crossPoseMatches)} cặp điểm · {percent(m.eInlierFraction)} phù hợp ma trận thiết yếu</p>
        <p>{m.usableEdges} cặp ảnh dùng được · {m.ambiguous} cặp nghi đồng phẳng hoặc chỉ xoay</p>
        <p>Trung vị khớp mô hình · {error(m.fitPx)}</p>
        <p>Chiếu đúng trong 3 px · {fmt(m.transferred)}/{fmt(m.probes)}</p>
      </article>)}
    </div>
    <details><summary>Chất lượng 20 khung hình đã chọn</summary>
      <p>Độ nét là phương sai Laplacian trên ảnh xám. Vùng tối và sáng bị cắt tính theo tỷ lệ điểm ảnh.
        Độ nét cao có thể đến từ các nhãn kệ lặp lại.</p>
      <div className="st-capture-trials">{d.quality.map((q,i)=><article key={q.frame}>
        <b>C{i+1} · Khung {q.frame}</b><br/>Độ nét {fmt(q.laplacianVariance,1)}<br/>
        Tối {percent(q.clippedDark)} · Sáng {percent(q.clippedLight)}<br/>{q.flags.join(' · ')}
      </article>)}</div>
    </details>
  </section>;
}

function Support({s}:{s:Study}){
  const d=s.data, last=d.refinements[3],q=last.registered===null?d.refinements[0]:last;
  return <aside className="iv-panel st-stack st-trace">
    <h2><ScanLine size={18}/> Kiểm tra trên ba góc</h2>
    <div className="st-values">
      <div><span>Bộ ba đủ tư thế</span><b>{q.availableTriples}/{q.triples}</b></div>
      <div><span>Điểm đo được</span><b>{fmt(q.assessed)}/{fmt(q.probes)}</b></div>
    </div>
    <p>Số điểm chiếu đúng trong 3 px trên toàn bộ mẫu, kể cả các bộ ba thiếu góc.</p>
    {d.refinements.map(m=><div key={m.method} className="st-motion-score">
      <div className="st-row st-between"><span>{modes[m.method]}</span>
        <b>{m.registered===null?'Chưa chạy':fmt(m.transferred)+' / '+fmt(m.probes)}</b>
      </div>
      {m.registered!==null&&<>
        <meter value={m.transferred} min={0} max={m.probes||1}
          aria-label={modes[m.method]+' · điểm trong 3 px'}/>
        <small>{m.registered} góc · Trung vị {error(m.p50)} · P95 {error(m.p95)}</small>
      </>}
    </div>)}
    {last.adjustment&&<p className="st-advice" data-state={last.adjustment.reason?'action':undefined}>
      {last.adjustment.status==='REFINED'?'Khớp tiêu cự từ '+fmt(last.adjustment.initialPx)+' lên mức ':
        'Ước lượng tiêu cự chưa hội tụ. Giữ tiêu cự giả định '}{fmt(last.adjustment.focalPx,2)} px.
    </p>}
    <p>Trung vị và P95 chỉ tính trên điểm đo được. Độ lệch trên ảnh chưa cho biết sai số ngoài thực địa.</p>
    <details><summary>Cách kiểm tra và giới hạn</summary>
      <p>Đo dịch chuyển từ khung xen giữa sang ba ảnh liên tiếp. Điểm kiểm tra cách đặc trưng của cả bốn cách ghép
        hơn 4 px. Dựng điểm từ hai ảnh ngoài rồi chiếu vào ảnh giữa. Khung xen giữa không tham gia dựng.
        Ảnh giữa có tham gia ước lượng camera.</p>
      <p>Chỉ tính sai số khi điểm nằm trước cả ba camera, có thị sai tối thiểu 1,5° và sai số ở mỗi ảnh ngoài
        không quá 3 px. Các ảnh liên tiếp có thể giống nhau. Không có vị trí chuẩn độc lập.</p>
      <p>Giữ cố định khoảng cách ban đầu để so sánh các tiêu cự. PnP tìm vị trí góc bổ sung
        trên các điểm đã dựng, không tạo thêm điểm mới.</p>
    </details>
  </aside>;
}

function Reconstruction({s}:{s:Study}){
  const d=s.data;
  const order=useMemo(()=>d.frameIds.map(v=>'view-'+v),[d.frameIds]);
  const [focus,select]=useState<SiteSelection>({camera:d.poses[0]?.replace('img-','view-')});
  const q=useSpatial('geometry',{source:'motion',clip:d.clip,version:s.geometryVersion??undefined},motionGeometry,
    s.checksum,!!s.geometryVersion,v=>matchesMotion(s,v));
  const g=q.data?.data;
  if(!s.geometryVersion){
    const m=d.prefixes[3].rows[3];
    return <section className="iv-panel st-stack">
      <h2>Chưa dựng được điểm 3D</h2>
      <div className="st-advice" data-state="action">
        <b>{m.ambiguous}/190 cặp ảnh nghi đồng phẳng hoặc chỉ xoay</b>
        <p>Dù {percent(m.eInlierFraction)} cặp điểm phù hợp ma trận thiết yếu, RootSIFT chưa tìm thấy
          hai góc đủ thị sai để bắt đầu. Không thể hiệu chỉnh tiêu cự hoặc định vị thêm camera.</p>
      </div>
      <p>Khi chụp lại, hãy di chuyển ngang qua đầu kệ. Giữ cả mép kệ gần và các vật ở xa
        trong nhiều ảnh chồng lấn. Tránh chỉ xoay máy tại chỗ.</p>
      <p>Chưa có bằng chứng về vị trí của kệ, mặt sàn hay vùng trống.</p>
    </section>;
  }
  if(q.isError)return <ErrorState error={q.error} onRetry={()=>void q.refetch()}/>;
  if(!g)return <Loading label="Đang kiểm tra mẫu hình học…"/>;
  const camera=g.cameras.find(c=>c.cameraId===focus.camera);
  return <div className="st-stack">
    <OpticalViewer review={g} order={order} selection={focus} change={select}/>
    <section className="iv-panel st-stack">
      <h3>Thứ tự ảnh · {d.poses.length} góc dựng điểm · {d.localized.length} góc chỉ định vị</h3>
      <div className="st-motion-frames">
        {order.map((id,i)=>{
          const c=g.cameras.find(v=>v.cameraId===id);
          const pnp=c?.evidenceStatus==='RESECTED_REVIEW_ONLY';
          const name=pnp?'PnP':c?'Dựng điểm':'Chưa ghép';
          return <button key={id} disabled={!c} aria-label={'C'+(i+1)+' · '+name}
            title={id+' · '+name} aria-pressed={focus.camera===id} data-pnp={pnp}
            onClick={()=>select({camera:id})}>{i+1}</button>;
        })}
      </div>
      <p>Xanh lam · Dựng điểm. Cam · Chỉ định vị PnP. Xám · Chưa ghép.</p>
      <p aria-live="polite">{camera?'Khung '+camera.cameraId.slice(5)+' · Tiêu cự ước lượng '+
        fmt(camera.intrinsicMatrix[0][0],1)+' px · '+(camera.evidenceStatus==='RESECTED_REVIEW_ONLY'?
          'Sai số của góc PnP chỉ tính trên điểm khớp dùng để ước lượng.':'Tham gia dựng hình.'):'Đang xem tất cả góc.'}</p>
    </section>
  </div>;
}

function Experiment({clip,panels,view}:{clip:string;panels:boolean;view:(which:boolean)=>void}){
  const q=useSpatial('motion',{clip},motion,'',true,r=>r.sessionId===clip);
  const r=q.data;
  if(q.isError)return <ErrorState error={q.error} onRetry={()=>void q.refetch()}/>;
  if(!r)return <Loading label="Đang kiểm tra nguồn ảnh và phiên bản…"/>;
  const d=r.data,s=d.source;
  return <>
    <div className="st-row st-between st-motion-band">
      <b>{clips[d.clip]} · Khung {d.frameIds[0]}–{d.frameIds[19]}</b>
      <span>{d.displayed!==null?'Mẫu '+fmt(d.displayed)+' / '+fmt(d.landmarks)+' điểm · Tỷ lệ tương đối':'Không có hình học'}</span>
      <Status>{d.split==='confirmation'?'Kiểm tra riêng · Cùng video Tokyo':'Thử nghiệm ban đầu'}</Status>
    </div>
    {d.keptRows<432&&<p>Chỉ dùng {d.keptRows} dòng trên cùng trong ảnh cao 432 px để xem kết cấu phía trên.</p>}
    {['endcap','shelves'].includes(clip)&&<div className="view-toggle" role="group" aria-label="Nội dung góc quay">
      <button aria-pressed={!panels} onClick={()=>view(false)}>Ghép góc quay</button>
      <button aria-pressed={panels} onClick={()=>view(true)}>Kiểm tra mặt kệ</button>
    </div>}
    {panels?<Suspense fallback={<Loading label="Đang mở mốc kệ…"/>}><PanelStudy s={r}/></Suspense>:
      <><div className="st-layout"><Reconstruction s={r}/><Support s={r}/></div><Quality s={r}/></>}
    <footer className="st-trace">
      <p>{s.author} · <a href={s.provenance} target="_blank" rel="noreferrer">{s.title}</a> ·{' '}
        <a href={s.licenseReference} target="_blank" rel="noreferrer">{s.license}</a> · Bản {r.sourceRevision}</p>
      <p>Ảnh xám thu nhỏ từ video công khai, chỉ trình bày số đo và hình học suy ra.
        {s.license!=='CC0-1.0'&&' Wikimedia còn chờ rà soát việc chuyển nguồn.'}
        {' '}Chưa có tỷ lệ đo, ranh giới, lối đi hoặc liên kết tồn kho.</p>
      <details><summary>Nguồn và dấu kiểm tra</summary><p>Video <code>{s.sha256}</code></p>
        <p>Phạm vi <code>{d.scope}</code></p><p>Quy tắc <code>{d.protocol}</code></p>
        <p>Bản xem <code>{d.reviewPin}</code></p></details>
    </footer>
  </>;
}

export default function MotionReview({navigate,params}:{navigate:Navigate;params:Query}){
  const clip=params.clip??'endcap';
  if(!Object.hasOwn(clips,clip)||(params.panels!==undefined&&
    (params.panels!=='1'||!['endcap','shelves'].includes(clip))))return <Empty title="Đoạn quay không hợp lệ"
    action={<Button onClick={()=>navigate({clip:undefined,panels:undefined})}>Về đoạn đầu</Button>}/>;
  return <div className="st-root st-site">
    <header className="st-row st-between st-heading">
      <div><h2><Aperture size={19}/> Dựng từ 20 góc quay <Status>Chỉ xem</Status></h2>
        <p>Mỗi đoạn có hệ tọa độ riêng · Camera chưa hiệu chuẩn</p></div>
      <div className="st-row">
        <label>Đoạn quay<select value={clip} onChange={e=>navigate({clip:e.target.value,
          panels:['endcap','shelves'].includes(e.target.value)?params.panels:undefined},true)}>
          {Object.entries(clips).map(([k,label])=><option key={k} value={k}>{label}</option>)}
        </select></label>
        <Button onClick={()=>navigate({tab:'capture'},true)}>Mở bộ ảnh đã xử lý</Button>
        <Button onClick={()=>navigate({tab:'shopmap'},true)}>ShopMap · Site03</Button>
        <Button onClick={()=>navigate({tab:'twin'},true)}>Bản sao số R12</Button>
      </div>
    </header>
    <Experiment key={clip} clip={clip} panels={params.panels==='1'}
      view={which=>navigate({panels:which?'1':undefined},true)}/>
  </div>;
}
