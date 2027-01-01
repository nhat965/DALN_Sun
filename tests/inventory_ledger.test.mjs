import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInventorySession, buildInventoryBundle } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { fixtureInventoryObservation, inventoryScope, shiftDay } from '../packages/contracts/inventory_observation.mjs';
import { reviewSummary } from '../packages/retail_dashboard/inventory_decision.mjs';
import { indexedPeriods } from '../packages/retail_dashboard/inventory_store.mjs';

const scope = { datasetId: 'synthetic', storeId: '1', productId: '2' };
const a = '2024-02-28', b = '2024-02-29', c = '2024-03-01';
const row = (kind, quantity, line, businessDate = b, extra = {}) =>
  fixtureInventoryObservation(scope, { kind, quantity, line, businessDate, ...extra });
const stock = (n, day = b, extra) => row('InventorySnapshot', n, 1, day, extra);
const session = () => createInventorySession(scope);

test('one product in two channels keeps separate balances and review scopes', () => {
  const offline = { ...scope, channelId: 'CH-1' };
  const online = { ...scope, channelId: 'CH-2' };
  const balance = (partition, quantity) => fixtureInventoryObservation(partition,
    { sourceId: 'fixture', kind: 'InventorySnapshot', quantity, businessDate: b, line: 1 });
  const first = balance(offline, 0), second = balance(online, 5);
  assert.notEqual(first.observationId, second.observationId);
  assert.equal(createInventorySession(offline).step(b, [first]).inventoryStatus, 'OUT_OF_STOCK_OBSERVED');
  assert.equal(createInventorySession(online).step(b, [second]).onHand, 5);
  assert.throws(() => createInventorySession(online).step(b, [first, second]), { code: 'SCOPE_MISMATCH' });
});

test('verified sale fragments trigger coverage reviews without inventing a total', () => {
  for (const missing of [row('Sales', null, 3), row('NetUnits', -1, 3, b, { status: 'UNVERIFIED' })]) {
    const lines = [row('Sales', 2, 2), missing];
    const uncovered = session().step(b, lines);
    assert.equal(uncovered.knownSales, null);
    assert.equal(uncovered.forecast.velocity, null);
    assert.equal(uncovered.ledger.partialAmounts.Sales, 2);
    assert.equal(buildInventoryBundle(uncovered).decision.action, 'REVIEW_MISSING_COVERAGE');
    const zero = session().step(b, [stock(0), ...lines]);
    assert.ok(zero.issues.includes('ZERO_ON_HAND_WITH_SALES'));
    assert.equal(zero.knownSales, null);
    const none = session().step(b, [missing]);
    assert.ok(!none.issues.includes('SALES_WITHOUT_INVENTORY_COVERAGE'));
  }
});

test('explicit stock balance, return-to-stock distinct from returns, idempotence, chronological replay', () => {
  const inputs = [stock(10, a), stock(12), row('Sales', 3, 2), row('StockReceipt', 5, 3),
    row('Return', 7, 4), row('ReturnToStock', 1, 5), row('TransferIn', 5, 6), row('TransferOut', 2, 7),
    row('Waste', 1, 8), row('WriteOff', 1, 9), row('StockAdjustment', -2, 10)];
  const reference = session().batch(inputs, b).at(-1);
  assert.equal(reference.ledger.status, 'BALANCED');
  assert.equal(reference.knownReturns, 7);
  assert.equal(reference.ledger.knownNetFlow, 2);
  assert.deepEqual(reference, session().batch([...inputs.toReversed(), inputs[2]], b).at(-1));
  for (const missing of [row('Sales', null, 11), row('Sales', 5, 11, b, { status: 'UNVERIFIED' })]) {
    const incomplete = session().batch([...inputs, missing], b).at(-1);
    assert.equal(incomplete.ledger.status, 'PARTIAL');
    assert.equal(incomplete.knownSales, null);
    assert.equal(incomplete.ledger.partialAmounts.Sales, 3);
    assert.equal(incomplete.ledger.knownNetFlow, 2);
    assert.equal(incomplete.sourceCoverage.completeFlows, 7);
    assert.equal(incomplete.forecast.observations, 0);
    assert.equal(buildInventoryBundle(incomplete).decision.action, 'CHECK_INVENTORY_RECORD');
    assert.deepEqual(incomplete, session().batch([missing, ...inputs.toReversed()], b).at(-1));
  }
  const partial = session().batch(inputs.slice(0, 3), b).at(-1);
  assert.equal(partial.ledger.unexplainedNetFlow, 5);
  assert.equal(partial.knownReceipts, null);
  assert.equal(partial.ledger.status, 'PARTIAL');
  const noSales = session().batch([stock(10, a), stock(11)], b).at(-1);
  assert.equal(noSales.ledger.observedDelta, 1);
  assert.equal(noSales.ledger.unexplainedNetFlow, null);
  assert.equal(noSales.knownSales, null);
});

