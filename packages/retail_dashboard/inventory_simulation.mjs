import { assertEvidenceData, evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory, shiftDay } from '../contracts/inventory_observation.mjs';
import { verifiedInventory } from './inventory_ledger.mjs';
import { forecastAssumption } from './inventory_predictions.mjs';
import { simulateInventory } from './whatif_operations.mjs';

export const simulationVersion = 'inventory.replenishment.1.4';
export const scenarioNames = Object.freeze({
  S0: 'Phương án tham chiếu', S1: 'Nâng điểm đặt lại', S2: 'Tăng lượng đặt 50%',
  S3: 'Giao trễ 2 ngày', S4: 'Nhu cầu tăng 20%', S5: 'Khuyến mại 3 ngày',
  S6: 'Nguồn cung giảm 30%', S7: 'Tăng dự trữ an toàn', S8: 'Đặt theo dự báo',
  S9: 'Nhu cầu tăng và giao trễ',
});
const policies = ['fixed', 'reorder', 'minmax', 'periodic', 'safety', 'forecast', 'quantile', 'none'];
const bounds = {
  days: [1, 90], leadTime: [1, 30], variability: [0, 7], quantity: [1, 100000], minimum: [1, 100000],
  safety: [0, 100000], point: [0, 100000], maximum: [1, 500000], capacity: [1, 1000000], period: [1, 30],
  seed: [1, 2147483647], samples: [1, 300], dailyDemand: [0, 10000], holdingCost: [0, 1000000],
  shortageCost: [0, 1000000], orderCost: [0, 1000000],
};
const fractional = new Set(['dailyDemand', 'holdingCost', 'shortageCost', 'orderCost']);
const validate = ok => checkInventory(ok, 'INVALID_SCENARIO');
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const quantile = (a, q) => a.toSorted((x, y) => x - y)[Math.max(0, Math.ceil(q * a.length) - 1)];
// Interpret the JSON number as a decimal. Keep the original sales total and divisor
// for empirical means and seven-day forecasts so rounding a rate cannot move an order.
function decimal(value) {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return { units: BigInt(whole + fraction), scale: fraction.length - Number(exponent) };
}
function rateOf(total, days = 1) {
  const { units, scale } = decimal(total);
  return { units, divisor: BigInt(days) * 10n ** BigInt(scale) };
}
function ceilUnits({ units, divisor }, days) {
  return Number((units * BigInt(days) + divisor - 1n) / divisor);
}
function cost(rate, count) {
  if (rate === undefined) return null;
  const { units, scale } = decimal(rate);
  return Number(String(units * BigInt(count)) + 'e-' + scale);
}

function demandPath(c, draws, rates) {
  // All daily historical draws are integer sales. A single run uses the mean.
  const sampled = c.samples > 1 && rates.empirical;
  const denominator = sampled ? 100n : 100n * rates.mean.divisor;
  let cumulative = 0n, assigned = 0;
  return draws.map((units, i) => {
    const percent = i < c.promotionDays ? 150n : c.growth === 1.2 ? 120n : 100n;
    cumulative += (sampled ? BigInt(units) : rates.mean.units) * percent;
    const rounded = Number((cumulative + denominator / 2n) / denominator);
    const daily = rounded - assigned;
    assigned = rounded;
    return daily;
  });
}
const random = seed => {
  let value = seed;
  return () => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0;
    return value / 4294967296;
  };
};

function planningInputs({ state, history }) {
  const allowed = verifiedInventory(state) && state.knownAt === state.businessDate &&
    state.onHand !== null && state.onHand >= 0 && state.onHand <= 1_000_000 &&
    state.sourceQuality === 'OBSERVED' && state.timePrecision === 'DAY' && state.conflictStatus === 'NONE';
  // Never treat an absent sale, negative balance or closing zero as a full day of demand.
  const recent = history.filter(r => r.day >= state.windowStart && r.day <= state.businessDate);
  const proxy = recent.filter(r => r.stock > 0 && r.sales !== null &&
    !r.issues.includes('RETURN_NET_AMBIGUOUS')).map(r => r.sales);
  const canEstimate = allowed && proxy.length >= 14 && state.forecast.status === 'ESTIMATED';
  return { proxy, availability: { allowed, canEstimate, eligibleHistory: proxy.length, totalHistory: recent.length } };
}

