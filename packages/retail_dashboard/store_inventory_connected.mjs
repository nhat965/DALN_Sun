import { summarizeCompatibleCommerce } from './store_context.mjs';
import { simulateInventory } from './whatif_operations.mjs';

const scopeFields = ['mode', 'classification', 'storeId', 'floorId', 'layoutVersion', 'clockId', 'startSeconds', 'endSeconds'];
const dayMs = 86_400_000;
const horizonDays = 7;
const lookbackDays = 3;
const maximumUnits = 1_000_000;
const policy = { reorderPoint: 5, orderQuantity: 8, leadTimeDays: 3 };
const historyBySku = new Map([
  ['VN-BANH-01', [2, 4, 3, 5, 4, 3, 5]],
  ['VN-GAO-01', [1, 2, 1, 3, 2, 1, 3]],
  ['VN-MAT-01', [1, 0, 2, 1, 1, 0, 2]],
]);
const shipments = new Map([
  ['VN-BANH-01', { units: 8, daysFromStart: 1 }],
  ['VN-GAO-01', { units: 6, daysFromStart: 2 }],
  ['VN-MAT-01', { units: 4, daysFromStart: 1 }],
]);

function getDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms / dayMs : null;
}

const dateAt = day => new Date(day * dayMs).toISOString().slice(0, 10);
const units = value => Number.isInteger(value) && value >= 0 && value <= maximumUnits;
const requireInput = (ok, reason) => { if (!ok) throw new TypeError(reason); };

export function buildInventorySource(scope) {
  const startDate = '2026-12-05';
  const startDay = getDay(startDate);
  return {
    scope: { ...scope },
    kind: 'SYNTHETIC_DAILY_POS_AND_ETA',
    anchorSeconds: scope.endSeconds,
    startDate,
    timeZone: 'Asia/Ho_Chi_Minh',
    history: Array.from(historyBySku, ([sku, daily]) => daily.map((soldUnits, index) => ({
      sku, date: dateAt(startDay + index - daily.length), soldUnits, coverage: 'COMPLETE', stockout: false,
    }))).flat(),
    pendingShipments: Array.from(shipments, ([sku, shipment]) => ({
      sku, units: shipment.units, etaDate: dateAt(startDay + shipment.daysFromStart),
    })),
  };
}

function recentMean(history) {
  const recent = history.slice(-lookbackDays);
  if (recent.length !== lookbackDays || recent.some(row => row.coverage !== 'COMPLETE' || row.stockout)) return null;
  return recent.reduce((total, row) => total + row.soldUnits, 0) / lookbackDays;
}

function evaluateHistory(history) {
  const predictions = [];
  for (const [index, row] of history.entries()) {
    const priorMean = recentMean(history.slice(Math.max(0, index - lookbackDays), index));
    if (priorMean === null || row.coverage !== 'COMPLETE' || row.stockout) continue;
    predictions.push({ date: row.date, actualUnits: row.soldUnits, predictedUnits: priorMean });
  }
  const errors = predictions.reduce((sum, row) => sum + Math.abs(row.actualUnits - row.predictedUnits), 0);
  const actual = predictions.reduce((sum, row) => sum + row.actualUnits, 0);
  return { method: 'ROLLING_ORIGIN_ONE_DAY', evaluatedDays: predictions.length,
    maeUnits: predictions.length ? errors / predictions.length : null, wape: actual ? errors / actual : null, predictions };
}

const defaultSku = 'VN-BANH-01';

