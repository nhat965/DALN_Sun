import { lazy, Suspense, useMemo, useState } from 'react';
import { Box, Download, Images, MapPinned } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../../ui/primitives';
import { Filter } from '../Catalog';
import { fmt, type Navigate } from '../contract';
import { base, useSpatial } from './api';
import { report, review, maps, matchesMaps, matchesReport, type Report } from './siteContract';
import { category, colors, depthScene, mapScene, type SiteSelection } from './siteScene';
import { SitePlan } from './SitePlan';
import { SiteImaging } from './SiteImaging';
import { RegistrationStudy } from './RegistrationStudy';
import { SurfaceReview } from './SurfaceReview';
import { StillReview } from './StillReview';
import '../../../scene/scene.css';
import './spatial.css';
import './site.css';

const SiteCloud=lazy(()=>import('./SiteCloud'));
const FloorReview=lazy(()=>import('./FloorReview'));
const DisplayReview=lazy(()=>import('./DisplayReview'));
const variants:Record<string,string>={display:'Mặt tủ · Ba góc chụp',depth:'Độ sâu stereo · Hệ công bố',floor:'Điểm sàn · Đối chiếu ảnh',stills:'Sáu ảnh · Tự ghép tư thế',affine:'Mặt kệ · Ghép camera','Crop/VGGT-Height':'VGGT-Height · Bản lưu',
  'Stereo-ShopMap':'Stereo-ShopMap · Bản lưu'};

