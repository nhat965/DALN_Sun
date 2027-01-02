import { useState } from 'react';
import { Download, ScanLine } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../../ui/primitives';
import { fmt } from '../contract';
import { base, useSpatial } from './api';
import type { Report } from './siteContract';
import { affine, surface, matchesStudy, matchesSurface, type Surface } from './opticalContract';
import { OpticalViewer } from './OpticalViewer';
import { PairPhotos, type Method } from './PairPhotos';
import type { SiteSelection } from './siteScene';
import './surface.css';

const px=(value:number|null)=>value===null?'Chưa đo':fmt(value,2)+' px';
function Cameras({d,focus,change}:{d:Surface['data'];focus:SiteSelection;change:(s:SiteSelection)=>void}){
  const label=(id:string)=>'C'+(d.cameraOrder.indexOf(id)+1);
  const compare=d.methods.affine;
  const pairs=d.pairs.filter(p=>!focus.camera||p.cameras.includes(focus.camera));
  return <aside className="iv-panel st-stack st-trace">
    <div className="st-row st-between"><h2>Khớp camera</h2><Status>{d.cameras.length}/{d.cameraOrder.length} góc</Status></div>
    <div className="st-row st-cam-buttons">
      {d.cameraOrder.map(id=><Button key={id} aria-pressed={focus.camera===id}
        onClick={()=>change(focus.camera===id?{}:{camera:id})}>{label(id)}{!d.cameras.includes(id)?' · Rời':''}</Button>)}
    </div>
    <p>{d.rejectedBranches.flat().map(label).join(', ')} chưa đủ điểm khớp đáng tin cậy.
      Hệ riêng neo tại {label(d.anchor)}. Chưa xác nhận phương thẳng đứng.</p>
    <div className="st-facts">
      <span>Cặp có chung hệ</span><b>{compare.comparablePairs}/{compare.allPairs}</b>
      <span>Khớp với tư thế công bố</span><b>{compare.separated.reference}/{compare.separated.matches}</b>
      <span>Ghép ảnh với độ sâu</span><b>{compare.separated.candidate}/{compare.separated.matches}</b>
      <span>Sau tối ưu thử nghiệm</span><b>{d.methods.refined.separated.candidate}/{d.methods.refined.separated.matches}</b>
    </div>
    <p>Kiểm trên khung {d.testFrames.join(', ')}. Chỉ tính điểm cách mọi điểm đầu vào hơn 4 px trên cả hai ảnh.
      Vẫn là cùng cảnh. Xem kết quả trước tối ưu.</p>
    <details open={!!focus.camera}><summary>Điểm đạt theo cặp camera</summary>
      {pairs.map(p=><div className="st-row st-between st-pair-row" key={p.cameras.join('/')}>
        <span>{p.cameras.map(label).join(' – ')}</span>
        <b>{!p.candidate?'Khác hệ':!p.candidate.symmetricEpipolarPx.n?'Thiếu điểm':
          p.candidate.accepted+'/'+p.candidate.symmetricEpipolarPx.n}</b></div>)}
    </details>
    <details><summary>Sai lệch khi khép vòng</summary>
      {d.loops.map(l=><p key={l.pair.join('/')}>{l.pair.map(label).join(' – ')} · Xoay {fmt(l.rotationDeg,2)}°,
        hướng dịch {fmt(l.directionDeg,2)}°, tỷ số đường đáy {fmt(l.scaleRatio,2)}.</p>)}
    </details>
  </aside>;
}