test('residual evidence is confined to two closes while repeat checks use the observed prefix', () => {
  const history = session();
  let state;
  for (const [i, n] of [5, 0, 3, 0, 2, 5].entries()) {
    const day = shiftDay(a, i);
    state = history.step(day, [stock(n, day), row('Sales', 1, 2, day)]);
  }
  const { decision, anomalies } = buildInventoryBundle(state);
  const { timeWindow, windowDigest, observedValue } = anomalies.find(x => x.anomalyType === 'INVENTORY_INCREASE_UNEXPLAINED');
  assert.equal(observedValue, 4);
  assert.deepEqual(timeWindow, [shiftDay(a, 4), shiftDay(a, 5)]);
  assert.deepEqual(decision.timeWindow, timeWindow);
  assert.equal(windowDigest, state.windowDigest);
  assert.deepEqual(anomalies.find(x => x.anomalyType === 'REPEATED_STOCKOUT').timeWindow, [a, shiftDay(a, 5)]);
  const stale = history.step(shiftDay(a, 6), []);
  const bundle = buildInventoryBundle(stale);
  assert.equal(bundle.decision.action, 'CHECK_INVENTORY_RECORD');
  assert.match(bundle.anomalies.find(x => x.anomalyType === 'REPEATED_STOCKOUT').recommendedVerification, /Xác minh số tồn/);
  // Missing intervals do not carry stale balances. Only the historical reason remains.
  const gap = reviewSummary({ ...stale, inventoryStatus: 'UNKNOWN_INVENTORY', issues: ['REPEATED_STOCKOUT'] });
  assert.equal(gap.action, 'CHECK_INVENTORY_RECORD');
  assert.equal(gap.eligibility, 'DIAGNOSTIC');
});

test('late observation, calendar holes, future mutation and trusted local checkpoint restore', () => {
  const input = [stock(3, a), stock(0, b, { availableAt: c }), stock(-8, c), row('Sales', 3, 2)];
  const known = session().batch(input, b).at(-1);
  assert.equal(known.onHand, null);
  assert.equal(known.inventoryStatus, 'STALE_INVENTORY');
  assert.equal(known.ledger.observedDelta, null);
  assert.deepEqual(known, session().batch([input[0], input[3], stock(100, c)], b).at(-1));
  const late = session().batch(input, b, c).at(-1);
  assert.equal(late.inventoryStatus, 'OUT_OF_STOCK_OBSERVED');
  assert.equal(late.ledger.unexplainedNetFlow, 0);
  assert.equal(buildInventoryBundle(late).decision.createdEventTime, c);
  assert.equal(buildInventoryBundle(late).decision.retrospective, true);
  assert.equal(buildInventoryBundle(late).decision.nextReview, c);
  assert.equal(buildInventoryBundle(late).decision.historicalReview, b);
  const revised = session();
  revised.step(a, [stock(5, a, { availableAt: c })], c);
  assert.throws(() => revised.step(b, []), { code: 'LATE_REPLAY_REQUIRED' });
  assert.throws(() => createInventorySession(scope, revised.checkpoint()).batch([], b), { code: 'LATE_REPLAY_REQUIRED' });
  const x = session();
  x.step(a, [input[0]]);
  const saved = JSON.parse(JSON.stringify(x.checkpoint()));
  const y = createInventorySession(scope, saved);
  assert.deepEqual(y.asOf(a), x.asOf(a));
  assert.deepEqual(y.step(c, [stock(6, c)]), x.step(c, [stock(6, c)]));
  assert.equal(y.asOf(c).ledger.observedDelta, null);
  assert.throws(() => y.step(a, [input[0]]), { code: 'LATE_REPLAY_REQUIRED' });
  saved.current.onHand = 0;
  assert.throws(() => createInventorySession(scope, saved), { code: 'CHECKPOINT_MISMATCH' });
});