function StoredScene({r,variant}:{r:Report;variant:string}) {
  const [focus,select]=useState<SiteSelection>({});
  const [mode,view]=useState<'2D'|'3D'>('2D');
  const [show,toggle]=useState(true);
  const cache=useSpatial('maps',{version:r.geometryVersion},maps,r.checksum,true,v=>matchesMaps(r,v));
  const map=cache.data?.data[variant];
  const scene=useMemo(()=>map && mapScene(map),[map]);
  const info=r.data.quality.existingMaps.find(m=>m.variant===variant);
  if(cache.isError)return <LocalMissing reload={()=>void cache.refetch()}/>;
  if(!map || !scene || !info) return <Loading label="Đang đối chiếu phiên bản ShopMap…"/>;
  const object=map.obstacles.find(o=>o.id===focus.object);
  const camera=map.cameras.find(o=>o.camera_id===focus.camera);
  const props={scene,focus,change:select,frustum:show};
  return <div className="st-layout">
    <section className="iv-panel st-stack">
      <div className="st-row st-between">
        <h2><Box size={18}/>{variant}</h2><SwitchView mode={mode} change={view}/>
      </div>
      <div className="st-filters st-map-options">
        <Filter label="Vật thể" empty="Tất cả" value={focus.object} onChange={v=>select({object:v||undefined})}
          values={Object.fromEntries(map.obstacles.map(o=>[o.id,(category[o.kind]??o.kind)+' '+o.id]))}/>
        <Filter label="Camera cục bộ" empty="Chọn camera" value={focus.camera} onChange={v=>select({camera:v||undefined})}
          values={Object.fromEntries(map.cameras.map(c=>[c.camera_id,c.camera_id]))}/>
        <label className="iv-check"><input type="checkbox" checked={show} onChange={e=>toggle(e.target.checked)}/> Trường nhìn</label>
      </div>
      {mode==='2D'?<SitePlan {...props}/>:<Suspense fallback={<Loading label="Đang mở mô hình…"/>}><SiteCloud {...props}/></Suspense>}
      <Legend rows={[[colors.shelf,'Kệ'],[colors.other,'Vật thể khác'],[colors.selected,'Đang chọn'],
        [colors.overlap,mode==='2D'?'Gạch chéo · Độ sâu giả định':'Độ sâu giả định']]}/>
      <p>Khung bao của bản dựng, chưa xác nhận biên cửa hàng hoặc vùng đi lại.
        Hình khối theo kích thước lưu trong bản dựng, chưa đo chiều cao thực.</p>
    </section>
    <aside className="iv-panel st-stack st-trace">
      <h2>Kiểm tra bản dựng <Status tone={info.quality.connected?'neutral':'warning'}>
        {info.quality.connected?'Đồ thị liên thông':'Đồ thị rời rạc'}</Status></h2>
      <div className="st-facts">
        <span>Vật thể / kệ</span><b>{info.objects} / {info.shelves}</b>
        <span>Độ sâu giả định</span><b>{info.assumedDepth}</b>
        <span>Cặp chồng lấn</span><b>{info.overlaps.length}</b>
        <span>Tỷ lệ khớp mặt phẳng</span><b>{fmt(info.quality.floor_inlier_fraction*100)}%</b>
      </div>
      <p>Hệ riêng của {variant}. Không chồng ghép lên ảnh ở hệ công bố, không liên kết SKU.</p>
      {object?<article className="st-advice">
        <b>{category[object.kind]??object.kind} {object.id}</b>
        <p>Góc dưới trái ({fmt(object.rect[0])}, {fmt(object.rect[1])}) · Góc trên phải ({fmt(object.rect[2])}, {fmt(object.rect[3])}).</p>
        <p>Cao {fmt(object.height)} đơn vị mô hình · {object.assumed_depth?'Độ sâu giả định':'Độ sâu theo bản dựng'}.</p>
        <p>Góc hỗ trợ · {object.views.join(', ')||'Chưa rõ'}</p>
      </article>:camera?<article className="st-advice">
        <b>{camera.camera_id} · Hệ riêng</b>
        <p>Tâm ({camera.camera_parameters.center.map(v=>fmt(v)).join(', ')})</p>
        <p>Hướng ({camera.camera_parameters.direction.map(v=>fmt(v)).join(', ')})</p>
        <p>Chưa có xác nhận hiệu chuẩn hoặc liên hệ vật lý với kệ.</p>
      </article>:<p>Chọn vật thể hoặc camera để xem tọa độ cục bộ.</p>}
      <h3>Vị trí cần rà soát</h3>
      <div className="st-list">{info.overlaps.map(row=><button key={row.objects.join('/')}
        onClick={()=>select({object:row.objects[0]})}><span>Vật thể {row.objects.join(' và ')}</span>
        <span>IoU {fmt(row.iou*100)}%</span></button>)}</div>
      <p>Hệ tọa độ <code>{map.coordinate_system.frame_id}</code></p>
      <p>Hiệu chuẩn <code>{map.calibration_version}</code></p>
    </aside>
  </div>;
}
function SwitchView({mode,change}:{mode:'2D'|'3D';change:(m:'2D'|'3D')=>void}){
  return <div className="view-toggle" role="group" aria-label="Chế độ bản dựng">
    {(['2D','3D'] as const).map(v=><button key={v} aria-pressed={mode===v} onClick={()=>change(v)}>{v}</button>)}
  </div>;
}
function Legend({rows}:{rows:[string,string][]}){
  return <div className="iv-key">{rows.map(([color,label])=><span key={label}><i style={{background:color}}/>{label}</span>)}</div>;
}
function LocalMissing({reload}:{reload:()=>void}){
  return <div className="iv-panel st-stack">
    <h3>Chưa có bản dựng đúng phiên bản trên máy</h3>
    <p>Có thể đọc báo cáo thí nghiệm độc lập với tệp cục bộ. Kiểm tra nguồn bằng lệnh
      {' '}<code>npm run retail:spatial:doctor</code>.</p><Button onClick={reload}>Kiểm tra lại bản dựng</Button>
  </div>;
}
function DepthReview({r}:{r:Report}){
  const [mode,view]=useState<'2D'|'3D'>('2D');
  const [selected,choose]=useState(r.data.coverage.cameras[0].cameraId);
  const [frustum,toggle]=useState(false);
  const q=useSpatial('geometry',{source:'site03',version:r.geometryVersion},review,r.checksum,true,v=>matchesReport(r,v));
  const asset=q.data?.data;
  const scene=useMemo(()=>asset && depthScene(asset),[asset]);
  const change=({camera}:SiteSelection)=>{if(camera){choose(camera);toggle(true);}};
  const {allFrames:a,firstFrame:first}=r.data.coverage;
  const {reference,proposal}=r.data.alternativePlane;
  const camera=scene?.cameras.find(c=>c.id===selected);
  const props=scene && {scene,focus:{camera:selected},change,frustum};
  const control=(id:string)=>change({camera:id});
  return <>
    <div className="st-layout">
      <section className="iv-panel st-stack st-trace">
        <div className="st-row st-between">
          <h2><MapPinned size={18}/>{mode==='2D'?'Bằng chứng mặt sàn':'Điểm lặp theo thời gian'}</h2>
          {scene && <SwitchView mode={mode} change={view}/>}
        </div>
        {q.isError?<LocalMissing reload={()=>void q.refetch()}/>:!props||!asset?<Loading label="Đang kiểm tra dữ liệu độ sâu…"/>:<>
          <div className="st-row st-between">
            <label className="iv-check"><input type="checkbox" checked={frustum} onChange={e=>toggle(e.target.checked)}/>
              {mode==='2D'?'Chỉ xem lớp độ sâu của ':'Hiện chóp quan sát của '}{camera?.name}</label>
            <span>{mode==='2D'?fmt(a.windowCells)+' ô':fmt(asset.cloud.displayed)+' / '+fmt(asset.cloud.candidateVoxels)+' điểm'}</span>
          </div>
          {mode==='2D'?<SitePlan {...props}/>:<Suspense fallback={<Loading label="Đang mở điểm 3D…"/>}>
            <SiteCloud {...props}/></Suspense>}
          <Legend rows={mode==='3D'?[['#256493','Thấp'],['#c25929','Cao'],[colors.selected,'Camera chọn']]:
            frustum?[[colors.unknown,'Trong khung, thiếu độ sâu'],[colors.near,'Có vật gần hơn'],[colors.far,'Sau mặt phẳng'],
              [colors.single,'Gần Z = 0']]:[[colors.unknown,'Chưa biết'],[colors.near,'Có vật gần hơn'],[colors.far,'Sau mặt phẳng'],
              [colors.single,'Một góc gần sàn'],[colors.multi,'Nhiều góc gần sàn']]}/>
          <p>{mode==='2D'?'Cửa sổ phân tích, không phải ranh giới cửa hàng. Một ô có thể thay đổi giữa các khung. Ưu tiên hiển thị bằng chứng gần sàn.':
            'Màu theo độ cao trong hệ công bố. Kéo để xoay, cuộn để phóng to. Các đường lưới chỉ giúp đọc tọa độ.'}</p>
          {camera && <p>{camera.name} · Tâm ({camera.center.map(v=>fmt(v)).join(', ')}) · Hướng ({camera.direction.map(v=>fmt(v)).join(', ')}).
            Tư thế công bố, chưa kiểm chứng.</p>}
          <div className="st-row st-exports">{['site03.svg','site03.gltf','geometry.json'].map(file=>
            <a key={file} download={file} href={base+file+'?'+(file==='geometry.json'?'source=site03&':'')+'version='+r.geometryVersion}>
              <Download size={15}/>{file.split('.')[1].toUpperCase()}</a>)}</div>
        </>}
        <div className="st-values">
          <div><span>Có bằng chứng độ sâu</span><b>{fmt(a.depthAssessedCells)} / {fmt(a.windowCells)} ô</b>
            <small>{fmt(a.unknownCells)} ô chưa biết</small></div>
          <div><span>Gần sàn từ nhiều góc</span><b>{fmt(a.multiViewFloorCells)} ô</b><small>Trong {fmt(a.floorCandidateCells)} ô gần Z = 0</small></div>
        </div>
        <details><summary>Độ nhạy theo thời gian và mặt phẳng</summary>
          <p>Ở khung đầu có {fmt(first.depthAssessedCells)} ô có độ sâu và {fmt(first.multiViewFloorCells)} ô gần sàn đa góc.</p>
          <p>Thử khớp mặt phẳng từ khung đầu, kiểm ở các khung còn lại. Số ô gần sàn đa góc thay đổi từ
            {' '}{fmt(reference.multiViewFloorCells)} thành {fmt(proposal.multiViewFloorCells)}. Giả thuyết này chưa thay thế Z = 0.</p>
        </details>
      </section>
      <SiteImaging report={r} id={selected} choose={control}/>
    </div>
    <RegistrationStudy r={r.data} selected={selected} choose={control}/>
  </>;
}
export default function ShopMapReview({navigate}:{navigate:Navigate}) {
  const [variant,choose]=useState('display');
  const q=useSpatial('reconstruction',{},report);
  const r=q.data;
  if(q.isError)return <ErrorState error={q.error} onRetry={()=>void q.refetch()}/>;
  if(!r)return <Loading label="Đang kiểm tra báo cáo tái dựng…"/>;
  return <div className="st-root st-site">
    <header className="st-row st-between st-heading">
      <div><h2><Images size={19}/> Site03 · Phiên 007 <Status>Chỉ xem</Status></h2>
        <p>{variant==='display'?'Tỷ lệ tương đối · Mốc thủ công':variant==='floor'?'Đối chiếu nhiều góc · Tâm camera công bố':variant==='stills'?'Sáu ảnh thật · Tỷ lệ tương đối':variant==='affine'?'Ảnh thật · Mốc thủ công · Hệ quang học cục bộ':
          r.data.inputs.length+' ảnh trong thí nghiệm · '+r.data.coverage.cameras.length+' góc cố định'} · Chưa xác minh tỷ lệ hoặc đồng bộ</p></div>
      <div className="st-row">
        <Filter label="Bản dựng" value={variant} values={variants} onChange={choose}/>
        <Button onClick={()=>navigate({tab:'capture'},true)}>Mở bộ ảnh đã xử lý</Button>
        <Button onClick={()=>navigate({tab:'motion'},true)}>Góc quay thực</Button>
        <Button onClick={()=>navigate({tab:'twin'},true)}>Bản sao số R12</Button>
        <Button onClick={()=>navigate({tab:'collect'},true)}>Chuẩn bị pilot</Button>
        <Button onClick={()=>navigate({tab:'shelf',photo:'tray-apple'},true)}>Ảnh AgriShelf</Button>
      </div>
    </header>
    {variant==='display'?<Suspense fallback={<Loading label="Đang mở mặt tủ…"/>}><DisplayReview report={r}/></Suspense>:
      variant==='floor'?<Suspense fallback={<Loading label="Đang mở dữ liệu sàn…"/>}><FloorReview report={r}/></Suspense>:
      variant==='depth'?<DepthReview r={r}/>:variant==='affine'?<SurfaceReview report={r}/>:variant==='stills'?<StillReview report={r}/>:
      <StoredScene key={variant} r={r} variant={variant}/>}
    <footer className="st-trace">Perceive · Multiview Retail Tracking · CC BY-NC 4.0 · Nghiên cứu phi thương mại.
      Bản dựng chưa gắn với bất kỳ sổ tồn kho nào.
      <details><summary>Phiên bản thí nghiệm</summary>
        <p>Nguồn <code>{r.sourceRevision}</code></p><p>Hình học của báo cáo độ sâu gốc <code>{r.geometryVersion}</code></p>
        <p>Hiệu chuẩn công bố <code>{r.calibrationVersion}</code></p>
      </details>
    </footer>
  </div>;
}