// The form and simulator consult the same historical eligibility rule. A hypothetical
// demand rate remains an explicit input, even when the current balance can be verified.
export function planningAvailability(detail) {
  return detail.state.timePrecision === 'DAY' ? planningInputs(detail).availability : null;
}

function setup(detail, raw) {
  try { assertEvidenceData(raw); } catch { validate(false); }
  validate(raw && !Array.isArray(raw) && typeof raw === 'object');
  const { state } = detail;
  const { proxy: uncensoredProxy, availability } = planningInputs(detail);
  checkInventory(availability.allowed, 'BLOCKED_EVIDENCE');
  const config = { policy: 'reorder', days: 21, leadTime: 3, variability: 0, quantity: 10, minimum: 1,
    safety: 1, point: 3, maximum: 20, period: 7, seed: 2601, samples: 1, scenarios: ['S0', 'S3', 'S9'], ...raw };
  let forecast;
  if (Object.hasOwn(raw, 'forecastInput')) {
    validate(!Object.hasOwn(raw, 'dailyDemand') && config.days === 7);
    forecast = forecastAssumption(detail.predictions, state, raw.forecastInput);
    delete config.forecastInput;
    config.dailyDemand = forecast.units / forecast.horizon;
  }
  validate(policies.includes(config.policy) && Array.isArray(config.scenarios) && config.scenarios[0] === 'S0' &&
    config.scenarios.length <= 10 && new Set(config.scenarios).size === config.scenarios.length &&
    config.scenarios.every(id => typeof id === 'string' && (Object.hasOwn(scenarioNames, id) ||
      (['B', 'C'].includes(id) && config.alternatives && Object.hasOwn(config.alternatives, id)))));
  if (Object.hasOwn(config, 'alternatives')) {
    const choices = config.alternatives;
    validate(choices && typeof choices === 'object' && !Array.isArray(choices) && Object.keys(choices).length > 0);
    for (const [id, option] of Object.entries(choices)) {
      validate(['B', 'C'].includes(id) && config.scenarios.includes(id) && option && typeof option === 'object' &&
        Object.keys(option).length === 2 && policies.includes(option.policy) && Number.isInteger(option.leadTime) &&
        option.leadTime >= bounds.leadTime[0] && option.leadTime <= bounds.leadTime[1] &&
        (option.policy !== 'minmax' || config.maximum >= config.point));
    }
    config.alternatives = structuredClone(choices);
  }
  config.scenarios = [...config.scenarios];
  for (const [name, value] of Object.entries(config)) {
    if (name === 'policy' || name === 'scenarios' || name === 'alternatives') continue;
    validate(Object.hasOwn(bounds, name));
    const [lo, hi] = bounds[name];
    validate(Number.isFinite(value) && (fractional.has(name) || Number.isInteger(value)) && value >= lo && value <= hi);
  }
  validate((config.capacity ?? Infinity) >= state.onHand && config.minimum <= config.quantity &&
    (config.policy !== 'minmax' || config.maximum >= config.point));
  checkInventory(config.dailyDemand !== undefined || availability.canEstimate, 'NO_SALES_HISTORY');
  const estimated = config.dailyDemand === undefined;
  const rate = estimated ? mean(uncensoredProxy) : config.dailyDemand;
  const values = estimated ? uncensoredProxy : [rate];
  const quantileDaily = quantile(values, state.forecast.policy.serviceLevel);
  const exactRate = estimated ? rateOf(values.reduce((sum, units) => sum + units, 0), values.length) :
    forecast ? rateOf(forecast.units, forecast.horizon) : rateOf(rate);
  const rates = { empirical: estimated, mean: exactRate, high: estimated ? rateOf(quantileDaily) : exactRate };
  config.dailyDemand = rate;
  const origins = Object.fromEntries(Object.keys(config).map(k =>
    [k, Object.hasOwn(raw, k) ? 'USER_ASSUMPTION' : 'SCENARIO_ASSUMPTION']));
  if (estimated) origins.dailyDemand = 'ESTIMATED';
  if (forecast) origins.dailyDemand = 'INDEXED_FORECAST';
  for (const key of ['capacity', 'holdingCost', 'shortageCost', 'orderCost', 'expiration', 'shelfCapacity']) {
    if (!Object.hasOwn(origins, key)) origins[key] = 'UNAVAILABLE';
  }
  return { config, origins: { ...origins, initial: state.evidenceClass === 'SYNTHETIC' ? 'SYNTHETIC' : 'OBSERVED' }, forecast, values, eligibleHistory: uncensoredProxy.length,
    totalHistory: availability.totalHistory, quantileDaily, rates };
}

