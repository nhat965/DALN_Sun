import {lazy,Suspense,useMemo,useState} from 'react';
import {Download,PanelsTopLeft} from 'lucide-react';
import {Button,ErrorState,Loading,Status} from '../../../ui/primitives';
import {fmt} from '../contract';
import {base,readiness,useSpatial} from './api';
import {display,sameRasters,type Display} from './displayContract';
import type {Report} from './siteContract';
import {cellColors,displayScene,type SiteSelection} from './siteScene';
import {SitePlan} from './SitePlan';

const Cloud=lazy(()=>import('./SiteCloud'));
const px=(n:number|null)=>n===null?'Chưa đo':fmt(n,2)+' px';
const methods={publisher:'Tư thế công bố',conditional:'Chỉnh hướng',manual:'Khớp đường kẻ',edges:'Dò biên ảnh'};
const checks={junctions:'Giao điểm C2 → C4',distant:'Giao điểm C2 → C5',details:'Chi tiết trên hộp C2 → C4',rug:'Góc thảm C2 → C4'};
type Key=keyof typeof checks;
type Data=Display['data'];

function Comparison({d}:{d:Data}){
  const [target,set]=useState<Key>('junctions');
  const s=d.stability;
  return <section className="iv-panel st-stack st-trace">
    <div className="st-row st-between"><h2>Kiểm tra chuyển điểm</h2>
      <label>Mốc đối chiếu<select value={target} onChange={e=>set(e.target.value as Key)}>
        {(Object.keys(checks) as Key[]).map(k=><option key={k} value={k}>{checks[k]}</option>)}
      </select></label></div>
    <div className="st-values">{(Object.keys(methods) as (keyof typeof methods)[]).map(k=>{
      const m=d.methods[k].transfer[target];
      return <div key={k}><span>{methods[k]}</span><b>{px(m.errorPx.p50)}</b>
        <small>{m.within}/{m.total} trong {d.limit} px · P95 {px(m.errorPx.p95)}</small></div>;
    })}</div>
    <p>Trung vị trên các điểm chiếu được. {target==='rug'?'Các mốc thảm nằm ngoài tập khớp. Giả định sàn vuông góc với mặt tủ tại cạnh đáy.':
      target==='details'?'Chi tiết có thể nhô khỏi mặt tủ. Không dùng để nhận diện hay đếm hàng.':
      'Các giao điểm cùng cấu trúc với đường đã dùng để khớp. Chỉ đo độ nhất quán trong ảnh.'}</p>
    <details><summary>Độ nhạy và kiểm tra theo thời gian</summary>
      <p>Khi dịch đầu mút tối đa {s.perturbationPx} px mỗi trục, khớp lại được {s.successful}/{s.attempted} lần.
        Độ dịch trung vị của vị trí chiếu là {px(s.transferShiftPx.p50)}, P95 {px(s.transferShiftPx.p95)}.</p>
      {d.checks.map(t=>{
        const a=d.methods.manual.temporal[t].all,b=d.methods.edges.temporal[t].all;
        return <p key={t}>Khung {t} · Trong {d.limit} px có {a.within}/{a.total} mẫu theo đường kẻ và {b.within}/{b.total} theo biên.
          Thiếu phản hồi tại {a.unavailable} vị trí. Cùng ba góc cố định.</p>;
      })}
    </details>
  </section>;
}

