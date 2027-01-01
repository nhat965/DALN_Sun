import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { apparelObservation } from '../packages/contracts/inventory_observation.mjs';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { inventoryBase, createInventoryQuery } from '../packages/retail_dashboard/inventory_api.mjs';
import { conditionalOpening } from '../packages/retail_dashboard/inventory_apparel.mjs';

const first = '2024-01-15', end = '2024-01-16';
const line = (kind, day, a, b) => ({ kind, businessDate: day, sizes: [a,b,0,0,0,0,0,0] });
const inbound = line('ReplenishmentOrder', first, 5, 0);

test('synthetic size mix, purchase timing and signed reversals only affect assumptions', () => {
  const rows = [inbound, line('Sales', end, 5, 4), line('NetUnits', first, 0, -2),
    line('ReplenishmentOrder', end, 3, 0)];
  const scenario = opts => conditionalOpening(rows, end, { id: 'test', delay: 0, ...opts });
  assert.equal(scenario({}).minimum, 4);
  assert.equal(scenario({}).pooled, 1);
  assert.equal(scenario({}).hiddenByPooling, 3);
  assert.equal(scenario({}).bySize[1].bindingDay, end);
  assert.equal(scenario({ delay: 1 }).minimum, 4);
  assert.equal(scenario({ delay: 3 }).minimum, 9);
  assert.equal(scenario({ delay: 3 }).pending, 8);
  assert.equal(scenario({ creditReversals: true }).minimum, 2);
  assert.deepEqual(conditionalOpening([...rows].reverse(), end, { id: 'test', delay: 0 }), scenario({}));
  assert.throws(() => conditionalOpening(rows, first, { delay: 0 }));
  assert.throws(() => conditionalOpening([line('Sales', first, 1, -1)], end, { delay: 0 }));
  assert.throws(() => apparelObservation(inbound), { code: 'UNVERIFIED_RECORD' });
});

test('same-looking additions stay separate in the sensitivity and never become confirmed receipts', () => {
  const repeated = [inbound, inbound, line('Sales', end, 8, 0)];
  assert.equal(conditionalOpening(repeated, end, { delay: 0 }).minimum, 3);
  assert.equal(conditionalOpening(repeated, end, { delay: 0, includeRepeated: true }).minimum, 0);
});

const selected = 'dataset=apparel&sku=A-69734DB71B9115&date=2026-08-18';
const route = inventoryBase + 'apparel-replay.json';
test('optional flow route only accepts one registered scope and cutoff', t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  for (const extra of ['&review=1', '&delay=3', '&store=OTHER', '&date=2026-08-18', '&path=other']) {
    assert.equal(api.query(route, selected + extra).status, 400);
  }
  assert.equal(api.query(route, selected.replace('apparel', 'set-d')).status, 400);
});

test('real public garment movements replay at the prior cutoff with anonymized lineage and no stock claim', {
  skip: !existsSync(join(defaultStudy(), 'apparel.json')) ? 'Local noncommercial index required' : false,
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const full = api.query(route, selected).body;
  const { state, movements, timeline, simulation } = full.data;
  assert.equal(full.release, 'NONCOMMERCIAL_RESEARCH_ONLY');
  const catalog = api.query(inventoryBase + 'apparel-catalog.json', 'dataset=apparel&date=2026-08-18').body;
  assert.equal(full.license, 'CC-BY-NC-SA-4.0');
  assert.match(full.source, /\/versions\/2$/);
  assert.match(full.attribution, /Tayyab\.1805.*masked garment codes/);
  for (const key of ['source', 'attribution', 'license', 'licenseUrl']) assert.equal(full[key], catalog[key]);
  assert.equal(movements.length, 34);
  assert.ok(!/customer|purchased_by|purchase_date|reserved_on/i.test(JSON.stringify(full)));
  assert.equal(state.inventoryStatus, 'UNKNOWN_INVENTORY');
  assert.equal(state.knownReceipts, null);
  assert.equal(state.onHand, null);
  assert.equal(simulation.observedSnapshotChecksum, state.checksum);
  assert.equal(simulation.mode, 'SIMULATION_ONLY');
  assert.deepEqual(simulation.comparison.slice(0, 4).map(r => r.minimum), [2,19,22,26]);
  const purchase = timeline[0];
  const prefix = api.query(route, selected.replace('2026-08-18', purchase.day)).body.data;
  assert.equal(prefix.state.reportedPurchases, 46);
  assert.equal(prefix.state.ledger.flows.StockReceipt, null);
  assert.equal(prefix.state.checksum, purchase.snapshot);
  assert.ok(prefix.movements.every(r => r.day <= purchase.day));
  assert.equal(api.query(route, selected.replace('2026-08-18', '2023-02-01')).status, 404);
  assert.equal(api.query(route, selected + '&index=' + 'a'.repeat(64)).status, 409);
  assert.ok(timeline.some(r => r.review?.status === 'OPEN' && r.review.owner === null));
  assert.deepEqual(api.query(route, selected).body, full);
});
