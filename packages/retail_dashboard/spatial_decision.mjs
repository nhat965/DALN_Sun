import { evidenceId, freezeEvidence, requireEvidence } from '../contracts/evidence_state.mjs';
import { verifiedSpatialAssessment } from './spatial_binding.mjs';

// No rule here places a purchase, closes a work item or modifies a balance.
const reasons={
  SHELF_STOCK_CONFLICT:['REVIEW','CHECK_SHELF_AVAILABILITY','Kệ được báo trống trong khi cửa hàng còn hàng.',
    'Kiểm tra đúng ngăn và hàng ở kho trước khi đưa hàng lên kệ.','Đếm tại ngăn và xác nhận lần bổ sung gần nhất.'],
  VISIBLE_WITH_ZERO_BALANCE:['REVIEW','RECONCILE_STORE_BALANCE','Kệ còn sản phẩm nhưng sổ cửa hàng bằng 0.',
    'Đếm lại, kiểm tra SKU, phiếu nhập, trả hàng và điều chỉnh.','Đối chiếu kiểm kê độc lập với sổ cùng kỳ.'],
  SHELF_SOURCE_CONFLICT:['REVIEW','COMPARE_SHELF_SOURCES','Hai nguồn cùng ngăn báo trạng thái trái nhau.',
    'Giữ cả hai kết quả và kiểm tra trực tiếp tại kệ.','Xác nhận bằng quan sát độc lập cùng vị trí và thời điểm.'],
  INVENTORY_SOURCE_CONFLICT:['REVIEW','RECONCILE_STORE_BALANCE','Hai số dư cùng kỳ không khớp.',
    'Tạm giữ quyết định nhập hàng và đối chiếu chứng từ.','Xác nhận số dư từ kiểm kê độc lập.'],
  BOTH_EMPTY:['HIGH','CHECK_REPLENISHMENT','Kệ được báo trống và số dư cửa hàng bằng 0.',
    'Kiểm tra kho, hàng đang về và nhu cầu trước khi lập đề nghị nhập.','Có số kiểm kê và lịch giao hàng mới.'],
  STALE_INVENTORY:['REVIEW','REFRESH_LEDGER','Số dư gần nhất thuộc kỳ trước.',
    'Cập nhật sổ và xác nhận lần kiểm kê gần nhất.','Có số dư cùng ngày quan sát.'],
  UNKNOWN_INVENTORY:['REVIEW','REFRESH_LEDGER','Thiếu số dư có thể dùng.',
    'Xác minh số dư trước khi so với kệ.','Có số kiểm kê hợp lệ.'],
  CAMERA_OFFLINE:['REVIEW','RESTORE_CAMERA','Camera có thể nhìn mặt kệ đã mất tín hiệu.',
    'Kiểm tra kết nối hoặc quan sát trực tiếp.','Nhận ảnh mới cùng hiệu chuẩn và đúng ngăn.'],
  OCCLUDED:['REVIEW','REINSPECT_SHELF','Kệ bị che nên chưa xác định được tình trạng hàng.',
    'Kiểm tra lại sau khi hết che khuất.','Có góc nhìn rõ mặt kệ hoặc phiếu kiểm tra độc lập.'],
  CHECK_CANDIDATE:['NORMAL','REINSPECT_SHELF','Dấu hiệu ít hàng hoặc trống chưa được xác nhận.',
    'Kiểm tra trực tiếp trước khi bổ sung.','Có quan sát xác nhận và vị trí còn hiệu lực.'],
  STALE_OBSERVATION:[null,null,'Quan sát cũ đã hết hạn.','Cần quan sát mới.','Có bằng chứng của kỳ hiện tại.'],
  NO_OBSERVATION:[null,null,'Chưa có quan sát của ngăn này.','Kiểm tra khi cần.','Có bằng chứng cùng ngăn.'],
  CONSISTENT:[null,null,'Kệ có hàng và sổ cửa hàng còn hàng.','Theo dõi ở kỳ tiếp theo.','Có số dư hoặc quan sát mới.'],
  PLACEMENT_EXPIRED:['NORMAL','CHECK_PLACEMENT','Vị trí đã hết hiệu lực và chưa có vị trí mới khả dụng.',
    'Xác nhận vị trí hiện hành.','Có bản ghi vị trí còn hiệu lực và đã tiếp nhận.'],
  NO_ACTIVE_PLACEMENT:['NORMAL','CHECK_PLACEMENT','Chưa có vị trí hiệu lực.','Xác nhận vị trí trưng bày.',
    'Có ánh xạ được phép, đúng cửa hàng và phiên bản.'],
  UNAUTHORIZED_PLACEMENT:['REVIEW','CHECK_PLACEMENT','Phiên bản vị trí không phù hợp với hình học hiện hành.',
    'Đối chiếu phiên bản kệ và hiệu chuẩn trước khi liên kết.','Bản đồ và vị trí có chung phiên bản được phép.'],
  PLACEMENT_CONFLICT:['REVIEW','CHECK_PLACEMENT','Hai vị trí dùng chung mã trong cùng kỳ.',
    'Kiểm tra lịch sử đổi kệ và ngày hiệu lực.','Có một vị trí duy nhất cho mã này trong kỳ.'],
};

