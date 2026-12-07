import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { CITICSite, ResearchDataset } from '../citic';
import type { PlaybackController } from '../playback/usePlayback';
import type { Evidence } from '../types-ui';
import { ArrowUpRight, Box, Camera, Focus, Map as MapIcon, Pause, Play } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api, sameStoreScope } from '../api';
import type { Site03, StoreCommand, StoreContext, StoreGeometry, StoreSpatial } from '../types';
import { StoreScene } from './StoreScene';
import { PlaybackBar } from '../playback/PlaybackBar';
import { researchFrameTimes, frameAtTime } from '../playback/research';
import { heatmapForWindow } from '../playback/trajectories';
import { densityPalette } from '../visual/palette';
import type { SceneQuality } from './sceneMaterials';
import { CiticPlayback } from './CiticPlayback';
import { activePosition, clock, contains, defaultLayers, fmt, scopedGeometry, scopedSpatial, waypointVisits } from './spatialModel';
import type { Heatmap, Layers, Point, Selection } from './spatialModel';
export type { Selection } from './spatialModel';

export type SpatialWorkspaceProps={
  researchDataset?:ResearchDataset; context?:StoreContext; command?:StoreCommand; geometry?:StoreGeometry; spatial?:StoreSpatial;
  selected:Selection|null; onSelect:(selection:Selection|null)=>void;
  mode:'SIMULATION'|'RESEARCH'|'RETAIL_PILOT'; onNavigate:(route:string)=>void;
  playhead?:number; onPlayheadChange?:(time:number)=>void; playback?:PlaybackController;
  researchFrameIndex?:number;
  onOpenZone?:(destination:'behavior'|'retail'|'layout'|'checkout',zoneId:string)=>void;
  onOpenResearchBehavior?:(camera:'HallSeg'|'HallWide',frame?:number)=>void;
};
export type ResearchSite=Extract<Site03,{status:'AVAILABLE'}>|CITICSite;
export const isCITIC=(site:ResearchSite):site is CITICSite=>'sourceKind' in site;
export function useResearchSite(enabled:boolean,dataset:ResearchDataset='site03'){
  const perceive=useQuery({queryKey:['research-site03'],queryFn:({signal})=>api.site03(signal),enabled:enabled&&dataset==='site03'});
  const citic=useQuery({queryKey:['research-citic'],queryFn:({signal})=>api.citic(signal),enabled:enabled&&dataset==='citic'});
  const query=dataset==='citic'?citic:perceive;
  return {site:enabled&&query.data?.status==='AVAILABLE'&&query.data.timeline.frames.length>0?query.data:undefined,
    pending:enabled&&query.isPending,retry:()=>void query.refetch()};
}

export function useReplay(end:number,interval:number,scope:string,playhead?:number,onPlayheadChange?:(time:number)=>void){
  const [local,setLocal]=useState({scope,position:0});
  const [playingScope,setPlayingScope]=useState<string|null>(null);
  useEffect(()=>setPlayingScope(null),[scope]);
  const controlled=playhead!==undefined&&onPlayheadChange!==undefined;
  const elapsed=controlled?playhead:local.scope===scope?local.position:0;
  const position=Math.max(0,Math.min(end,elapsed));
  const playing=playingScope===scope&&end>0;
  function seek(value:number){
    if(end<=0)return;
    const next=Math.max(0,Math.min(end,value));
    if(controlled)onPlayheadChange(next);
    else setLocal({scope,position:next});
  }
  useEffect(()=>{
    if(!playing)return;
    if(position>=end){setPlayingScope(null);return;}
    const next=Math.min(end,position+1);
    const timer=window.setTimeout(()=>{
      if(controlled)onPlayheadChange(next);
      else setLocal({scope,position:next});
    },interval);
    return()=>clearTimeout(timer);
  },[playing,position,end,interval,controlled,scope,onPlayheadChange]);
  return {position,playing,seek,toggle(){
    if(end<=0)return;
    if(!playing&&position>=end)seek(0);
    setPlayingScope(playing?null:scope);
  }};
}
export function Timeline({replay,label,stamp,detail,end}:{
  replay:ReturnType<typeof useReplay>;label:string;stamp:string;detail:string;end:number;
}){
  return <div className="sc-timeline">
    <button type="button" disabled={!end} aria-label={replay.playing?'Tạm dừng':'Phát lại'} onClick={replay.toggle}>
      {replay.playing?<Pause size={17}/>:<Play size={17}/>}
    </button>
    <label><span><strong>{stamp}</strong><small>{detail}</small></span>
      <input type="range" aria-label={label} aria-valuetext={stamp} min={0} max={end} value={replay.position} onChange={event=>replay.seek(Number(event.currentTarget.value))}/>
    </label>
  </div>;
}

