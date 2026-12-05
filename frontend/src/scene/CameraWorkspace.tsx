import { useMemo, useState } from 'react';
import { ArrowUpRight, Camera, ScanLine, VideoOff } from 'lucide-react';
import { PlanView } from './PlanView';
import { citicFrameUrl } from '../citic';
import { CITICCameraFacts, Facts, isCITIC, registrationLabel, ResearchMap, Unavailable, useResearchSite } from './SpatialWorkspace';
import type { ResearchSite, SpatialWorkspaceProps } from './SpatialWorkspace';
import { clock, defaultLayers, fmt } from './spatialModel';
import type { Selection } from './spatialModel';
import { PlaybackBar } from '../playback/PlaybackBar';
import { usePlayback, type PlaybackController } from '../playback/usePlayback';
import { frameAtTime, researchFrameTimes } from '../playback/research';

type SourceCamera=ResearchSite['cameras'][number];
type SourceFrame=SourceCamera['frames'][number];
function RecordedFrame({camera,frame,overlay,track,onTrack}:{camera:SourceCamera;frame:SourceFrame;overlay:boolean;track?:string;onTrack:(id:string)=>void}){
  const [state,setState]=useState<'waiting'|'loaded'|'error'>('waiting');
  const display='displayImage' in frame?frame.displayImage:undefined;
  const expected=display?citicFrameUrl(camera.id,frame.index):'/replay/frames/'+camera.id+'/frame-'+String(frame.index+1).padStart(6,'0')+'.jpg';
  const allowed=frame.url===expected;
  const ratio=camera.width/camera.height;
  return <div className="sc-frame-stage"><div className="sc-frame" style={{aspectRatio:ratio,width:`min(100%, calc(clamp(300px, 47vh, 475px) * ${ratio}))`}}>
    {allowed&&state!=='error'&&<img src={expected} alt={`${camera.id} · ${display?'Khung nguồn '+frame.index:'Khung '+(frame.index+1)}`} onLoad={event=>{const image=event.currentTarget;setState(!display||image.naturalWidth===display.width&&image.naturalHeight===display.height?'loaded':'error');}} onError={()=>setState('error')}/>}
    {(!allowed||state!=='loaded')&&<div className="sc-frame-placeholder" role="status">
      {allowed&&state==='waiting'?'Đang tải khung ghi hình…':'Khung ghi hình chưa khả dụng.'}
    </div>}
    {allowed&&state==='loaded'&&overlay&&<svg viewBox={`0 0 ${camera.width} ${camera.height}`} aria-label="Lớp phát hiện">
      {frame.boxes.map(({xyxy:[left,top,right,bottom],trackId},index)=><g key={index}
        className={'sc-detection'+(trackId&&track===trackId?' is-active':'')} role={trackId?'button':undefined} aria-label={trackId?'Chọn quỹ đạo '+trackId:undefined}
        tabIndex={trackId?0:undefined} onClick={()=>trackId&&onTrack(trackId)}
        onKeyDown={event=>{if(trackId&&(event.key==='Enter'||event.key===' ')){event.preventDefault();onTrack(trackId);}}}>
        <rect x={left} y={top} width={right-left} height={bottom-top}/>
        {trackId&&<text x={left+4} y={Math.max(20,top-4)}>{trackId}</text>}
      </g>)}
    </svg>}
  </div></div>;
}

