// Rerun the annotation check on exact, portable optical samples without any raw images.
import { writeFile } from 'node:fs/promises';
import { motionStudy } from '../packages/dataset_manifest/spatial_motion.mjs';
import { pinnedJson } from '../packages/dataset_manifest/spatial_report.mjs';
import { check, dot } from '../packages/shopmap/geometry.mjs';
import { line, guards } from '../packages/shopmap/panel_fit.mjs';
import { panelScope, fitPanel, transferPanel } from '../packages/shopmap/optical_panel.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';

export const panelPin='0de397b3085e0a8be74ddfc4e768b2291dd4afcc1e9384a4f72968d3a19e7b85';
const plan=pinnedJson(new URL('../configs/research/spatial-optical-panels-v1.json',import.meta.url),panelPin);
const methods=['FRONT','PLANE','GUIDED'];
const camera=frame=>'view-'+frame.frame;
const toPixels=p=>p?.map(v=>+v.toFixed(4))??null;
function distribution(samples){
  const values=samples.filter(v=>v!==null).sort((a,b)=>a-b);
  const q=f=>{
    if(!values.length)return null;
    const k=(values.length-1)*f,i=Math.floor(k);
    return values[i]+(k-i)*(values[Math.ceil(k)]-values[i]);
  };
  return {attempted:samples.length,valid:values.length,within3px:values.filter(v=>v<=guards.limitPx).length,
    p50:q(.5),p90:q(.9),p95:q(.95)};
}
function distance(kind,p,row,index){
  if(!p)return null;
  if(kind==='POINTS')return Math.hypot(row[index][0]-p[0],row[index][1]-p[1]);
  const [a,b]=row;
  const length=b.map((x,j)=>x-a[j]);
  const t=dot(p.map((x,j)=>x-a[j]),length)/dot(length,length);
  return t<0||t>1?null:Math.abs(dot(line(row),[...p,1]));
}
export function panelMeasurement(g,item,method){
  const {kind,anchor,guide,roi}=item;
  const input={scope:panelScope(g),anchorId:camera(anchor),roi,method};
  if(method==='GUIDED')input.marks={kind,guideId:camera(guide),anchor:anchor.rails,guide:guide.rails};
  // No check-view pixel enters estimation, support selection or sensitivity calculations.
  const panel=fitPanel(g,input);
  const target=item.check;
  const px=panel.vertices?transferPanel(g,panel,camera(target),anchor.rails.flat()):anchor.rails.flat().map(()=>null);
  const errors=px.map((p,i)=>distance(kind,p,target.rails[i>>1],i%2));
  return {method,panel,checksum:evidenceChecksum(panel),predictions:px.map(toPixels),
    errors,check:distribution(errors),metric:kind==='POINTS'?'POINT_EUCLIDEAN_PX':'LINE_NORMAL_PX'};
}
export function measurePanels(){
  check(evidenceChecksum(plan.guards)===evidenceChecksum(guards),'PANEL_PROTOCOL');
  const cases=plan.cases.map(item=>{
    const {sample:g,summary:s}=motionStudy(item.clip,item.geometryVersion);
    check(s.split==='diagnostic'&&s.reviewPin===plan.reviewLF&&
      new Set([item.anchor,item.guide,item.check].map(camera)).size===3&&
      [item.anchor,item.guide,item.check].every(p=>g.cameras.some(v=>v.cameraId===camera(p))),'PANEL_SOURCE');
    const trials=methods.map(m=>panelMeasurement(g,item,m));
    const negative=methods.slice(0,2).map(method=>
      fitPanel(g,{method,scope:panelScope(g),roi:item.negative,anchorId:camera(item.anchor)}));
    return {...item,trials,negative};
  });
  return {schemaVersion:'spatial.optical.panels.1',protocol:panelPin,reviewLF:plan.reviewLF,
    sourceMode:'reconstructed',releaseState:'RESEARCH_ONLY',physicalValidation:'NOT_EVALUATED',
    bindingStatus:'UNBOUND',evidenceStatus:'MAP_ONLY',scaleVerified:false,
    limitations:plan.evaluation,annotationProvenance:plan.coordinates,cases};
}
if(import.meta.main){
  const flags=process.argv.slice(2);
  check(!flags.length||flags.length===1&&flags[0]==='--record','USE_OPTIONAL_RECORD');
  const result=measurePanels();
  for(const v of result.cases){
    console.log(v.clip,v.kind);
    for(const {panel:p,check:s} of v.trials)console.log(p.method,p.status,p.reason,
      p.evidence.support+'/'+p.evidence.candidates,p.evidence.hullFraction.toFixed(2),s,p.sensitivity);
    console.log('Glossy tiles',v.negative.map(p=>[p.method,p.status,p.reason,p.evidence.candidates]));
  }
  if(flags.length)await writeFile(new URL('../reports/tasks/spatial_intelligence_digital_twin_v1/optical_panels.json',
    import.meta.url),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
}
