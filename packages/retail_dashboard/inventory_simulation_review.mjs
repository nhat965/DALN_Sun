// This is a read-only assessment of one previously displayed simulation.
// A later sale cannot trigger a new request, alter the delivery dates, or
// become evidence of demand, supplier performance or stock actually held.
import { assertEvidenceData, evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check, shiftDay } from '../contracts/inventory_source.mjs';
import { simulateInventory } from './whatif_operations.mjs';
import { simulateReplenishment } from './inventory_simulation.mjs';
import { replayProduct } from './inventory_store.mjs';

export const simulationReviewVersion = 'inventory.simulation-review.1';
const digest = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const sum = a => a.reduce((v,n) => v+n,0);
const wholeUnits = n => Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000;

// A retrospective timing control, not an input to the planning path.
// Round cumulative shares to ensure that the two paths have the same total.
export function levelSales(demand) {
  check(demand.length >= 1 && demand.length <= 90 && demand.every(wholeUnits), 'INVALID_SCENARIO');
  const total = sum(demand);
  let assigned = 0;
  return demand.map((_,i) => {
    const next = Math.floor(((i+1) * total + Math.floor(demand.length/2)) / demand.length);
    const value = next-assigned;
    assigned = next;
    return value;
  });
}

// Preserve every in-window arrival. Outstanding orders after the horizon are
// excluded. A capacity violation is not a sale or an implicit disposal.
export function frozenReceipts(initialStock, demand, arrivals, capacity) {
  check(demand.length === arrivals.length && demand.length >= 1 && demand.length <= 90 &&
    wholeUnits(initialStock) && arrivals.every(wholeUnits) && demand.every(wholeUnits) &&
    wholeUnits(capacity) && capacity >= initialStock, 'INVALID_SCENARIO');
  const shipments = arrivals.flatMap((units,dueDay) => units ? [{ units,dueDay }] : []);
  const { events, metrics:m } = simulateInventory({
    horizonDays:demand.length, initialStock, demand, incomingUnits:0, shipmentDelayDays:0,
    reorderPoint:0, orderQuantity:1, leadTimeDays:1, reorderEnabled:false,
  }, null, shipments);
  const overflow = events.find(e => e.openingStock + e.receivedUnits > capacity);
  if (overflow) return { status:'CAPACITY_CONFLICT', firstExcessDay:overflow.day+1, metrics:null, path:null };
  check(m.ordersPlaced === 0 && m.receivedUnits === sum(arrivals) && !m.endingPendingUnits &&
    m.fulfilledUnits+m.lostDemandUnits === sum(demand) && initialStock+m.receivedUnits-m.fulfilledUnits === m.endingStock &&
    events.every((e,i) => e.receivedUnits === arrivals[i] && e.demandUnits === demand[i] &&
      e.openingStock + e.receivedUnits - e.fulfilledUnits === e.closingStock), 'SIMULATION_BALANCE');
  const metrics = { lost:m.lostDemandUnits, filled:m.fulfilledUnits, stockoutDays:m.stockoutDays,
    firstShortDay:(events.findIndex(e => e.lostDemandUnits > 0)+1) || null,
    unitDays:sum(events.map(e=>e.closingStock)), ending:m.endingStock };
  const path = events.map(e=>({ stock:e.closingStock, lost:e.lostDemandUnits }));
  return { status:'SIMULATION_ONLY', firstExcessDay:null, metrics, path };
}

function evidenceDay({ state, rows }) {
  const transactions = rows.filter(r => ['Sales','Return','NetUnits'].includes(r.kind));
  const { onHand:stock, knownSales:sales, businessDate:day, knownReturns } = state;
  check(day === state.knownAt && rows.every(r=>r.businessDate === day && r.availableAt <= day), 'STALE_SELECTION');
  const reason = state.conflictStatus !== 'NONE' ? 'CONFLICT' :
    state.issues.includes('RETURN_NET_AMBIGUOUS') || transactions.some(r=>r.kind === 'NetUnits') ? 'MIXED' :
    knownReturns !== null || transactions.some(r=>r.kind === 'Return') ? 'RETURN' :
    sales === null ? 'MISSING' : !wholeUnits(sales) || !transactions.length ||
    transactions.some(r=>r.valueStatus !== 'OBSERVED' || !wholeUnits(r.quantity)) ||
    sum(transactions.map(r=>r.quantity)) !== sales ? 'UNVERIFIED' : 'OBSERVED';
  return { day, stock, sales, reason, snapshot:state.checksum, records:transactions.length,
    references:transactions.slice(0,4).map(r=>r.sourceRecordReference) };
}

