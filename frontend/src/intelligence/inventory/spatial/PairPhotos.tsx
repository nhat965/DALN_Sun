import { useEffect, useState } from 'react';
import { Button } from '../../../ui/primitives';
import { base } from './api';
import { fmt } from '../contract';
import type { Surface, Region } from './opticalContract';

export type Method='plane'|'appearance';
type Mark=Surface['data']['checks'][number];
type Props={study:Surface['data'];regions:Region[];selected:string;change:(id:string)=>void;method:Method};

function View({study,regions,selected,change,method,index,mark,showMarks,close}:Props&{
  index:0|1;mark:Mark;showMarks:boolean;close:boolean;
}) {
  const [failed,fail]=useState(false);
  const photo=study.images[index];
  const [width,height]=photo.resolution;
  const name='C'+(study.cameraOrder.indexOf(photo.cameraId)+1);
  const expected=index?mark.targetPx:mark.sourcePx;
  const prediction=mark.projected[method].targetPx;
  const frame=close?[expected[0]-62,expected[1]-46.5,124,93]:[-.5,-.5,width,height];
  const url=base+'photo.png?image='+photo.id+'&version='+study.parentGeometryVersion;
  const radius=close?1.9:7;
  return <figure>
    <figcaption className="st-row st-between"><b>{name} · {index?'Chiếu sang ảnh đích':'Khoanh vùng thủ công'}</b>
      <small>Khung {photo.frame}</small></figcaption>
    {failed?<div className="st-image-empty"><p>Thiếu ảnh đã kiểm tra trên máy này.</p>
      <Button onClick={()=>fail(false)}>Thử lại</Button></div>:
    <svg className="st-pair-image" viewBox={frame.join(' ')} aria-label={'Ảnh kệ '+name}>
      <image href={url} x={-.5} y={-.5} width={width} height={height} onError={()=>fail(true)}/>
      {!close && regions.map(r=>{
        const active=r.id===selected;
        const corners=index?r.targetPx[method]:r.sourcePx;
        return <g key={r.id} tabIndex={0} role="button" aria-label={name+' · '+r.label} aria-pressed={active}
          onClick={()=>change(r.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();change(r.id);}}}>
          <polygon points={corners.map(p=>p.join(',')).join(' ')}
            stroke={active?'#ffcf5c':'#9df7ff'} strokeWidth={active?3.5:2} strokeDasharray={index?'7 3':undefined}
            fill={active?'#ffbe30':'#10465e'} fillOpacity={active?.28:.17}/>
          <g transform={'translate('+[0,1].map(j=>corners.reduce((total,v)=>total+v[j],0)/4).join(' ')+')'}>
            <circle r="15" fill={active?'#ffd069':'#123a54'} stroke="#fff" strokeWidth="1.5"/>
            <text y="6" fontSize="17" fontWeight="bold" fill={active?'#182a43':'#fff'} textAnchor="middle">{r.id}</text>
          </g>
        </g>;
      })}
      {showMarks && <g pointerEvents="none" strokeWidth={radius*.28} strokeLinecap="round">
        {index===1 && <line x1={expected[0]} x2={prediction[0]} y1={expected[1]} y2={prediction[1]} stroke="white"/>}
        <circle cx={expected[0]} cy={expected[1]} r={radius} fill="none" stroke="#111827" strokeWidth={radius*.5}/>
        <circle cx={expected[0]} cy={expected[1]} r={radius} fill="none" stroke="#ffdf5d"/>
        {index===1 && <g transform={'translate('+prediction.join(' ')+')'}>
          <path d={`M-${radius} 0H${radius} M0 -${radius}V${radius}`} stroke="#172636" strokeWidth={radius*.52}/>
          <path d={`M-${radius} 0H${radius} M0 -${radius}V${radius}`} stroke="#65f8ff"/>
        </g>}
      </g>}
    </svg>}
  </figure>;
}

export function PairPhotos(props:Props) {
  const {checks,metrics}=props.study;
  const [key,set]=useState(checks[0].id);
  const [close,zoom]=useState(false);
  useEffect(()=>zoom(false),[props.selected]);
  const [show,draw]=useState(false);
  const mark=checks.find(c=>c.id===key)!;
  const result=metrics[props.method];
  const settings={...props,mark,close,showMarks:show||close};
  return <>
    <div className="st-pair-grid">
      <View {...settings} index={0}/><View {...settings} index={1}/>
    </div>
    <div className="st-row st-pair-actions">
      <label>Mốc kiểm tra<select value={key} onChange={e=>{set(e.target.value);draw(true);}}>
        {checks.map(c=><option value={c.id} key={c.id}>{c.id} · {c.label}</option>)}
      </select></label>
      <label className="iv-check"><input type="checkbox" checked={settings.showMarks}
        onChange={e=>{draw(e.target.checked);if(!e.target.checked)zoom(false);}}/> Hiện mốc</label>
      <label className="iv-check"><input type="checkbox" checked={close}
        onChange={e=>{zoom(e.target.checked);draw(true);}}/> Phóng to mốc</label>
    </div>
    {settings.showMarks?<p aria-live="polite">Vòng vàng là mốc thủ công. Dấu cộng xanh là điểm chiếu.
      Sai lệch tại {mark.id} là <b>{fmt(mark.projected[props.method].errorPx,2)} px</b>.{' '}
      Trung vị {checks.length} mốc {fmt(result.manualPx.p50!,2)} px. Vật thể có thể nhô ra khỏi mặt kệ.</p>:
      <p>Nét liền là vùng đánh dấu trên C2. Nét đứt là vị trí ước lượng trên C4. Các góc đen ngoài vùng ảnh hiệu dụng thiếu bằng chứng.</p>}
  </>;
}