function scenario(id, setup) {
  const { config: c, quantileDaily } = setup;
  const params = {
    ...c, scenarios: undefined, quantileDaily, growth: 1, promotionDays: 0, supply: 1, delay: 0,
  };
  delete params.scenarios;
  delete params.alternatives;
  if (id === 'B' || id === 'C') Object.assign(params, c.alternatives[id]);
  if (id === 'S1') { params.policy = 'reorder'; params.point += Math.max(1, ceilUnits(setup.rates.mean, 2)); }
  if (id === 'S2') params.quantity = Math.ceil(c.quantity * 1.5);
  if (id === 'S3' || id === 'S9') params.delay = 2;
  if (id === 'S4' || id === 'S9') params.growth = 1.2;
  if (id === 'S5') params.promotionDays = 3;
  if (id === 'S6') params.supply = 0.7;
  if (id === 'S7') { params.policy = 'safety'; params.safety += Math.max(c.safety, 2); }
  if (id === 'S8') params.policy = 'forecast';
  return params;
}

function trajectory(initial, c, demandSample, delays, rates) {
  const demand = demandPath(c, demandSample, rates);
  const level = ceilUnits(rates.mean, c.leadTime) + c.safety;
  const target = ceilUnits(rates.mean, c.period + c.leadTime) + c.safety;
  const high = ceilUnits(rates.high, c.period + c.leadTime) + c.safety;
  const requests = [];
  const review = (day, position) => {
    const lead = c.leadTime + c.delay + Math.floor(delays[day + 1] * (c.variability + 1));
    let request = 0;
    switch (c.policy) {
      case 'fixed': request = day === -1 ? c.quantity : 0; break;
      case 'reorder': request = position <= c.point + c.safety ? c.quantity : 0; break;
      case 'minmax': request = position <= c.point ? c.maximum - position : 0; break;
      case 'periodic': request = (day + 1) % c.period === 0 ? c.maximum - position : 0; break;
      case 'safety': request = position <= level ? c.quantity : 0; break;
      case 'forecast': request = position <= level ? target - position : 0; break;
      case 'quantile': request = (day + 1) % c.period === 0 ? high - position : 0; break;
      case 'none': break;
      default: validate(false);
    }
    // Reserve capacity against all committed shipments. The supplier cap limits dispatch, not demand.
    const room = Math.max(0, (c.capacity ?? 1000000) - position);
    const units = request <= 0 || room < c.minimum ? 0 : Math.min(room, Math.max(c.minimum, request));
    if (day >= 0) requests.push(units);
    // Minimum quantity applies to the request. Only confirmed supply enters the shipment queue.
    const confirmed = Math.floor(units * Math.round(100 * c.supply) / 100);
    return { units: confirmed, orderedUnits: units, confirmedUnits: confirmed, lead };
  };
  // Review at the selected close. A one-day lead arrives before tomorrow's demand.
  const openingOrder = review(-1, initial);
  const { metrics: m, events } = simulateInventory({
    horizonDays: c.days, initialStock: initial, demand, incomingUnits: openingOrder.units,
    shipmentDelayDays: openingOrder.lead - 1, reorderPoint: c.point, orderQuantity: c.quantity, leadTimeDays: c.leadTime,
  }, review);
  const orders = requests.filter(n => n > 0).length + Number(openingOrder.orderedUnits > 0);
  const requested = requests.reduce((s, n) => s + n, openingOrder.orderedUnits);
  const dispatched = m.orderedUnits + openingOrder.units;
  for (const [i, event] of events.entries()) {
    event.confirmedUnits = event.orderedUnits;
    event.orderedUnits = requests[i];
  }
  const unitDays = events.reduce((sum, event) => sum + event.closingStock, 0);
  const metrics = {
    ...m, ordersPlaced: orders, orderedUnits: requested,
    confirmedUnits: dispatched, unconfirmedUnits: requested - dispatched,
    stockoutEpisodes: events.filter((r, i) => r.lostDemandUnits > 0 && !events[i - 1]?.lostDemandUnits).length,
    zeroClosingDays: events.filter(r => r.closingStock === 0).length, serviceLevel: 1 - m.stockoutDays / c.days,
    maximumInventory: Math.max(initial, ...events.map(r => r.openingStock + r.receivedUnits)),
    coverageDays: m.demandUnits > 0 ? m.endingStock * c.days / m.demandUnits : null,
    turnover: m.averageInventory > 0 ? m.fulfilledUnits / m.averageInventory : null,
    holdingCost: cost(c.holdingCost, unitDays), orderingCost: cost(c.orderCost, orders),
    shortageCost: cost(c.shortageCost, m.lostDemandUnits), waste: null,
  };
  checkInventory(initial + m.receivedUnits - m.fulfilledUnits === m.endingStock &&
    requested >= dispatched && dispatched === m.receivedUnits + m.endingPendingUnits && metrics.maximumInventory <= (c.capacity ?? 1000000),
  'SIMULATION_BALANCE');
  return { openingOrder, metrics, events };
}