function SurfaceWorkspace({r}:{r:Surface}){
  const [method,choose]=useState<Method>('plane');
  const [selection,set]=useState<SiteSelection>({});
  const q=useSpatial('geometry',{source:'affine',version:r.geometryVersion},affine,r.checksum,true,v=>matchesSurface(r,v));
  const d=r.data, g=q.data?.data;
  const regions=g?.surface.regions??[];
  const area=regions.find(v=>v.id===selection.object)??(!selection.camera?regions[0]:undefined);
  const focus=area?{object:area.id}:selection;
  const m=d.metrics[method];
  return <>
    <section className="iv-panel st-stack st-trace">
      <div className="st-row st-between">
        <h2><ScanLine size={18}/> Cùng một kệ trên hai ảnh <Status tone="warning">Chưa gắn SKU</Status></h2>
        <div className="view-toggle" role="group" aria-label="Cách chiếu mặt kệ">
          <button aria-pressed={method==='plane'} onClick={()=>choose('plane')}>Mặt kệ 3D</button>
          <button aria-pressed={method==='appearance'} onClick={()=>choose('appearance')}>Khớp 2D</button>
        </div>
      </div>
      <PairPhotos study={d} regions={regions} method={method} selected={area?.id??''} change={id=>set({object:id})}/>
      {q.isError?<div className="st-advice"><p>Thiếu tệp hình học cục bộ. Có thể xem báo cáo và mốc kiểm tra.
        Chạy <code>npm run retail:spatial:doctor</code> để kiểm tra nguồn.</p>
        <Button onClick={()=>void q.refetch()}>Tải lại hình học</Button></div>:!g?
        <Loading label="Đang kiểm tra hệ tọa độ cục bộ…"/>:<>
        <div className="st-row st-cam-buttons" role="group" aria-label="Các vùng kệ">
          {regions.map(v=><Button key={v.id} aria-pressed={v.id===area?.id}
            onClick={()=>set({object:v.id})}>{v.id} · {v.label}</Button>)}
        </div>
        {area&&<p><b>{area.label}</b> · Hai cách chiếu lệch nhau trung vị {px(area.spreadPx.p50)} tại bốn đỉnh.
          Vùng minh họa bằng tay. Tồn kho và tình trạng hàng chưa biết.</p>}
      </>}
      <div className="st-values st-surface-values">
        <div><span>Cặp trong {d.limitPx} px</span><b>{m.all.supported} / {m.all.matches}</b><small>Khung {d.evaluationFrames.join(', ')}</small></div>
        <div><span>Sai lệch trung vị</span><b>{px(m.all.transferPx.p50)}</b><small>P95 · {px(m.all.transferPx.p95)}</small></div>
        <div><span>Điểm tách khỏi bước khớp</span><b>{m.separated.supported} / {m.separated.matches}</b>
          <small>P95 · {px(m.separated.transferPx.p95)}</small></div>
      </div>
      <details><summary>Giới hạn của kết quả</summary>
        <p>Đã loại {d.excludedNearManual} cặp gần mốc thủ công trước khi khớp mặt kệ. {d.support}/{d.candidates} cặp ủng hộ mặt phẳng 3D.
          Trung vị chiếu lại trên các điểm được giữ là {px(d.reprojectionPx.p50)}.</p>
        <p>Sai lệch trên khung khác lấy giá trị lớn hơn của hai chiều chiếu. Các cặp SIFT có thể khớp nhầm.
          Chưa xác minh kích thước ngăn, vị trí từng sản phẩm hay đồng bộ vật lý.</p>
      </details>
    </section>
    <div className="st-layout">
      {g?<div className="st-stack">
        <OpticalViewer review={g} order={d.cameraOrder} regions={regions} selection={focus}
          change={set}/>
        <div className="st-row st-exports">
          <span>Điểm và camera</span>
          {['affine.svg','affine.gltf','geometry.json'].map(file=><a key={file} download={file}
            href={base+file+'?'+(file==='geometry.json'?'source=affine&':'')+'version='+r.geometryVersion}>
            <Download size={15}/>{file==='geometry.json'?'JSON có vùng kệ':file.split('.')[1].toUpperCase()}</a>)}
        </div>
      </div>:<p>Đám mây điểm cần kết quả cùng phiên bản trên máy.</p>}
      <Cameras d={d} focus={focus} change={set}/>
    </div>
  </>;
}

export function SurfaceReview({report:r}:{report:Report}){
  const q=useSpatial('surface',{},surface,r.checksum,true,v=>matchesStudy(r,v));
  if(q.isError)return <ErrorState error={q.error} onRetry={()=>void q.refetch()}/>;
  return q.data?<SurfaceWorkspace key={q.data.geometryVersion} r={q.data}/>:<Loading label="Đang đối chiếu ảnh và mốc kệ…"/>;
}
