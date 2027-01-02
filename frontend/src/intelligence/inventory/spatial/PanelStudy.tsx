import { useMemo, useState } from 'react';
import { ScanLine } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../../ui/primitives';
import { fmt } from '../contract';
import { useSpatial } from './api';
import { OpticalViewer } from './OpticalViewer';
import { panels, matchesPanel, matchesMotion, motionGeometry, type Panels, type Study } from './motionContract';
import type { OpticalData } from './opticalContract';
import type { SiteSelection } from './siteScene';

const labels={FRONT:'Nhìn thẳng',PLANE:'Khớp 3D',GUIDED:'Thêm mốc'};
const unit=(x:number|null)=>x===null?'Chưa đo':fmt(x,2)+' px';
type Data=Panels['data'];
type Trial=Data['cases'][number];

function RailFigure({v,d,m,name}:{v:Data['anchor'];d:Data;m?:Trial;name:string}){
  const marks=v.rails.flat();
  return <figure>
    <figcaption>{name} · Khung {v.frame}</figcaption>
    <svg viewBox="0 0 768 432" role="img" aria-label={name+' ở khung '+v.frame} className="st-marked">
      {!m&&v.frame===d.anchor.frame&&<polygon points={d.roi.map(p=>p.join(',')).join(' ')}
        fill="#73c2d7" fillOpacity=".16" stroke="#5ac6d6" strokeWidth={3}/>}
      {v.rails.map(([a,b],i)=><line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]}
        stroke="#93cedf" strokeWidth={d.kind==='LINES'?4:2}/>)}
      {d.kind==='POINTS'&&marks.map(([x,y],i)=><circle key={i} cx={x} cy={y} r={9} fill="#82dfeb"/>)}
      {m?.predictions.map((p,i)=>p&&<g key={i} transform={'translate('+p.join(' ')+')'}>
        <circle r={14} fill="none" stroke={m.errors[i]===null?'#b8becb':'#ffbd57'} strokeWidth={4}/>
        <title>Mốc {i+1} · {unit(m.errors[i])}</title>
      </g>)}
    </svg>
  </figure>;
}
function Comparison({d,m}:{d:Data;m:Trial}){
  return <section className="iv-panel st-stack st-trace">
    <h2>Mặt kệ giữa ba góc <Status tone="warning">Chưa gắn SKU</Status></h2>
    <p>Hình chiếu trên khung 768 × 432 px. Màu xanh lam là mốc đánh dấu thủ công.
      Vòng cam là điểm chiếu từ góc đầu. Vòng xám nằm ngoài đoạn kiểm tra.</p>
    <div className="st-rail-grid">
      <RailFigure v={d.anchor} d={d} name="Vùng chọn"/>
      <RailFigure v={d.guide} d={d} name="Góc hướng dẫn"/>
      <RailFigure v={d.check} d={d} m={m} name="Góc kiểm tra"/>
    </div>
    <p>Chỉ phương pháp “Thêm mốc” dùng đánh dấu ở góc hướng dẫn. Góc kiểm tra có tham gia ước lượng tư thế.
      Mốc của góc này chỉ dùng để đo sai số. Trợ lý triển khai đánh dấu trực tiếp trên ảnh.
      Sai lệch vài pixel ở mốc có thể làm thay đổi thứ tự các phương pháp.</p>
    <div className="st-capture-trials">
      {d.anchor.rails.map((_,i)=><article key={i}><b>Thanh {i+1}</b>
        {m.errors.slice(2*i,2*i+2).map((e,j)=><p key={j}>{j?'Phải':'Trái'} ·{' '}
          {e!==null?unit(e):m.predictions[2*i+j]?'Ngoài đoạn':'Ngoài ảnh hoặc sau máy'}</p>)}</article>)}
    </div>
    <details><summary>Độ ổn định và nguồn</summary>
      <p>Khớp lại sau khi bỏ từng nhóm mốc hoặc điểm dựng. {m.sensitivity.refits}/4 lần đủ bằng chứng.
        Dịch góc tối đa {m.sensitivity.maxCornerShift===null?'chưa đo':fmt(m.sensitivity.maxCornerShift,4)+' đơn vị mô hình'}.</p>
      <p>Thử trên vùng gạch phản sáng của cùng ảnh được {d.negativePoints} điểm.
        Cả hai cách dùng đám mây điểm đều thiếu bằng chứng để dựng mặt phẳng.</p>
      <p>Quy tắc <code>{d.protocol}</code></p>
      <p>Phép chiếu <code>{m.checksum}</code></p><p>Báo cáo <code>{d.pin}</code></p>
    </details>
  </section>;
}

