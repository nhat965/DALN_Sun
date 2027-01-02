import { lazy, Suspense, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Crosshair, Download, ScanLine } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../../ui/primitives';
import { fmt } from '../contract';
import { base, useSpatial } from './api';
import { floorAsset, floorSummary, linkedFloor, sameStudy, type FloorResult, type FloorStudy } from './floorContract';
import { SitePlan } from './SitePlan';
import { depthScene, type SiteSelection } from './siteScene';
import type { Report } from './siteContract';

const SiteCloud=lazy(()=>import('./SiteCloud'));
type Cell=FloorResult['data']['cells'][number];
type Sensor=Cell['support'][number];
const labels={publisher:'Tư thế công bố',optical:'Ghép tương đối',fixed:'Cố định tâm',regularized:'Cho tâm dịch chuyển'};
const verdict={FURNITURE_VETO:'Chạm vùng đồ đạc',DUAL_FLOOR_REGION:'Trong vùng sàn ở ≥ 2 góc',INCONCLUSIVE:'Chưa đủ bằng chứng'};
const regions={FLOOR_REGION:'Vùng sàn hoặc thảm',FURNITURE_REGION:'Vùng đồ đạc',UNREVIEWED:'Chưa phân loại'};
const filters={...verdict,both:'Lặp và ít nhạy',stable:'Ít nhạy với góc',repeated:'Lặp theo thời gian',all:'Toàn bộ ô đa góc'};
const accept={both:(p:Cell)=>p.stableViews>=2&&p.repeatedViews>=2,stable:(p:Cell)=>p.stableViews>=2,
  FURNITURE_VETO:(p:Cell)=>p.review==='FURNITURE_VETO',INCONCLUSIVE:(p:Cell)=>p.review==='INCONCLUSIVE',
  DUAL_FLOOR_REGION:(p:Cell)=>p.review==='DUAL_FLOOR_REGION',
  repeated:(p:Cell)=>p.repeatedViews>=2,all:()=>true};
const alias=(s:FloorStudy,id:string)=>'C'+(s.data.order.indexOf(id)+1);

function Photo({s,v,active,choose,common,outline}:{s:FloorStudy;v:Sensor;active:boolean;choose:()=>void;common?:number;outline:boolean}){
  const [frame,select]=useState(()=>common??v.images.find(i=>i.photo)?.frame??v.images[0].frame);
  const [failed,fail]=useState(false);
  const [zoom,setZoom]=useState(false);
  const shot=v.images.find(i=>i.frame===frame)!;
  const [x,y]=v.pixel;
  const cam=alias(s,v.cameraId);
  const url=base+'photo.png?image='+shot.imageId+'&version='+s.data.parentGeometryVersion;
  return <article className="st-cell-photo" data-active={active}>
    <div className="st-row st-between">
      <button className="iv-link" aria-pressed={active} onClick={choose}>Góc {cam}</button>
      <label>Khung<select aria-label={'Khung '+cam} value={frame} onChange={e=>{select(+e.target.value);fail(false);}}>
        {v.images.map(i=><option key={i.frame} value={i.frame}>{i.frame}{i.photo?'':' · Chỉ số đo'}</option>)}
      </select></label>
    </div>
    {shot.photo&&!failed?<button aria-label={(zoom?'Xem toàn ảnh ':'Xem gần điểm ')+cam} className="st-photo-zoom"
      aria-pressed={zoom} onClick={()=>setZoom(!zoom)}>
      <svg className="st-pair-image" viewBox={zoom?[x-76,y-57,152,114].join(' '):'-.5 -.5 640 480'}>
        <image key={url} width="640" height="480" x="-.5" y="-.5" href={url} onError={()=>fail(true)}/>
        {outline&&s.data.screen.frames.includes(frame)&&(['floor','furniture'] as const).map(key=>
          <g key={key} strokeWidth={zoom?1:2.5} stroke={key==='floor'?'#5eefff':'#ff87c5'}
            fill={key==='floor'?'#5eefff':'#fe55ab'} fillOpacity={.21} strokeDasharray={key==='floor'?undefined:'6 3'}>
            {s.data.screen.regions[cam][key].map((points,i)=><polygon key={i} points={points.join(' ')}/>)}
          </g>)}
        <circle cx={x} cy={y} r={zoom?3:10} fill="none" stroke="#17243a" strokeWidth={zoom?2:7}/>
        <circle cx={x} cy={y} r={zoom?3:10} fill="none" stroke="#ffde70" strokeWidth={zoom?1:3}/>
        <circle cx={x} cy={y} r={zoom?.6:2} fill="white"/>
      </svg>
    </button>:<div className="st-image-empty"><p>{shot.photo?'Không mở được ảnh đúng phiên bản.':
      'Khung này được giải mã trong bộ nhớ. Chỉ lưu số đo.'}</p>
      {shot.photo&&<Button onClick={()=>fail(false)}>Thử lại</Button>}</div>}
    <div className="st-row st-between"><span>({fmt(x,1)}, {fmt(y,1)}) px</span>
      <Status tone={shot.stable?'neutral':'warning'}>{shot.stable?'Ít nhạy':'Nhạy với góc'}</Status></div>
    <p><b>{regions[shot.region]}</b> · Độ sâu lệch {fmt(shot.residual,3)} đơn vị mô hình.</p>
  </article>;
}

