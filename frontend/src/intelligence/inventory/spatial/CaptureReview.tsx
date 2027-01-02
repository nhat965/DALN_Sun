import { lazy, Suspense, useRef, useState } from 'react';
import { Aperture, FileJson, GitFork } from 'lucide-react';
import { Button, Loading, Status } from '../../../ui/primitives';
import { fmt, type Navigate } from '../contract';
import { openCapture, type Capture, type LocalResult } from './captureContract';
import { OpticalViewer } from './OpticalViewer';
import '../../../scene/scene.css';
import './spatial.css';
import './site.css';
import './capture.css';
const LocalPanel=lazy(()=>import('./LocalPanel'));

const flag:Record<string,string>={
  EXACT_GRAY_DUPLICATE:'Trùng ảnh',FEW_FEATURES:'Ít đặc trưng',CHECK_EXPOSURE:'Kiểm tra sáng tối',
  CHECK_FOCUS:'Kiểm tra độ nét',LOW_TEXTURE:'Thiếu chi tiết',
};
const reason:Record<string,string>={
  CANDIDATE:'Có đường nối',PLANAR_OR_ROTATION:'Cảnh phẳng hoặc xoay tại chỗ',FEW_MATCHES:'Ít điểm chung',
  LOCALIZED_MATCHES:'Điểm quá tập trung',CHEIRALITY_OR_PARALLAX:'Góc nhìn hoặc độ sâu chưa đủ',
  WEAK_GEOMETRY:'Hình học yếu',NO_ESSENTIAL_MATRIX:'Chưa xác định được chuyển động',
  NUMERICAL_FAILURE:'Không giải được tư thế',
};
const countLabel=(x:number|null)=>x===null?'Chưa đo':fmt(x,2)+' px';

function Network({r,active,select}:{r:Capture;active:string;select:(id:string)=>void}){
  const keys=r.solverImageIds;
  const step=2*Math.PI/keys.length;
  const index=keys.indexOf(active);
  const coords=(i:number)=>[200+156*Math.sin(i*step),200-156*Math.cos(i*step)];
  const links=r.overlap.filter(p=>p.status==='CANDIDATE');
  const connected=links.filter(p=>p.a===active||p.b===active);
  return <div className="st-capture-net">
    <svg viewBox="0 0 400 400" aria-label="Đồ thị các góc chụp" role="group">
      <circle cx="200" cy="200" r="156" stroke="#c1cdda" fill="none" strokeDasharray="4 4"/>
      {links.map(p=>{
        const [x,y]=coords(keys.indexOf(p.a)),[u,v]=coords(keys.indexOf(p.b));
        const hot=connected.includes(p);
        return <line key={p.a+'/'+p.b} x1={x} y1={y} x2={u} y2={v}
          stroke={hot?'#1564b0':'#92a8bd'} strokeWidth={hot?2.5:1.25} opacity={hot?1:Math.min(1,20/links.length)}/>;
      })}
      {keys.map((id,i)=>{
        const [x,y]=coords(i);
        const registered=r.images.find(v=>v.imageId===id)?.registered;
        return <g key={id} transform={'translate('+x+','+y+')'} role="button" aria-label={'Ảnh '+id}
          aria-pressed={i===index} tabIndex={0} onClick={()=>select(id)}
          onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(id);}}}>
          <circle r={Math.min(23,420/keys.length)} stroke={i===index?'#c16a0c':'#516b87'}
            strokeWidth={i===index?4:1.5} fill={registered?'#165385':'white'}/>
          <text y="5" textAnchor="middle" fontSize="14" fontWeight="600" fill={registered?'white':'#244569'}>{i+1}</text>
        </g>;
      })}
    </svg>
    <p>{r.graph.length} cụm · {links.length}/{r.overlap.length} cặp có đường nối. Nút xanh đậm đã ước lượng được tư thế.
      Vị trí nút theo thứ tự ảnh, chưa thể hiện tọa độ thật.</p>
  </div>;
}

