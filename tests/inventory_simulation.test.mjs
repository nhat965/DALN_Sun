import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureInventoryObservation, shiftDay } from '../packages/contracts/inventory_observation.mjs';
import { createInventorySession } from '../packages/retail_dashboard/evidence_state_reducer.mjs';
import { simulateReplenishment, scenarioNames } from '../packages/retail_dashboard/inventory_simulation.mjs';

function snapshot(last = 3) {
  const scope = { datasetId: 'synthetic', storeId: 's', productId: 'p' };
  const session = createInventorySession(scope);
  const history = [];
  let state;
  for (let i = 0; i < 28; i++) {
    const day = shiftDay('2025-01-01', i);
    const stock = i === 27 ? last : 5, sales = i % 4;
    state = session.step(day, [fixtureInventoryObservation(scope, { kind: 'InventorySnapshot', quantity: stock,
      businessDate: day, line: i + 1 }), fixtureInventoryObservation(scope, { kind: 'Sales', quantity: sales,
      businessDate: day, line: i + 1 })]);
    history.push({ day, stock, sales, issues: state.issues });
  }
  return { state, history };
}

test('closing order, 1-day ETA and common demand with delayed supplier conserve quantity', () => {
  const detail = snapshot(1), before = structuredClone(detail);
  const policy = { policy: 'fixed', days: 4, dailyDemand: 2, leadTime: 1, quantity: 5, scenarios: ['S0', 'S3', 'S4'] };
  const result = simulateReplenishment(detail, policy);
  const [a, b] = result.scenarios;
  assert.deepEqual(a.daily.map(d => d.receivedUnits), [5, 0, 0, 0]);
  assert.deepEqual(b.daily.map(d => d.receivedUnits), [0, 0, 5, 0]);
  assert.deepEqual(a.daily.map(d => d.demandUnits), b.daily.map(d => d.demandUnits));
  assert.equal(a.firstSample.lostDemandUnits, 2);
  assert.equal(b.firstSample.lostDemandUnits, 3);
  assert.equal(a.firstSample.holdingCost, null);
  assert.equal(result.realOrders, false);
  assert.deepEqual(detail, before);
  assert.equal(result.outputChecksum, simulateReplenishment(detail, policy).outputChecksum);
});

test('all presets and planning rules respect capacity, bounds and isolation with seeded variation', () => {
  const detail = snapshot();
  for (const policy of ['fixed', 'reorder', 'minmax', 'periodic', 'safety', 'forecast', 'quantile', 'none']) {
    const settings = { policy, capacity: 12, scenarios: Object.keys(scenarioNames), samples: 12, variability: 2 };
    const result = simulateReplenishment(detail, settings);
    assert.equal(result.outputChecksum, simulateReplenishment(detail, settings).outputChecksum);
    assert.equal(result.origins.dailyDemand, 'ESTIMATED');
    for (const scenario of result.scenarios) {
      assert.equal(scenario.distribution.range95.length, 2);
      for (const day of scenario.daily) {
        assert.equal(day.openingStock + day.receivedUnits - day.fulfilledUnits, day.closingStock);
        assert.equal(day.fulfilledUnits + day.lostDemandUnits, day.demandUnits);
        assert(day.closingStock + day.pendingUnits <= 12);
      }
    }
  }
});
test('insufficient evidence or unbounded controls cannot become orders', () => {
  for (const stock of [null, -2]) assert.throws(() => simulateReplenishment(snapshot(stock), { dailyDemand: 3 }), { code: 'BLOCKED_EVIDENCE' });
  const detail = snapshot();
  for (const input of [{ days: 91 }, { leadTime: 0 }, { capacity: 2 }, { scenarios: ['S0', 'S0'] },
    { samples: 50000 }, { policy: 'invalid' }, { path: 'input' }]) {
    assert.throws(() => simulateReplenishment(detail, input), { code: 'INVALID_SCENARIO' });
  }
  assert.throws(() => simulateReplenishment({ ...detail, history: [] }, {}), { code: 'NO_SALES_HISTORY' });
  assert.equal(simulateReplenishment({ ...detail, history: [] }, { dailyDemand: 0 }).scenarios[0].firstSample.fillRate, null);
});

test('custom alternative lead times compare the same draws and reject unknown or nested controls', () => {
  const detail = snapshot(1);
  const options = { policy: 'fixed', leadTime: 1, quantity: 6, days: 7, samples: 50, scenarios: ['S0', 'B', 'C'],
    alternatives: { B: { policy: 'fixed', leadTime: 1 }, C: { policy: 'fixed', leadTime: 5 } } };
  const result = simulateReplenishment(detail, options);
  assert.deepEqual(result.scenarios[1].distribution.pairedLoss, { estimate: 0, mc95: [0, 0] });
  assert.equal(result.scenarios[2].daily[4].receivedUnits, 6);
  assert.ok(result.scenarios[2].distribution.pairedLoss.estimate > 0);
  assert.equal(result.origins.initial, 'SYNTHETIC');
  assert.ok(!Object.isFrozen(options.alternatives));
  for (const B of [{ policy: 'fixed', leadTime: 0 }, { policy: 'live', leadTime: 2 },
    { policy: 'fixed', leadTime: 2, store: '2' }]) {
    assert.throws(() => simulateReplenishment(detail, { ...options, alternatives: { ...options.alternatives, B } }),
      { code: 'INVALID_SCENARIO' });
  }
});

