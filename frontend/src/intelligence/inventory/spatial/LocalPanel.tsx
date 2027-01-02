import { useEffect, useMemo, useRef, useState } from 'react';
import { Focus } from 'lucide-react';
import type { Pixel, Panel } from '../../../../../packages/shopmap/optical_panel.mjs';
import { Button, Loading, Status } from '../../../ui/primitives';
import { fmt } from '../contract';
import type { Geometry } from './captureContract';
import { LocalFrame, type Shot } from './LocalFrame';
import ImageWorksheet from './ImageWorksheet';
import { OpticalViewer } from './OpticalViewer';
import type { Reply, Request } from './panel.worker';
import type { SiteSelection } from './siteScene';

const options={PLANE:'Khớp từ điểm 3D',FRONT:'Thử mặt nhìn thẳng',GUIDED:'Bốn góc tương ứng'};
const reasons:Record<string,string>={
  PANEL_ROI:'Chọn bốn góc theo vòng quanh một tứ giác lồi, đủ lớn trên ảnh.',
  PANEL_MARKS:'Chọn bốn góc tương ứng trên ảnh thứ hai theo cùng thứ tự.',
  INSUFFICIENT_POINTS:'Quá ít điểm 3D chiếu vào vùng đã chọn. Hãy chụp thêm các góc chéo có chi tiết chung.',
  LIMITED_SURFACE_SUPPORT:'Các điểm nằm gần một mặt phẳng chưa đủ nhiều hoặc quá tập trung.',
  NO_STABLE_SOLUTION:'Không xác định được mặt phẳng ổn định từ các điểm này.',
  UNBOUNDED_PROJECTION:'Có góc ở sau máy hoặc gần đường chân trời.',
  BEHIND_GUIDE_CAMERA:'Có điểm nằm sau camera hướng dẫn. Kiểm tra thứ tự góc và tư thế camera.',
};
async function savePanel(p:Panel,sourceMode:string){
  const data=new TextEncoder().encode(JSON.stringify({inputMode:sourceMode,annotationOrigin:'LOCAL_OPERATOR',panel:p},null,2)+'\n');
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));a.download=hash+'-optical-panel.json';
  try{a.click();}finally{setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
}

