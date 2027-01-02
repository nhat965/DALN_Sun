// Collection advice only. This layer has no filesystem or owner-approval channel.
import { inspectPilotPreflight } from './pilot_preflight.mjs';
import { inspectPilotHandoff } from './pilot_readiness.mjs';
import { pilotRequirements } from './store_context.mjs';
import { planTemplate, blankManifest, sheets, pilotSchemaId } from '../dataset_manifest/spatial_pilot.mjs';
import { check } from '../shopmap/geometry.mjs';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';

const id=v=>typeof v==='string' && /^[a-zA-Z0-9_][.a-zA-Z0-9_-]{0,95}$/.test(v);
const count=(v,max)=>v===null || Number.isSafeInteger(v) && v>=0 && v<=max;
const valid=ok=>check(ok,'INVALID_QUERY');
const known=(...values)=>values.every(v=>v!==null);
const ordered=(a,b)=>!known(a,b)||a<=b;
const sameKeys=(a,b)=>a && typeof a==='object' && !Array.isArray(a) &&
  Object.keys(a).length===Object.keys(b).length && Object.keys(a).every(k=>Object.hasOwn(b,k));
const scopeKeys=['storeId','floorId','geometryVersion','clockId'];
export const targets={imageCount:[15,20],cameraCount:[2,4],shelfCount:[3,5],skuCount:[20,50],
  inventoryDays:[30,60],posDays:[30,60]};
export const fields=[
  ['imageCount','Ảnh đã chụp',32],['distinctImageCount','Ảnh khác nhau',32],['registeredImageCount','Ảnh đã nối',32],
  ['metricReferences','Đoạn đo để khớp',500],['checkReferences','Đoạn đo đối chứng',500],
  ['shelfCount','Số kệ',10000],['skuCount','SKU trong danh mục',99999],['mappedSkuCount','SKU đã có vị trí',99999],
  ['inventoryDays','Ngày có số dư',3650],['posDays','Ngày có POS',3650],
];

export function validatePlan(plan){
  valid(sameKeys(plan,planTemplate) && plan.schemaVersion===planTemplate.schemaVersion);
  valid(scopeKeys.every(k=>plan[k]===null || id(plan[k])));
  valid(fields.every(([key,,max])=>count(plan[key],max)));
  valid(ordered(plan.registeredImageCount,plan.distinctImageCount) && ordered(plan.distinctImageCount,plan.imageCount)
    && ordered(plan.registeredImageCount,plan.imageCount) && ordered(plan.mappedSkuCount,plan.skuCount)
    && (!plan.mappedSkuCount || plan.shelfCount!==0));
  valid(Array.isArray(plan.zones) && plan.zones.length<=32);
  const seen=new Set();
  for(const zone of plan.zones){
    valid(sameKeys(zone,planTemplate.zones[0]));
    if(zone.zoneId===null && zone.images===null && zone.linkedViews===null)continue;
    valid(id(zone.zoneId) && !seen.has(zone.zoneId) && count(zone.images,32) && count(zone.linkedViews,32)
      && ordered(zone.images,plan.imageCount) && ordered(zone.linkedViews,zone.images)
      && ordered(zone.linkedViews,plan.imageCount) && ordered(zone.linkedViews,plan.distinctImageCount)
      && ordered(zone.linkedViews,plan.registeredImageCount));
    seen.add(zone.zoneId);
  }
  return plan;
}

export function planFromQuery(q){
  const plan={...planTemplate,zones:[]};
  const parse=v=>{
    if(v===undefined||v==='x')return null;
    valid(typeof v==='string' && /^(0|[1-9][0-9]{0,4})$/.test(v));
    return Number(v);
  };
  for(const [key] of fields)plan[key]=parse(q[key]);
  if(q.zones!==undefined){
    valid(typeof q.zones==='string' && q.zones.length<=96);
    plan.zones=q.zones.split(',').map((s,i)=>{
      const parts=s.split('-');
      valid(parts.length===2);
      return {zoneId:'Z'+(i+1),images:parse(parts[0]),linkedViews:parse(parts[1])};
    });
  }
  return validatePlan(plan);
}

