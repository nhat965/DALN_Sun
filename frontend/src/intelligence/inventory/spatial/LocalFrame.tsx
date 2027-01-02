import { useEffect, useMemo, useRef, useState } from 'react';
import { pixelHull, projectPanelPoints, type Pixel } from '../../../../../packages/shopmap/optical_panel.mjs';
import { Button } from '../../../ui/primitives';
import { base } from './api';
import type { Capture, Geometry } from './captureContract';

export type Shot=Pick<Capture['images'][number],'imageId'|'sourceChecksum'|'resolution'|'intrinsics'|'orientation'|'originalSize'>;
type FrameProps={scene:Geometry;photo:Shot;role:string;local:boolean;siteVersion?:string;points:Pixel[];ready?:(ok:boolean)=>void;
  mark?: (pixels:Pixel[])=>void;projected?:(Pixel|null)[];support?:number[]};
const accepted=['image/jpeg','image/webp','image/png'];
async function decode(file:File,p:Shot){
  if(!p.originalSize||!p.orientation||file.size<16||file.size>33554432||!accepted.includes(file.type))
    throw Error('PHOTO');
  const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  const pin=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  if(pin!==p.sourceChecksum)throw Error('CHECKSUM');
  const image=await createImageBitmap(file,{imageOrientation:'from-image'});
  const [w,h]=p.orientation>=5?[...p.originalSize].reverse():p.originalSize;
  if(w!==image.width||h!==image.height){
    image.close();
    throw Error('IMAGE_ORIENTATION');
  }
  return image;
}
const polygon=(a:Pixel[])=>a.map(p=>p.join(',')).join(' ');
export function LocalFrame({scene,photo:p,role,local,siteVersion,points,mark,ready,projected=[],support=[]}:FrameProps){
  const [w,h]=p.resolution;
  const [u,U]=useState(''),[v,V]=useState('');
  const [message,notify]=useState('');
  const [attempt,retry]=useState(0);
  const canvas=useRef<HTMLCanvasElement>(null);
  const run=useRef(0);
  useEffect(()=>()=>{run.current++;},[]);
  const [visible,show]=useState(true);
  const projectedCloud=useMemo(()=>projectPanelPoints(scene,p.imageId),[scene,p.imageId]);
  const selected=new Set(support);
  const inliers=projectedCloud.filter(p=>selected.has(p.index)).map(p=>p.pixel);
  const add=(x:number,y:number)=>{
    if(!mark||points.length===4||x<0||x>=w||y<0||y>=h||!Number.isFinite(x+y))return;
    mark([...points,[x,y]]);U('');V('');
  };
  const load=async(file?:File)=>{
    const id=++run.current;
    ready?.(false);
    const ctx=canvas.current?.getContext('2d');
    ctx?.clearRect(0,0,w,h);
    notify('');
    if(!file||!ctx)return;
    notify('Đang kiểm tra ảnh…');
    let bitmap;
    try{
      bitmap=await decode(file,p);
      if(id!==run.current)return;
      ctx.drawImage(bitmap,0,0,w,h);
      ready?.(true);
      notify('Ảnh khớp mã kiểm tra. Vị trí đã quy về kích thước ảnh dùng khi dựng.');
    }catch{
      if(id===run.current)notify('Tệp không khớp mã, kích thước hoặc chiều ảnh. Đã ẩn ảnh.');
    }finally{bitmap?.close();}
  };
  // Only a server-validated Site03 study may supply a photo URL. Local reports cannot trigger requests.
  useEffect(()=>{
    if(!siteVersion)return;
    ready?.(false);
    const controller=new AbortController(),{signal}=controller;
    const ctx=canvas.current?.getContext('2d');
    ctx?.clearRect(0,0,w,h);notify('Đang kiểm tra ảnh…');
    void (async()=>{
      const response=await fetch(base+'photo.png?image='+encodeURIComponent(p.imageId)+'&version='+siteVersion,
        {signal,cache:'no-store',redirect:'error'});
      if(!response.ok||response.headers.get('content-type')!=='image/png')throw Error('SITE_PHOTO');
      const bytes=await response.arrayBuffer();
      if(bytes.byteLength>1500000)throw Error('SITE_SIZE');
      const bitmap=await decode(new File([bytes],'frame.png',{type:'image/png'}),
        {...p,originalSize:[w,h],orientation:1});
      try{
        if(signal.aborted)return;
        if(!ctx)throw Error('CANVAS');
        ctx.drawImage(bitmap,0,0);notify('');ready?.(true);
      }finally{bitmap.close();}
    })().catch(()=>{if(!signal.aborted)notify('Không có ảnh khớp phiên bản. Chỉ hiển thị điểm chiếu.');});
    return ()=>controller.abort();
  },[p.imageId,p.sourceChecksum,w,h,siteVersion,attempt,ready]);
  const radius=Math.max(w,h)*.01;
  const valid=(s:string,max:number)=>/^\d{1,4}$/.test(s)&&Number(s)<max;
  return <section className="st-frame st-stack">
    <h3>{role} · {p.imageId}</h3>
    {siteVersion&&message&&<div className="st-row"><span role="status">{message}</span>
      {message.startsWith('Không')&&<Button onClick={()=>retry(n=>n+1)}>Thử lại ảnh</Button>}</div>}
    {local&&p.originalSize&&p.orientation&&p.intrinsics==='ESTIMATED_INTRINSICS'&&<>
      <label className="st-files">Đối chiếu ảnh gốc của {p.imageId} trên máy
        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{
          const f=e.currentTarget.files?.[0];e.currentTarget.value='';void load(f);
        }}/>
      </label>
      {message&&<div className="st-row"><span role="status">{message}</span>
        <Button onClick={()=>void load()}>Bỏ ảnh</Button></div>}
    </>}
    <div className="st-frame-draw" data-mark={!!mark}>
      <canvas ref={canvas} width={w} height={h} aria-hidden="true"/>
      <svg role="img" aria-label={role+' · '+p.imageId} viewBox={'-0.5 -0.5 '+w+' '+h}
        onClick={e=>{
          const rect=e.currentTarget.getBoundingClientRect();
          add(Math.floor((e.clientX-rect.left)*w/rect.width),Math.floor((e.clientY-rect.top)*h/rect.height));
        }}>
        {visible&&<path d={projectedCloud.map(({pixel:[x,y]})=>'M'+x+' '+y+'h.01').join(' ')}
          stroke="#94cee9" strokeLinecap="round" strokeWidth={radius*.5} opacity=".76"/>}
        {inliers.length>2&&<polygon points={polygon(pixelHull(inliers))} stroke="#ffc662" strokeWidth={radius*.28}
          fill="#ffd452" fillOpacity=".16"/>}
        {inliers.length>0&&<path d={inliers.map(([x,y])=>'M'+x+' '+y+'h.01').join(' ')}
          stroke="#ffbf4d" strokeLinecap="round" strokeWidth={radius*.7}/>}
        {points.length>1&&<polyline points={polygon(points.length===4?[...points,points[0]]:points)}
          fill="none" stroke="#f8fbff" strokeWidth={radius*.42}/>}
        {points.map(([x,y],i)=><g key={i} transform={'translate('+x+' '+y+')'}>
          <circle r={radius*2} fill="#145585" stroke="#fff" strokeWidth={radius*.31}/>
          <text textAnchor="middle" dy=".36em" fontSize={radius*2.5} fill="white">{i+1}</text>
        </g>)}
        {projected.length===4&&projected.every((p):p is Pixel=>!!p)&&
          <polygon points={polygon(projected)} stroke="#ffbc48" strokeWidth={radius*.6}
            fill="#ffbc48" fillOpacity=".14" strokeDasharray={radius*1.5+' '+radius*.6}/>}
        {projected.map((p,i)=>p&&<circle key={i} cx={p[0]} cy={p[1]} r={radius*1.4}
          stroke="#ffbc48" strokeWidth={radius*.5} fill="none"/>)}
      </svg>
    </div>
    <label className="iv-check"><input type="checkbox" checked={visible} onChange={e=>show(e.target.checked)}/>
      {projectedCloud.length} điểm chiếu trong ảnh · {w} × {h} px</label>
    {mark&&<>
      <div className="st-row">
        <label>u<input type="number" aria-label={role+' · u'} value={u} min="0" max={w-1} onChange={e=>U(e.target.value)}/></label>
        <label>v<input type="number" aria-label={role+' · v'} value={v} min="0" max={h-1} onChange={e=>V(e.target.value)}/></label>
        <Button disabled={!valid(u,w)||!valid(v,h)||points.length===4} onClick={()=>add(+u,+v)}>Thêm góc</Button>
        <Button disabled={!points.length} onClick={()=>mark(points.slice(0,-1))}>Bỏ góc cuối</Button>
      </div>
      <p aria-live="polite">{points.length}/4 góc · {points.map(p=>'('+p.join(', ')+')').join(' ')}</p>
    </>}
  </section>;
}