export function CameraWorkspace(props:SpatialWorkspaceProps & { playback?: PlaybackController }){
  const {mode,context,geometry,selected,onSelect,onNavigate,playback,researchDataset}=props;
  const {site,pending,retry}=useResearchSite(mode==='RESEARCH',researchDataset);
  const citic=site&&isCITIC(site)?site:undefined;
  const [overlay,setOverlay]=useState(true);
  const [sampleSelection,setSampleSelection]=useState<{cameraId:string;index:number;seconds:number}>();
  const simulation=mode==='SIMULATION';
  const inventory=simulation?context?.geometry.cameras??[]:site?.cameras??[];
  const current=selected?.source===(simulation?'synthetic':'real')?selected:null;
  const track=current?.kind==='track'?site?.tracks.find(item=>item.id===current.id):undefined;
  const cameraId=inventory.find(item=>item.id===(current?.kind==='camera'?current.id:track?.cameraId))?.id??inventory[0]?.id;
  const realCamera=site?.cameras.find(item=>item.id===cameraId);
  const citicCamera=citic?.cameras.find(item=>item.id===cameraId);
  const syntheticCamera=simulation?context?.geometry.cameras.find(item=>item.id===cameraId):undefined;
  const source=simulation?'synthetic':'real';
  const chosen=realCamera??syntheticCamera;
  const label=syntheticCamera?.label??realCamera?.id??'Camera';
  const start=simulation?context?.scope.startSeconds??0:0;
  const frameTimes=useMemo(()=>researchFrameTimes(site?.timeline),[site]);
  const fallback=usePlayback({sourceKey:mode+'/'+researchDataset, start, end:playback?start:simulation?context?.scope.endSeconds??start:frameTimes.at(-1)??0,
    timestamps:simulation?undefined:frameTimes});
  const timeline=playback??fallback;
  if(mode==='RETAIL_PILOT')return <Unavailable title="Chưa kết nối camera cửa hàng" detail="Cần đăng ký nguồn và xác thực phạm vi sử dụng của cửa hàng." />;
  if(!chosen)return <Unavailable title={pending?'Đang tải nguồn camera':'Nguồn camera chưa khả dụng'}
    detail={simulation?'Cần tải camera từ mô hình cửa hàng.':(researchDataset==='citic'?'Phiên phát lại CITIC · Capture 3.':'Phiên phát lại nghiên cứu Site03.')} retry={!simulation&&!pending?retry:undefined}/>;
  const select=(kind:Selection['kind'],id:string)=>onSelect({kind,id,source});
  const openTwin=()=>{if(cameraId){select('camera',cameraId);onNavigate('twin');}};
  const samples=syntheticCamera&&context?context.cameraTrace.samples.filter(row=>row.cameraId===cameraId&&
    row.calibrationRef===syntheticCamera.calibrationRef&&row.floorId===context.scope.floorId&&row.layoutVersion===context.scope.layoutVersion)
    .sort((a,b)=>a.seconds-b.seconds):[];
  const currentSeconds=timeline.time;
  const visibleTick=timeline.playing?Math.floor(currentSeconds):currentSeconds;
  const chosenSample=sampleSelection&&sampleSelection.cameraId===cameraId&&Math.abs(sampleSelection.seconds-visibleTick)<1e-7
    ? samples[sampleSelection.index] : undefined;
  const sample=chosenSample??samples.find(row=>Math.abs(row.seconds-visibleTick)<1e-7);
  const offset=frameAtTime(frameTimes, timeline.time);
  const p=site?.timeline.frames[offset];
  const frame=realCamera?.frames.find(row=>row.index===p?.index);
  const seekFrame=(frameIndex:number)=> {
    const index=site?.timeline.frames.findIndex(row=>row.index===frameIndex)??-1;
    if(index>=0){timeline.pause();timeline.seek(frameTimes[index]);}
  };
  const highlights=realCamera?.frames.filter(row=>row.boxes.length>0).slice(0,8)??[];
  const activeObservation=citic?track?.points.find(entry=>entry.frame===p?.index):undefined;
  const tracks=site?.tracks.filter(item=>item.cameraId===cameraId)??[];
  const point=overlay?sample?.imageXY:undefined;
  return <div className="sc-camera-app"><div className="sc-camera-grid">
    <section className="sc-card">
      <div className="sc-heading"><div><h2>{label}</h2><p>{simulation?'Nguồn synthetic · Mẫu chiếu mô hình':citic?'Nguồn real · CITIC Capture 3':'Nguồn real · Bản ghi nghiên cứu Site03'}</p></div>
        <label className="sc-camera-overlay-option"><input type="checkbox" checked={overlay} onChange={event=>setOverlay(event.currentTarget.checked)}/>
          <ScanLine size={16}/>{simulation?'Điểm chiếu':'Phát hiện'}</label></div>
      <div className="sc-camera-selector" aria-label="Chọn nguồn camera">{inventory.map((camera,index)=><button key={camera.id}
        aria-pressed={camera.id===cameraId} onClick={()=>select('camera',camera.id)}><Camera size={17}/><span>
          {'label' in camera?camera.label:camera.id}<small>{simulation?'Camera mô phỏng '+(index+1):('sensor' in camera?camera.sensor:'—')+' · Bản ghi'}</small>
        </span></button>)}</div>
      {syntheticCamera?<div className={'sc-projection'+(point?' has-pixel':'')}>
        <div className="sc-video-status"><VideoOff size={19}/><strong>Camera mô phỏng · Chưa có video</strong></div>
        <svg viewBox={`0 0 ${syntheticCamera.image.width} ${syntheticCamera.image.height}`} aria-label="Sơ đồ tọa độ ảnh mô phỏng">
          {point&&<g transform={`translate(${point[0]} ${point[1]})`} stroke="#ffbd65" strokeWidth="4" fill="#ffbd6538">
            <circle r="15"/><path d="M-28 0h56M0-28v56"/></g>}
        </svg>
        <small>{sample?'Điểm chiếu từ waypoint mô phỏng':'Chọn mốc mẫu chiếu bên dưới để kiểm tra tọa độ.'}</small>
      </div>:realCamera&&frame?<RecordedFrame key={realCamera.id+'/'+frame.index} camera={realCamera} frame={frame} overlay={overlay}
        track={track?.id} onTrack={id=>select('track',id)}/>:<Unavailable title="Khung ghi hình chưa khả dụng" detail="Chọn một mốc phát lại." />}
      <PlaybackBar controller={timeline} label={simulation?'Mốc mô phỏng camera':'Khung ghi hình'}
        stamp={simulation?clock(timeline.time-start):p?`${citic?'Khung nguồn '+p.index:'Khung '+(p.index+1)} · +${fmt(frameTimes[offset])} s`:'Chưa có khung'}
        detail={simulation?'Đồng hồ mô phỏng':`PTS ${p?.ticks??'—'} · ${frame?.boxes.length??0} phát hiện`}/>
      <div className="sc-evidence"><h3>{simulation?'Mẫu chiếu theo thời gian':'Khung có phát hiện'}</h3>
        <div className="sc-actions">{simulation?samples.map((row,index)=>{
          const elapsed=row.seconds-start;
          const timestamp=clock(elapsed);
          const duplicate=samples.some((other,otherIndex)=>otherIndex!==index&&clock(other.seconds-start)===timestamp);
          const caption=duplicate?timestamp+' · Mẫu '+(index+1):timestamp;
          return <button key={index} aria-pressed={sample===row} aria-label={caption+' · '+label+' · '+fmt(elapsed)+' giây · Mẫu chiếu '+(index+1)}
            onClick={()=>{setSampleSelection({cameraId:row.cameraId,index,seconds:row.seconds});timeline.pause();timeline.seek(row.seconds);}}>{caption}</button>;
        }):highlights.map(row=><button key={row.index}
          aria-pressed={frame?.index===row.index} onClick={()=>seekFrame(row.index)}>{citic?'Khung nguồn '+row.index:'Khung '+(row.index+1)} · {row.boxes.length}</button>)}
          {simulation&&!samples.length&&<small>Chưa có mẫu phù hợp.</small>}
          {!simulation&&!highlights.length&&<small>Chưa có phát hiện trong các khung khả dụng.</small>}</div>
        {sample&&<Facts rows={[['Pixel ảnh XY',sample.imageXY.map(fmt).join(' · ')],['Tọa độ sàn XY',sample.floorXY.map(fmt).join(' · ')+' m'],
          ['Khu vực',context?.layout.zones.find(row=>row.id===sample.zoneId)?.label??'Lối đi']]}/>}
        {tracks.length>0&&<><h3>Quỹ đạo trong camera</h3><div className="sc-actions">{tracks.map(row=><button key={row.id}
          aria-pressed={track?.id===row.id} onClick={()=>{select('track',row.id);const first=row.points.find(entry=>entry.position);if(first)seekFrame(first.frame);}}>{row.id}</button>)}</div></>}
        {citic&&track&&<p className="sc-note" role="status">{activeObservation?.position?
          'Vị trí dự đoán trên mặt bằng: '+activeObservation.position.slice(0,2).map(fmt).join(' · ')+' m':
          activeObservation?.state==='TERMINATED'?'Quỹ đạo đã kết thúc tại khung này.':'Chưa có vị trí trên mặt bằng ở khung này.'}</p>}
      </div>
    </section>
    <aside className="sc-card sc-inspect"><div className="sc-heading"><h2>Thông tin camera</h2><Camera size={19}/></div>
      <h3>{label}</h3>
      <Facts rows={[['Nguồn',simulation?'Mô phỏng · chưa có video':citic?'CITIC · Phiên 3':'Bản ghi Site03'],['Vị trí camera công bố',chosen.position.map(fmt).join(' · ')+' m'],
        ['Hiệu chuẩn',syntheticCamera?.calibrationRef??(citicCamera?registrationLabel(citicCamera):'Tọa độ nguồn nghiên cứu')],
        ...(syntheticCamera?[['Vùng phủ lý tưởng',fmt(syntheticCamera.footprintAreaSquareMetres)+' m²']] as [string,string][]:
          [['Cảm biến',realCamera?.sensor??'—'],['Khung có sẵn',String(realCamera?.frames.length??0)],['Độ chính xác','Chưa đánh giá']] as [string,string][]),
        ['Đồng bộ vật lý','Chưa xác minh']]}/>
      {citic&&citicCamera&&<CITICCameraFacts site={citic} camera={citicCamera} frameIndex={p?.index}/>}
      <div className="sc-camera-map"><h4>{simulation?'Vị trí trên mặt bằng':citic?'Mặt bằng CITIC · Y hướng xuống':'Lưới tọa độ Site03'}</h4>
        {simulation&&context?<PlanView context={context} geometry={geometry} selected={{kind:'camera',id:chosen.id,source}}
          onSelect={item=>{if(item?.kind==='camera')select('camera',item.id);}} layers={{...defaultLayers,coverage:true}} compact/>:
          site?<ResearchMap site={site} cameraId={cameraId} trackId={track?.id} frameIndex={p?.index??-1} onPick={id=>select('camera',id)} compact/>:null}</div>
      <button className="sc-primary" onClick={openTwin}>Mở Digital Twin <ArrowUpRight size={16}/></button>
    </aside>
  </div></div>;
}
