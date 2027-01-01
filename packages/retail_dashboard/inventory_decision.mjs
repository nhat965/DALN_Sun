import { evidenceId, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory, shiftDay } from '../contracts/inventory_observation.mjs';
import { shelfConflict } from '../contracts/spatial_inventory.mjs';
import { verifiedInventory } from './inventory_ledger.mjs';
import { intradayName, isIntradayScore } from '../dataset_manifest/inventory_nhi.mjs';
import { commercialId } from '../dataset_manifest/inventory_commercial.mjs';

// Severity orders types of verification. It is not a fraud score or an estimate of lost sales.
const rules = {
  FACILITY_REPORT_MISSING: ['DATA', 'MEDIUM', 'CHECK_INVENTORY_RECORD',
    'Một cơ sở có trong bản tin trước nhưng vắng ở bản tin hiện tại.', 'Kiểm tra danh sách cơ sở trong lần công bố này.'],
  PICKUP_CLOSED: ['OPERATIONAL_REVIEW', 'MEDIUM', 'VERIFY_PICKUP_CHANNEL',
    'Nguồn báo ngừng nhận tại cửa hàng. Có thể do giới hạn của kênh hoặc thay đổi số hàng sẵn sàng.',
    'Kiểm tra khả năng nhận tại cửa hàng trên kênh bán trước khi hẹn khách.'],
  CONFLICTING_INVENTORY_SOURCES: ['DATA', 'HIGH', 'INSPECT_DATA_CONFLICT',
    'Các nguồn hoặc đơn vị đo không thống nhất.', 'Đối chiếu phiên bản nguồn, đơn vị và chứng từ cùng kỳ.'],
  OVERLAPPING_STOCK_INTERVAL: ['DATA', 'HIGH', 'INSPECT_DATA_CONFLICT',
    'Nhiều khoảng tồn cùng hiệu lực.', 'Xác minh biên ngày và phiên bản bản ghi.'],
  NEGATIVE_INVENTORY: ['DATA', 'HIGH', 'REVIEW_NEGATIVE_INVENTORY',
    'Thời điểm ghi xuất và nhận hàng có thể lệch nhau.', 'Kiểm đếm và đối chiếu phiếu xuất, nhập, hoàn hàng.'],
  SALES_WITHOUT_INVENTORY_COVERAGE: ['DATA', 'HIGH', 'REVIEW_MISSING_COVERAGE',
    'Kênh có bán nhưng chuỗi tồn thiếu khoảng tương ứng.', 'Kiểm tra nguồn tồn đúng cửa hàng, mã hàng, kênh và ngày.'],
  RETURN_NET_AMBIGUOUS: ['DATA', 'MEDIUM', 'CHECK_INVENTORY_RECORD',
    'Cờ trả hàng đi kèm lượng ròng không âm.', 'Tách dòng bán, trả và số lượng được nhập lại.'],
  NEGATIVE_NET_SALE: ['DATA', 'MEDIUM', 'CHECK_INVENTORY_RECORD',
    'Số bán âm có thể là bút toán điều chỉnh hoặc hoàn hàng.', 'Đối chiếu phiếu điều chỉnh và biên bản nhận hàng trả theo cỡ.'],
  REPEATED_MOVEMENT_CANDIDATE: ['DATA', 'HIGH', 'INSPECT_DATA_CONFLICT',
    'Có nhiều dòng cùng ngày, mã và số lượng theo cỡ.', 'Đối chiếu mã chứng từ trước khi cộng các dòng có cùng nội dung.'],
  INCOMPLETE_FLOW: ['DATA', 'MEDIUM', 'CHECK_INVENTORY_RECORD',
    'Một phần giao dịch chưa có số lượng xác minh.', 'Kiểm tra các dòng còn thiếu trước khi dùng tổng giao dịch.'],
  STALE_INVENTORY: ['DATA', 'MEDIUM', 'CHECK_INVENTORY_RECORD',
    'Chưa có bản ghi trong kỳ cần xem.', 'Kiểm tra thời điểm đồng bộ gần nhất.'],
  ZERO_ON_HAND_WITH_SALES: ['OPERATIONAL_REVIEW', 'MEDIUM', 'VERIFY_STOCK_LEVEL',
    'Hàng có thể đã bán hết trước khi chốt số tồn.', 'Xác minh thứ tự bán và kiểm đếm trong ngày.'],
  INVENTORY_DROP_UNEXPLAINED: ['RECONCILIATION', 'MEDIUM', 'CHECK_INVENTORY_RECORD',
    'Có thể thiếu số liệu chuyển đi, huỷ hoặc điều chỉnh.', 'Đối chiếu biến động âm với sổ kho và ngày chốt.'],
  INVENTORY_INCREASE_UNEXPLAINED: ['RECONCILIATION', 'MEDIUM', 'CHECK_INVENTORY_RECORD',
    'Có thể có dòng nhận, hoàn hoặc điều chỉnh chưa ghi nhận.', 'Đối chiếu phiếu nhập, hàng trả và chuyển kho.'],
  REPEATED_STOCKOUT: ['OPERATIONAL_REVIEW', 'MEDIUM', 'REVIEW_REPLENISHMENT',
    'Tồn ghi nhận trở về 0 nhiều lần sau các kỳ có hàng.', 'Kiểm tra nhịp bổ sung và thời gian giao hàng.'],
  SLOW_MOVING_PRODUCT_CANDIDATE: ['OPERATIONAL_REVIEW', 'LOW', 'REVIEW_EXCESS_INVENTORY',
    'Bán tối đa một đơn vị trong 28 kỳ có dữ liệu liên tục.', 'Kiểm tra mùa vụ và hàng ngừng bán.'],
  EXCESS_INVENTORY_CANDIDATE: ['OPERATIONAL_REVIEW', 'LOW', 'REVIEW_EXCESS_INVENTORY',
    'Tồn vượt 56 kỳ theo tốc độ quan sát trong 28 kỳ.', 'Xem mùa vụ, hạn dùng và nhu cầu dự kiến.'],
  SHELF_STOCK_CONFLICT: ['OPERATIONAL_REVIEW', 'HIGH', 'CHECK_SHELF_AVAILABILITY',
    'Kho cửa hàng có hàng nhưng vị trí đã xác minh báo trống.', 'Kiểm tra kệ, kho sau và vị trí trưng bày khác.'],
};
export const inventoryReviewVersion = 'inventory.review.1.3';
const verifyUnits = 'Xác minh cách cộng tồn theo ngày và đơn vị bán trước khi đối chiếu chứng từ.';
const conditionalReasons = new Set(['INVENTORY_DROP_UNEXPLAINED', 'INVENTORY_INCREASE_UNEXPLAINED',
  'LOW_STOCK_CANDIDATE', 'EXCESS_INVENTORY_CANDIDATE']);