export function assessCollection(plan=planTemplate,manifest=blankManifest(),root){
  validatePlan(plan);
  const scope=manifest?.scope;
  const aligned=scopeKeys.every(key=>id(plan[key]) && scope?.[key]===plan[key]);
  // Preflight is always called without independent owner approval here. The existing review owns that decision.
  const gate=inspectPilotPreflight(root?manifest:null,{root});
  const required=inspectPilotHandoff(manifest);
  const checklist=[];
  function item(id,label,state,detail){checklist.push({id,label,state,detail});}
  const n=plan.distinctImageCount,registered=plan.registeredImageCount;
  const zones=plan.zones.filter(z=>z.zoneId!==null);
  const overlooked=zones.filter(z=>z.linkedViews===null || z.linkedViews<2);
  const enough=n!==null && n>=targets.imageCount[0];
  item('intake','Ảnh không trùng',n===null?'UNKNOWN':enough?'TARGET_MET':'INCOMPLETE',
    n===null?'Chạy kiểm tra ảnh để biết số ảnh khác nhau.':enough?'Đủ số ảnh mục tiêu. Kiểm tra độ nét và chồng lấn.':
      'Cần thêm '+(targets.imageCount[0]-n)+' góc khác nhau để tới mốc gợi ý. Vẫn có thể kiểm tra ảnh lẻ.');
  item('overlap','Góc chụp từng vùng',!zones.length?'UNKNOWN':overlooked.length?'INCOMPLETE':'REVIEW',
    !zones.length?'Khai báo số góc đã nối cho từng vùng.':overlooked.length?
      'Có '+overlooked.length+' vùng chưa có hai góc nối. Bổ sung ảnh chéo hoặc ảnh nối qua đầu lối.':
      'Đối chiếu các vùng trên ảnh, kiểm tra chênh lệch góc và điểm chung.');
  item('geometry','Tái dựng tương đối',registered===null?'UNKNOWN':registered>=2?'REVIEW':'INCOMPLETE',
    registered>=2?'Kiểm tra thị sai, độ phủ điểm và các cụm camera rời. Chưa kết luận đã có mặt bằng.':
      'Chụp từ các vị trí khác nhau. Xoay tại chỗ không tạo khoảng cách để đo chiều sâu.');
  const measured=plan.metricReferences>0 && plan.checkReferences>0;
  item('scale','Tỷ lệ đo',measured?'REVIEW':!known(plan.metricReferences,plan.checkReferences)?'UNKNOWN':'INCOMPLETE',
    measured?'Đối chiếu độ dài trên các mốc độc lập, kèm sai số dụng cụ.':'Cần đoạn đo để đặt tỷ lệ và đoạn khác để đối chứng.');
  item('placements','Hàng hóa trên kệ',!known(plan.skuCount,plan.shelfCount,plan.mappedSkuCount)?'UNKNOWN':
    plan.shelfCount>0 && plan.mappedSkuCount>0 && plan.mappedSkuCount===plan.skuCount?'REVIEW':'INCOMPLETE',
    'Đối chiếu kệ, ngăn, phiên bản và hiệu lực của từng SKU. Tổng số SKU không xác minh vị trí.');
  item('commerce','POS và tồn kho',!known(plan.posDays,plan.inventoryDays)?'UNKNOWN':
    plan.posDays>0 && plan.inventoryDays>0?'REVIEW':'INCOMPLETE',
    'Kiểm tra các ngày giao nhau theo múi giờ, thời điểm có dữ liệu và đơn vị. Chưa đọc dòng giao dịch.');
  item('camera','Quyền dùng camera','BLOCKED','Cần xác nhận của chủ sở hữu, vùng được phép, chính sách lưu giữ và kiểm tra riêng tư.');
  item('binding','Liên kết cùng cửa hàng','BLOCKED',aligned?
    'Thông tin phạm vi trùng nhau. Cần bàn giao và bằng chứng độc lập.':'Chưa xác minh cùng cửa hàng, tầng, hệ tọa độ và đồng hồ.');
  const cameraCount=Array.isArray(manifest?.cameras)?manifest.cameras.filter(c=>id(c?.cameraId)).length:0;
  return {contract:pilotSchemaId,mode:'METADATA_COMPATIBILITY_ONLY',realDataReplay:'NOT_RUN',
    privateRowsRead:0,approvalIssued:false,scaleVerified:false,physicalSyncVerified:false,
    cameraUseAllowed:false,inventoryJoinAllowed:false,authorizationStatus:'BLOCKED_PREFLIGHT',binding:'UNBOUND',
    gate,scopeStatus:aligned?'DECLARED_SCOPE_MATCH':'UNVERIFIED',gaps:required.gaps,
    cameraCount,targets,checklist,fields:fields.map(([key,label,max])=>({key,label,max})),
    zoneNeeds:overlooked.map(z=>z.zoneId),validation:pilotRequirements.map(({id,label,requires})=>({id,label,requires})),
    templates:['store_manifest.json','capture_plan.json','README.md',...sheets.map(s=>s.file)],
    assessmentId:evidenceChecksum([plan,gate.status,required.gaps,aligned,cameraCount])};
}