function Intake({r}:{r:Capture}){
  const [active,select]=useState(r.solverImageIds[0]);
  const row=r.images.find(v=>v.imageId===active);
  if(!row)return null;
  const adjacent=r.overlap.filter(p=>p.a===active||p.b===active).sort((a,b)=>b.usable-a.usable||b.matches-a.matches);
  const planar=adjacent.some(p=>p.status==='PLANAR_OR_ROTATION');
  const group=r.graph.find(g=>g.includes(active));
  return <div className="st-layout">
    <section className="iv-panel st-stack st-trace">
      <div className="st-row st-between">
        <h2><GitFork size={18}/> Góc chụp và điểm chung</h2>
        <label>Ảnh cần xem<select value={active} onChange={e=>select(e.target.value)}>
          {r.solverImageIds.map((id,i)=><option key={id} value={id}>{i+1} · {id}</option>)}
        </select></label>
      </div>
      <Network r={r} active={active} select={select}/>
    </section>
    <aside className="iv-panel st-stack st-trace">
      <h2>{row.imageId} <Status tone={row.registered?'neutral':'warning'}>
        {row.registered?'Đã ước lượng':'Chưa nối được'}</Status></h2>
      <div className="st-facts">
        <span>Kích thước xử lý</span><b>{row.resolution.join(' × ')} px</b>
        <span>Độ nét · Phương sai Laplacian</span><b>{fmt(row.laplacianVariance,1)}</b>
        <span>Điểm quá tối / sáng</span><b>{fmt(100*row.clippedDark,1)}% / {fmt(100*row.clippedLight,1)}%</b>
        <span>Điểm biên</span><b>{fmt(100*row.edgeFraction,1)}%</b>
        <span>Ảnh trong cụm</span><b>{group?.length}</b>
      </div>
      <p>{row.intrinsics==='ESTIMATED_INTRINSICS'?'Tiêu cự ước lượng từ kích thước ảnh.':'Thông số ống kính cung cấp, chưa kiểm chứng.'}</p>
      {!!row.flags.length&&<p>{row.flags.map(f=>flag[f]??f).join(' · ')}. Tăng ánh sáng đều, giữ chắc máy và lấy nét vào mép kệ.</p>}
      {!row.registered&&<p className="st-advice">{planar?'Tránh đứng yên xoay máy. Bước chéo để thấy cả cạnh lẫn mặt kệ.':
        'Chụp thêm ảnh trung gian nối với cụm chính. Giữ một biển hiệu hoặc góc kệ đặc trưng xuất hiện ở cả hai ảnh.'}</p>}
      <h3>Đối chiếu với các ảnh khác</h3>
      <div className="st-list st-capture-edges">{adjacent.map(p=>{
        const id=p.a===active?p.b:p.a;
        return <button key={id} onClick={()=>select(id)}><span><b>{id}</b> · {reason[p.status]??p.status}</span>
          <span>{p.usable}/{p.matches} điểm</span></button>;
      })}</div>
      <p>Điểm qua kiểm tra độ sâu và thị sai trên tổng số cặp khớp. Cả cặp ảnh cần đủ độ phủ và tránh suy biến.</p>
    </aside>
  </div>;
}
function LocalWorkspace({result}:{result:LocalResult}){
  const {report:r,review}=result;
  const [editing,edit]=useState(false);
  const duplicates=r.images.filter(v=>v.duplicateOf);
  return <>
    <section className="iv-panel st-stack st-trace">
      <div className="st-row st-between"><h2><Aperture size={18}/>{r.intake.collectionId}</h2>
        <Status tone="warning">{r.sourceMode==='synthetic'?'Khai báo mô phỏng R12':r.intake.origin?'Mẫu Tokyo · Báo cáo cục bộ':'Ảnh cục bộ · Chưa xác minh'}</Status>
        <Status tone="warning">{r.status==='SPARSE_CANDIDATE'?'Đám mây điểm thử nghiệm':'Chưa đủ góc chụp'}</Status></div>
      <div className="st-values">
        <div><span>Ước lượng được tư thế</span><b>{r.images.filter(v=>v.registered).length} / {r.submitted} ảnh</b>
          <small>{r.uniqueImages} ảnh khác nhau · {r.duplicatesExcluded} ảnh trùng · {r.intake.failed.length} lỗi</small></div>
        <div><span>Thời gian xử lý</span><b>{fmt(r.runtime.wallSeconds,1)} giây</b>
          <small>{r.selected?.replace('_',' ')??'Không có ảnh hợp lệ'}</small></div>
      </div>
      {duplicates.map(p=><p key={p.imageId}>{p.imageId} trùng {p.duplicateOf}. Đã loại khỏi phép ghép.</p>)}
      {r.intake.failed.map(p=><p key={p.imageId}>{p.imageId} · {p.error}. Kiểm tra lại tệp hoặc chụp lại.</p>)}
        {r.protocolWinner&&r.status==='SPARSE_CANDIDATE'&&<p>
          {r.protocolWinner.replace('_',' ')} dẫn đầu theo số góc đã ghép, số điểm thấy từ ít nhất ba góc và tổng số điểm.
          {r.protocolWinner!==r.selected&&' Đang xem WALK ROOTSIFT để kiểm tra mặt phẳng vì hai phương pháp ghép được cùng số góc.'}
        </p>}
      {r.candidates&&<div className="st-capture-trials">{Object.entries(r.candidates).map(([method,trial])=>{
        const data=trial.prefixes[0];
        return <article key={method} data-selected={r.selected===method}>
          <b>{method.replace('_',' ')} {r.selected===method?'· Đang xem':''}</b>
          <div>{data.registeredCameras} góc · {data.pointCount} điểm</div>
          {data.multiViewLandmarks!==undefined&&<div>{data.multiViewLandmarks} điểm từ ít nhất ba góc</div>}
          {data.localizedOnly&&<div>{data.triangulatingCameras} góc dựng điểm · {data.localizedOnly.length} chỉ định vị</div>}
          {data.bundleAdjustment?.selectedFocalPx&&<div>Tiêu cự ước lượng {fmt(data.bundleAdjustment.selectedFocalPx,1)} px</div>}
          <div>Trung vị · {countLabel(data.reprojectionPx.p50)}</div>
          <div>P95 · {countLabel(data.reprojectionPx.p95)}</div>
        </article>;
      })}</div>}
      <p>Sai số chiếu lại trên chính các điểm đã ghép. Số góc nối được và số điểm chỉ giúp chọn bản xem thử.
        Chưa có xác nhận mặt sàn, tỷ lệ thật hoặc vị trí sản phẩm.</p>
    </section>
    <Intake r={r}/>
    {review&&<div className="st-row">
      <Button onClick={()=>edit(!editing)}>{editing?'Đóng công cụ mặt kệ':'Đánh dấu vùng kệ'}</Button>
      <span>Chỉ dùng cho bản dựng này. Không liên kết tồn kho.</span>
    </div>}
    {review?.supportPlane?.status==='UNAVAILABLE'&&<p className="st-advice">Chưa đủ dữ liệu để định hướng mặt phẳng.
      Chụp thêm phần sàn trong ít nhất bốn góc khác nhau, giữ máy thẳng và nhìn gần ngang.</p>}
    {review&&editing?<Suspense fallback={<Loading label="Đang mở công cụ mặt kệ…"/>}>
      <LocalPanel g={review} r={{...r,sourceRevision:r.intake.manifestChecksum}} media={r.intake.example?'example':'local'}/>
    </Suspense>:review?<OpticalViewer review={review} order={r.solverImageIds}
      plane={review.supportPlane?.status==='SUPPORT_CANDIDATE'?review.supportPlane:undefined}/>:
      r.geometryVersion&&<p className="st-advice">Chọn cùng lúc báo cáo và tệp kết thúc bằng <code>-capture-review.json</code> để xem điểm 2D/3D.</p>}
    <details className="st-trace"><summary>Nguồn của báo cáo</summary>
      <p>SHA-256 <code>{result.digest}</code></p>
      <p>Danh sách ảnh <code>{r.intake.manifestChecksum}</code></p>
      {r.intake.origin&&<p>{r.intake.origin.author} · {r.intake.origin.license} · {r.intake.origin.datasetId}.
        Khung xám nén trong bộ nhớ. Wikimedia còn chờ rà soát chuyển nguồn. Mã video <code>{r.intake.origin.sourceChecksum}</code></p>}
      <p>Kết quả chỉ dùng để xem trên máy. Mã kiểm tra không xác nhận nguồn hoặc quyền sử dụng.</p>
    </details>
  </>;
}