function unitsFor(row, reason) {
  return conditionalReasons.has(reason) && (row.comparisonUnits ?? row.ledger?.comparisonUnits);
}
const low = 'LOW_STOCK_CANDIDATE';
const windowed = new Set(['REPEATED_STOCKOUT', 'SLOW_MOVING_PRODUCT_CANDIDATE', 'EXCESS_INVENTORY_CANDIDATE', low]);
function evidenceWindow(state, reason) {
  if (state.timePrecision === 'SECOND') return [state.eventTime, state.eventTime];
  const day = state.businessDate;
  // The residual uses exactly one movement period between consecutive closing balances.
  const start = reason.endsWith('_UNEXPLAINED') ? shiftDay(day, -state.cadenceDays) :
    windowed.has(reason) ? state.windowStart : day;
  return [start, day];
}
const verifyCoverage = 'Xác minh số tồn hiện tại trước khi xem lại lịch bổ sung.';
const missingNow = row => ['UNKNOWN_INVENTORY', 'STALE_INVENTORY'].includes(row.inventoryStatus);

export function inventoryAnomalies(state, binding) {
  checkInventory(verifiedInventory(state));
  if (state.datasetId === commercialId) {
    checkInventory(binding == null, 'SCOPE_MISMATCH');
    return state.issues.length ? [commercialAnomaly(state)] : [];
  }
  const conflict = shelfConflict(state, binding);
  const issues = conflict ? ['SHELF_STOCK_CONFLICT', ...state.issues] : state.issues;
  return issues.map(type => {
    const spatial = type === 'SHELF_STOCK_CONFLICT';
    const [group, severity, , explanation, check] = rules[type];
    const timeWindow = evidenceWindow(state, type);
    const units = unitsFor(state, type);
    const context = type === 'EXCESS_INVENTORY_CANDIDATE' ?
      'Tỷ số tồn ghi nhận trên lượng bán trung bình 28 kỳ vượt 56. Chưa biết số ngày đủ hàng.' :
      'Số tồn và lượng bán có thể được tổng hợp theo hai cách khác nhau.';
    return {
      ...(spatial ? { bindingId: binding.bindingId, shelfId: conflict.shelfId, shelfAvailable: false } : {}),
      anomalyId: evidenceId('anomaly', spatial ? [state.checksum, type, binding.bindingId] : [state.checksum, type]), anomalyType: type, group, severity,
      storeId: state.storeId, productId: state.productId, channelId: state.channelId,
      timeWindow, affectedState: state.snapshotId, knowledgeCutoff: state.knownAt,
      ...(state.windowDigest ? { windowDigest: state.windowDigest } : {}),
      observedValue: type === 'PICKUP_CLOSED' ? state.lastSignal : type.includes('UNEXPLAINED') ? state.ledger.unexplainedNetFlow : state.onHand,
      expectedRange: null, uncertainty: state.timePrecision === 'SECOND' ? 'DISCRETE_POLLING' : 'BUSINESS_PERIOD_ONLY', evidenceReferences: state.evidenceReferences,
      ...(units && { comparisonUnits: units }),
      reasonCodes: [type, ...state.conflictReasons, ...(units ? ['STOCK_UNIT_UNVERIFIED'] : [])],
      possibleExplanations: units ? [context + ' So sánh này giả định tỷ lệ 1:1.'] : [explanation],
      recommendedVerification: units ? verifyUnits : type === 'REPEATED_STOCKOUT' && missingNow(state) ? verifyCoverage : check,
      dataQuality: state.sourceQuality, status: 'OPEN', evidenceStatus: 'DIAGNOSTIC',
    };
  });
}