type Source={sourceMode:'real'|'synthetic';images:Shot[];solverImageIds:string[];sourceRevision:string};
type Access={g:Geometry;r:Source;media:'local'|'example'}|{g:Geometry;r:Source;media:'site03';version:string};
function Pair({g,r,anchor,target,media,siteVersion}:{g:Geometry;r:Source;anchor:string;target:string;
  media:Access['media'];siteVersion?:string}){
  const [roi,region]=useState<Pixel[]>([]),[guide,control]=useState<Pixel[]>([]);
  const [result,set]=useState<Reply>();
  const [method,choose]=useState<Panel['method']>('PLANE');
  const [busy,wait]=useState(false);
  const [focus,select]=useState<SiteSelection>({camera:anchor});
  const [canRead,ready]=useState(false);
  const task=useRef<Worker|null>(null);
  function reset(){
    task.current?.terminate();task.current=null;set(undefined);wait(false);select({camera:anchor});
  }
  useEffect(()=>()=>{task.current?.terminate();task.current=null;},[]);
  function run(){
    reset();
    try{
      const worker=new Worker(new URL('./panel.worker.ts',import.meta.url),{type:'module'});
      task.current=worker;
      wait(true);
      const finish=(data:Reply)=>{
        if(worker!==task.current)return;
        reset();set(data);
        if('panel' in data&&data.panel.status==='SURFACE_CANDIDATE')select({object:'candidate'});
      };
      worker.onmessage=({data}:MessageEvent<Reply>)=>finish(data);
      worker.onerror=()=>finish({error:'WORKER'});
      worker.postMessage({scene:g,anchor,target,method,roi,guide} satisfies Request);
    }catch{reset();set({error:'WORKER'});}
  }
  const p=result&&'panel' in result?result.panel:undefined;
  const reason=result&&'error' in result?result.error:p?.reason;
  const corners=result&&'targetCorners' in result?result.targetCorners:[];
  const regions=useMemo(()=>p?.vertices?[{id:'candidate',label:'Mặt kệ tạm',componentXYZ:p.vertices}]:[],[p]);
  const support=p?.status==='SURFACE_CANDIDATE'?p.supportIndices:undefined;
  const photo=(id:string)=>r.images.find(v=>v.imageId===id)!;
  const local=media==='local'&&r.sourceMode==='real';
  return <>
    <section className="iv-panel st-stack st-trace">
      <div className="st-row st-between">
        <h2><Focus size={18}/> Đánh dấu một phần mặt kệ <Status>Chỉ xem</Status></h2>
        <label>Cách dựng<select value={method} onChange={e=>{reset();choose(e.target.value as Panel['method']);control([]);}}>
          {Object.entries(options).map(([v,l])=><option key={v} value={v}>{l}</option>)}
        </select></label>
      </div>
      <p>Chọn lần lượt bốn góc theo vòng quanh mặt kệ trên ảnh đầu. Có thể nhập tọa độ pixel, u sang phải và v xuống dưới.
        {method==='GUIDED'?' Đánh dấu lại cùng bốn góc trên ảnh thứ hai, giữ nguyên thứ tự.':''}</p>
      <p>Chấm xanh lam là điểm 3D chiếu vào khung ảnh, kể cả điểm có thể bị che. Màu cam chỉ điểm gần mặt phẳng và góc dự đoán.
        {siteVersion?' Ảnh thật Site03 đã nắn méo. Đối chiếu mã SHA-256 của từng ảnh với bản dựng.':
          local?' Ảnh gốc chỉ mở trong thẻ này khi chưa hiệu chỉnh méo và khớp SHA-256. Không gửi ảnh lên máy chủ.':
          ' Bộ ví dụ chỉ hiển thị điểm chiếu.'}</p>
      <div className="st-frame-grid">
        <LocalFrame key={anchor} scene={g} photo={photo(anchor)} role="Ảnh đầu" local={local} siteVersion={siteVersion}
          points={roi} support={support} ready={ready}
          mark={v=>{reset();region(v);control([]);}}/>
        <LocalFrame key={target} scene={g} photo={photo(target)} role="Ảnh đối chiếu" local={local} siteVersion={siteVersion} points={guide}
          support={support} projected={corners} mark={method==='GUIDED'?v=>{reset();control(v);}:undefined}/>
      </div>
      {canRead&&r.sourceMode==='real'&&media!=='example'&&<ImageWorksheet source={{
        datasetId:siteVersion?'perceive-multiview-retail-tracking':'local-capture',
        sourceRevision:r.sourceRevision,sessionId:g.sessionId,imageId:anchor,
        sourceChecksum:photo(anchor).sourceChecksum,resolution:photo(anchor).resolution,
        geometryVersion:g.geometryVersion,calibrationVersion:g.calibrationVersion,
      }} roi={roi} mark={v=>{reset();region(v);control([]);}}/>}
      <div className="st-row">
        <Button variant="primary" disabled={busy||roi.length!==4||(method==='GUIDED'&&guide.length!==4)}
          onClick={run}>Dựng mặt kệ</Button>
        <Button onClick={()=>{reset();region([]);control([]);}} disabled={!roi.length&&!guide.length}>Xóa mốc</Button>
        {p?.vertices&&<Button onClick={()=>void savePanel(p,r.sourceMode)}>Xuất vùng 3D</Button>}
      </div>
      {busy&&<Loading label="Đang khớp các góc…"/>}
      {reason&&<p role="alert">{reasons[reason]??'Chưa dựng được vùng này. Kiểm tra tư thế và dữ liệu đầu vào.'}</p>}
      {p&&<p role="status">{p.evidence.support}/{p.evidence.candidates} điểm gần mặt phẳng ·
        Diện tích bao điểm trong vùng {fmt(p.evidence.hullFraction*100,1)}%.
        {p.status==='SURFACE_CANDIDATE'&&' Chiếu được '+corners.filter(Boolean).length+'/4 góc vào ảnh thứ hai.'}</p>}
      {p?.status==='SURFACE_CANDIDATE'&&<div className="st-advice" data-state="action">
        <p>Khớp lại sau khi bỏ từng nhóm điểm · {p.sensitivity.refits}/4 lần có kết quả.
          Dịch góc tối đa {p.sensitivity.maxCornerShift===null?'chưa đo':fmt(p.sensitivity.maxCornerShift,4)+' đơn vị mô hình'}.</p>
        <p>Phần ngoài đường bao màu cam trên ảnh đầu là ngoại suy. Kể cả bên trong đường bao, có thể thiếu
          điểm ở một số chỗ. Chưa xác nhận biên kệ, vị trí SKU hoặc số lượng.
          {method==='GUIDED'&&' Ảnh thứ hai đã dùng để khớp, chỉ có thể kiểm tra sai số độc lập bằng nguồn khác.'}</p>
      </div>}
    </section>
    <OpticalViewer review={g} selection={focus} change={select} order={r.solverImageIds} regions={regions}
      plane={g.supportPlane?.status==='SUPPORT_CANDIDATE'?g.supportPlane:undefined}/>
  </>;
}
export default function LocalPanel(props:Access){
  const {g,r,media}=props;
  const ids=r.solverImageIds.filter(id=>g.cameras.some(c=>c.cameraId===id));
  const [anchor,setAnchor]=useState(ids[0]),[target,setTarget]=useState(ids[1]);
  return <>
    <div className="st-row">
      <label>Ảnh đầu<select value={anchor} onChange={e=>{
        setAnchor(e.target.value);
        if(e.target.value===target)setTarget(anchor);
      }}>{ids.map(id=><option key={id}>{id}</option>)}</select></label>
      <label>Ảnh đối chiếu<select value={target} onChange={e=>setTarget(e.target.value)}>
        {ids.filter(id=>id!==anchor).map(id=><option key={id}>{id}</option>)}
      </select></label>
      <small>Đổi cặp ảnh sẽ xóa mốc tạm và đóng ảnh đã chọn.</small>
    </div>
    <Pair key={anchor+'/'+target} g={g} r={r} media={media} siteVersion={props.media==='site03'?props.version:undefined}
      anchor={anchor} target={target}/>
  </>;
}
