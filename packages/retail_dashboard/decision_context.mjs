import { buildUnifiedStoreFixture, checkoutHandoffSource } from './store_fixture.mjs';
import { compareStoreCheckout } from './store_checkout.mjs';
import { createRetailContextQuery } from './retail_context.mjs';
import { buildDecisionLayout } from './decision_layout.mjs';
import { buildDecisionReplenishment } from './decision_replenishment.mjs';

export const decisionContextPath = '/store/decision-context.json';
const caseFields = {
  checkout: ['counters', 'serviceSeconds'],
  inventory: ['sku', 'etaDays', 'dailyDemand', 'orderQuantity'],
  staffing: ['bin'],
  layout: ['placement'],
};
const common = ['mode', 'kind', 'store', 'floor', 'fixture', 'clock', 'unit', 'start', 'end', 'layout', 'revision', 'placementRevision', 'zone', 'objective'];
const objectives = {
  checkout: { waiting: ['waitingAtHorizon', 'min'], completed: ['completedCount', 'max'] },
  inventory: { unmet: ['lostDemandUnits', 'min'], stockout: ['stockoutDays', 'min'] },
  layout: { exposure: ['promotionExposures', 'max'], distance: ['distanceMetres', 'min'] },
  staffing: { arrivals: ['arrivals', 'max'] },
};
const limits = {
  counters: [1, 4], serviceSeconds: [10, 120], etaDays: [0, 30],
  dailyDemand: [0, 100], orderQuantity: [1, 100], bin: [0, 180],
};
const units = { checkout: 'arrivals', inventory: 'items', layout: 'metre', staffing: 'arrivals' };

function compareCheckout(fixture, { counters = 2, serviceSeconds = 45 }) {
  const source = checkoutHandoffSource(fixture);
  const original = compareStoreCheckout(fixture.scope, source, { counters, serviceSeconds: 45, includeProfile: true });
  const trial = serviceSeconds === 45 ? original
    : compareStoreCheckout(fixture.scope, source, { counters, serviceSeconds, includeProfile: true });
  const format = ({ counters: count, metrics, profile }, duration) => ({
    parameters: { counters: count, serviceSeconds: duration },
    metrics: { ...metrics, abandoned: 0, nominalCompletions: count * Math.floor(fixture.scope.endSeconds / duration) },
    profile,
  });
  return {
    baseline: format(original.baseline, 45),
    candidate: format(trial.alternative, serviceSeconds),
    source: { ...original.source, bins: original.arrivals.bins },
    assumptions: ['Nhận lượt đến theo thứ tự FCFS. Đồng thời thì giữ thứ tự sự kiện, quầy rảnh sớm nhất được chọn trước.',
      'Quầy mở suốt [0,240). Hàng chờ đầu kỳ bằng 0, giả định không rời hàng.',
      'Hoàn tất tại giây 240 được tính. Bắt đầu tại giây 240 thuộc ngoài kỳ.',
      'Chờ trung bình tính trên các lượt đã bắt đầu. Lượt chưa bắt đầu vẫn đang chờ tại cutoff.'],
    limitations: ['Thời gian phục vụ là tham số giả định. Chưa có SLA, chi phí hay định biên tại cửa hàng.',
      'Công suất danh nghĩa giả định mỗi quầy có thể phục vụ liên tục từ giây 0.'],
  };
}

export function priorityBins(bins) {
  if (!bins.length) return [];
  const peak = Math.max(...bins.map(bin => bin.arrivals));
  return peak ? bins.filter(bin => bin.arrivals === peak).sort((a, b) => a.startSeconds - b.startSeconds) : [];
}

function compareStaffing(fixture, context, { bin }) {
  const arrivals = fixture.journeys.map(journey => journey.arrivalSeconds);
  const { series } = context.behavior.occupancy;
  const bins = Array.from({ length: 4 }, (_, index) => {
    const startSeconds = index * 60;
    const endSeconds = startSeconds + 60;
    const within = seconds => seconds >= startSeconds && seconds < endSeconds;
    const samples = series.filter(row => within(row.frame));
    return { startSeconds, endSeconds, arrivals: arrivals.filter(within).length,
      peakOccupancy: Math.max(...samples.map(row => row.count)),
      meanOccupancy: samples.reduce((sum, row) => sum + row.count, 0) / samples.length };
  });
  const priority = priorityBins(bins);
  const topZone = [...context.behavior.zones].sort((a, b) => b.dwellSeconds - a.dwellSeconds || a.id.localeCompare(b.id))[0];
  const format = ({ startSeconds, endSeconds, ...metrics }) => ({ parameters: { bin: startSeconds, endSeconds }, metrics });
  const alternative = bin === undefined ? priority[0] ?? bins[0] : bins.find(row => row.startSeconds === bin);
  return {
    baseline: format(bins[0]), candidate: format(alternative),
    source: { kind: 'R11_STORE_ARRIVALS_AND_SS04_OCCUPANCY', bins, priority, topZone,
      checkoutBins: context.checkout.bins, availableStaff: null, capacityPerStaff: null },
    assumptions: ['Xếp khung 60 giây theo lượt vào. Khi đồng hạng, trình bày các khung theo giờ bắt đầu.',
      'Phương án chỉ đổi khung ưu tiên quan sát trên cùng dữ liệu.'],
    limitations: ['Chưa có lịch ca, năng lực, khối lượng tác vụ, SLA và chi phí.',
      'Lượt vào và hiện diện mô tả tải theo thời điểm. Số nhân viên cần bổ sung chưa xác định.'],
    scenarioType: 'DEMAND_PRIORITY_ASSESSMENT',
  };
}