function Explore({s,data}:{s:FloorStudy;data:FloorResult['data']}){
  const {geometry:g,cells}=data;
  const [mode,setMode]=useState<'2D'|'3D'>('2D');
  const [filter,setFilter]=useState<keyof typeof filters>(s.data.screen.review.DUAL_FLOOR_REGION?'DUAL_FLOOR_REGION':'all');
  const [outline,mark]=useState(true);
  const [index,select]=useState(-1);
  const [camera,focus]=useState('');
  const [frustum,toggle]=useState(false);
  const scene=useMemo(()=>depthScene(g,s.data.order),[g,s.data.order]);
  const probes=useMemo(()=>cells.filter(accept[filter]),[filter,cells]);
  const pos=Math.max(0,probes.findIndex(p=>p.index===index));
  const probe=probes[pos];
  const common=s.data.fit.find(f=>probe?.support.every(v=>v.images.some(i=>i.photo&&i.frame===f)));
  const selected=camera||probe?.support[0].cameraId;
  const change=(v:SiteSelection)=>{if(v.camera){focus(v.camera);toggle(true);}};
  const onProbe=(id:number)=>{select(id);focus('');};
  const props={scene,focus:{camera:selected},change,frustum,probes,probe,onProbe};
  const shift=s.data.cameraShifts.find(c=>c.cameraId===selected);
  return <div className="st-layout st-floor-layout">
    <section className="iv-panel st-stack st-trace">
      <div className="st-row st-between">
        <h2><Crosshair size={18}/> Kiểm tra điểm gần sàn</h2>
        <div className="view-toggle" role="group" aria-label="Góc nhìn mặt sàn">
          {(['2D','3D'] as const).map(v=><button key={v} aria-pressed={v===mode} onClick={()=>setMode(v)}>{v}</button>)}
        </div>
      </div>
      <div className="st-row st-between">
        <label>Lọc ô<select value={filter} onChange={e=>{setFilter(e.target.value as keyof typeof filters);onProbe(-1);}}>
          {Object.entries(filters).map(([k,label])=><option key={k} value={k}>{label}</option>)}
        </select></label>
        <label className="iv-check"><input type="checkbox" checked={frustum} onChange={e=>toggle(e.target.checked)}/>
          {mode==='2D'?'Lớp độ sâu':'Chóp quan sát'} {selected?alias(s,selected):''}</label>
      </div>
      {mode==='2D'?<SitePlan {...props}/>:<Suspense fallback={<Loading label="Đang mở điểm stereo…"/>}><SiteCloud {...props}/></Suspense>}
      <div className="st-row st-between st-cam-buttons">
        {scene.cameras.map(c=><Button key={c.id} aria-pressed={selected===c.id}
          onClick={()=>change({camera:c.id})}>{c.name}</Button>)}
      </div>
      <p>{mode==='2D'?'Chấm đậm là các ô đang lọc. Vòng đỏ đánh dấu ô đang xem. Màu nâu là vật gần hơn, xám là thiếu độ sâu.':
        'Dấu vàng chỉ ô đang xem. Các mảnh xanh ở Z = 0 là giả thuyết gần sàn từ nhiều góc. Kéo để xoay.'}</p>
      {shift&&<p>{alias(s,shift.cameraId)} · Góc lệch {fmt(shift.angleDeg,2)}° so với hướng công bố. Chưa đo sai số vật lý.</p>}
      <div className="st-row st-exports">{['conditional.svg','conditional.gltf','geometry.json'].map(file=>
        <a key={file} download={file} href={base+file+'?'+(file==='geometry.json'?'source=conditional&':'')+'version='+s.geometryVersion}>
          <Download size={15}/>{file.split('.')[1].toUpperCase()}</a>)}</div>
    </section>
    <aside className="iv-panel st-stack st-trace">
      {!probe?<p>Không có ô đáp ứng bộ lọc này.</p>:<>
        <div className="st-row st-between">
          <h2 aria-live="polite">Ô {probe.index+1} · {probe.support.length} góc</h2>
          <span>{pos+1} / {probes.length} ô đã lọc</span>
        </div>
        <div className="st-floor-seek">
          <Button aria-label="Ô trước" disabled={pos===0} onClick={()=>onProbe(probes[pos-1].index)}><ArrowLeft size={16}/></Button>
          <input type="range" aria-label="Chọn ô gần sàn" value={pos} min={0} max={probes.length-1}
            onChange={e=>onProbe(probes[+e.target.value].index)}/>
          <Button aria-label="Ô sau" disabled={pos===probes.length-1} onClick={()=>onProbe(probes[pos+1].index)}><ArrowRight size={16}/></Button>
        </div>
        <div className="st-row st-between">
          <Status tone={probe.review==='FURNITURE_VETO'?'warning':'neutral'}>{verdict[probe.review]}</Status>
          <label className="iv-check"><input type="checkbox" checked={outline} onChange={e=>mark(e.target.checked)}/>Vùng đối chiếu</label>
        </div>
        <p>Tâm ({probe.xy.map(n=>fmt(n,2)).join(', ')}) · Mặt giả định Z = 0. Bấm ảnh để phóng to. Khung giữa các góc có thể khác nhau.</p>
        <div className="st-cell-photos">{probe.support.map(v=><Photo key={probe.index+v.cameraId} v={v} s={s} common={common} active={selected===v.cameraId}
          outline={outline} choose={()=>change({camera:v.cameraId})}/>)}</div>
        <p>Vòng vàng là điểm chiếu thử. {outline?'Viền liền màu lam khoanh sàn hoặc thảm, nét đứt màu hồng khoanh đồ đạc. ':''}
          Các vùng được khoanh theo ảnh, bỏ qua dải biên {s.data.screen.insetPx} px. Chưa xác minh lối đi.</p>
      </>}
    </aside>
  </div>;
}