export function spatialDecision(assessment){
  requireEvidence(verifiedSpatialAssessment(assessment),'SCOPE_MISMATCH','Unverified shelf assessment.');
  const {state,placement:p,view,reason,sourceReferences,assessmentId,binding}=assessment;
  const [priority,action,why,next,changes]=reasons[reason];
  const explanation={reasonCode:reason,why,next,changes,priority,
    priorityReason:priority==='HIGH'?'Hai tín hiệu cùng cho thấy cần kiểm tra hàng.':priority==='REVIEW'
      ?'Cần đối chiếu bằng chứng trước khi can thiệp.':priority?'Kiểm tra theo lịch.':'Chưa có căn cứ mở việc mới.',
    missing:[...(!p?['ACTIVE_PLACEMENT']:[]),...(state.onHand===null?['CURRENT_STORE_BALANCE']:[]),
      ...(view?.coverage!=='OBSERVED'?['CLEAR_SHELF_OBSERVATION']:[]),'INDEPENDENT_FIELD_EVIDENCE']};
  if(!action) return freezeEvidence({decision:null,explanation});
  const version='spatial.review.1';
  const location={storeId:state.storeId,floorId:p?.floorId??null,zoneId:p?.zoneId??null,shelfId:p?.shelfId??null,
    compartmentId:p?.compartmentId??null,placementId:p?.placementId??null,sku:state.productId};
  const caseReference=evidenceId('review',[version,state.namespace,location,action,reason,p?.effectiveFrom??null]);
  const evidenceReferences=[...assessment.scopedLedgerReferences,...(view?.observations??[]).map(o=>o.observationId)];
  const decision={decisionId:evidenceId('decision',[version,caseReference,assessmentId]),version,caseReference,
    ...location,action,priority,reasonCode:reason,recommendation:next,
    state:priority==='REVIEW'?'HOLD_FOR_REVIEW':'DIAGNOSTIC',stateReference:state.snapshotId,
    snapshotChecksum:state.checksum,bindingId:binding.bindingId??null,evidenceStatus:'SIMULATION_ONLY',
    mode:'SIMULATION',releaseState:'RESEARCH_ONLY',evidenceReferences,sourceManifestReferences:sourceReferences,
    createdEventTime:state.knownAt,businessDate:state.businessDate,knowledgeCutoff:state.knownAt,
    retrospective:state.knownAt>state.businessDate,confidence:null,blockedBy:['NO_PURCHASE_AUTHORITY','NO_PHYSICAL_VERIFICATION']};
  return freezeEvidence({decision,explanation});
}

// Project the v1 evidence IDs into the simulation queue for one compartment.
// No assessment can write a physical work item, change a balance or accept an order.
export async function buildSpatialBundle(assessment){
  const {decision,explanation}=spatialDecision(assessment);
  if(!decision)return freezeEvidence({decision,explanation,alert:null,workItem:null});
  const {decisionId,stateReference,state,evidenceStatus,reasonCode,priority,storeId,floorId,zoneId,
    shelfId,compartmentId,sku,placementId,caseReference}=decision;
  requireEvidence(decision.mode==='SIMULATION' && evidenceStatus==='SIMULATION_ONLY',
    'SCOPE_MISMATCH','Spatial work requires the synthetic evidence chain.');
  const links={decisionReference:decisionId,snapshotReference:stateReference,storeId,floorId,zoneId,
    shelfId,compartmentId,sku,placementId,caseReference,state,evidenceStatus,simulationOnly:true};
  const alertId=evidenceId('alert',{decisionId});
  return freezeEvidence({decision,explanation,
    alert:{alertId,...links,lifecycle:'OPEN',reasonCode},
    workItem:{workItemId:evidenceId('work',{alertId}),...links,alertReference:alertId,priority,ownerGroup:null,
      status:'OPEN',replayReference:assessment.state.replayReference}});
}