// A Monte Carlo interval describes simulation noise conditional on the inputs.
// Use matched draws for contrasts. No inference about the population of stores.
function simulationMean(values) {
  const n = values.length, estimate = mean(values);
  if (n < 30) return { estimate, mc95: null };
  const error = Math.sqrt(values.reduce((s, x) => s + (x - estimate) ** 2, 0) / (n * (n - 1)));
  return { estimate, mc95: [estimate - 1.96 * error, estimate + 1.96 * error] };
}

function distribution(runs, reference) {
  const lost = runs.map(r => r.lostDemandUnits);
  const fields = ['lostDemandUnits', 'serviceLevel', 'endingStock', 'averageInventory', 'orderedUnits', 'confirmedUnits'];
  const avg = Object.fromEntries(fields.map(k => [k, mean(runs.map(r => r[k]))]));
  for (const key of ['holdingCost', 'orderingCost', 'shortageCost']) {
    avg[key] = runs[0][key] === null ? null : mean(runs.map(r => r[key]));
  }
  const pairedLoss = simulationMean(lost.map((x, i) => x - reference[i]));
  if (lost.length === 1) return { mean: avg, pairedLoss, range95: null, halfRunMeanDifference: null };
  const half = mean(lost.slice(0, Math.floor(lost.length / 2)));
  return { mean: avg, pairedLoss, range95: [quantile(lost, 0.025), quantile(lost, 0.975)],
    halfRunMeanDifference: Math.abs(half - avg.lostDemandUnits) };
}