export function Facts({rows}:{rows:[string,ReactNode][]}){
  return <dl className="sc-facts">{rows.map(([field,value])=><div key={field}><dt>{field}</dt><dd>{value}</dd></div>)}</dl>;
}
export function Unavailable({title,detail,retry}:{title:string;detail:string;retry?:()=>void}){
  return <div className="sc-empty" role="status"><Focus size={24}/><strong>{title}</strong><span>{detail}</span>{retry&&<button onClick={retry}>Thử lại</button>}</div>;
}
export function registrationLabel(camera:CITICSite['cameras'][number]){
  return camera.calibrationKind==='IMAGE_TO_MAP_HOMOGRAPHY'?'Phép chiếu ảnh → mặt bằng':'Pinhole · mặt phẳng z=0';
}

export function CITICCameraFacts({site,camera,frameIndex}:{site:CITICSite;camera:CITICSite['cameras'][number];frameIndex?:number}){
  const stats=site.analytics.cameras.find(item=>item.id===camera.id);
  const current=stats?.occupancy.find(row=>row.frame===frameIndex)?.count;
  const totals=new Map<string,number>();
  for(const visit of stats?.zoneVisits??[]){
    if(visit.observedSeconds>0)totals.set(visit.zoneId,(totals.get(visit.zoneId)??0)+visit.observedSeconds);
  }
  return <div className="sc-citic-facts">
    <Facts rows={[
      ['Hiện diện tại khung',current===undefined?'Chưa có':fmt(current)+' quỹ đạo'],
      ['Quỹ đạo theo camera',stats?fmt(stats.localTrackCount):'Chưa có'],
      ['Định vị trên mặt bằng',stats?fmt(stats.localizedTrackCount)+' quỹ đạo':'Chưa có'],
      ['Cao nhất trong đoạn',stats?fmt(stats.peakOccupancy)+' quỹ đạo':'Chưa có'],
      ...(camera.derivedOpticalCenter?[['Tâm quang học suy ra',camera.derivedOpticalCenter.map(fmt).join(' · ')+' m']] as [string,string][]:[]),
    ]}/>
    {!!totals.size&&<><h4>Thời lượng quan sát trong phòng</h4>
      <Facts rows={[...totals].map(([room,duration])=>[room,fmt(duration)+' quỹ đạo·giây'])}/></>}
    <p>Quỹ đạo theo camera. Căn theo PTS của bản ghi, đồng bộ vật lý chưa xác minh. Độ chính xác định vị chưa đánh giá.</p>
  </div>;
}

export function frameSeconds(site:ResearchSite,index:number){
  const now=site.timeline.frames[index];
  return now?(now.ticks-site.timeline.frames[0].ticks)*site.timeline.timebase.numerator/site.timeline.timebase.denominator:0;
}