function Workspace({d}:{d:Data}){
  const g=d.geometry;
  const scene=useMemo(()=>displayScene(g),[g]);
  const [focus,set]=useState<SiteSelection>({object:g.faces[2].id,camera:g.cameras[0].cameraId});
  const [mode,view]=useState('3D');
  const [show,toggle]=useState(false);
  const [lines,draw]=useState(false);
  const [missing,record]=useState('');
  const local=useSpatial('readiness',{},readiness);
  const change=(f:SiteSelection)=>set(old=>({...old,...f}));
  const face=g.faces.find(f=>f.id===focus.object)!;
  const i=g.cameras.findIndex(c=>c.cameraId===focus.camera),camera=g.cameras[i];
  const segment=d.segments[camera.label],counts=g.floor.counts;
  const photo=local.data?.data.capabilities.photos && missing!==camera.imageId;
  const sceneProps={scene,focus,change,frustum:show};
  return <>
    <div className="st-layout st-display">
      <section className="iv-panel st-stack st-trace">
        <div className="st-row st-between"><h2><PanelsTopLeft size={18}/> Mặt tủ · Ba góc chụp</h2>
          <div className="view-toggle" role="group" aria-label="Góc nhìn tủ">
            {['2D','3D'].map(m=><button key={m} aria-pressed={mode===m} onClick={()=>view(m)}>{m}</button>)}
          </div></div>
        <div className="st-row st-between">
          <label>Ô mặt tủ<select value={face.id} onChange={e=>change({object:e.target.value})}>
            {g.faces.map(f=><option value={f.id} key={f.id}>Cột {f.bay} · Dải {f.band}</option>)}</select></label>
          {mode==='3D'&&<label className="iv-check"><input type="checkbox" checked={show} onChange={e=>toggle(e.target.checked)}/>
            Chóp quan sát {camera.label}</label>}
        </div>
        {mode==='2D'?<SitePlan {...sceneProps}/>:<Suspense fallback={<Loading label="Đang dựng mặt tủ…"/>}>
          <Cloud {...sceneProps}/></Suspense>}
        <div className="iv-key">
          <span><i style={{background:cellColors.agreement}}/>{fmt(counts.agreement)} ô từ nhiều góc</span>
          <span><i style={{background:cellColors.single}}/>{fmt(counts.single)} ô từ một góc</span>
          <span><i style={{background:cellColors.conflict}}/>{fmt(counts.conflict)} ô mâu thuẫn</span>
        </div>
        <p>Chiều rộng tủ quy ước bằng 1. Chưa đo độ sâu. Phần sàn chỉ có đánh dấu ảnh, còn {fmt(counts.unknown)} ô chưa biết.
          Chưa xác nhận lối đi hoặc ranh giới.</p>
      </section>
      <aside className="iv-panel st-stack st-trace">
        <div className="st-row st-between"><h2>Khung {d.fit} · {camera.label}</h2><Status>Chưa gắn SKU</Status></div>
        <div className="st-row st-between">
          <div className="view-toggle" role="group" aria-label="Camera mặt tủ">{g.cameras.map(c=>
            <button key={c.cameraId} aria-pressed={c.cameraId===focus.camera}
              onClick={()=>change({camera:c.cameraId})}>{c.label}</button>)}</div>
          <label className="iv-check"><input type="checkbox" checked={lines} onChange={e=>draw(e.target.checked)}/>
            Đường tham chiếu</label>
        </div>
        <svg className="st-photo" viewBox="-.5 -.5 640 480" aria-label={'Phép chiếu lên '+camera.label}>
          {photo&&<image key={camera.imageId} x={-.5} y={-.5} width="640" height="480"
            href={base+'photo.png?image='+camera.imageId+'&version='+d.photoGeometry} onError={()=>record(camera.imageId)}/>}
          {g.faces.map(f=><polygon key={f.id} points={f.projections[i].pixelVertices.map(p=>p.join(',')).join(' ')}
            fill={face===f?'#ffb526':'#46d7e3'} fillOpacity={face===f ? .5 : .08} stroke={face===f?'#ffca57':'#a8e3fa'}
            strokeWidth={face===f?4:1.8} style={{cursor:'pointer'}} onClick={()=>change({object:f.id})}>
            <title>Cột {f.bay} · Dải {f.band}</title></polygon>)}
          {lines&&[...segment.uprights,...segment.rails].map(([[a,b],[c,e]],j)=>
            <line key={j} pointerEvents="none" x1={a} y1={b} x2={c} y2={e} stroke="white" strokeDasharray="6 4" strokeWidth="3"/>)}
        </svg>
        {!photo&&<div role="status">{local.isLoading?'Đang tìm ảnh…':<>
          <p>Chỉ hiển thị đường chiếu vì chưa có ảnh gốc đúng phiên bản.</p>
          <Button onClick={()=>{record('');void local.refetch();}}>Kiểm tra lại ảnh</Button></>}</div>}
        <div className="st-facts">
          <span>Ô đã chọn</span><b>Cột {face.bay} · Dải {face.band}</b>
          <span>Góc nằm trong ảnh</span><b>{face.projections[i].cornersInRaster}/4</b>
          <span>Lệch đường kẻ trung vị</span><b>{px(camera.reprojectionStatistics.p50)}</b>
        </div>
        <p>Chọn ô trên ảnh hoặc mô hình. Các đường theo mốc thủ công. Tình trạng che khuất, số lượng và ngăn vật lý chưa xác minh.</p>
        <div className="st-row st-exports"><a download="site03-display.json" href={base+'display.json?version='+g.geometryVersion}>
          <Download size={15}/>Tải hình học và bằng chứng</a></div>
        <details><summary>Phiên bản và nguồn ảnh</summary>
          <p>Máy {camera.cameraId} · {camera.imageId}</p>
          <p>Ảnh <code>{camera.sourceChecksum}</code></p><p>Hệ <code>{g.coordinateFrame}</code></p>
          <p>Hình học <code>{g.geometryVersion}</code></p>
        </details>
      </aside>
    </div>
    <Comparison d={d}/>
  </>;
}
export default function DisplayReview({report}:{report:Report}){
  const q=useSpatial('display',{},display,report.checksum,true,value=>sameRasters(report,value));
  if(q.isError)return <ErrorState error={q.error} onRetry={()=>void q.refetch()}/>;
  if(!q.data)return <Loading label="Đang đối chiếu mốc hình học…"/>;
  return <Workspace key={q.data.geometryVersion} d={q.data.data}/>;
}
