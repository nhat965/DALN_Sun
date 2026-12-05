import { buildConnectedLayout } from './store_layout_connected.mjs';
import { buildConnectedInventory } from './store_inventory_connected.mjs';
import { checkoutHandoffSource } from './store_fixture.mjs';
import { compareStoreCheckout, readCheckoutOptions, StoreCheckoutInputError } from './store_checkout.mjs';

export class ConnectedScenarioInputError extends Error {}

export function buildConnectedScenario(fixture, params) {
  const kind = params.get('kind');
  const allowed = { checkout: ['counters', 'serviceSeconds'], layout: ['placement'], inventory: ['sku', 'delayDays'] };
  const keys = [...params.keys()];
  if (!Object.hasOwn(allowed, kind) || new Set(keys).size !== keys.length ||
    keys.some(key => key !== 'kind' && !allowed[kind].includes(key))) {
    throw new ConnectedScenarioInputError('Kịch bản hoặc tham số không hợp lệ.');
  }
  if (kind === 'layout') {
    const placement = params.get('placement') ?? 'rear';
    if (!['front', 'rear'].includes(placement)) throw new ConnectedScenarioInputError('Chọn vị trí trưng bày hợp lệ.');
    const result = buildConnectedLayout(fixture, { placement });
    const r = result.recommendation;
    return { ...result, decision: {
      problem: r.problem, action: r.proposedAction, alternatives: r.alternativeOptions,
      tradeOff: r.expectedTradeOffs, risk: r.remainingRisk, validation: r.validationMethod,
      evidence: r.evidenceReferences, assumptions: r.assumptions, limitations: r.limitations, humanReview: true,
    } };
  }
  if (kind === 'inventory') {
    const sku = params.get('sku') ?? 'VN-BANH-01';
    const delay = params.get('delayDays') ?? '2';
    if (!fixture.commerce.products.some(product => product.sku === sku) ||
      !/^(?:[0-9]|[12][0-9]|30)$/u.test(delay)) {
      throw new ConnectedScenarioInputError('Chọn mã hàng hợp lệ và số ngày trễ từ 0 đến 30.');
    }
    const result = buildConnectedInventory(fixture, { sku, interventionDelayDays: Number(delay) });
    const r = result.recommendation;
    return { ...result, kind, decision: r && {
      problem: r.problem, action: r.action, alternatives: [r.alternative], tradeOff: r.tradeOff,
      risk: r.remainingRisk, validation: r.validation, evidence: ['evidence.snapshot', 'evidence.history', 'evidence.shipment'],
      assumptions: result.assumptions, limitations: [r.limitations], humanReview: true,
    } };
  }
  const checkout = new URLSearchParams(params);
  checkout.delete('kind');
  let settings;
  try {
    settings = readCheckoutOptions(checkout);
  } catch (error) {
    if (error instanceof StoreCheckoutInputError) throw new ConnectedScenarioInputError(error.message);
    throw error;
  }
  const result = compareStoreCheckout(fixture.scope, checkoutHandoffSource(fixture), settings);
  return { ...result, kind, decision: {
    problem: 'Đo lượng khách còn chờ khi kết thúc cửa sổ.',
    action: 'So sánh số quầy trên cùng lượt đến trước khi đổi bố trí.',
    alternatives: ['Giữ một quầy', 'Thử số quầy khác trên cùng luồng khách'],
    tradeOff: 'Thêm quầy tăng số quầy-giây bố trí và có thể giảm lượng chờ.',
    risk: { baselineWaiting: result.baseline.metrics.waitingAtHorizon, alternativeWaiting: result.alternative.metrics.waitingAtHorizon },
    validation: 'Gán nhãn độc lập lượt đến, thời điểm bắt đầu và kết thúc theo từng quầy.',
    evidence: ['arrivals', 'baseline.metrics', 'alternative.metrics'],
    assumptions: result.assumptions, limitations: ['Lượt đến và phục vụ đều được mô phỏng.'],
    humanReview: true,
  } };
}