const reportingNotes = {
  REPORT_DATE_CONFLICT: ['Ngày chốt trong tệp năm khác lịch và bảng tuần.',
    'Đối chiếu hai ngày chốt với lịch công bố trước khi dùng số dư.'],
  REPORT_DEFERRED: ['Đơn vị công bố đã hoãn cập nhật. Các ô số 0 không xác nhận khối lượng bằng 0.',
    'Xem ghi chú hoãn ở ô A1 của bảng Primary. Giữ trống luồng và tồn kỳ này.'],
  REPORT_WINDOW_CONFLICT: ['Khoảng nhập xuất công bố chồng lên kỳ trước.',
    'Xem riêng kỳ gộp 11 ngày và số chốt tuần 50. Không phân bổ theo ngày.'],
  ARCHIVE_VALUE_CONFLICT: ['Thiếu ô xác minh hoặc hai bản công bố khác số lượng.',
    'Đối chiếu dòng trong tệp năm với ô của bảng tuần.'],
  OPENING_UNVERIFIED: ['Kỳ trước chưa có ngày chốt hoặc số dư đáng tin cậy.',
    'Xác minh lại số chốt kỳ trước. Không dùng số dư của kỳ xa hơn.'],
  INSUFFICIENT: ['Chưa có đủ số liệu cho phép so sánh.', 'Kiểm tra hai số chốt và hai luồng hàng.'],
};
function commercialAnomaly(s) {
  const type = s.issues[0], [group, severity] = rules[type];
  const code = s.conflictReasons[0] ?? s.comparison;
  const residual = s.ledger.unexplainedNetFlow;
  const [explanation, recommendation] = reportingNotes[code] ?? [
    'Chênh lệch vượt biên làm tròn giả định. Có thể khác phạm vi báo cáo, thời điểm ghi sổ hoặc thiếu điều chỉnh.',
    'Đối chiếu các luồng khác, điều chỉnh và phạm vi kho của kỳ. Chưa xác định nguyên nhân.',
  ];
  return {
    anomalyId: evidenceId('anomaly', [s.checksum, type]), anomalyType: type, group, severity,
    locationId: s.locationId, storeId: null, productId: s.productId, channelId: s.channelId,
    timeWindow: [s.period.start, s.period.stop], affectedState: s.snapshotId,
    knowledgeCutoff: s.knownAt, windowDigest: s.windowDigest, quantityUnit: s.quantityUnit,
    observedValue: residual, expectedRange: residual === null ? null : [-s.roundingBound, s.roundingBound],
    uncertainty: residual === null ? 'UNVERIFIED_PERIOD' : 'CONDITIONAL_ROUNDING_ONLY',
    evidenceReferences: s.evidenceReferences, reasonCodes: [type, s.comparison, ...s.conflictReasons],
    possibleExplanations: [explanation], recommendedVerification: recommendation,
    dataQuality: s.sourceQuality, status: 'OPEN', evidenceStatus: 'DIAGNOSTIC',
  };
}