export function decisionDeltas(baseline, candidate) {
  return Object.fromEntries(Object.entries(baseline).flatMap(([metric, before]) => {
    const after = candidate[metric];
    if (!Number.isFinite(before) || !Number.isFinite(after)) return [];
    return [[metric, { absolute: after - before, relative: before === 0 ? null : (after - before) / before }]];
  }));
}

function recommend(kind, objective, baseline, candidate, source) {
  const a = baseline.metrics;
  const b = candidate.metrics;
  const [metric, direction] = objectives[kind][objective];
  const change = b[metric] - a[metric];
  const favorable = direction === 'min' ? change < 0 : change > 0;
  const issue = {
    checkout: () => ({
      severity: a.waitingAtHorizon ? 'MEDIUM' : 'INFORMATIONAL',
      problem: `Cuối kỳ còn ${a.waitingAtHorizon} lượt chờ ở phương án gốc.`,
      action: 'Xem xét bố trí quầy theo năng lực và lịch nhân sự.',
      modeledEffect: `Chờ cuối kỳ ${a.waitingAtHorizon} → ${b.waitingAtHorizon}, hoàn tất ${a.completedCount} → ${b.completedCount}.`,
      tradeOff: `${baseline.parameters.counters} → ${candidate.parameters.counters} quầy cần năng lực phục vụ tương ứng. Mức chờ trung bình có thể dùng hai nhóm lượt khác nhau.`,
      priorityRule: 'MEDIUM khi còn lượt chờ cuối kỳ.',
    }),
    inventory: () => ({
      severity: a.lostDemandUnits ? 'HIGH' : 'INFORMATIONAL',
      problem: `Phương án gốc có ${a.lostDemandUnits} sản phẩm thiếu trong kỳ.`,
      action: 'Xem xét ETA, lượng đặt và khả năng nhận với người phụ trách kho.',
      modeledEffect: `Thiếu cả kỳ ${a.lostDemandUnits} → ${b.lostDemandUnits}, tồn cuối ${a.endingStock} → ${b.endingStock}.`,
      tradeOff: `Số lần đặt trong mô hình ${a.ordersPlaced} → ${b.ordersPlaced}. Giảm thiếu có thể tăng tồn hoặc thay lịch nhận.`,
      priorityRule: 'HIGH khi mô hình có nhu cầu không đáp ứng.',
    }),
    staffing: () => ({
      severity: 'INFORMATIONAL',
      problem: source.priority.length ? `Khung ${source.priority[0].startSeconds}–${source.priority[0].endSeconds} giây có ${source.priority[0].arrivals} lượt vào.`
        : 'Chưa có lượt vào để xếp ưu tiên.',
      action: 'Đối chiếu khung ưu tiên với hàng chờ và công việc theo vai trò.',
      modeledEffect: `Hai khung có ${a.arrivals} và ${b.arrivals} lượt vào, đỉnh hiện diện ${a.peakOccupancy} và ${b.peakOccupancy}.`,
      tradeOff: 'Lượt vào cửa hàng và lượt đến quầy có thể đạt đỉnh ở hai khung khác nhau.',
      priorityRule: 'Xếp các khung theo lượt vào, sau đó theo giây bắt đầu.',
    }),
    layout: () => ({
      severity: 'INFORMATIONAL',
      problem: 'Hai điểm quảng bá tạo thay đổi tuyến đi trong mô hình.',
      action: 'Kiểm tra điểm quảng bá và quãng đường trước khi chọn thử nghiệm.',
      modeledEffect: `Lượt tiếp xúc mô hình ${a.promotionExposures} → ${b.promotionExposures}.`,
      tradeOff: `Tổng quãng đường ${a.distanceMetres.toFixed(2)} → ${b.distanceMetres.toFixed(2)} m.`,
      priorityRule: 'INFORMATIONAL cho đối chiếu hai preset.',
    }),
  }[kind]();
  return { id: kind + '-' + objective, category: kind, availability: 'AVAILABLE',
    objectiveResult: change === 0 ? 'UNCHANGED' : favorable ? 'CANDIDATE_IMPROVES_OBJECTIVE' : 'BASELINE_BETTER_ON_OBJECTIVE',
    ...issue, evidence: { metric, baselineValue: a[metric], candidateValue: b[metric] },
    humanReview: true };
}

const response = (status, body) => ({ status, body });
const invalid = message => response(400, { schemaVersion: 1, status: 'INVALID_INPUT', message });
const incompatible = message => response(409, { schemaVersion: 1, status: 'INCOMPATIBLE', message });

