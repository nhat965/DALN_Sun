// The undated lot sheet has no transaction clock. It is applied only in a separate planning scenario.
import { assertEvidenceData, evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { groceryInventory as source, checkInventory as check, shiftDay } from '../contracts/inventory_source.mjs';
import { verifiedInventory } from './inventory_ledger.mjs';
import { replayProduct } from './inventory_store.mjs';
import { simulateInventory } from './whatif_operations.mjs';

const { horizon, historyDays } = source.study;
const version = source.schema;
const quantity = x => Number.isInteger(x) && x >= 0 && x <= 10000;

export function cycleQuantity(sales, period) {
  check(Array.isArray(sales) && sales.length === historyDays && sales.every(quantity) &&
    Number.isInteger(period) && period >= 1 && period <= historyDays, 'NO_SALES_HISTORY');
  const sums = [];
  let total = 0;
  for (let i = 0; i < sales.length; i++) {
    total += sales[i];
    if (i >= period) total -= sales[i-period];
    if (i+1 >= period) sums.push(total);
  }
  return sums.sort((a, b) => a-b)[Math.ceil(sums.length * 0.9) - 1];
}

function authorized(reader, state) {
  check(verifiedInventory(state) && reader.dataset === source.id && state.datasetId === source.id &&
    state.storeId === source.configuration.store && state.channelId === '-' && state.sourceRevision === source.revision &&
    state.knownAt === state.businessDate && state.onHand === null && state.sourceQuality === 'SALES_ONLY' &&
    state.knownReceipts === null && state.conflictStatus === 'NONE' && reader.unchanged(), 'BLOCKED_EVIDENCE');
}

export function deliveryProfile(reader, state) {
  authorized(reader, state);
  const { line, period, batch } = reader.scenarioTerms(state.productId);
  check(Number.isSafeInteger(line) && line >= 2 && line <= 1 + source.coverage.profileRows &&
    quantity(batch) && batch > 0 && Number.isInteger(period) && period >= 1 && period <= historyDays);
  return freezeEvidence({ status: 'SIMULATION_ONLY', version, snapshot: state.checksum, observedInitial: null,
    origin: state.businessDate, sku: state.productId, reportedBatch: batch, reportedIntervalDays: period,
    reportedAt: null, supplierLeadTime: null, firstReceipt: null, sourceRevision: source.revision,
    reference: source.file.name + '/Opening Stock#' + line, fileSha256: source.file.sha256,
    historyDays, horizon, historyReady: state.forecast.observations === historyDays,
    reviewWindowAvailable: shiftDay(state.businessDate, horizon) <= reader.summary.last });
}

// Commit the assumed receipt schedule at the origin. An offset of 1 is tomorrow before sales.
// Delayed lots originally due in the window remain visible as pending at its end.
export function cycleRun({ start, initial, firstDelivery, period, batch, delay, sales }) {
  check(Array.isArray(sales) && sales.length === horizon && sales.every(quantity) &&
    quantity(initial) && Number.isInteger(period) && period >= 1 && period <= historyDays &&
    Number.isInteger(firstDelivery) && 1 <= firstDelivery && firstDelivery <= period &&
    Number.isSafeInteger(batch) && batch >= 0 && batch <= 10000*period && [0, 2].includes(delay), 'INVALID_SCENARIO');
  const deliveries = [];
  for (let d = firstDelivery-1; d < horizon && batch; d += period) {
    deliveries.push({ dueDay: d+delay, units: batch });
  }
  const result = simulateInventory({ horizonDays: horizon, initialStock: initial, demand: sales,
    incomingUnits: 0, shipmentDelayDays: 0, reorderEnabled: false, reorderPoint: 0, orderQuantity: 1, leadTimeDays: 1 },
  null, deliveries);
  const { metrics: m, events } = result;
  check(initial + m.receivedUnits - m.fulfilledUnits === m.endingStock &&
    m.demandUnits === m.fulfilledUnits + m.lostDemandUnits && m.ordersPlaced === 0 &&
    m.receivedUnits + m.endingPendingUnits === batch * deliveries.length &&
    m.endingPendingUnits === result.pendingShipments.reduce((n, p) => n+p.units, 0), 'SIMULATION_BALANCE');
  return { batch, delay, scheduledLots: deliveries.length, firstOffset: batch ? firstDelivery+delay : null,
    ...m, dayService: 1 - m.stockoutDays/horizon,
    events: events.map(e => ({ date: shiftDay(start, e.day+1), received: e.receivedUnits,
      demand: e.demandUnits, lost: e.lostDemandUnits, closing: e.closingStock })) };
}

export function simulateDeliveryCycle(reader, state, input) {
  try { assertEvidenceData(input); } catch { check(false, 'INVALID_SCENARIO'); }
  check(input?.mode === 'CYCLE' && !Array.isArray(input) && Object.keys(input).length === 5 &&
    typeof input.review === 'boolean' && quantity(input.initial) && Number.isInteger(input.firstDelivery) &&
    typeof input.snapshot === 'string', 'INVALID_SCENARIO');
  const profile = deliveryProfile(reader, state);
  check(input.snapshot === profile.snapshot, 'STALE_SELECTION');
  const { initial, firstDelivery, review } = input;
  const { reportedIntervalDays: period, reportedBatch: batch, origin: start } = profile;
  check(firstDelivery >= 1 && firstDelivery <= period, 'INVALID_SCENARIO');
  check(profile.historyReady, 'NO_SALES_HISTORY');
  const record = reader.product(state.storeId, state.productId, state.channelId, start);
  const history = [...replayProduct(reader, record, shiftDay(start, 1-historyDays), start)].map(r => r.state);
  check(history.at(-1).checksum === profile.snapshot, 'STALE_SELECTION');
  const prefix = history.map(s => s.knownSales);
  const adjusted = cycleQuantity(prefix, period);
  // Freeze each decision before querying any future sales, even when the user explicitly requests review.
  const configuration = freezeEvidence({ initial, firstDelivery, period, horizon,
    schedules: [{ id: 'A', batch, delay: 0 }, { id: 'B', batch, delay: 2 }, { id: 'C', batch: adjusted, delay: 0 }] });
  const planChecksum = evidenceChecksum([version, profile, configuration, prefix]);
  let sales = prefix;
  if (review) {
    check(profile.reviewWindowAvailable, 'BLOCKED_EVIDENCE');
    sales = [...replayProduct(reader, record, shiftDay(start, 1), shiftDay(start, horizon))].map(r => r.state.knownSales);
    check(sales.length === horizon && sales.every(quantity), 'BLOCKED_EVIDENCE');
  }
  const mode = review ? 'POST_REVIEW' : 'AS_OF';
  const basis = { mode, start, planChecksum, scenarioVersion: version, modelVersion: 'rolling-cycle-p90.1',
    observedSnapshotChecksum: state.checksum, sampleChecksum: evidenceChecksum(sales),
    replayReference: state.replayReference, seed: null, deterministic: true, comparisonReference: 'A', configuration,
    profile, sourceIndex: reader.sha256, initialBasis: 'USER_ASSUMPTION',
    demandBasis: review ? 'SUBSEQUENT_OBSERVED_SALES' : 'REPEATED_SALES_HISTORY' };
  const comparisons = configuration.schedules.map(({ id, batch, delay }) => ({
    id, ...cycleRun({ start, initial, firstDelivery, period, batch, delay, sales }),
  }));
  check(reader.unchanged() && verifiedInventory(state) && state.checksum === profile.snapshot, 'STALE_SELECTION');
  const result = { ...basis, inputChecksum: evidenceChecksum(basis), comparisons,
    status: 'SIMULATION_ONLY', realOrders: false,
    assumptions: [
      'Tồn đầu và ngày nhận lô đầu là giả định. Bảng nguồn không có biên nhận hay ngày hiệu lực.',
      'Mỗi đợt giao đủ một lô trước khi bán. Không có lô ngoài lịch hoặc điều chỉnh khác trong kịch bản.',
      'Dùng số bán làm giả định về nhu cầu. Nhu cầu thật có thể cao hơn khi thiếu hàng.',
      'Tính thiếu theo từng ngày, không chuyển phần thiếu sang hôm sau. Không suy ra số hết hàng hoặc tổn thất thực.',
    ] };
  return freezeEvidence({ ...result, outputChecksum: evidenceChecksum(result) });
}