export function buildConnectedInventory(fixture, {
  sku = defaultSku, interventionDelayDays = 2, source = buildInventorySource(fixture.scope),
} = {}) {
  const { scope } = fixture;
  const commerce = summarizeCompatibleCommerce(fixture);
  const stock = commerce.rows.find(row => row.sku === sku);
  requireInput(stock && units(stock.endingStock), 'Inventory requires a known SKU and reconciled opening stock');
  requireInput(scope.mode === 'SIMULATION' && source?.kind === 'SYNTHETIC_DAILY_POS_AND_ETA' &&
    scopeFields.every(key => scope[key] === source.scope?.[key]) && source.anchorSeconds === scope.endSeconds &&
    source.timeZone === 'Asia/Ho_Chi_Minh', 'Incompatible inventory context');
  requireInput(Number.isInteger(interventionDelayDays) && interventionDelayDays >= 0 && interventionDelayDays <= 30,
    'Invalid additional ETA delay');
  const startDay = getDay(source.startDate);
  requireInput(startDay !== null && Array.isArray(source.history) && source.history.length <= 366 &&
    Array.isArray(source.pendingShipments) && source.pendingShipments.length <= 100, 'Invalid inventory calendar or input size');
  const history = source.history.filter(row => row?.sku === sku);
  requireInput(history.every((row, index) => getDay(row.date) === startDay - history.length + index &&
    units(row.soldUnits) && ['COMPLETE', 'MISSING'].includes(row.coverage) &&
    typeof row.stockout === 'boolean'), 'History must be ordered, contiguous and strictly before the cutoff');
  const pending = source.pendingShipments.filter(row => row?.sku === sku);
  requireInput(pending.length === 1 && units(pending[0].units) && pending[0].units > 0, 'Expected one scoped pending shipment');
  const eta = getDay(pending[0].etaDate);
  requireInput(eta !== null && eta >= startDay && eta - startDay + interventionDelayDays <= 366, 'Invalid pending delivery date');

  const average = recentMean(history);
  const backtest = evaluateHistory(history);
  const forecast = {
    method: 'TRAILING_3_DAY_MOVING_AVERAGE',
    target: 'SYNTHETIC_POS_SALES_PROXY_FOR_ASSUMED_DEMAND',
    dailyUnits: average === null ? null : Math.round(average),
    eligibleHistoryDays: history.filter(row => row.coverage === 'COMPLETE' && !row.stockout).length,
    backtest,
  };
  const evidence = {
    snapshot: { throughSeconds: scope.endSeconds, soldUnits: stock.unitsSold, onHandUnits: stock.endingStock },
    history, shipment: { units: pending[0].units, etaDate: pending[0].etaDate }, sourceKind: source.kind,
  };
  const assumptions = {
    unit: 'items', startDate: source.startDate, timeZone: source.timeZone, horizonDays,
    demandKind: 'ASSUMED_FROM_SYNTHETIC_SALES', unmetDemand: 'LOST', ...policy,
    ordering: 'RECEIVE_THEN_DEMAND_THEN_REORDER',
  };
  const result = { schemaVersion: 1, scope: { ...scope }, sku, zoneId: stock.zoneId, forecast, evidence, assumptions };
  if (average === null) {
    return { ...result, status: 'UNAVAILABLE', reason: 'Ba ngày gần nhất cần đủ dữ liệu bán hàng và không thiếu hàng.',
      baseline: null, alternative: null, recommendation: null };
  }
  const run = delay => {
    const dueInDays = eta - startDay + delay;
    const simulation = simulateInventory({
      horizonDays, initialStock: stock.endingStock, demand: Array(horizonDays).fill(forecast.dailyUnits),
      incomingUnits: pending[0].units, shipmentDelayDays: dueInDays, ...policy,
    });
    return { etaDate: dateAt(eta + delay), delayDays: delay, metrics: simulation.metrics,
      days: simulation.events.map(day => ({ date: dateAt(startDay + day.day), ...day })),
      pendingShipments: simulation.pendingShipments.map(shipment => ({ ...shipment, dueDate: dateAt(startDay + shipment.dueDay) })),
    };
  };
  const baseline = run(0);
  const alternative = run(interventionDelayDays);
  return { ...result, status: 'AVAILABLE', baseline, alternative,
    recommendation: {
      problem: 'Chuyến hàng đến trễ có thể làm tăng lượng hàng thiếu.',
      action: 'Đối chiếu tồn thực tế và xác nhận ngày nhận hàng trước khi đổi kế hoạch.',
      alternative: 'So sánh lịch nhận đã khai báo với lịch nhận trễ hơn, giữ nguyên nhu cầu giả định và quy tắc đặt hàng.',
      tradeOff: 'Nhận sớm có thể giảm lượng thiếu trong mô phỏng, đồng thời tăng tồn tại một số thời điểm.',
      remainingRisk: { baselineShortageUnits: baseline.metrics.lostDemandUnits, alternativeShortageUnits: alternative.metrics.lostDemandUnits },
      limitations: 'Lịch sử, ETA và quy tắc đều là dữ liệu mô phỏng. Lượng bán chỉ làm căn cứ giả định nhu cầu.',
      validation: 'Kiểm số lượng nhập, tồn và đơn đang về trên cùng SKU theo từng ngày kinh doanh.',
      humanReview: true,
    },
  };
}