test('scope, bad clock, missing, simulated and incompatible quantities cannot create observed zero', () => {
  assert.throws(() => stock(1, '2025-02-29'));
  const key = { ...inventoryScope({ ...scope, datasetId: 'set-c' }) };
  assert.deepEqual(inventoryScope(key), key);
  for (const invalid of [{ sourceRevision: 'obsolete' }, { datasetId: 'set-d' }, { timePrecision: 'WEEK' }, { cadenceDays: 7 }]) {
    assert.throws(() => createInventorySession({ ...key, ...invalid }), { code: 'SCOPE_MISMATCH' });
  }
  assert.throws(() => fixtureInventoryObservation({ ...scope, datasetId: 'set-c' }, {}));
  assert.throws(() => createInventorySession({ ...scope, productId: '3' }).step(b, [stock(1)]));
  for (const r of [stock(null), stock(0, b, { status: 'SIMULATED' }), stock(0, b, { status: 'INFERRED' })]) {
    assert.equal(session().step(b, [r]).inventoryStatus, 'UNKNOWN_INVENTORY');
  }
  const physical = [stock(3), row('Sales', 1, 2)];
  const expected = session().step(b, physical);
  for (const status of ['SIMULATED', 'INFERRED']) {
    const overlay = [stock(0, b, { status }), row('NetUnits', 1, 9, b, { status, flags: ['RETURN_NET_AMBIGUOUS'] })];
    assert.deepEqual(session().step(b, [...overlay, ...physical]), expected);
    assert.deepEqual(session().batch([...physical, ...overlay, stock(8, a, { status })], b), [expected]);
  }
  const bad = session().step(b, [stock(1), row('Sales', 2, 2, b, { quantityUnit: 'kg' })]);
  assert.equal(buildInventoryBundle(bad).decision.state, 'HOLD_FOR_REVIEW');
  assert.equal(bad.ledger.unexplainedNetFlow, null);
  assert.equal(bad.conflicts[0].reasonCode, 'UNIT_MISMATCH');
  const multi = session().step(b, [row('Sales', 1, 1), row('Sales', 1, 2, b, { sourceId: 'daily' })]);
  assert.equal(multi.conflicts[0].reasonCode, 'AMBIGUOUS_FLOW_SOURCES');
  assert.equal(multi.conflicts[0].observationIds.length, 2);
  assert.deepEqual(buildInventoryBundle(multi).decision.reviewReferences, [multi.conflicts[0].reviewReference]);
  assert.equal(session().step(b, [stock(0)]).inventoryStatus, 'OUT_OF_STOCK_OBSERVED');
});

test('conflicts held in shared engine and linked once without assignments', () => {
  const claims = [stock(4), stock(5, b, { sourceId: 'stocktake' })];
  const held = session().step(b, claims);
  assert.equal(held.conflicts[0].reasonCode, 'SOURCE_VALUE_CONFLICT');
  assert.equal(held.onHand, null);
  assert.deepEqual(held, session().step(b, claims.toReversed()));
  assert.equal(session().step(b, [stock(1), stock(9)]).inventoryStatus, 'CONFLICTED_INVENTORY');
  const disputed = session().step(b, [row('Sales', 2, 3), row('Sales', 4, 3)]);
  assert.equal(disputed.ledger.flows.Sales, null);
  assert.equal(disputed.conflicts[0].checksums.length, 2);
  const { alert, workItem, decision } = buildInventoryBundle(held);
  assert.equal(decision.state, 'HOLD_FOR_REVIEW');
  assert.equal(workItem.ownerGroup, null);
  assert.equal(workItem.alertReference, alert.alertId);
  assert.equal(alert.decisionReference, decision.decisionId);
  assert.throws(() => buildInventoryBundle({ ...held }));
});