export function createDecisionContextQuery(dataRoot, fixture = buildUnifiedStoreFixture()) {
  const retail = createRetailContextQuery(dataRoot, fixture);
  return raw => {
    if (raw.length > 512) return invalid('Bộ lọc vượt giới hạn.');
    const query = new URLSearchParams(raw);
    const keys = [...query.keys()];
    const { mode, kind = 'checkout', objective, unit, placementRevision, ...options } = Object.fromEntries(query);
    if (!Object.hasOwn(caseFields, kind) || new Set(keys).size !== keys.length ||
        keys.some(key => !common.includes(key) && !caseFields[kind].includes(key))) {
      return invalid('Chọn loại phương án và tham số được hỗ trợ.');
    }
    if (mode === 'RESEARCH' || mode === 'RETAIL_PILOT') return response(200, { schemaVersion: 1, mode, status: 'UNAVAILABLE',
      message: mode === 'RESEARCH' ? 'Nguồn nghiên cứu chưa đủ điều kiện cho quyết định bán lẻ.' : 'Cửa hàng pilot chưa kết nối.' });
    if (mode !== 'SIMULATION') return invalid('Chọn một chế độ hợp lệ.');
    if (unit !== undefined && unit !== units[kind]) return incompatible('Đơn vị ngoài phạm vi phương án.');
    if (options.start !== undefined && options.start !== '0' || options.end !== undefined && options.end !== '240') {
      return incompatible('Phương án dùng toàn bộ [0,240) giây nguồn. Lịch tồn kho dùng ngày riêng.');
    }
    const allowedObjectives = objectives[kind];
    const selectedObjective = objective ?? Object.keys(allowedObjectives)[0];
    if (!Object.hasOwn(allowedObjectives, selectedObjective)) return invalid('Mục tiêu chưa được hỗ trợ.');
    if (options.placement !== undefined && !['front', 'rear'].includes(options.placement)) return invalid('Chọn một điểm quảng bá đã xác nhận.');
    const params = {};
    for (const field of caseFields[kind]) {
      if (!query.has(field)) continue;
      if (!Object.hasOwn(limits, field)) {
        params[field] = options[field];
        continue;
      }
      const [min, max] = limits[field];
      const number = Number(options[field]);
      if (!/^\d{1,3}$/u.test(options[field]) || number < min || number > max || (field === 'bin' && number % 60 !== 0)) {
        return invalid(`Giá trị ${field} nằm ngoài phạm vi mô hình.`);
      }
      params[field] = number;
    }
    const inherited = new URLSearchParams({ mode });
    for (const key of ['store', 'floor', 'fixture', 'clock', 'layout', 'revision', 'zone', 'sku']) {
      if (query.has(key)) inherited.set(key, query.get(key));
    }
    const qualified = retail(inherited.toString());
    if (qualified.status !== 200) return qualified;
    const context = qualified.body;
    const { scope, behaviorScope } = context;
    if (context.compatibility.status !== 'AVAILABLE' ||
        (placementRevision !== undefined && placementRevision !== scope.placementRevision)) {
      return incompatible('Bố trí hoặc vị trí hàng đã lưu chưa có phiên bản tương thích. Dùng mặt bằng mẫu.');
    }
    try {
      const result = {
        checkout: () => compareCheckout(fixture, params),
        inventory: () => buildDecisionReplenishment(fixture, params),
        staffing: () => compareStaffing(fixture, context, params),
        layout: () => buildDecisionLayout(fixture, params),
      }[kind]();
      if (result.status === 'UNAVAILABLE') return response(200, { schemaVersion: 1, mode, kind, status: 'UNAVAILABLE',
        message: result.reason ?? 'Chưa có dữ liệu đủ điều kiện.' });
      const [metric, direction] = allowedObjectives[selectedObjective];
      const recommendation = recommend(kind, selectedObjective, result.baseline, result.candidate, result.source);
      return response(200, {
        ...result, schemaVersion: 1, metricVersion: '1.0.0', id: 'ss06-' + kind, kind, status: 'AVAILABLE', mode, provenance: 'synthetic',
        scope, behaviorScope, selected: context.selected,
        units: { primary: units[kind], horizon: kind === 'inventory' ? 'business-day' : 'elapsed-second' },
        objective: { id: selectedObjective, metric, direction, ranking: 'PRIMARY_METRIC_ONLY_WITH_TRADE_OFFS' },
        constraints: { status: 'SATISFIED', sourceRevision: scope.fixtureRevision,
          ranges: Object.fromEntries(caseFields[kind].filter(field => Object.hasOwn(limits, field)).map(field => [field, limits[field]])) },
        evaluation: 'DETERMINISTIC_SYNTHETIC', comparison: decisionDeltas(result.baseline.metrics, result.candidate.metrics),
        recommendation: { ...recommendation, assumptions: result.assumptions, limitations: result.limitations },
        unavailable: { financialOptimization: 'NOT_EVALUATED', realImpact: 'NOT_EVALUATED', capacityRoster: 'UNAVAILABLE' },
      });
    } catch {
      return response(503, { schemaVersion: 1, status: 'UNAVAILABLE', message: 'Đầu vào phương án thiếu hoặc không qua kiểm tra.' });
    }
  };
}