function Workspace({s,g,d}:{s:Study;g:OpticalData;d:Data}){
  const [i,choose]=useState(1);
  const [focus,set]=useState<SiteSelection>({object:'face'});
  const m=d.cases[i];
  const order=useMemo(()=>s.data.frameIds.map(f=>'view-'+f),[s]);
  const regions=useMemo(()=>[{id:'face',label:'Vùng kệ thử nghiệm',componentXYZ:m.vertices}],[m]);
  return <>
    <div className="st-layout">
      <OpticalViewer review={g} order={order} regions={regions} selection={focus} change={set}/>
      <aside className="iv-panel st-stack st-trace">
        <h2><ScanLine size={18}/> Chiếu vùng đánh dấu</h2>
        <p>{d.kind==='LINES'?'Khoảng cách vuông góc đến từng thanh kệ. Sai số dọc thanh chưa đo được.':
          'Khoảng cách đến các góc đã đánh dấu trên bốn thanh kệ.'} Kết quả chỉ tính trên phần kệ nhìn thấy.</p>
        <div className="st-capture-trials st-panel-trials">
          {d.cases.map((v,j)=><button key={v.method} data-selected={i===j} aria-pressed={i===j}
            onClick={()=>{choose(j);set({object:'face'});}}>
            <b>{labels[v.method]} · {v.stats.within3px}/{v.stats.attempted} điểm trong {d.limitPx} px</b>
            <span>Đo được {v.stats.valid}/{v.stats.attempted} · Trung vị {unit(v.stats.p50)} · P95 {unit(v.stats.p95)}</span>
          </button>)}
        </div>
        <div className="st-facts">
          <span>Điểm gần mặt phẳng</span><b>{m.evidence.support}/{m.evidence.candidates}</b>
          <span>Diện tích bao điểm trong vùng</span><b>{fmt(m.evidence.hullFraction*100,1)}%</b>
        </div>
        <Button onClick={()=>set({object:'face'})}>Chọn lại vùng kệ</Button>
        <div className="st-advice" data-state="action">Một mặt phẳng có thể khớp nhiều điểm nhưng chiếu sai ở góc khác.
          Cần kiểm tra trực tiếp trước khi dùng làm vị trí kệ.</div>
      </aside>
    </div>
    <Comparison d={d} m={m}/>
  </>;
}
export default function PanelStudy({s}:{s:Study}){
  const args={clip:s.data.clip,version:s.geometryVersion??undefined};
  const q=useSpatial('panels',args,panels,s.checksum,true,v=>matchesPanel(s,v));
  const r=useSpatial('geometry',{...args,source:'motion'},motionGeometry,s.checksum,true,v=>matchesMotion(s,v));
  if(q.isError||r.isError)return <ErrorState error={q.error??r.error}
    onRetry={()=>{void q.refetch();void r.refetch();}}/>;
  if(!q.data||!r.data)return <Loading label="Đang đối chiếu các mốc kệ…"/>;
  if(q.data.data.scope.coordinateFrame!==r.data.data.coordinateFrame)return <p role="alert">Khung tọa độ không khớp.</p>;
  return <Workspace s={s} g={r.data.data} d={q.data.data}/>;
}