function Diagnostics({s}:{s:FloorStudy}){
  const d=s.data;
  const name=(id:string)=>alias(s,id);
  return <section className="iv-panel st-stack st-trace">
    <h2><ScanLine size={18}/> Đối chiếu trên khung {d.held.join(', ')}</h2>
    <p>{d.cameras.map(name).join(', ')} cùng cụm. {d.isolated.map(name).join(', ')} chưa nối được.
      Chỉ dùng điểm cách mọi đầu vào khớp trên 4 px ở cả hai ảnh. Cùng cửa hàng và camera với tập dựng.</p>
    <div className="st-capture-trials">{d.trials.map(t=>
      <article key={t.method} data-selected={d.selected===t.method}>
        <b>{labels[t.method]}{t.method===d.selected?' · Đang xem':''}</b>
        <p>Khớp hình học · {t.separated.candidate}/{t.separated.matches}</p>
        <p>Khớp độ sâu · {t.depth.depthAgreement}/{t.depth.matches}</p>
        <p>{t.repeat?'Ô đa góc lặp ở hai tập · '+t.repeat.common+'/'+t.repeat.union:'Chưa có hệ quy chiếu sàn'}</p>
      </article>)}</div>
    <p>Độ sâu dùng toàn bộ cặp điểm của các góc trong cụm. Số ô lặp tính trên hợp hai tập. Tâm và hướng công bố chưa được đo lại.</p>
    <details><summary>Từng cặp góc máy và phiên bản</summary>
      {d.pairs.map(p=><div key={p.cameras.join()} className="st-row st-between st-pair-row">
        <b>{p.cameras.map(name).join(' · ')}</b><span>Khớp {p.accepted}/{p.matches}</span>
        <span>Trung vị sai lệch epipolar {p.medianPx===null?'—':fmt(p.medianPx,2)+' px'}</span>
      </div>)}
      <p>Hình học <code>{s.geometryVersion}</code></p><p>Hệ cục bộ <code>{d.coordinateFrame}</code></p>
      <p>Nguồn <code>{d.sourceReferences.join(' ')}</code></p>
    </details>
  </section>;
}
function Screening({s}:{s:FloorStudy}){
  const {review:r,both:b,methods,fitFrame,scoreFrame}=s.data.screen;
  const names={nominal:'Mặt Z = 0',context:'Thêm tia lân cận',shared:'Dịch mặt chung',local:'Dịch từng góc',tilted:'Mặt nghiêng từng góc'};
  return <section className="iv-panel st-stack st-trace">
    <h2>Đối chiếu vùng sàn và đồ đạc</h2>
    <p>{r.DUAL_FLOOR_REGION} ô khớp vùng sàn ở ít nhất hai góc, {r.FURNITURE_VETO} ô chạm vùng đồ đạc, {r.INCONCLUSIVE} ô chưa rõ.
      Trong {s.data.floor.both} ô vừa lặp vừa ít nhạy với góc, vẫn có {b.FURNITURE_VETO} ô chạm đồ đạc.</p>
    <details><summary>So sánh độ sâu trên khung {scoreFrame}</summary>
      <p>Ước lượng từ khung {fitFrame}, đối chiếu trên vùng ảnh tách biệt ở cùng camera.
        Mỗi tỉ số đếm số điểm gần mặt phẳng trên số điểm đánh giá được trong vùng đã khoanh.
        Ở vùng đồ đạc, đây là dấu hiệu nhận nhầm.</p>
      {Object.entries(methods).map(([k,t])=><article className="st-pair-row" key={k}>
        <b>{names[k as keyof typeof names]}</b>
        <p>{!t.floor.assessed&&!t.furniture.assessed?'Thiếu vùng khớp để ước lượng.':
          'Sàn '+t.floor.near+'/'+t.floor.assessed+' · Đồ đạc '+t.furniture.near+'/'+t.furniture.assessed}
          {' '}· Chưa rõ {fmt(t.floor.unknown+t.furniture.unknown)} điểm</p>
      </article>)}
      <p>Khoanh vùng thủ công trong phiên nghiên cứu. Không có kiểm định độc lập. Các phương án dịch mặt chỉ dùng để đối chiếu.</p>
    </details>
  </section>;
}
function FloorWorkspace({r,s}:{r:Report;s:FloorStudy}){
  const {floor:f}=s.data;
  const g=useSpatial('geometry',{source:'conditional',version:s.geometryVersion},floorAsset,s.checksum,true,a=>linkedFloor(r,s,a));
  return <>
    {g.isError?<ErrorState error={g.error} onRetry={()=>void g.refetch()}/>:!g.data?<Loading label="Đang kiểm tra từng tia chiếu…"/>:
      <Explore s={s} data={g.data.data}/>}
    <div className="iv-panel st-stack">
      <div className="st-values st-surface-values">
        <div><span>Ô gần sàn đa góc</span><b>{fmt(f.pointCount)} / {fmt(f.window)}</b><small>{fmt(f.unknown)} ô thiếu độ sâu</small></div>
        <div><span>Lặp theo thời gian</span><b>{f.repeated} ô</b><small>Ít nhất hai khung ở mỗi góc</small></div>
        <div><span>Ít nhạy khi xoay ±{f.yaw}°</span><b>{f.stable} ô</b><small>{f.both} ô thỏa cả hai tiêu chí</small></div>
      </div>
      <p>Giữ tâm lắp đặt và ước lượng lại hướng camera. Mỗi tiêu chí cần ít nhất hai góc có độ sâu lệch tối đa
        {' '}{fmt(f.band,2)} đơn vị mô hình so với tia chiếu đến Z = 0. Chưa xác định ranh giới hoặc lối đi.</p>
    </div>
    <Screening s={s}/>
    <Diagnostics s={s}/>
  </>;
}
export default function FloorReview({report:r}:{report:Report}){
  const q=useSpatial('floor',{},floorSummary,r.checksum,true,s=>sameStudy(r,s));
  return q.isError?<ErrorState error={q.error} onRetry={()=>void q.refetch()}/>:!q.data?
    <Loading label="Đang mở kết quả đối chiếu mặt sàn…"/>:<FloorWorkspace r={r} s={q.data}/>;
}