function commercialReview(s) {
  if (!s.issues.length) return null;
  const anomaly = commercialAnomaly(s);
  const held = s.conflictStatus === 'HOLD_FOR_REVIEW';
  const version = 'inventory.commercial.review.1';
  const action = held ? 'INSPECT_DATA_CONFLICT' : 'CHECK_INVENTORY_RECORD';
  const caseReference = evidenceId('review', [version, s.replayReference, action]);
  return freezeEvidence({
    version, action, caseReference, decisionId: evidenceId('decision', [caseReference, s.checksum]),
    priority: held ? 'REVIEW' : anomaly.severity, reasonCode: anomaly.anomalyType,
    explanation: anomaly.possibleExplanations[0], recommendation: anomaly.recommendedVerification,
    alternatives: ['So sánh bảng tuần và tệp năm', 'Giữ lại kỳ chưa thể xác minh'],
    state: held ? 'HOLD_FOR_REVIEW' : 'DIAGNOSTIC', due: true, nextReview: s.knownAt,
    observed: s.onHand, missingFlows: s.ledger.missingFlows, confidence: null, sourceQuality: s.sourceQuality,
    blockedBy: ['REGIONAL_AGGREGATE', 'FINAL_VINTAGE_ONLY', 'UNKNOWN_ADJUSTMENTS', 'NO_PURCHASE_AUTHORITY'],
    timeWindow: anomaly.timeWindow, businessDate: s.businessDate, retrospective: true,
    createdEventTime: s.knownAt, knowledgeCutoff: s.knownAt, objectReference: s.namespace,
    stateReference: s.snapshotId, snapshotChecksum: s.checksum, evidenceReferences: s.evidenceReferences,
    sourceManifestReferences: [s.datasetId], reviewReferences: s.conflicts.map(c => c.reviewReference),
    mode: s.mode, evidenceStatus: s.evidenceStatus, releaseState: s.releaseState,
    locationId: s.locationId, commodity: s.productId, storeId: null, sku: null, zoneId: null, floorId: null,
  });
}

// Research triage of still-open cases. No update of source status or automatic closure.
// Spread stable low-urgency checks over seven days or four weeks. A change breaks the rotation.
function schedule(row, priority, reasonCode) {
  const { ageDays, businessDate, cadenceDays, productId, stablePeriods } = row;
  const stale = reasonCode === 'STALE_INVENTORY' && row.issues.length === 1 && ageDays > cadenceDays;
  const steady = priority === 'LOW' && stablePeriods;
  if (!stale && !steady) return { due: true, cadence: 'IMMEDIATE', nextReview: businessDate };
  const cycle = cadenceDays === 1 ? 7 : 4;
  const offset = [...productId].reduce((v, c) => (v * 31 + c.charCodeAt(0)) % cycle, 0);
  const tick = Math.floor(Date.parse(businessDate) / (86400000 * cadenceDays));
  const wait = ((offset - tick) % cycle + cycle) % cycle;
  return { due: wait === 0, cadence: stale ? 'STALE_FOLLOWUP' : 'STABLE_REVIEW',
    nextReview: shiftDay(businessDate, wait * cadenceDays) };
}