test('inclusive point lookup, overlap quarantine, no future endpoint, no expansion or duplicated sales', () => {
  const d = inventoryScope({ ...scope, channelId: 'CH-1' });
  const record = { store: '1', sku: '2', channel: 'CH-1', category: '-', line: 1 };
  const lines = [{ ...record, day: b, units: 2, returnFlag: 0 }, { ...record, day: b, line: 2, units: -1, returnFlag: 1 }];
  const first = { ...record, start: a, end: b, stock: 1 };
  const forged = inventoryScope({ ...scope, datasetId: 'set-d', channelId: 'CH-1' });
  assert.throws(() => [...indexedPeriods(forged, { lines, intervals: [first] }, a, c)], { code: 'UNVERIFIED_RECORD' });
  const open = { ...record, line: 2, start: b, end: '9999-12-31', stock: 1 };
  function run(intervals) {
    const x = createInventorySession(d);
    return Array.from(indexedPeriods(d, { lines, intervals }, a, c), p => x.step(p.day, p.rows));
  }
  const overlap = run([first, open]);
  assert.equal(overlap.length, 3);
  assert.equal(overlap[0].onHand, 1);
  assert(overlap[1].issues.includes('OVERLAPPING_STOCK_INTERVAL'));
  assert.equal(overlap[2].onHand, 1);
  const valid = run([first]);
  assert.equal(valid[1].knownSales, 2);
  assert.equal(valid[1].knownReturns, 1);
  assert.deepEqual(valid[1], run([{ ...first, end: c }])[1]);
  assert.equal(valid[2].onHand, null);
  assert.equal(run([])[1].inventoryStatus, 'UNKNOWN_INVENTORY');
});

test('review threshold uses observed history and does not promote sparse evidence', () => {
  const fast = session(), slow = session();
  for (let i = 0; i < 28; i++) {
    const day = shiftDay(a, i);
    fast.step(day, [stock(4, day), row('Sales', 2, 2, day)]);
    slow.step(day, [stock(4, day), row('Sales', 0, 2, day)]);
  }
  assert.equal(fast.asOf(shiftDay(a, 27)).inventoryStatus, 'LOW_STOCK_CANDIDATE');
  assert.equal(slow.asOf(shiftDay(a, 27)).inventoryStatus, 'IN_STOCK');
  assert.equal(session().step(b, [stock(1), row('Sales', 3, 2)]).forecast.threshold, null);
});

test('stable work stays open through its rotation, urgent evidence is never postponed', () => {
  const history = session();
  const summaries = [];
  for (let i = 0; i < 34; i++) {
    const day = shiftDay(a, i);
    const state = history.step(day, [stock(10, day), row('Sales', 0, 2, day)]);
    if (i >= 27) summaries.push(buildInventoryBundle(state));
  }
  assert.equal(summaries.filter(b => b.decision.due).length, 1);
  assert.equal(new Set(summaries.map(b => b.workItem.caseReference)).size, 1);
  assert(summaries.every(b => b.workItem.status === 'OPEN' && b.workItem.ownerGroup === null));
  const day = shiftDay(a, 34);
  const urgent = buildInventoryBundle(history.step(day, [stock(-2, day), row('Sales', 4, 2, day)]));
  assert.equal(urgent.decision.due, true);
  assert.equal(urgent.decision.priority, 'HIGH');
  assert.equal(urgent.decision.cadence, 'IMMEDIATE');
  assert.notEqual(urgent.workItem.caseReference, summaries[0].workItem.caseReference);
  const stale = history.step(shiftDay(day, 1), []);
  assert.equal(buildInventoryBundle(stale).decision.due, true);
  const uncovered = history.step(shiftDay(day, 2), [row('Sales', 1, 1, shiftDay(day, 2))]);
  assert.equal(buildInventoryBundle(uncovered).decision.action, 'REVIEW_MISSING_COVERAGE');
  assert.equal(buildInventoryBundle(uncovered).decision.due, true);
});