export function ResearchMap({site,cameraId,trackId,frameIndex,onPick,onTrack,heat=false,paths=true,positions=paths,coverage=true,focusTrail=false,compact=false}:{
  site:ResearchSite;cameraId?:string;trackId?:string;frameIndex:number;
  onPick:(id:string)=>void;onTrack?:(id:string)=>void;heat?:boolean;paths?:boolean;positions?:boolean;coverage?:boolean;focusTrail?:boolean;compact?:boolean;
}){
  const citic=isCITIC(site)?site:undefined;
  const [x0,y0,x1,y1]=site.bounds,w=citic?800:600,h=citic?466:440,s=Math.min((w-(citic?36:100))/(x1-x0),(h-36)/(y1-y0));
  const X=(x:number)=>w/2+(x-(x0+x1)/2)*s;
  const Y=(y:number)=>h/2+(citic?1:-1)*(y-(y0+y1)/2)*s;
  const records=site.tracks.filter(track=>track.cameraId===cameraId);
  const cells=site.heatmap.cameras.find(camera=>camera.id===cameraId)?.cells??[];
  const maximum=Math.max(1,...site.heatmap.cameras.flatMap(camera=>camera.cells.map(cell=>cell.seconds)));
  const size=site.heatmap.cellSize;
  return <div className={'sc-research-map'+(compact?' is-compact':'')}>
    <svg viewBox={`0 0 ${w} ${h}`} data-frame={frameIndex} aria-label={citic?'Mặt bằng gốc CITIC, camera và quỹ đạo':'Lưới tọa độ nguồn Site03'}>
      <rect x={X(x0)} y={Math.min(Y(y0), Y(y1))} width={(x1-x0)*s} height={(y1-y0)*s} className="sc-plan-floor"/>
      {citic?<g>
        <image href={citic.map.imageUrl} x={X(x0)} y={Y(y0)} width={(x1-x0)*s} height={(y1-y0)*s}/>
        {citic.map.rooms.map(room=><g key={room.id} className={'sc-citic-room'+(room.id==='HA'?' is-hall':'')}>
          <polygon points={room.polygon.map(([x,y])=>X(x)+','+Y(y)).join(' ')}/>
          {room.doors.map(([x,y],index)=><circle key={index} cx={X(x)} cy={Y(y)} r={3}/>)}
          <title>{room.label}</title>
        </g>)}
        {coverage&&citic.cameras.filter(camera=>camera.id===cameraId).map(camera=><polygon key={camera.id}
          className="sc-citic-coverage" data-coverage-camera={camera.id}
          points={camera.coveragePolygon.map(([x,y])=>X(x)+','+Y(y)).join(' ')}><title>Vùng quan sát công bố · {camera.id}</title></polygon>)}
      </g>:<g className="sc-plan-grid">
        {Array.from({length:Math.floor(x1-x0+1)},(_,i)=>x0+i).map(x=><line key={x} x1={X(x)} x2={X(x)} y1={Y(y0)} y2={Y(y1)}/>)}
        {Array.from({length:Math.floor(y1-y0+1)},(_,i)=>y0+i).map(y=><line key={y} x1={X(x0)} x2={X(x1)} y1={Y(y)} y2={Y(y)}/>)}
      </g>}
      {heat&&cells.map(cell=><rect key={cell.x+','+cell.y} x={X(cell.x)} y={Math.min(Y(cell.y),Y(cell.y+size))} width={size*s} height={size*s}
        fill="#d28c37" opacity={.15+.58*cell.seconds/maximum}><title>{fmt(cell.seconds)} {citic?'quỹ đạo·giây':'người·giây'}</title></rect>)}
      {(paths||positions)&&records.map(track=>{
        const observed=track.points.filter(point=>point.frame<=frameIndex);
        return <g key={track.id} data-track={track.id} className={track.id===trackId?'sc-research-track is-active':'sc-research-track'}>
          {paths&&(!focusTrail||!trackId||track.id===trackId)&&observed.map((point,i)=>{
            const before=observed[i-1],pos=point.position,prior=before?.position;
            if(!pos||!prior||point.frame!==before.frame+1||point.segment!==before.segment)return null;
            return <line key={point.frame} data-end-frame={point.frame} x1={X(prior[0])} y1={Y(prior[1])} x2={X(pos[0])} y2={Y(pos[1])}/>;
          })}
          {positions&&observed.filter(point=>point.frame===frameIndex&&point.position).map(point=><circle key={point.frame}
            data-projected={track.id} data-coordinate={point.position!.join(',')}
            role={onTrack?'button':undefined} tabIndex={onTrack?0:undefined} aria-label={onTrack?`Vị trí quỹ đạo ${track.id}`:undefined}
            onClick={onTrack?()=>onTrack(track.id):undefined} onKeyDown={event=>{
              if(onTrack&&(event.key==='Enter'||event.key===' ')){event.preventDefault();onTrack(track.id);}
            }} cx={X(point.position![0])} cy={Y(point.position![1])} r={5}/>)}
        </g>;
      })}
      {site.cameras.map((camera,index)=><g key={camera.id} role="button" tabIndex={0} aria-label={compact?'CAM '+(index+1)+' · '+camera.id:camera.id}
        aria-pressed={camera.id===cameraId} className="sc-plan-camera" onClick={()=>onPick(camera.id)}
        onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();onPick(camera.id);}}}
        transform={`translate(${X(camera.position[0])} ${Y(camera.position[1])})`}>
        <circle r="15"/><Camera x={-9} y={-9} size={18}/><text y="28">{compact?'CAM '+(index+1):camera.id}</text>
      </g>)}
      {citic&&!compact&&<text x={w-18} y={h-12} textAnchor="end" className="sc-plan-zone-label">X sang phải · Y hướng xuống · m</text>}
      {heat&&!compact&&<text x="15" y={h-12} className="sc-plan-zone-label">0–{fmt(maximum)} {citic?'quỹ đạo·giây':'người·giây'} / ô</text>}
    </svg>
  </div>;
}