export function reviewSummary(row) {
  const { inventoryStatus, issues } = row;
  const hold = inventoryStatus === 'CONFLICTED_INVENTORY';
  const missing = missingNow(row);
  const risky = inventoryStatus === low;
  const zero = inventoryStatus === 'OUT_OF_STOCK_OBSERVED';
  const dataIssue = issues.find(type => rules[type][0] === 'DATA' && rules[type][1] === 'HIGH') ??
    issues.find(type => rules[type][0] === 'DATA');
  const primary = dataIssue ?? issues.find(type => rules[type][1] === 'HIGH') ?? issues[0];
  if (!primary && !risky && !zero && inventoryStatus !== 'OUT_OF_STOCK_CANDIDATE') return null;
  const rule = rules[primary];
  const reasonCode = primary ?? inventoryStatus;
  const verifyFirst = missing && primary === 'REPEATED_STOCKOUT';
  const action = verifyFirst ? 'CHECK_INVENTORY_RECORD' : hold ? 'INSPECT_DATA_CONFLICT' : rule?.[2] ??
    (risky ? 'MONITOR_STOCKOUT_RISK' : 'VERIFY_STOCK_LEVEL');
  const units = unitsFor(row, reasonCode);
  const recommendation = units ? verifyUnits : verifyFirst ? verifyCoverage : rule?.[4] ?? (risky ?
    'Kiểm đếm và đối chiếu lịch giao trước khi xem xét bổ sung.' :
    'Xác minh tồn thực tế, hàng đang chuyển và thời điểm chốt.');
  const priority = hold ? 'REVIEW' : dataIssue ? rule[1] : zero || risky ? 'HIGH' : rule?.[1] ?? 'MEDIUM';
  const eligibility = hold ? 'HOLD_FOR_REVIEW' : missing || dataIssue || units ? 'DIAGNOSTIC' : 'CANDIDATE';
  return { action, priority, recommendation, reasonCode, eligibility, ...schedule(row, priority, reasonCode) };
}

function timedBalanceReview(state, score) {
  checkInventory(score == null || isIntradayScore(score) && score.asOf === state.knownAt &&
    score.namespace === state.namespace && state.onHand > 0 && score.cutoff < state.knownAt, 'SCOPE_MISMATCH');
  const signal = score && score.position <= score.budget;
  const reason = state.issues[0] ?? (state.onHand === 0 ? 'OUT_OF_STOCK_OBSERVED' : signal ? 'PUBLISHED_ZERO_RISK' : null);
  if (!reason) return null;
  const fallback = signal ? ['FORECAST', 'MEDIUM', 'MONITOR_STOCKOUT_RISK',
    'Nằm trong 1% điểm cao nhất của kỳ.', 'Đọc lại bản tin trong 5 lần công bố tới trước khi thông báo còn hàng.'] :
    ['OBSERVATION', 'HIGH', 'VERIFY_STOCK_LEVEL', 'Bản tin báo số dư bằng 0.',
      'Kiểm tra bản tin và số lượng thực tế tại cơ sở trước khi hướng dẫn tới nhận.'];
  const [, priority, action, explanation, recommendation] = rules[reason] ?? fallback;
  const version = 'inventory.intraday.review.1';
  const caseReference = evidenceId('review', [version, state.namespace, state.businessDate, reason]);
  const decisionId = evidenceId('decision', [caseReference, state.checksum, score ?? null]);
  return freezeEvidence({ decisionId, caseReference, version, priority, reasonCode: reason, action, explanation,
    recommendation, observed: state.onHand, state: state.conflictStatus === 'NONE' ? 'DIAGNOSTIC' : 'HOLD_FOR_REVIEW',
    ...(signal && { forecast: score }), signalTime: state.eventTime, createdEventTime: state.knownAt,
    knowledgeCutoff: state.knownAt, due: true, nextReview: state.knownAt, confidence: null, retrospective: false,
    evidenceReferences: state.evidenceReferences, sourceManifestReferences: [state.datasetId],
    blockedBy: ['NO_PHYSICAL_VERIFICATION', 'NO_POS', 'NO_PURCHASE_AUTHORITY', 'ARCHIVE_TIME_PROXY'],
    stateReference: state.snapshotId, snapshotChecksum: state.checksum, mode: state.mode,
    evidenceStatus: 'DIAGNOSTIC', releaseState: state.releaseState, storeId: state.storeId, sku: state.productId,
    zoneId: null, floorId: null });
}