export default function CaptureReview({navigate}:{navigate:Navigate}){
  const [result,set]=useState<LocalResult|null>(null);
  const [busy,wait]=useState(false);
  const [error,fail]=useState(false);
  const run=useRef(0);
  const pick=async (files:File[])=>{
    const id=++run.current;
    set(null);fail(false);wait(!!files.length);
    if(!files.length)return;
    try {const next=await openCapture(files);if(id===run.current)set(next);}
    catch {if(id===run.current)fail(true);}
    finally {if(id===run.current)wait(false);}
  };
  return <div className="st-root st-site">
    <header className="st-row st-between st-heading">
      <div><h2><FileJson size={18}/> Báo cáo trên máy <Status>Chỉ xem</Status></h2>
        <p>Đọc JSON ngay trong thẻ này. Không tải ảnh hay tệp lên máy chủ.</p></div>
      <div className="st-row">
        <Button onClick={()=>navigate({tab:'shopmap'},true)}>ShopMap · Site03</Button>
        <Button onClick={()=>navigate({tab:'motion'},true)}>Góc quay thực</Button>
        <Button onClick={()=>navigate({tab:'collect'},true)}>Chuẩn bị pilot</Button>
        <Button onClick={()=>navigate({tab:'twin'},true)}>Bản sao số R12</Button>
      </div>
    </header>
    <section className="iv-panel st-stack st-trace">
      <div className="st-row st-between">
        <label className="st-files">Chọn báo cáo và hình học nếu có
          <input type="file" multiple accept=".json" onChange={e=>{
            const files=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';void pick(files);
          }}/>
        </label>
        {(result||busy)&&<Button onClick={()=>void pick([])}>Đóng báo cáo</Button>}
      </div>
      <p>Dùng tệp kết thúc bằng <code>-capture-results.json</code> và <code>-capture-review.json</code> của cùng lần dựng.
        Giữ nguyên tên tệp. Giới hạn 1 MiB mỗi tệp.</p>
      {error&&<p role="alert">Không mở được báo cáo. Kiểm tra phiên bản, tên, dung lượng và mã kiểm tra của cả hai tệp rồi chọn lại.</p>}
      <details open={!result}><summary>Cách tạo kết quả từ ảnh của cửa hàng</summary>
        <p>Dùng thư mục riêng bên ngoài dự án, chỉ chứa ảnh đã được phép sử dụng. Ưu tiên 15–20 ảnh JPEG, PNG hoặc WebP.
          Chạy hai lệnh sau trong thư mục dự án, thay đường dẫn bằng thư mục ảnh của bạn.</p>
        <div className="st-capture-commands">
          <code>npm run retail:spatial:prepare -- --capture "D:\AnhCuaHang" --id cua-hang-01</code>
          <code>npm run retail:spatial:reconstruct -- --capture "D:\AnhCuaHang"</code>
        </div>
        <p>Với tối đa 20 ảnh chụp khi di chuyển, giữ máy thẳng và nhìn gần ngang, thêm <code>--walk</code> vào lệnh dựng.
          Nếu ảnh dùng cùng máy, cùng độ phân giải, không đổi mức thu phóng và chưa có hiệu chuẩn, có thể thử thêm
          {' '}<code>--shared-lens</code> để ước lượng chung tiêu cự và định vị các góc còn thiếu.
          Dùng <code>npm run retail:spatial:reconstruct -- --example r12-walk</code> để thử 20 góc mô phỏng, không cần tải ảnh.</p>
        <p>Nếu đã có video Tokyo đúng phiên bản trên máy, thử <code>npm run retail:spatial:reconstruct -- --example tokyo-walk --shared-lens</code>.
          Lệnh không tự tải video. Chọn “Góc quay thực” để xem mẫu có sẵn.</p>
        <p>Nếu máy đã có video và hiệu chuẩn Site03, thử <code>npm run retail:spatial:reconstruct -- --example site03</code>.
          Kết quả nằm trong thư mục <code>spatial-intelligence-v1</code> của bộ nghiên cứu tồn kho.</p>
      </details>
    </section>
    {busy?<Loading label="Đang đối chiếu tệp…"/>:result&&<LocalWorkspace result={result} key={result.digest}/>}
  </div>;
}
