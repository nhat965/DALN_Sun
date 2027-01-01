import { useState } from 'react';
import { Camera, ScanLine } from 'lucide-react';
import { Button, Status } from '../../../ui/primitives';
import { fmt } from '../contract';
import { base } from './api';
import type { Report } from './siteContract';

function Photo({src,label}:{src:string;label:string}) {
  const [error,fail]=useState(false);
  if(error) return <div role="alert"><p>Không có ảnh đúng phiên bản trên máy này.</p>
    <Button onClick={()=>fail(false)}>Thử tải lại ảnh</Button></div>;
  return <img className="st-photo" width="640" height="480" src={src} alt={label} onError={()=>fail(true)}/>;
}

export function SiteImaging({report:r,id,choose}:{
  report:Report;id:string;choose:(id:string)=>void;
}) {
  const d=r.data;
  const [frame,select]=useState(d.selection.frames[0]);
  const index=d.inputs.findIndex(i=>i.cameraId===id && i.frame===frame);
  const image=d.inputs[index];
  const {coverage:c}=d;
  const stats=c.cameras.find(v=>v.cameraId===id)!;
  const other=c.leaveOneCameraOut[id];
  const cameraName=(id:string)=>'C'+(c.cameras.findIndex(camera=>camera.cameraId===id)+1);
  return <aside className="iv-panel st-stack st-photo-panel">
    <div className="st-row st-between">
      <h2><Camera size={18}/>{cameraName(id)} · {image.imageId}</h2>
      <Status tone="neutral">Ảnh thật</Status>
    </div>
    <div className="st-row">
      <label>Góc máy<select value={id} onChange={e=>choose(e.target.value)}>
        {c.cameras.map(v=><option key={v.cameraId} value={v.cameraId}>{cameraName(v.cameraId)} · {v.cameraId}</option>)}
      </select></label>
      <label>Khung<select value={frame} onChange={e=>select(+e.target.value)}>
        {d.selection.frames.map(f=><option key={f}>{f}</option>)}
      </select></label>
    </div>
    {image.checksumDomain==='rectified_png'?<Photo key={image.sourceChecksum}
      src={base+'photo.png?image='+image.imageId+'&version='+r.geometryVersion}
      label={'Ảnh thực Site03 từ '+id+', khung '+frame}/>:<div className="st-image-empty">
      <ScanLine/><p>Khung này đã được giải mã trong bộ nhớ để đo, không lưu thêm ảnh. Chọn khung khác để xem.</p>
    </div>}
    <p>{image.resolution.join(' × ')} px · {image.flags.length?'Cảnh báo '+image.flags.join(', '):'Không có cảnh báo chất lượng ảnh'}
      {image.duplicateOf?' · Trùng '+image.duplicateOf:''}</p>
    <div className="st-facts">
      <span>Điểm SIFT</span><b>{fmt(d.methods.SIFT.perImageFeatures[index])}</b>
      <span>Vùng ảnh hợp lệ</span><b>{fmt(image.validFraction*100)}%</b>
      <span>Pixel tối / sáng bão hòa</span><b>{fmt(image.clippedDark*100)}% / {fmt(image.clippedLight*100)}%</b>
      <span>Phương sai Laplacian</span><b>{fmt(image.laplacianVariance)}</b>
      <span>Tỷ lệ điểm biên</span><b>{fmt(image.edgeFraction*100)}%</b>
    </div>
    <details className="st-trace"><summary>Chi tiết ảnh và nguồn</summary>
      <p>Ảnh đã nắn của cảm biến 0. Chỉ số lấy trên vùng ảnh hợp lệ. Độ nét chưa đủ xác nhận có góc nhìn chồng lấn.</p>
      <p>SHA-256 theo miền {image.checksumDomain}</p><code>{image.sourceChecksum}</code>
    </details>
    <h3>Khả năng quan sát · Toàn bộ khung</h3>
    <div className="st-facts">
      <span>Ô hình học trong khung</span><b>{fmt(stats.union.fieldOfViewCells)}</b>
      <span>Ô có độ sâu</span><b>{fmt(stats.union.depthAssessedCells)}</b>
      <span>Tia có vật gần hơn sàn</span><b>{fmt(stats.union.hiddenRays)} / {fmt(stats.union.assessedRays)}</b>
      <span>Ô gần sàn</span><b>{fmt(stats.union.floorCandidateCells)}</b>
    </div>
    <details><summary>Thiếu camera hoặc lệch góc</summary>
      <p>Khi bỏ {cameraName(id)}, số ô có độ sâu thay đổi từ {fmt(c.allFrames.depthAssessedCells)} thành {fmt(other.depthAssessedCells)}.
        Số ô gần sàn được hai góc hỗ trợ còn {fmt(other.multiViewFloorCells)}.</p>
      <p>Xoay ngang thêm 1° trong phép thử làm đổi {fmt(stats.changedFovCells)} ô trường nhìn và {fmt(stats.changedFloorCells)} ô gần sàn.</p>
      {c.commonCellConsistency.filter(v=>v.cameras.includes(id)).map(v=><p key={v.cameras.join('-')}>
        {v.cameras.map(cameraName).join(' – ')} · {fmt(v.commonCells)} ô chung, {fmt(v.bothFloor)} ô cùng gần sàn,
        {' '}{fmt(v.onlyOneFloor)} ô chỉ một bên gần sàn.</p>)}
      <p>Chưa xác minh đồng bộ vật lý. Không nối quỹ đạo.</p>
    </details>
  </aside>;
}
