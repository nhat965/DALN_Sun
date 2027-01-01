import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { Button } from '../../../ui/primitives';
import { asDate, offset } from '../contract';
import type { Snapshot } from './contracts';
import type { Readiness } from './api';
import { base } from './api';
import { eventName } from './presentation';

type Props = {
  ready:Readiness; data?:Snapshot; day:number; known:number; setKnown:(i:number|null)=>void;
  seek:(i:number)=>void; playing:boolean; play:(state:boolean)=>void; failed:boolean;
};
export function Timeline({ready,data:d,day,known,setKnown,seek,playing,play,failed}:Props) {
  const [speed,setSpeed]=useState(1);
  const [findEvent,setFindEvent]=useState(false);
  const {firstDay,days}=ready.data;
  const last=days-1;
  const review=known>day;
  const current=d?.timeline.at(-1);
  const previous=d?.timeline.reduce((prev,e,i)=>i<day && e.kind.length>0?i:prev,-1)??-1;
  const move=(index:number)=>{play(false);setFindEvent(false);seek(index);};
  useEffect(()=>{
    if (failed || review || day===last) {play(false);setFindEvent(false);return;}
    if (!d) return;
    if (findEvent) {
      if (current?.kind.length) setFindEvent(false);
      else seek(day+1);
      return;
    }
    if (!playing) return;
    const timer=window.setTimeout(()=>seek(day+1),1600/speed);
    return ()=>clearTimeout(timer);
  },[failed,review,day,d,current,findEvent,playing,speed,seek,last,play]);
  return <section className="st-time" aria-label="Phát lại theo ngày">
    <div className="st-row">
      <div className="st-step">
        <button type="button" title="Sự kiện trước" aria-label="Sự kiện trước" disabled={previous<0} onClick={()=>move(previous)}><SkipBack/></button>
        <button type="button" aria-label="Ngày trước" title="Ngày trước" disabled={!day} onClick={()=>move(day-1)}><ChevronLeft/></button>
        <button type="button" className="st-play" aria-label={playing?'Tạm dừng':'Phát lại'} disabled={failed||review}
          onClick={()=>{setFindEvent(false);if(day===last)seek(0);play(!playing);}}>{playing?<Pause/>:<Play/>}</button>
        <button type="button" aria-label="Ngày sau" title="Ngày sau" disabled={day===last} onClick={()=>move(day+1)}><ChevronRight/></button>
        <button type="button" title="Sự kiện tiếp theo" aria-label="Sự kiện tiếp theo" disabled={day===last||failed}
          onClick={()=>{play(false);setFindEvent(true);seek(day+1);}}><SkipForward/></button>
      </div>
      <select aria-label="Ngày xem" value={day} onChange={e=>move(+e.target.value)}>
        {Array.from({length:days},(_,i)=><option key={i} value={i}>{asDate(offset(firstDay,i))}</option>)}
      </select>
      <select aria-label="Tốc độ phát" value={speed} onChange={e=>setSpeed(+e.target.value)}>
        {[.5,1,2,4].map(v=><option key={v} value={v}>{v}×</option>)}
      </select>
      <label className="iv-check"><input type="checkbox" checked={review} disabled={day===last||!d}
        onChange={e=>{play(false);setKnown(e.target.checked?day+1:null);}}/> Hậu kiểm</label>
      {d && <a className="st-download" aria-label="Mở trạng thái JSON" title="Mở trạng thái JSON" target="_blank" rel="noreferrer"
        href={base+'inventory.json?day='+day+(review?'&review=1&known='+known:'')+'&snapshot='+d.snapshotId}><Download size={17}/></a>}
    </div>
    {review && <div className="st-review">Đang dùng dữ liệu đến sau ngày xem.
      <label> Biết đến ngày <select value={known} onChange={e=>setKnown(+e.target.value)}>
        {Array.from({length:last-day},(_,i)=><option key={i} value={day+i+1}>{asDate(offset(firstDay,day+i+1))}</option>)}
      </select></label>
      <Button onClick={()=>setKnown(null)}>Thoát hậu kiểm</Button></div>}
    <input type="range" aria-label="Tua thời gian" min={0} max={last} value={day}
      aria-valuetext={asDate(offset(firstDay,day))} onChange={e=>move(+e.target.value)}/>
    <div className="st-ticks">{Array.from({length:days},(_,i)=>{
      const tick=d?.timeline[i];
      const title=asDate(offset(firstDay,i))+(tick?.kind.length?' · '+tick.kind.map(k=>eventName[k]).join(' · '):'');
      return <button key={i} title={title} aria-label={title} aria-current={day===i?'date':undefined}
        data-kind={tick?.conflictCount?'conflict':tick?.kind.includes('ALERT')?'alert':tick?.kind.length?'event':undefined}
        onClick={()=>move(i)}>{offset(firstDay,i).slice(-2)}</button>;
    })}</div>
    <div className="st-tick-desc"><span>{current ? current.kind.map(k=>eventName[k]).join(' · ')||'Không có sự kiện mới':'Đang nạp mốc…'}</span>
      <small>Cam · Cảnh báo &nbsp; Đỏ · Mâu thuẫn</small></div>
  </section>;
}