function later(reader, state, days) {
  const first = shiftDay(state.businessDate,1);
  const end = shiftDay(state.businessDate,days);
  const last = end < reader.summary.last ? end : reader.summary.last;
  const row = reader.product(state.storeId,state.productId,state.channelId,state.businessDate);
  const observed = first > last ? [] : [...replayProduct(reader,row,first,last)].map(evidenceDay);
  check(observed.length <= days && (observed.at(-1)?.day ?? state.businessDate) === last &&
    observed.every((r,i)=>r.day===shiftDay(first,i)), 'STALE_SELECTION');
  const usable = observed.filter(r=>r.reason === 'OBSERVED');
  const coverage = {
    expected:days, available:observed.length, reported:usable.length, beyondEnd:days-observed.length,
    missing:observed.filter(r=>r.reason === 'MISSING').length,
    returns:observed.filter(r=>r.reason === 'RETURN' || r.reason === 'MIXED').length,
    other:observed.filter(r=>['CONFLICT','UNVERIFIED'].includes(r.reason)).length,
    positive:observed.filter(r=>r.stock > 0).length,
    zero:observed.filter(r=>r.stock === 0).length,
    negative:observed.filter(r=>r.stock < 0).length,
    unknown:observed.filter(r=>r.stock === null).length,
  };
  const complete = usable.length === days;
  const total = complete ? sum(usable.map(r=>r.sales)) : null;
  return { through:last, coverage, observed, complete, total };
}

function evaluate(plan, outcome) {
  const { initial, configuration, scenarios } = plan;
  const demand = outcome.observed.map(d=>d.sales);
  const level = levelSales(demand);
  const capacity = configuration.capacity ?? 1_000_000;
  const trials = scenarios.map(s => {
    const arrivals = s.daily.map(d=>d.receivedUnits);
    check(arrivals.length === demand.length && s.daily.every((d,i)=>d.date === outcome.observed[i].day) &&
      sum(arrivals) === s.firstSample.receivedUnits, 'SIMULATION_BALANCE');
    const recorded = frozenReceipts(initial,demand,arrivals,capacity);
    const { path, ...even } = frozenReceipts(initial,level,arrivals,capacity);
    return { id:s.id, scenario:s.outputChecksum, projectedSalesPath:s.firstSample.demandUnits,
      projectedLost:s.firstSample.lostDemandUnits, receipts:sum(arrivals), arrivals, recorded, even };
  });
  return { noReceiptsLost:Math.max(0,outcome.total - initial), level, trials };
}

export function reviewSimulation(reader, detail, body) {
  try { assertEvidenceData(body); } catch { check(false,'INVALID_SCENARIO'); }
  check(body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 4 &&
    digest(body.snapshot) && digest(body.inputChecksum) && digest(body.outputChecksum) &&
    body.scenario && typeof body.scenario === 'object' && !Array.isArray(body.scenario) &&
    (!Object.hasOwn(body.scenario,'scenarios') ||
      Array.isArray(body.scenario.scenarios) && body.scenario.scenarios.length === 3), 'INVALID_SCENARIO');
  const { state:s } = detail;
  check(['set-c','set-d'].includes(reader.dataset) && s.datasetId === reader.dataset && s.checksum === body.snapshot &&
    detail.mode === 'AS_OF' && detail.review === undefined && s.businessDate === detail.asOf &&
    s.knownAt === s.businessDate && reader.cadence === 1 && reader.unchanged(), 'STALE_SELECTION');
  const plan = simulateReplenishment(detail,body.scenario);
  check(plan.scenarios.length === 3, 'INVALID_SCENARIO');
  check(plan.inputChecksum === body.inputChecksum && plan.outputChecksum === body.outputChecksum &&
    plan.observedSnapshotChecksum === s.checksum && plan.realOrders === false, 'STALE_SELECTION');
  // Bind the original simulation BEFORE querying any row later than its close.
  const scope = { version:simulationReviewVersion, dataset:reader.dataset, index:reader.sha256,
    revision:s.sourceRevision, store:s.storeId, sku:s.productId, channel:s.channelId, date:s.businessDate,
    snapshot:s.checksum, initial:plan.initial, scenarioVersion:plan.scenarioVersion, modelVersion:plan.modelVersion,
    inputChecksum:plan.inputChecksum, planChecksum:plan.outputChecksum, seed:plan.seed, draw:1,
    samples:plan.configuration.samples, reference:plan.replayReference };
  const result = later(reader,s,plan.configuration.days);
  const input = { ...scope, ...result };
  const review = { ...input, mode:'POST_REVIEW', status:'RETROSPECTIVE_ONLY',
    evidence:'RECORDED_SALES', simulation:'SIMULATION_ONLY', realOrders:false,
    treatment:'FROZEN_RECEIPTS', conversion:'ONE_FOR_ONE_UNVERIFIED',
    reviewInputChecksum:evidenceChecksum(input), comparison:result.complete ? evaluate(plan,result) : null };
  check(s.checksum === body.snapshot && reader.unchanged(),'STALE_SELECTION');
  return freezeEvidence({ ...review, outputChecksum:evidenceChecksum(review) });
}
