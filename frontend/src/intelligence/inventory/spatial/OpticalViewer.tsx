import { lazy, Suspense, useMemo, useState } from 'react';
import { Focus } from 'lucide-react';
import { Loading } from '../../../ui/primitives';
import { fmt } from '../contract';
import { opticalScene, type SiteSelection } from './siteScene';
import type { OpticalData, Region } from './opticalContract';
import { SitePlan } from './SitePlan';

const Cloud=lazy(()=>import('./SiteCloud'));
const empty:Region[]=[];
export function OpticalViewer({review,order,regions=empty,selection,change}:{
  review:OpticalData;order:string[];regions?:Region[];selection?:SiteSelection;change?:(value:SiteSelection)=>void;
}) {
  const [current,pick]=useState<SiteSelection>({camera:review.cameras[0].cameraId});
  const focus=selection??current;
  const select=change??pick;
  const [mode,view]=useState('3D');
  const [frustum,show]=useState(true);
  const scene=useMemo(()=>opticalScene(review,order,regions),[review,order,regions]);
  const options={scene,focus,change:select,frustum};
  const camera=review.cameras.find(c=>c.cameraId===focus.camera);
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
      {mode==='3D'&&<label className="iv-check"><input type="checkbox" checked={frustum}
        onChange={e=>show(e.target.checked)}/> Chóp quan sát</label>}
      <span>{fmt(review.cloud.displayed)} điểm</span>
    </div>
    {mode==='2D'?<SitePlan {...options}/>:<Suspense fallback={<Loading label="Đang mở đám mây điểm…"/>}>
      <Cloud {...options}/></Suspense>}
    <p>{mode==='3D'?'Kéo để xoay, cuộn để phóng to. Màu điểm theo trục dọc của ảnh gốc.':
      'Hình chiếu XZ trong hệ quang học cục bộ.'} Chưa xác định mặt sàn, đơn vị thực hoặc vùng đi lại.</p>
    {camera&&<p>Tâm ({camera.cameraToWorld.slice(0,3).map(r=>fmt(r[3],3)).join(' · ')}) · Sai số chiếu lại trung vị{' '}
      {camera.reprojectionStatistics.p50===null?'chưa đo':fmt(camera.reprojectionStatistics.p50,3)+' px'}.</p>}
    <details><summary>Hệ tọa độ và nguồn</summary>
      <p>Gốc ở camera neo. X sang phải, Y xuống dưới, Z hướng ra trước. Đơn vị mô hình.</p>
      <p>Khung <code>{review.coordinateFrame}</code></p>
      <p>Hình học <code>{review.geometryVersion}</code></p>
      <p>Hiệu chuẩn <code>{review.calibrationVersion}</code></p>
      <p>Tham chiếu <code>{review.sourceReferences[0]}</code></p>
    </details>
  </section>;
}
