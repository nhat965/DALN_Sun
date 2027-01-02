import { lazy, Suspense, useMemo, useState } from 'react';
import { Focus } from 'lucide-react';
import { Loading } from '../../../ui/primitives';
import { fmt } from '../contract';
import { opticalScene, type DisplayRegion, type SiteSelection } from './siteScene';
import type { OpticalData } from './opticalContract';
import type { Support } from './captureContract';
import { SitePlan } from './SitePlan';

const Cloud=lazy(()=>import('./SiteCloud'));
const empty:DisplayRegion[]=[];
export function OpticalViewer({review,order,regions=empty,selection,change,plane}:{
  plane?:Support;
  review:OpticalData;order:string[];regions?:DisplayRegion[];selection?:SiteSelection;change?:(value:SiteSelection)=>void;
}) {
  const [current,pick]=useState<SiteSelection>({camera:review.cameras[0].cameraId});
  const focus=selection??current;
  const select=change??pick;
  const [mode,view]=useState('3D');
  const [frustum,show]=useState(()=>!(selection?.object && review.cameras.length>7));
  const [audit,toggle]=useState(true);
  const active=audit?plane:undefined;
  const scene=useMemo(()=>opticalScene(review,order,regions,active),[review,order,regions,active]);
  const options={scene,focus,change:select,frustum};
  const camera=review.cameras.find(c=>c.cameraId===focus.camera);
  const displayed=scene.cameras.find(c=>c.id===focus.camera);
  return <section className="iv-panel st-stack st-trace">
    <div className="st-row st-between">
      <h2><Focus size={18}/> Đám mây điểm cục bộ</h2>
      <div className="view-toggle" role="group" aria-label="Chiếu điểm ảnh">
        {['2D','3D'].map(v=><button key={v} aria-pressed={mode===v} onClick={()=>view(v)}>{v}</button>)}
      </div>
    </div>
    <div className="st-row st-between">
      <label>Góc đã ghép<select value={focus.camera??''} onChange={e=>select({camera:e.target.value})}>
        <option value="">Tất cả góc</option>
        {scene.cameras.map(c=><option key={c.id} value={c.id}>{c.name} · {c.id}</option>)}
      </select></label>
      {plane&&<label className="iv-check"><input type="checkbox" checked={audit} onChange={e=>toggle(e.target.checked)}/>
        Theo mặt phẳng ứng viên</label>}
      {mode==='3D'&&<label className="iv-check"><input type="checkbox" checked={frustum}
        onChange={e=>show(e.target.checked)}/> Chóp quan sát</label>}
      <span>{fmt(review.cloud.displayed)} điểm</span>
    </div>
    {mode==='2D'?<SitePlan {...options}/>:<Suspense fallback={<Loading label="Đang mở đám mây điểm…"/>}>
      <Cloud {...options}/></Suspense>}
    {active?<p>{fmt(active.supportIndices.length)} điểm cam gần mặt phẳng ứng viên. Giả định máy cầm thẳng,
      nhìn gần ngang. Có thể là mặt bàn hoặc đồ đạc. Chưa xác nhận sàn, tỷ lệ hay vùng đi lại.</p>:
      <p>{mode==='3D'?'Kéo để xoay, cuộn để phóng to. Màu điểm theo trục dọc của ảnh gốc.':
      'Hình chiếu XZ trong hệ quang học cục bộ.'} Chưa xác định mặt sàn, đơn vị thực hoặc vùng đi lại.</p>}
    {camera&&displayed&&<p>Tâm ({(active?displayed.center:camera.cameraToWorld.slice(0,3).map(r=>r[3])).map(n=>fmt(n,3)).join(' · ')}) · Sai số chiếu lại trung vị{' '}
      {camera.reprojectionStatistics.p50===null?'chưa đo':fmt(camera.reprojectionStatistics.p50,3)+' px'}.</p>}
    <details><summary>Hệ tọa độ và nguồn</summary>
      {active?<p>Gốc là hình chiếu camera neo. X hướng phải, Z vuông góc mặt phẳng. Đơn vị mô hình.
        Khung hiển thị <code>{active.coordinateFrame}</code></p>:
        <p>Gốc ở camera neo. X sang phải, Y xuống dưới, Z hướng ra trước. Đơn vị mô hình.</p>}
      <p>Khung <code>{review.coordinateFrame}</code></p>
      <p>Hình học <code>{review.geometryVersion}</code></p>
      <p>Hiệu chuẩn <code>{review.calibrationVersion}</code></p>
      <p>Tham chiếu <code>{review.sourceReferences[0]}</code></p>
    </details>
  </section>;
}