export function inventoryDecision(state, binding, intradayScore) {
  checkInventory(verifiedInventory(state));
  if (state.datasetId === intradayName) {
    checkInventory(binding == null, 'SCOPE_MISMATCH');
    return timedBalanceReview(state, intradayScore);
  }
  checkInventory(intradayScore == null, 'SCOPE_MISMATCH');
  if (state.datasetId === commercialId) {
    checkInventory(binding == null, 'SCOPE_MISMATCH');
    return commercialReview(state);
  }
  const { forecast, snapshotId, checksum, businessDate } = state;
  if (state.timePrecision === 'SECOND') {
    checkInventory(binding == null && state.channelId === 'PICKUP');
    if (!state.issues.length) return null;
    const reasonCode = state.issues[0], [, priority, action, , recommendation] = rules[reasonCode];
    const version = 'inventory.pickup.review.1';
    const caseReference = evidenceId('review', [version, state.namespace, state.evidenceReferences]);
    return freezeEvidence({ decisionId: evidenceId('decision', [caseReference, checksum, action]), version,
      reasonCode, action, priority, recommendation, caseReference, due: true, nextReview: state.knownAt,
      signalTime: state.eventTime, retrospective: state.knownAt > state.eventTime,
      state: state.conflictStatus === 'NONE' ? 'DIAGNOSTIC' : 'HOLD_FOR_REVIEW', observed: state.lastSignal,
      evidenceReferences: state.evidenceReferences, sourceManifestReferences: [state.datasetId],
      blockedBy: ['NO_PHYSICAL_VERIFICATION', 'NO_QUANTITY', 'NO_PURCHASE_AUTHORITY'], confidence: null,
      stateReference: snapshotId, snapshotChecksum: checksum, createdEventTime: state.knownAt, knowledgeCutoff: state.knownAt,
      mode: state.mode, evidenceStatus: 'DIAGNOSTIC', releaseState: state.releaseState,
      storeId: state.storeId, sku: state.productId, zoneId: null, floorId: null });
  }
  const conflict = shelfConflict(state, binding);
  const summary = conflict ? { action: 'CHECK_SHELF_AVAILABILITY', priority: 'REVIEW',
    recommendation: rules.SHELF_STOCK_CONFLICT[4], reasonCode: 'SHELF_STOCK_CONFLICT', eligibility: 'HOLD_FOR_REVIEW' } :
    reviewSummary(state);
  if (!summary) return null;
  const { action, priority, recommendation, reasonCode, eligibility } = summary;
  const version = inventoryReviewVersion;
  const { cadence = 'IMMEDIATE', nextReview: historicalReview = businessDate } = summary;
  const nextReview = historicalReview < state.knownAt ? state.knownAt : historicalReview;
  const due = nextReview === state.knownAt;
  const decisionId = evidenceId('decision', [version, checksum, action, eligibility, ...(binding ? [binding.bindingId] : [])]);
  const placement = conflict ?? (binding?.placements.length === 1 ? binding.placements[0] : null);
  return freezeEvidence({
    decisionId, version, reasonCode, action, priority, state: eligibility, recommendation, due, cadence, nextReview,
    ...(state.knownAt > businessDate ? { historicalReview } : {}),
    caseReference: evidenceId('review', [version, state.namespace, action, reasonCode, placement?.placementId ?? null]),
    alternatives: ['Đối chiếu chứng từ cùng kỳ', 'Đếm lại trước khi thay đổi kế hoạch'],
    ranking: { rule: 'DUE_THEN_REVIEW_THEN_SEVERITY_THEN_SHORTFALL_SHARE_THEN_SKU',
      ...(state.ledger.comparisonUnits && { comparisonUnits: state.ledger.comparisonUnits }),
      shortfallShare: forecast.shortfallShare, expectedShortfall: forecast.expectedShortfall,
      threshold: forecast.threshold, velocity: forecast.velocity, version },
    timeWindow: evidenceWindow(state, reasonCode), windowDigest: state.windowDigest,
    observed: state.onHand, missingFlows: state.ledger.missingFlows, sourceQuality: state.sourceQuality,
    blockedBy: ['NO_PHYSICAL_VERIFICATION', 'NO_PURCHASE_AUTHORITY', 'UNKNOWN_RECEIPT_COVERAGE',
      ...(state.ledger.comparisonUnits ? ['STOCK_UNIT_UNVERIFIED'] : [])],
    confidence: null, objectReference: state.namespace, stateReference: snapshotId, snapshotChecksum: checksum,
    evidenceReferences: state.evidenceReferences, sourceManifestReferences: [state.datasetId],
    ...(binding ? { bindingId: binding.bindingId, shelfId: placement?.shelfId ?? null } : {}),
    reviewReferences: conflict ? [binding.bindingId] : state.conflicts.map(c => c.reviewReference),
    createdEventTime: state.knownAt, businessDate, knowledgeCutoff: state.knownAt,
    retrospective: state.knownAt > businessDate, mode: state.mode, evidenceStatus: 'DIAGNOSTIC',
    releaseState: state.releaseState, storeId: state.storeId, sku: state.productId, zoneId: placement?.zoneId ?? null, floorId: placement?.floorId ?? null,
  });
}
