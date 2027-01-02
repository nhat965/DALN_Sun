// Bind hand-marked controls and measured transfer residuals to the exact optical sample.
import { check } from '../shopmap/geometry.mjs';
import { read, pinnedJson } from './spatial_report.mjs';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { panelScope } from '../shopmap/optical_panel.mjs';

const pin='64f89c01d01cb6f2c09834cc1e1eb7595122a1a87f43112e2936c4b410284b7f';
const report=read('optical_panels',pin);
const plan=pinnedJson(new URL('../../configs/research/spatial-optical-panels-v1.json',import.meta.url),report.protocol);
export function opticalPanels({sample:g,summary}){
  const spec=plan.cases.find(c=>c.clip===summary.clip);
  const record=report.cases.find(v=>v.clip===summary.clip);
  check(g && spec && record,'INVALID_QUERY');
  const {trials,negative,...marks}=record;
  check(evidenceChecksum({...marks,negative:negative[0].roi})===evidenceChecksum(spec) && report.reviewLF===summary.reviewPin &&
    summary.split==='diagnostic' && g.geometryVersion===spec.geometryVersion &&
    report.bindingStatus==='UNBOUND' && report.physicalValidation==='NOT_EVALUATED' && report.scaleVerified===false,
    'PANEL_REVIEW');
  const scope=evidenceChecksum(panelScope(g));
  const cases=trials.map(({panel,checksum,method,metric,check:stats,predictions,errors})=>{
    check(evidenceChecksum(panel)===checksum && panel.method===method && panel.bindingStatus==='UNBOUND' &&
      panel.shelfOnHand===null && panel.productId===null && panel.evidenceStatus==='MAP_ONLY' &&
      panel.anchorId==='view-'+spec.anchor.frame && evidenceChecksum(panel.scope)===scope &&
      panel.sourceReferences.every((r,i)=>r===g.sourceReferences[i]) && stats.attempted===errors.length &&
      stats.valid===errors.filter(v=>v!==null).length &&
      stats.within3px===errors.filter(v=>v!==null&&v<=plan.guards.limitPx).length,'PANEL_MEASUREMENT');
    const {status,reason,evidence,vertices,sensitivity}=panel;
    return {status,reason,evidence,vertices,sensitivity,checksum,method,metric,stats,predictions,errors};
  });
  check(negative.every(p=>evidenceChecksum(p.scope)===scope && p.vertices===null &&
    evidenceChecksum(p.roi)===evidenceChecksum(spec.negative)),'NEGATIVE_SUPPORT');
  return freezeEvidence({scope:panelScope(g),annotation:'USER_ANNOTATED_GEOMETRY',annotationOrigin:'IMPLEMENTING_AGENT',
    pin,protocol:report.protocol,
    parent:report.reviewLF,kind:spec.kind,roi:spec.roi,anchor:spec.anchor,guide:spec.guide,check:spec.check,
    limitPx:plan.guards.limitPx,cases,negativePoints:negative[0].evidence.candidates,availability:'UNKNOWN',
    bindingStatus:'UNBOUND',shelfOnHand:null,productId:null});
}