const catalog:[keyof Layers,string][]=[['people','Hiện diện'],['routes','Hành trình'],['flow','Luồng đi'],['heat','Mật độ'],['coverage','Vùng phủ']];
const vnd=new Intl.NumberFormat('vi-VN',{style:'currency',currency:'VND'});
export function SpatialWorkspace(props:SpatialWorkspaceProps){
  const {context,geometry,command,spatial,selected,mode,onSelect,onNavigate,playhead,onPlayheadChange,playback,researchDataset}=props;
  const [view,setView]=useState<'3d'|'2d'>('3d');
  const [projection,setProjection]=useState<'orthographic'|'perspective'|'top'>('orthographic');
  const [quality,setQuality]=useState<SceneQuality>('balanced');
  const [heatMetric,setHeatMetric]=useState<'presence'|'visits'|'dwell'>('presence');
  const [heatWindow,setHeatWindow]=useState<'whole'|'until'|'recent'>('whole');
  const [heatZone,setHeatZone]=useState('');
  const [heatOpacity,setHeatOpacity]=useState(.65);
  const [layers,setLayers]=useState(defaultLayers);
  const {site,pending,retry}=useResearchSite(mode==='RESEARCH',researchDataset);
  const nativeVideo = useQuery({ queryKey: ['research-citic-native-video'], queryFn: ({ signal }) => api.citicVideo(signal),
    enabled: mode === 'RESEARCH' && researchDataset === 'citic' });
  const spatialQuery=useQuery({queryKey:['store-spatial'],queryFn:({signal})=>api.spatial(signal),enabled:mode==='SIMULATION'&&!spatial});
  const placement=context?.layout.promotion.placement;
  const wantsBaseline=heatMetric==='presence'&&heatWindow==='whole'&&!heatZone;
  const model=context?scopedSpatial(context,spatial??spatialQuery.data):undefined;
  const heatQuery=useQuery({
    queryKey:['twin-baseline-heatmap',context?.scope,placement],
    queryFn:({signal})=>api.scenarioDetail({kind:'layout',placement},signal),
    enabled:mode==='SIMULATION'&&layers.heat&&wantsBaseline&&Boolean(context),
  });
  const playEnd=mode==='RESEARCH'?Math.max(0,(site?.timeline.frames.length??1)-1):Math.max(0,(context?.scope.endSeconds??0)-(context?.scope.startSeconds??0));
  const replay=useReplay(playEnd,mode==='RESEARCH'?67:205,mode+'/'+researchDataset,playhead,onPlayheadChange);
  const origin=context?.scope.startSeconds??0;
  const end=context?.scope.endSeconds??origin;
  const now=playback?.time??replay.position+origin;
  const timestamps=useMemo(()=>researchFrameTimes(site?.timeline),[site?.timeline]);
  const frameOffset=playback?frameAtTime(timestamps,playback.time):replay.position;
  const researchFrame=site?.timeline.frames[frameOffset];
  const until=heatWindow==='whole'?end:Math.min(end,Math.floor(now));
  const from=heatWindow==='recent'?Math.max(origin,until-30):origin;
  const heatPolygon=context?.layout.zones.find(zone=>zone.id===heatZone)?.vertices;
  const dwellParts=useMemo(()=>model?.paths.flatMap(path=>path.slice(1).flatMap((next,index)=>{
    const previous=path[index];
    return previous[1]===next[1]&&previous[2]===next[2]&&next[0]>previous[0]?[[previous,next]]:[];
  }))??[],[model?.paths]);
  const makeHeat=(start:number,stop:number,polygon?:Point[]):Heatmap=>{
    if(heatMetric==='visits')return waypointVisits(model?.paths??[],start,stop,polygon);
    const map=heatmapForWindow(heatMetric==='dwell'?dwellParts:model?.paths??[],{start,end:stop},{polygon});
    return {...map,unit:heatMetric==='dwell'?'giây dừng·người/ô':'người·giây/ô'};
  };
  const rangePeak=useMemo(()=>{
    if(!model||!layers.heat||wantsBaseline)return 1;
    return Math.max(1,...makeHeat(origin,end).cells.map(cell=>cell.count??cell.personSeconds??0));
  },[model,heatMetric,origin,end,layers.heat,wantsBaseline,dwellParts]);
  const dynamicHeat=useMemo(()=>model&&layers.heat&&!wantsBaseline
    ? {...makeHeat(from,until,heatPolygon),maxValue:rangePeak} : undefined,
    [model,layers.heat,wantsBaseline,heatMetric,from,until,heatPolygon,rangePeak,dwellParts]);
  if(mode==='RETAIL_PILOT')return <Unavailable title="Chưa kết nối mặt bằng cửa hàng" detail="Cần mặt bằng, camera và hiệu chuẩn từ cùng một cửa hàng." />;
  const select=(kind:Selection['kind'],id:string)=>onSelect({kind,id,source:mode==='RESEARCH'?'real':'synthetic'});
  if(mode==='RESEARCH'){
    if(!site)return <Unavailable title={pending?'Đang tải bằng chứng nghiên cứu':'Nguồn nghiên cứu chưa khả dụng'} detail={researchDataset==='citic'?'CITIC · Capture 3':'Perceive · Site03'} retry={pending?undefined:retry}/>;
    const citic=isCITIC(site)?site:undefined;
    const selectedTrack=selected?.source==='real'&&selected.kind==='track'?site.tracks.find(track=>track.id===selected.id):undefined;
    const camera=site.cameras.find(item=>item.id===(selected?.source==='real'&&selected.kind==='camera'?selected.id:selectedTrack?.cameraId))??site.cameras[0];
    const citicCamera=citic?.cameras.find(item=>item.id===camera?.id);
    if (citic && citicCamera) {
      const video = nativeVideo.data;
      if (video?.status === 'AVAILABLE' && site.timeline.frames.length === video.frameWindow[1] &&
          site.timeline.frames[0].index === video.frameWindow[0] && video.cameras.some(row => row.id === citicCamera.id)) {
        const onCamera = (id: string) => select('camera', id);
        const onTrack = (id: string) => select('track', id);
        const params = new URLSearchParams(location.search);
        const frame = props.researchFrameIndex ?? (params.get('camera') === citicCamera.id ? Number(params.get('frame')) : 0);
        const initialFrame = Number.isInteger(frame) && frame >= 0 && frame < video.frameWindow[1] ? frame : 0;
        return <CiticPlayback key={citicCamera.id+'/'+initialFrame} site={citic} video={video} cameraId={citicCamera.id} trackId={selectedTrack?.id}
          initialFrame={initialFrame} onCamera={onCamera} onTrack={onTrack}
          onOpenBehavior={props.onOpenResearchBehavior} renderMap={(frameIndex, {heat,paths,positions,coverage}) => <ResearchMap site={citic} cameraId={citicCamera.id}
            trackId={selectedTrack?.id} frameIndex={frameIndex} heat={heat} paths={paths} positions={positions} coverage={coverage} focusTrail onPick={onCamera} onTrack={onTrack}/>}
          renderFacts={frameIndex => <CITICCameraFacts site={citic} camera={citicCamera} frameIndex={frameIndex}/>}/>;
      }
      if (nativeVideo.isPending) return <Unavailable title="Đang xác minh bản ghi CITIC" detail="Capture 3 · Sảnh HA"/>;
    }
    return <div className="sc-space"><div className="sc-space-grid">
      <section className="sc-card"><div className="sc-heading"><div><h2>{citic?'Mặt bằng CITIC · Sảnh HA':'Lưới Site03'}</h2><p>{citic?'Capture 3 · Trung tâm nghiên cứu · 25 px/m · Trục Y hướng xuống':'Phiên 007 · Dữ liệu real · Chưa có CAD'}</p></div></div>
        <div className="sc-layers">{catalog.filter(([key])=>key==='routes'||key==='heat').map(([key,label])=>
          <button key={key} aria-pressed={layers[key]} onClick={()=>setLayers(current=>({...current,[key]:!current[key]}))}>{label}</button>)}</div>
        <div className="sc-canvas-body"><ResearchMap site={site} cameraId={camera?.id} trackId={selectedTrack?.id} frameIndex={researchFrame?.index??-1}
          onPick={id=>select('camera',id)} heat={layers.heat} paths={layers.routes||Boolean(selectedTrack)}/></div>
        {playback?<PlaybackBar controller={playback} label={citic?'Mốc CITIC':'Mốc Site03'}
          stamp={researchFrame?`${citic?'Khung nguồn '+researchFrame.index:'Khung '+(researchFrame.index+1)} · +${fmt(timestamps[frameOffset])} s`:'Khung chưa khả dụng'}
          detail={researchFrame?'PTS '+researchFrame.ticks:undefined}/>:<Timeline replay={replay} label={citic?'Mốc CITIC':'Mốc Site03'} end={playEnd} stamp={`${citic?'Khung nguồn '+site.timeline.frames[replay.position]?.index:'Khung '+(replay.position+1)} · +${fmt(frameSeconds(site,replay.position))} s`}
          detail={'PTS '+site.timeline.frames[replay.position]?.ticks}/>}
      </section>
      <aside className="sc-card sc-inspect"><div className="sc-heading"><h2>Nguồn nghiên cứu</h2><Camera size={19}/></div>
        {citic&&<p className="sc-note" role="status">Chưa có bản MP4 đã xác minh cho màn này. Có thể xem phát lại theo khung tại mục Camera.</p>}
        <h3>{camera?.id??'Camera chưa khả dụng'}</h3>
        <Facts rows={camera?[['Cảm biến',camera.sensor],['Vị trí XYZ',camera.position.map(fmt).join(' · ')+' m'],['Hiệu chuẩn',citicCamera?registrationLabel(citicCamera):'Tọa độ nguồn'],['Đồng bộ vật lý','Chưa xác minh'],['Độ chính xác','Chưa đánh giá']]:[]} />
        {citic&&selectedTrack&&<p className="sc-note" role="status">{selectedTrack.points.some(point=>point.frame===researchFrame?.index&&point.position)?'Có vị trí dự đoán tại khung đang chọn.':'Chưa có vị trí của quỹ đạo tại khung đang chọn.'}</p>}
        {citic&&citicCamera&&<CITICCameraFacts site={citic} camera={citicCamera} frameIndex={researchFrame?.index}/>}
        {citicCamera&&props.onOpenResearchBehavior&&<button className="sc-evidence-action" onClick={()=>props.onOpenResearchBehavior?.(citicCamera.id,researchFrame?.index)}>Phân tích hiện diện <ArrowUpRight size={14}/></button>}
        {camera&&<button className="sc-primary" onClick={()=>{select('camera',camera.id);onNavigate('camera');}}>Mở nguồn camera <ArrowUpRight size={16}/></button>}
      </aside>
    </div></div>;
  }
  if(!context)return <Unavailable title="Mặt bằng mô phỏng chưa khả dụng" detail="Cần tải Store Context trước khi mở Digital Twin." />;
  const display=scopedGeometry(context,geometry);
  const heatData=heatQuery.data;
  const baselineHeat=heatData&&sameStoreScope(context.scope,heatData.scope)&&
    heatData.baseline.placement===placement&&heatData.baseline.zoneId===context.layout.promotion.zoneId
    ? heatData.baseline.heatmap : undefined;
  const selectedHere=selected?.source==='real'?null:selected;
  const heatmap:Heatmap|undefined=wantsBaseline?baselineHeat:dynamicHeat;
  const mobileZone=selectedHere?.kind==='zone'?selectedHere.id:'';
  return <div className="sc-space"><div className="sc-space-grid">
    <section className="sc-card sc-mobile-twin"><div className="sc-heading"><div><h2>Mặt bằng tầng chính</h2><p>Mặt bằng mẫu · Bố trí 0 · Đồng hồ mô phỏng</p></div>
      <div className="sc-switch" aria-label="Chế độ mặt bằng">
        <button aria-pressed={view==='2d'} onClick={()=>setView('2d')}><MapIcon size={15}/>2D</button>
        <button aria-pressed={view==='3d'&&projection==='orthographic'} onClick={()=>{setView('3d');setProjection('orthographic');}}><Box size={15}/>3D</button>
        <button aria-pressed={view==='3d'&&projection==='top'} onClick={()=>{setView('3d');setProjection('top');}}>Từ trên</button>
        <button aria-pressed={view==='3d'&&projection==='perspective'} onClick={()=>{setView('3d');setProjection('perspective');}}>Phối cảnh</button>
      </div></div>
      <div className="sc-twin-options"><div className="sc-layers" aria-label="Lớp mặt bằng">{catalog.map(([key,label])=><button key={key}
        aria-pressed={layers[key]} onClick={()=>setLayers(current=>({...current,[key]:!current[key]}))}>{label}</button>)}</div>
      {view==='3d'&&<div className="sc-scene-quality"><label>Chất lượng <select value={quality} onChange={event=>setQuality(event.currentTarget.value as SceneQuality)}>
        <option value="balanced">Cân bằng</option><option value="detail">Chi tiết</option>
      </select></label></div>}
      </div>
      {layers.heat&&<div className="sc-heat-tools">
        <label>Chỉ số<select value={heatMetric} onChange={event=>setHeatMetric(event.currentTarget.value as typeof heatMetric)}>
          <option value="presence">Mật độ hiện diện</option><option value="visits">Mốc ghé</option><option value="dwell">Thời gian dừng</option>
        </select></label>
        <label>Thời gian<select value={heatWindow} onChange={event=>setHeatWindow(event.currentTarget.value as typeof heatWindow)}>
          <option value="whole">Toàn cửa sổ</option><option value="until">Đến mốc phát lại</option><option value="recent">30 giây gần nhất</option>
        </select></label>
        <label>Khu vực<select value={heatZone} onChange={event=>setHeatZone(event.currentTarget.value)}>
          <option value="">Tất cả khu vực</option>{context.layout.zones.map(zone=><option key={zone.id} value={zone.id}>{zone.label}</option>)}
        </select></label>
        <label>Độ đậm<input type="range" min=".15" max=".95" step=".05" value={heatOpacity} onChange={event=>setHeatOpacity(event.currentTarget.valueAsNumber)}/></label>
      </div>}
      <div className="sc-canvas-body sc-twin-canvas">
        <StoreScene context={context} geometry={geometry} spatial={model} time={now} selected={selectedHere}
          onSelect={onSelect} view={view} projection={projection} layers={layers} heatmap={heatmap} heatOpacity={heatOpacity} quality={quality} playback={playback}/>
        <div className="sc-mobile-zone">
          <select aria-label="Chọn khu vực trên bản đồ" aria-controls="twin-zone-inspector" value={mobileZone}
            onChange={event=>event.currentTarget.value?select('zone',event.currentTarget.value):onSelect(null)}>
            <option value="">Chọn khu vực</option>
            {context.layout.zones.map(zone=><option key={zone.id} value={zone.id}>{zone.label}</option>)}
          </select>
          {mobileZone&&<button type="button" aria-controls="twin-zone-inspector" onClick={()=>{
            const inspector=document.getElementById('twin-zone-inspector');
            inspector?.focus({preventScroll:true});
            inspector?.scrollIntoView({block:'start'});
          }}>Chi tiết <ArrowUpRight size={14}/></button>}
        </div>
      </div>
      {playback?<PlaybackBar controller={playback} label="Mốc mô phỏng Digital Twin" stamp={clock(now-origin)} detail={'Đồng hồ mô phỏng · '+clock(end-origin)} sliderStep={.1}/>:
        <Timeline replay={replay} label="Mốc mô phỏng Digital Twin" stamp={clock(replay.position)} detail={'Đồng hồ mô phỏng · '+clock(playEnd)} end={playEnd}/>}
      {layers.coverage&&<p className="sc-note">Vùng phủ camera mô phỏng theo hình học mẫu.</p>}
      {layers.flow&&<p className="sc-note">Luồng đi mô phỏng · Mũi tên từ các đoạn đã hoàn tất giữa hai nút. Độ rộng biểu thị số lượt.</p>}
      {layers.heat&&(heatmap?<div className="sc-heat-legend">
        <span>0</span><div style={{background:'linear-gradient(to right, '+densityPalette.join(', ')+')'}}/>
        <span>{fmt(heatmap.maxValue??Math.max(1,...heatmap.cells.map(cell=>cell.count??cell.personSeconds??0)))} {heatmap.unit??'người·giây/ô'}</span>
        <small>{wantsBaseline?'Baseline từ mô hình bố trí · toàn cửa sổ':
          heatMetric==='visits'?'Mốc waypoint vào/đến, bỏ các waypoint đứng yên · không diễn giải là số người duy nhất':
          heatMetric==='dwell'?'Đoạn có cùng tọa độ đầu/cuối · tính theo phạm vi đã chọn':'Tích phân thời lượng waypoint nội suy · tính theo phạm vi đã chọn'}</small>
        {!heatmap.cells.length&&<small>Chưa có đóng góp trong bộ lọc hiện tại.</small>}
      </div>:<p className="sc-note">{wantsBaseline&&heatQuery.isPending?'Đang tải mật độ từ mô hình baseline.':'Mật độ chưa khả dụng cho phạm vi này.'}
        {wantsBaseline&&heatQuery.isError&&<button onClick={()=>void heatQuery.refetch()}>Thử lại</button>}</p>)}
      {!model&&spatialQuery.error&&<p className="sc-note">Hành trình hiện chưa khả dụng. <button onClick={()=>void spatialQuery.refetch()}>Thử lại</button></p>}
    </section>
    <EntityInspector {...props} spatial={model} time={now} inspectorId="twin-zone-inspector"/>

  </div></div>;
}


