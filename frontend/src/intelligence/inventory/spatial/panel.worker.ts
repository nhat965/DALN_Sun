import { fitPanel, panelScope, transferPanel, type Panel, type Pixel } from '../../../../../packages/shopmap/optical_panel.mjs';
import type { Geometry } from './captureContract';

export type Request={scene:Geometry;anchor:string;target:string;roi:Pixel[];guide:Pixel[];method:Panel['method']};
export type Reply={error:string}|{panel:Panel;targetCorners:(Pixel|null)[]};
self.onmessage=({data}:MessageEvent<Request>)=>{
  const {scene,anchor,target,method,roi,guide}=data;
  try{
    const panel=fitPanel(scene,{scope:panelScope(scene),method,anchorId:anchor,roi,
      ...(method==='GUIDED'?{marks:{kind:'POINTS',guideId:target,anchor:roi.map(v=>[v]),guide:guide.map(v=>[v])}}:{})});
    const targetCorners=panel.status==='SURFACE_CANDIDATE'?transferPanel(scene,panel,target,roi):[];
    self.postMessage({panel,targetCorners} satisfies Reply);
  }catch(e){self.postMessage({error:e instanceof Error?e.message:'UNKNOWN'} satisfies Reply);}
};