test('supplier short fill preserves the request, minimum, cost and dispatch balance', () => {
  for (const quantity of [1, 10, 90]) {
    const [a, b] = simulateReplenishment(snapshot(), { policy: 'fixed', days: 4, dailyDemand: 1,
      orderCost: 5, quantity, minimum: quantity, scenarios: ['S0', 'S6'] }).scenarios;
    assert.equal(a.firstSample.confirmedUnits, quantity);
    assert.equal(b.firstSample.orderedUnits, quantity);
    assert.equal(b.firstSample.ordersPlaced, 1);
    assert.equal(b.firstSample.orderingCost, 5);
    assert.equal(b.firstSample.receivedUnits, Math.floor(7 * quantity / 10));
    assert.equal(b.firstSample.confirmedUnits + b.firstSample.unconfirmedUnits, quantity);
  }
  const repeated = simulateReplenishment(snapshot(0), { days: 3, quantity: 1, minimum: 1, orderCost: 5,
    dailyDemand: 1, scenarios: ['S0', 'S6'] }).scenarios[1];
  assert.equal(repeated.firstSample.ordersPlaced, 4);
  assert.equal(repeated.firstSample.confirmedUnits, 0);
  assert.equal(repeated.firstSample.orderingCost, 20);
  assert.equal(repeated.daily[0].orderedUnits, 1);
  assert.equal(repeated.daily[0].confirmedUnits, 0);
});

test('late corrections cannot initiate a simulation from a date before they were known', () => {
  const scope = { datasetId: 'synthetic', storeId: 's', productId: 'p' };
  const state = createInventorySession(scope).step('2024-02-28', [fixtureInventoryObservation(scope,
    { kind: 'InventorySnapshot', quantity: 3, businessDate: '2024-02-28', availableAt: '2024-03-01', line: 1 })], '2024-03-01');
  assert.throws(() => simulateReplenishment({ state, history: [] }, { dailyDemand: 1 }), { code: 'BLOCKED_EVIDENCE' });
});

test('decimal demand rounds half-up on the cumulative total without moving order thresholds', () => {
  const empty = snapshot(0);
  const supply = { policy: 'none', days: 10, dailyDemand: 0.05, shortageCost: 100, scenarios: ['S0'] };
  const [base] = simulateReplenishment(empty, supply).scenarios;
  assert.deepEqual(base.daily.map(event => event.demandUnits), [0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  assert.equal(base.firstSample.shortageCost, 100);
  assert.equal(simulateReplenishment(empty, { ...supply, dailyDemand: 0.049999999999999996 })
    .scenarios[0].firstSample.demandUnits, 0, 'do not apply an indiscriminate rounding tolerance');
  const settings = { days: 7, policy: 'safety', leadTime: 25, safety: 0, dailyDemand: 0.28,
    scenarios: ['S0', 'S7'], samples: 30, variability: 2 };
  const detail = snapshot(8);
  const result = simulateReplenishment(detail, settings);
  assert.equal(result.scenarios[0].openingOrder.orderedUnits, 0);
  assert.equal(result.scenarios[0].daily[1].orderedUnits, 10);
  assert.equal(result.scenarios[1].openingOrder.orderedUnits, 10);
  assert.equal(result.outputChecksum, simulateReplenishment(detail, settings).outputChecksum);
});

test('promotional demand, holding charges and safety levels use exact source totals', () => {
  const [base, promo] = simulateReplenishment(snapshot(1), { days: 7, policy: 'none',
    holdingCost: 0.1, dailyDemand: 0.06, scenarios: ['S0', 'S5'] }).scenarios;
  assert.equal(base.firstSample.holdingCost, 0.7);
  assert.equal(base.distribution.mean.shortageCost, null);
  assert.equal(base.distribution.mean.holdingCost, 0.7);
  assert.equal(promo.firstSample.demandUnits, 1);
  const detail = snapshot(8);
  const history = detail.history.slice(-25).map((r, i) => ({ ...r, sales: i < 7 ? 1 : 0 }));
  const [safety] = simulateReplenishment({ ...detail, history }, { policy: 'safety', safety: 0,
    leadTime: 25, days: 25, scenarios: ['S0'] }).scenarios;
  assert.equal(safety.openingOrder.orderedUnits, 0);
  assert.equal(safety.firstSample.demandUnits, 7);
});

test('variants disclose when they replace the chosen policy, preserving missing cost components', () => {
  const [a, b, c] = simulateReplenishment(snapshot(0), { days: 2, samples: 30, policy: 'none',
    shortageCost: 0, orderCost: 5, dailyDemand: 0, scenarios: ['S0', 'S1', 'S7'] }).scenarios;
  assert.equal(a.distribution.mean.orderingCost, 0);
  for (const row of [b, c]) {
    assert.match(row.title, /Chuyển sang/);
    assert.equal(row.distribution.mean.orderingCost, 5);
    assert.equal(row.distribution.mean.shortageCost, 0);
    assert.equal(row.distribution.mean.holdingCost, null);
  }
});