export function EntityInspector({context,command,geometry,spatial,selected,onSelect,mode,onNavigate,onEvidence,onBack,time,inspectorId,onOpenZone}:
  SpatialWorkspaceProps & {onEvidence?:(evidence:Evidence)=>void;onBack?:()=>void;time?:number;inspectorId?:string}){
  if(!context||mode!=='SIMULATION')return null;
  const model=scopedSpatial(context,spatial);
  const display=scopedGeometry(context,geometry);
  const select=(kind:Selection['kind'],id:string)=>onSelect({kind,id,source:'synthetic'});
  const selectedHere=selected?.source==='real'?null:selected;
  const fixture=selectedHere?.kind==='fixture'?display?.furnishings.find(item=>item.id===selectedHere.id):undefined;
  const product=selectedHere?.kind==='sku'?context.metrics.skuRows.find(row=>row.sku===selectedHere.id):undefined;
  const zoneId=selectedHere?.kind==='zone'?selectedHere.id:fixture?.zoneId??product?.zoneId;
  const zone=context.layout.zones.find(item=>item.id===zoneId);
  const camera=selectedHere?.kind==='camera'?context.geometry.cameras.find(item=>item.id===selectedHere.id):undefined;
  const zoneStats=command&&sameStoreScope(context.scope,command.scope)?command.zones.find(item=>item.zoneId===zoneId):undefined;
  const products=context.metrics.skuRows.filter(item=>item.zoneId===zoneId);
  const related=context.cameraZones.filter(row=>row.zoneId===zoneId&&row.coverageRatio>0);
  const now=time??context.scope.startSeconds;
  const occupancy=zone&&model?model.paths.reduce((count,path)=>{
    const point=activePosition(path,now);return count+(point&&contains(point,zone.vertices)?1:0);
  },0):undefined;
  const recommendation=context.recommendations.find(row=>row.id===(zone?.kind==='checkout'?'review-checkout':zone?.kind==='product'?'review-zone':''));
  return <aside id={inspectorId} tabIndex={inspectorId?-1:undefined} className="sc-card sc-inspect"><div className="sc-heading"><h2>Chi tiết không gian</h2>{selectedHere?<button type="button" onClick={()=>onSelect(null)}>Bỏ chọn</button>:<Focus size={19}/>}</div>
      {camera?<><h3>{camera.label}</h3><Facts rows={[['Nguồn','Camera mô phỏng'],['Hiệu chuẩn',camera.calibrationRef],['Vị trí XYZ',camera.position.map(fmt).join(' · ')+' m'],['Vùng phủ hình học mô phỏng',fmt(camera.footprintAreaSquareMetres)+' m²']]}/>
        <button className="sc-primary" onClick={()=>onNavigate('camera')}>Mở nguồn camera <ArrowUpRight size={16}/></button></>:zone?<>
        <h3>{fixture?.label??product?.name??zone.label}</h3><Facts rows={[
          ...(fixture?[['Khu vực',zone.label],['Chiều cao',fmt(fixture.heightMetres)+' m']] as [string,ReactNode][]:[]),
          ['Quỹ đạo ghé vùng',zoneStats?.visitors??'Chưa có'],['Lượt ghé',zoneStats?.visits??'Chưa có'],
          ['Thời gian dừng tại các điểm',zoneStats?fmt(zoneStats.stationaryDwellSeconds)+' s':'Chưa có'],
          ['Hiện diện lúc '+clock(now-context.scope.startSeconds),occupancy??'Chưa có'],
        ]}/>
        {zoneId&&onOpenZone&&<div className="sc-actions" aria-label="Phân tích khu vực">
          <button type="button" onClick={()=>onOpenZone('behavior',zoneId)}>Phân tích hiện diện <ArrowUpRight size={14}/></button>
          {zone.kind==='product'&&<button type="button" onClick={()=>onOpenZone('retail',zoneId)}>Xem bán hàng <ArrowUpRight size={14}/></button>}
          {(zone.kind==='checkout'||zone.kind==='product')&&<button type="button" onClick={()=>onOpenZone(zone.kind==='checkout'?'checkout':'layout',zoneId)}>Thử phương án <ArrowUpRight size={14}/></button>}
        </div>}
        <h4>Camera liên quan</h4>
        <div className="sc-actions">{related.length?related.map(row=><button key={row.cameraId} onClick={()=>select('camera',row.cameraId)}>
          <Camera size={14}/>{context.geometry.cameras.find(item=>item.id===row.cameraId)?.label} · {fmt(100*row.coverageRatio)}%</button>):<small>Chưa có vùng phủ mô hình.</small>}</div>
        {products.length>0&&<><h4>Sản phẩm trong khu vực</h4>{products.map(row=><div className="sc-product" key={row.sku}><strong>{row.name}</strong>
          <small>{row.sku} · Bán {row.unitsSold} · Tồn {row.endingStock}</small><span>{vnd.format(row.revenueMinor)}</span>
          <button onClick={()=>{select('sku',row.sku);onNavigate('inventory');}}>Mở tồn kho <ArrowUpRight size={13}/></button></div>)}</>}
        {recommendation&&<div className="sc-callout"><strong>{recommendation.title}</strong><p>{recommendation.action}</p></div>}
      </>:<><h3>Tầng chính</h3><Facts rows={[['Khu vực',context.layout.zones.length],['Đồ đạc',display?.furnishings.length??'Chưa có'],['Camera tổng hợp',context.geometry.cameras.length]]}/>
        <p>Chọn vùng hoặc kệ hàng để xem số lượt ghé, sản phẩm và tồn kho.</p></>}
      {onEvidence && (camera||zone||fixture||product) && <button className="sc-evidence-action" onClick={()=>onEvidence({
        title:camera?.label??fixture?.label??product?.name??zone?.label??'Dữ liệu mặt bằng',
        source:camera?'Store Context · camera geometry':'Store Context · dữ liệu khu vực',
        classification:'synthetic',scope:context.scope,raw:camera??fixture??product??zoneStats??zone,
      })}>Chi tiết nguồn</button>}
      {onBack && <button className="sc-evidence-action" onClick={onBack}>Xem ưu tiên vận hành</button>}
      <h4>Khu vực</h4><div className="sc-actions">{context.layout.zones.map(item=><button key={item.id} aria-pressed={zoneId===item.id} onClick={()=>select('zone',item.id)}>{item.label}</button>)}</div>
      <h4>Thiết bị</h4><div className="sc-actions">{context.geometry.cameras.map((item,index)=><button key={item.id} aria-pressed={camera?.id===item.id} onClick={()=>select('camera',item.id)}><Camera size={14}/>CAM {index+1}</button>)}</div>
    </aside>;
}