export function simulateReplenishment(detail, raw) {
  const { state } = detail;
  const setupResult = setup(detail, raw);
  const { config, origins, forecast, eligibleHistory, totalHistory, values } = setupResult;
  const observedSnapshotChecksum = state.checksum;
  const demandRandom = random(config.seed), delayRandom = random(config.seed ^ 0x68bc21eb);
  const samples = Array.from({ length: config.samples }, () => ({
    demand: Array.from({ length: config.days }, () => config.samples === 1 ? config.dailyDemand :
      values[Math.floor(demandRandom() * values.length)]),
    delays: Array.from({ length: config.days + 1 }, () => delayRandom()),
  }));
  const signature = {
    observedSnapshotChecksum, scenarioVersion: simulationVersion,
    unitAssumption: 'ONE_FOR_ONE_UNVERIFIED',
    modelVersion: forecast?.version ?? (origins.dailyDemand === 'ESTIMATED' ? 'positive-balance-sales.1' : 'assumed-rate.1'),
    ...(forecast ? { forecastReference: forecast } : {}),
    seed: config.seed, configuration: config, origins, eligibleHistory, totalHistory,
    sampleChecksum: evidenceChecksum(samples), comparisonReference: 'S0', replayReference: state.replayReference,
  };
  const inputChecksum = evidenceChecksum(signature);
  let reference;
  const scenarios = config.scenarios.map(id => {
    const policy = scenario(id, setupResult);
    const outcomes = [], daily = [];
    let opening;
    for (const [i, sample] of samples.entries()) {
      const run = trajectory(state.onHand, policy, sample.demand, sample.delays, setupResult.rates);
      outcomes.push(run.metrics);
      if (!i) {
        opening = run.openingOrder;
        for (const e of run.events) daily.push({ ...e, date: shiftDay(state.businessDate, e.day + 1) });
      }
    }
    if (id === 'S0') reference = outcomes.map(r => r.lostDemandUnits);
    const title = id === 'S1' && config.policy !== 'reorder' ? 'Chuyển sang đặt theo ngưỡng cao hơn' :
      id === 'S7' && config.policy !== 'safety' ? 'Chuyển sang chính sách dự trữ an toàn cao hơn' :
        scenarioNames[id] ?? 'Chính sách tùy chọn';
    const output = { id, title, policy, openingOrder: opening, firstSample: outcomes[0],
      daily, distribution: distribution(outcomes, reference) };
    return { ...output, outputChecksum: evidenceChecksum([inputChecksum, output]) };
  });
  checkInventory(state.checksum === observedSnapshotChecksum && verifiedInventory(state), 'SIMULATION_BALANCE');
  const result = { ...signature, inputChecksum, scenarios, initial: state.onHand, start: state.businessDate,
    status: 'SIMULATION_ONLY', demandTreatment: 'LOST_SALES', realOrders: false,
    assumptions: [
      ...(forecast ? ['Tổng bán dự báo cho 7 ngày được dàn đều và làm tròn lũy kế. Đây là giả định về nhu cầu. Biến thiên giữa các lần lấy mẫu chỉ đến từ trễ giao nếu có.'] : []),
      'Quy ước một đơn vị bán làm giảm một đơn vị tồn. Cần đối chiếu quy cách đóng gói, quy đổi đơn vị và thời điểm chốt trước khi áp dụng.',
      'Nhận hàng trước khi bán, kiểm tra sau khi chốt. Phần thiếu tính là nhu cầu chưa đáp ứng.',
      'Làm tròn nhu cầu lũy kế tới đơn vị gần nhất, từ nửa đơn vị làm tròn lên. Ngưỡng theo tốc độ bán làm tròn lên sau khi nhân đủ số ngày.',
      'Lượng tối thiểu và phí đặt tính theo yêu cầu. Chỉ phần nhà cung cấp xác nhận mới được tính vào hàng đang chuyển. Phần còn lại không tự đặt bù.',
      'Không giả định có lô hàng thực đang chuyển. Không dùng phiếu nhập tương lai hoặc tồn trên kệ.',
      'Số bán lúc tồn dương là tín hiệu tham khảo. Chưa đo được nhu cầu bị che khuất.',
      'Phân vị sử dụng phân vị ngày nhân số ngày cần dự trữ. Khi dùng mức cầu cố định, phân vị cũng bằng mức này. Phương án theo dự báo dùng mức bán trung bình hoặc nhu cầu giả định.',
      'Chênh lệch dùng từng cặp mẫu chung với A. Khoảng cho trung bình từ 30 lần chạy chỉ đo sai số lấy mẫu mô phỏng.',
      'Khi lấy mẫu, dùng lại cùng dãy nhu cầu và độ trễ giữa các phương án. Độ trễ phụ thêm phân bố đều theo giả định.',
      'Ngày thiếu có nhu cầu chưa đáp ứng. Mức phục vụ là tỷ lệ ngày đáp ứng đủ. Khoảng mô phỏng không đo hiệu quả kinh doanh.',
    ] };
  return freezeEvidence({ ...result, outputChecksum: evidenceChecksum(result) });
}
