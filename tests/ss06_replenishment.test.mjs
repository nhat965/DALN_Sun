import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDecisionReplenishment } from '../packages/retail_dashboard/decision_replenishment.mjs';
import { buildUnifiedStoreFixture } from '../packages/retail_dashboard/store_fixture.mjs';
import { buildInventorySource } from '../packages/retail_dashboard/store_inventory_connected.mjs';
import { simulateInventory } from '../packages/retail_dashboard/whatif_operations.mjs';

const fixture = buildUnifiedStoreFixture();

function assertConservation(days) {
  for (const day of days) {
    assert.equal(day.openingStock + day.receivedUnits - day.fulfilledUnits, day.closingStock);
    assert.equal(day.fulfilledUnits + day.lostDemandUnits, day.demandUnits);
    assert.ok(day.closingStock >= 0);
  }
}

test('R13 engine matches the independent no-reorder inventory oracle', () => {
  const run = simulateInventory({
    horizonDays: 3, initialStock: 2, demand: [4, 4, 4], incomingUnits: 8,
    shipmentDelayDays: 1, reorderPoint: 0, orderQuantity: 1, leadTimeDays: 3, reorderEnabled: false,
  });
  assert.deepEqual(run.events.map(day => [day.receivedUnits, day.fulfilledUnits, day.lostDemandUnits, day.closingStock]), [
    [0, 2, 2, 0], [8, 4, 0, 4], [0, 4, 0, 0],
  ]);
  assert.equal(run.metrics.lostDemandUnits, 2);
  assert.equal(run.metrics.ordersPlaced, 0);
  assert.deepEqual(run.pendingShipments, []);
  assertConservation(run.events);
});

test('canonical inventory inputs, sensitivity and conservation per SKU', () => {
  const cases = [
    ['VN-BANH-01', 2, 4, 8, 1, 2, 2, 10, 10, 14, 17, 8],
    ['VN-GAO-01', 2, 2, 6, 2, 0, 2, 2, 0, 6, 7, 2],
    ['VN-MAT-01', 0, 1, 4, 1, 0, 1, 1, 0, 3, 2, 1],
  ];
  for (const [sku, onHand, daily, inbound, eta, net, before, baseline, earlier, delayed, higherDemand, largerOrder] of cases) {
    const result = buildDecisionReplenishment(fixture, { sku });
    assert.equal(result.status, 'AVAILABLE');
    assert.equal(result.initialOnHandUnits, onHand);
    assert.equal(result.scheduledInbound.units, inbound);
    assert.equal(result.cutoff.date, '2026-12-05');
    assert.equal(result.cutoff.anchorSeconds, 240);
    assert.equal(result.expiryDateExclusive, '2026-12-12');
    assert.deepEqual([result.baseline.parameters.dailyDemand, result.baseline.parameters.etaDays], [daily, eta]);
    assert.deepEqual([result.baseline.metrics.netShortfallUnits, result.baseline.metrics.beforeEtaShortfallUnits], [net, before]);
    assert.equal(result.baseline.metrics.lostDemandUnits, baseline);
    assertConservation(result.baseline.days);
    for (const [options, expected] of [
      [{ etaDays: eta - 1 }, earlier], [{ etaDays: eta + 2 }, delayed],
      [{ dailyDemand: daily + 1 }, higherDemand], [{ orderQuantity: 10 }, largerOrder],
    ]) {
      const { candidate } = buildDecisionReplenishment(fixture, { sku, ...options });
      assert.equal(candidate.metrics.lostDemandUnits, expected);
      assertConservation(candidate.days);
    }
  }
});

test('ETA exactly at the horizon stays pending and zero demand is represented explicitly', () => {
  const { candidate } = buildDecisionReplenishment(fixture, { etaDays: 7, dailyDemand: 0 });
  assert.ok(candidate.days.every(day => day.receivedUnits === 0));
  assert.deepEqual(candidate.pendingShipments, [{ dueDay: 7, units: 8, dueDate: '2026-12-12' }]);
  assert.equal(candidate.metrics.eligibleInboundUnits, 0);
  assert.equal(candidate.metrics.demandUnits, 0);
  assert.equal(candidate.metrics.lostDemandUnits, 0);
  assert.equal(candidate.metrics.fillRate, null);
  assertConservation(candidate.days);
});

test('invalid controls fail and missing or incompatible sources withhold both scenarios', () => {
  for (const controls of [{ etaDays: -1 }, { etaDays: 31 }, { dailyDemand: NaN }, { dailyDemand: 101 },
    { orderQuantity: 0 }, { orderQuantity: Infinity }, { sku: 'UNKNOWN' }]) {
    assert.throws(() => buildDecisionReplenishment(fixture, controls), RangeError);
  }
  const source = buildInventorySource(fixture.scope);
  const missing = { ...source, history: [] };
  const wrongAnchor = { ...source, anchorSeconds: 0 };
  for (const unsupported of [missing, wrongAnchor]) {
    const result = buildDecisionReplenishment(fixture, {}, unsupported);
    assert.equal(result.status, 'UNAVAILABLE');
    assert.equal(result.baseline, null);
    assert.equal(result.candidate, null);
  }
});
