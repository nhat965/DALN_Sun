import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import { simulateInventory } from '../packages/retail_dashboard/whatif_operations.mjs';
import { weeklyOrder, weeklyTrajectory } from '../packages/retail_dashboard/inventory_weekly.mjs';

const prefix = Array.from({ length: 52 }, () => ({ units: 3, available: 1 }));
const initial = { balance: 1, transit1: 1, transit2: 2 };
const simulated = Array.from({ length: 8 }, () => ({ units: 4, available: 1 }));

test('weekly order can cover a later shortage, never a missed sale before delivery', () => {
  const order = weeklyOrder(prefix, initial, 'critical');
  assert.equal(order.units, 3);
  assert.equal(order.support, 50);
  const early = weeklyTrajectory(prefix, simulated.slice(0, 1), initial, 'critical');
  const all = weeklyTrajectory(prefix, simulated, initial, 'critical');
  assert.equal(all.steps[0].order, 3);
  assert.equal(all.steps[1].order, early.next.units);
  assert.deepEqual(all.steps.slice(0, 1), early.steps);
  assert.deepEqual(all.steps.slice(0, 3).map(r => r.received), [1, 2, 3]);
  assert.equal(all.total.setupCents, 400);
  assert.equal(all.total.scoreCents, all.total.holdingCents + all.total.missedCents);
  assert.equal(all.steps[6].order, 0);
  assert.equal(all.steps[7].order, 0);
  const censored = prefix.map(({ units }) => ({ units, available: 0 }));
  assert.equal(weeklyOrder(censored, initial, 'historical', .75).fallback, true);
  const changed = [...simulated.slice(0, 3), ...simulated.slice(3).map(() => ({ units: 9000, available: 0 }))];
  const counter = weeklyTrajectory(prefix, changed, initial, 'critical');
  assert.deepEqual(counter.steps.slice(0, 3), all.steps.slice(0, 3));
  assert.equal(counter.steps[3].order, all.steps[3].order);
});

test('custom integer percentiles use the exact nearest rank at a sample boundary', () => {
  const rising = Array.from({ length: 52 }, (_, i) => ({ units: i + 1, available: 1 }));
  const empty = { balance: 0, transit1: 0, transit2: 0 };
  const quantile = q => weeklyOrder(rising, empty, 'custom', q / 100).units;
  assert.deepEqual([13, 14, 15, 56, 99].map(quantile), [9, 9, 10, 30, 52]);
});

test('scheduled receipts conserve quantity across coincident arrivals and horizon boundary', () => {
  const base = { horizonDays: 2, initialStock: 2, demand: [1, 4], incomingUnits: 1, shipmentDelayDays: 1,
    leadTimeDays: 2, reorderPoint: 0, orderQuantity: 1, reorderEnabled: false };
  const { events, metrics, pendingShipments } = simulateInventory(base, null,
    [{ dueDay: 1, units: 3 }, { dueDay: 3, units: 9 }]);
  assert.equal(events[1].receivedUnits, 4);
  assert.equal(metrics.endingStock, 1);
  assert.equal(metrics.endingPendingUnits, 9);
  assert.deepEqual(pendingShipments, [{ dueDay: 3, units: 9 }]);
  assert.throws(() => simulateInventory(base, null, [{ dueDay: -1, units: 5 }]));
});

test('VN2 historical simulation requires a matching snapshot and explicit post-review for published orders', {
  skip: existsSync(join(defaultStudy(), 'vn2.json')) ? false : 'External VN2 study required',
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const url = 'dataset=set-a&store=61&sku=23&date=2024-04-14';
  const snapshot = () => api.query(inventoryBase + 'snapshot.json', url).body.data;
  const before = snapshot();
  const simulate = (updates = {}, key = url) => api.query(inventoryBase + 'simulation.json', key,
    { mode: 'VN2', snapshot: before.checksum, review: false, percentile: 80, ...updates });
  assert.equal(before.onHand, null);
  const opening = simulate().body.data;
  assert.equal(opening.initial.balance, 96);
  assert.equal(opening.inventoryEvidence, 'CHALLENGE_INPUT_ONLY');
  assert.equal(opening.mode, 'AS_OF');
  assert.equal(opening.through, before.businessDate);
  assert.ok(opening.trials.every(t => !t.steps.length && t.method !== 'published'));
  assert.deepEqual(opening.trials.map(r => r.next.units), [77, 118, 92, 101]);
  const reviewed = simulate({ review: true }).body.data;
  assert.equal(reviewed.mode, 'POST_REVIEW');
  assert.equal(reviewed.trials[0].total.scoreCents, 23520);
  assert.equal(reviewed.trials[3].total.scoreCents, 8460);
  assert.equal(reviewed.trials[3].total.unitsMissed, 1);
  for (const r of opening.trials) {
    assert.equal(r.next.units, reviewed.trials.find(t => t.method === r.method).steps[0].order);
  }
  assert.equal(simulate().body.data.outputChecksum, opening.outputChecksum);
  assert.equal(simulate({ review: 1 }).status, 400);
  assert.equal(simulate({ percentile: 100 }).status, 400);
  assert.equal(simulate({ demand: [10] }).status, 400);
  assert.equal(simulate({ snapshot: '0'.repeat(64) }).status, 409);
  assert.equal(simulate({}, url.replace('04-14', '04-07')).status, 422);
  assert.deepEqual(snapshot(), before);
  const inspect = (...args) => execFileSync(process.execPath, ['scripts/inventory.mjs', 'case', 'orders', ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const planning = inspect();
  assert.equal(JSON.parse(planning).mode, 'AS_OF');
  assert.doesNotMatch(planning, /POST_REVIEW|published|unitsMissed/);
  assert.match(inspect('--review'), /POST_REVIEW[\s\S]+published/);
});
