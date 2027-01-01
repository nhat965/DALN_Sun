import { useState } from 'react';
import { Camera } from 'lucide-react';
import { ErrorState, Loading, Status } from '../../../ui/primitives';
import { fmt } from '../contract';
import { revision, sameRevision, useSpatial, type Readiness } from './api';
import { fit, type Layout } from './contracts';

export function CameraPanel({ready,layout,camera,offline,select}:{
  ready:Readiness; layout:Layout; camera:Layout['cameras'][number]; offline:boolean; select:(shelfId:string)=>void;
}) {
  const model=layout.scene.geometry.cameras.find(c=>c.id===camera.cameraId)!;
  const [ids,set]=useState(()=>camera.controls.filter(c=>c.role==='FIT').map(c=>c.id));
  const toggle=(id:string)=>set(prev=>prev.includes(id)?prev.filter(v=>v!==id):[...prev,id].sort());
  const {width,height}=model.image;
  const check=useSpatial('cameras',{camera:camera.cameraId,controls:ids.join(','),version:ready.geometryVersion},
    fit,revision(ready),ids.length>=4,r=>sameRevision(r,ready) && r.data.scope.cameraId===camera.cameraId &&
      r.data.scope.geometryVersion===ready.geometryVersion && r.data.scope.calibrationVersion===ready.calibrationVersion);
  const reg=check.data?.data;
  return <section className="iv-panel st-stack" aria-label="Đăng ký camera">
    <div className="st-row st-between"><h2><Camera size={18}/>{camera.name}</h2>
      <Status tone={offline?'warning':'neutral'}>{offline?'Mất tín hiệu':'Mô hình tổng hợp'}</Status></div>
    <p>Vị trí ({camera.position.join(', ')}) · Nhìn thẳng xuống. Gốc ảnh trên trái, trục y hướng xuống.</p>
    <div className="st-sensor">
      <svg viewBox={'0 0 '+width+' '+height} aria-label="Sơ đồ điểm kiểm tra trên mặt phẳng ảnh">
        {camera.controls.map(c=><g key={c.id} transform={'translate('+c.pixel.join(' ')+')'}>
          {c.role==='CHECK'?<rect x={-11} y={-11} width="22" height="22" fill="#f6bc61"/>:
            <circle r={13} fill={ids.includes(c.id)?'#67e8e1':'none'} stroke="#67e8e1" strokeWidth="3"/>}
          <text x="19" y="7">{c.id}</text>
        </g>)}
        {camera.targets.map((t,i)=>t.face.pixel && t.face.projection!=='OUTSIDE_RASTER' &&
          <g key={t.shelfId} transform={'translate('+t.face.pixel.join(' ')+')'}>
            <path d="M-14 -14L14 14 M-14 14L14 -14" stroke="#e0d6ff" strokeWidth="5"/>
            <text x="-15" y="-21">K{i+1}</text>
          </g>)}
      </svg>
    </div>
    <p>Khung chiếu {width} × {height} px. Tròn · mốc khớp sàn. Vuông · mốc kiểm riêng. Dấu × · tâm mặt kệ.</p>
    <fieldset className="st-row"><legend>Chọn ít nhất 4 mốc khớp</legend>
      {camera.controls.filter(c=>c.role==='FIT').map(c=><label key={c.id} title={'XY = '+c.planeXY.join(', ')}>
        <input type="checkbox" checked={ids.includes(c.id)} onChange={()=>toggle(c.id)}/>{c.id}</label>)}
    </fieldset>
    {ids.length<4?<p role="status">Thiếu {4-ids.length} mốc để tính phép chiếu.</p>:check.isError?
      <ErrorState error={check.error} onRetry={()=>void check.refetch()}/>:!reg?<Loading label="Đang đối chiếu mốc…"/>:<>
      <div className="st-facts">
        <span>Mốc khớp trong {reg.thresholdPx} px</span><b>{reg.inlierIds.length}/{ids.length} · {fmt(100*reg.inlierRatio)}%</b>
        <span>Trung vị {reg.checkCount} mốc kiểm</span><b>{reg.checkResidualPx.median?.toExponential(2)??'—'} px</b>
        <span>P95 mốc kiểm</span><b>{reg.checkResidualPx.p95?.toExponential(2)??'—'} px</b>
      </div>
      <details><summary>Tọa độ mốc và ma trận</summary>
        {camera.controls.map(c=><p key={c.id}>{c.id} · ({c.planeXY.join(', ')}) → ({c.pixel.join(', ')}) px</p>)}
        <p>Chiều từ sàn sang ảnh</p>{reg.planeToPixel.map((row,i)=><code key={i}>{row.map(v=>fmt(v,4)).join(' · ')}</code>)}
        <p>Chiều từ ảnh về sàn</p>{reg.pixelToPlane.map((row,i)=><code key={i}>{row.map(v=>fmt(v,4)).join(' · ')}</code>)}
      </details>
    </>}
    <h3>Góc nhìn vào mặt kệ</h3>
    {camera.targets.map((t,i)=><button key={t.shelfId} className="st-place" onClick={()=>select(t.shelfId)}>
      K{i+1} · {layout.shelves.find(s=>s.shelfId===t.shelfId)?.name}
      <span>{offline?'Mất tín hiệu':t.face.projection==='OCCLUDED'?'Bị che':t.face.projection==='OUTSIDE_RASTER'?'Ngoài khung':'Có thể thấy'}</span>
    </button>)}
    <p>Tia chiếu cắt mặt kệ riêng. Tâm kệ trong tầm nhìn chưa xác nhận sản phẩm có thể nhìn thấy.</p>
    <details><summary>Tỷ lệ phủ sàn theo vùng</summary>
      {model.zoneCoverage.map(z=><div key={z.zoneId} className="iv-pair">
        {layout.scene.layout.zones.find(x=>x.id===z.zoneId)?.label}<b>{offline?'Mất tín hiệu':fmt(z.fraction*100)+'%'}</b></div>)}
      <p>Dấu chân hình học trước che khuất. Các mốc lý tưởng chỉ kiểm tra tính nhất quán số học.</p>
    </details>
  </section>;
}
