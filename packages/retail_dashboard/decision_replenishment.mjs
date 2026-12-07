import { retailForecast } from './retail_forecast.mjs';
import { simulateInventory } from './whatif_operations.mjs';

const dayMs = 86_400_000;
const epochDay = date => Date.parse(`${date}T00:00:00.000Z`) / dayMs;
const dateAt = day => new Date(day * dayMs).toISOString().slice(0, 10);
const inRange = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
const controls = { etaDays: [0, 30], dailyDemand: [0, 100], orderQuantity: [1, 100] };

export function buildDecisionReplenishment(fixture, { sku = 'VN-BANH-01', etaDays, dailyDemand, orderQuantity } = {}, source) {
  const requested = { etaDays, dailyDemand, orderQuantity };
  for (const [key, [min, max]] of Object.entries(controls)) {
    if (requested[key] !== undefined && !inRange(requested[key], min, max)) {
      throw new RangeError(`Invalid replenishment control: ${key} must be an integer from ${min} to ${max}`);
    }
  }
  if (typeof sku !== 'string' || (Array.isArray(fixture?.commerce?.products) &&
      !fixture.commerce.products.some(product => product.sku === sku))) {
    throw new RangeError('Unknown replenishment SKU');
  }

  const unavailable = reason => ({ status: 'UNAVAILABLE', reason, baseline: null, candidate: null });
  if (fixture?.scope?.mode !== 'SIMULATION') return unavailable('Cần nguồn tồn kho mô phỏng cùng phạm vi.');
  let forecast;
  try {
    forecast = retailForecast(fixture, sku, source);
  } catch (error) {
    if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
    return unavailable('Tồn kho, lịch dự báo hoặc lịch nhận hàng không cùng phạm vi hợp lệ.');
  }
  if (forecast.status !== 'AVAILABLE') return unavailable(forecast.reason);

  const { cutoff, horizonDays, replenishment } = forecast;
  const { onHandUnits, scheduledInbound, assumptions: policy } = replenishment;
  const { leadTimeDays, reorderPoint } = policy;
  const firstDay = epochDay(cutoff.date);
  const baselineEtaDays = epochDay(scheduledInbound.etaDate) - firstDay;
  if (forecast.unit !== 'items/day' || policy.unit !== 'items' || policy.unmetDemand !== 'LOST' ||
      policy.ordering !== 'RECEIVE_THEN_DEMAND_THEN_REORDER' || cutoff.timeZone !== 'Asia/Ho_Chi_Minh' ||
      cutoff.clockId !== fixture.scope.clockId || cutoff.anchorSeconds !== fixture.scope.endSeconds ||
      !inRange(forecast.predictedDailyUnits, ...controls.dailyDemand) || !inRange(baselineEtaDays, ...controls.etaDays) ||
      !inRange(policy.orderQuantity, ...controls.orderQuantity) || !inRange(horizonDays, 1, 30) ||
      !inRange(leadTimeDays, 1, horizonDays)) {
    return unavailable('Đơn vị, đồng hồ, lịch dự báo hoặc chính sách bổ sung ngoài phạm vi mô phỏng.');
  }

  const baselineParameters = { etaDays: baselineEtaDays, dailyDemand: forecast.predictedDailyUnits, orderQuantity: policy.orderQuantity };
  const candidateParameters = {
    etaDays: etaDays ?? baselineParameters.etaDays,
    dailyDemand: dailyDemand ?? baselineParameters.dailyDemand,
    orderQuantity: orderQuantity ?? baselineParameters.orderQuantity,
  };

  function run(parameters) {
    const result = simulateInventory({
      horizonDays,
      initialStock: onHandUnits,
      demand: Array(horizonDays).fill(parameters.dailyDemand),
      incomingUnits: scheduledInbound.units,
      shipmentDelayDays: parameters.etaDays,
      reorderPoint,
      orderQuantity: parameters.orderQuantity,
      leadTimeDays,
    });
    const leadTimeDemandUnits = parameters.dailyDemand * leadTimeDays;
    const eligibleInboundUnits = parameters.etaDays < leadTimeDays ? scheduledInbound.units : 0;
    const beforeEtaLeadDays = Math.min(parameters.etaDays, leadTimeDays);
    const netShortfallUnits = Math.max(0, leadTimeDemandUnits - onHandUnits - eligibleInboundUnits);
    const beforeEtaShortfallUnits = Math.max(0, parameters.dailyDemand * beforeEtaLeadDays - onHandUnits);
    const simulatedLostBeforeEtaUnits = result.events
      .filter(event => event.day < parameters.etaDays)
      .reduce((total, event) => total + event.lostDemandUnits, 0);
    return {
      parameters: { ...parameters, etaDate: dateAt(firstDay + parameters.etaDays) },
      metrics: {
        ...result.metrics,
        leadTimeDemandUnits,
        eligibleInboundUnits,
        netShortfallUnits,
        beforeEtaShortfallUnits,
        simulatedLostBeforeEtaUnits,
      },
      days: result.events.map(event => ({ ...event, date: dateAt(firstDay + event.day) })),
      pendingShipments: result.pendingShipments.map(shipment => ({
        ...shipment,
        dueDate: dateAt(firstDay + shipment.dueDay),
      })),
    };
  }

  return {
    status: 'AVAILABLE',
    sku,
    initialOnHandUnits: onHandUnits,
    scheduledInbound,
    cutoff,
    expiryDateExclusive: dateAt(firstDay + horizonDays),
    horizonDays,
    leadTimeDays,
    reorderPoint,
    unit: policy.unit,
    demandUnit: forecast.unit,
    forecastProxy: { target: forecast.target, method: forecast.method, dailyUnits: forecast.predictedDailyUnits },
    baseline: run(baselineParameters),
    candidate: run(candidateParameters),
    assumptions: [
      'Nhận hàng vào đầu ngày, đáp ứng nhu cầu, rồi kiểm tra vị thế tồn kho để đặt hàng.',
      'Nhu cầu không được đáp ứng được tính là mất bán trong mô phỏng.',
      'Thiếu ròng tính trong các ngày trước biên lead time. Thiếu trước ETA giới hạn trong cùng các ngày đó.',
    ],
    limitations: [
      'Dự báo, tồn kho và lịch nhập thuộc dữ liệu mô phỏng. Số lượng bán là đầu vào giả định nhu cầu.',
      'Chưa có chi phí, giới hạn kho, số lượng đặt tối thiểu hoặc mức tồn an toàn đã xác minh.',
    ],
    source: { kind: forecast.source, provenance: 'synthetic', scope: { ...fixture.scope }, cutoff },
  };
}
