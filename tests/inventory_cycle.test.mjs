import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { adaptPeriod, inventoryScope } from '../packages/contracts/inventory_observation.mjs';
import { cycleRun, cycleQuantity } from '../packages/retail_dashboard/inventory_cycle.mjs';
import { inventoryBase, createInventoryQuery } from '../packages/retail_dashboard/inventory_api.mjs';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';

test('rolling cycle quantile includes the final overlapping window and never fills a sales gap', () => {
  const x = [...Array(25).fill(0), 3, 1, 6];
  assert.equal(cycleQuantity(x, 28), 10);
  assert.equal(cycleQuantity(x, 1), 1);
  assert.equal(cycleQuantity(x, 7), 3);
  assert.throws(() => cycleQuantity(x.with(25,null), 7), { code: 'NO_SALES_HISTORY' });
  assert.equal(cycleQuantity(Array(28).fill(0), 7), 0);
  const scope = inventoryScope({ datasetId: 'synthetic', storeId: 's', productId: 'p' });
  assert.throws(() => adaptPeriod({ ...scope, namespace: 'another' }, '2022-10-31', []), { code: 'SCOPE_MISMATCH' });
});

test('a staggered schedule counts a late final lot as pending without dispatching a replacement', () => {
  const base = { start: '2022-10-31', initial: 0, firstDelivery: 7, period: 7, batch: 10,
    sales: Array(28).fill(1) };
  const punctual = cycleRun({ ...base, delay: 0 });
  assert.equal(punctual.events[6].date, '2022-11-07');
  assert.equal(punctual.events[6].received, 10);
  assert.equal(punctual.lostDemandUnits, 6);
  assert.equal(punctual.endingStock, 18);
  const late = cycleRun({ ...base, delay: 2 });
  assert.equal(late.receivedUnits, 30);
  assert.equal(late.lostDemandUnits, 8);
  assert.equal(late.endingPendingUnits, 10);
  assert.equal(late.ordersPlaced, 0);
  const empty = cycleRun({ ...base, delay: 0, batch: 0, sales: Array(28).fill(0) });
  assert.equal(empty.fillRate, null);
  assert.equal(empty.scheduledLots, 0);
});

test('an undated delivery profile cannot supply an observed balance, receipt, or forecast outcome', {
  skip: existsSync(join(defaultStudy(),'bhagwati.json')) ? false : 'External grocery partition required',
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const params = 'dataset=bhagwati&store=BHAGWATI&sku=B01&date=2022-10-31';
  const query = (route, body = null, key = params) => api.query(inventoryBase+route+'.json', key, body);
  const before = query('replay').body.data;
  const profile = query('delivery-profile').body.data;
  assert.equal(before.state.checksum, profile.snapshot);
  assert.equal(before.state.onHand, null);
  assert.equal(before.state.knownReceipts, null);
  assert.equal(before.state.sourceQuality, 'SALES_ONLY');
  assert.equal(before.decision, null);
  assert.equal(before.dailyPlanning.allowed, false);
  assert.equal(profile.supplierLeadTime, null);
  // Match the physical, header-inclusive worksheet references in the verified workbook.
  assert.equal(profile.reference, 'bhagwati-15206458.xlsx/Opening Stock#2');
  assert.equal(before.observations[0].sourceRecordReference, 'bhagwati-15206458.xlsx/Sales Data#1442');
  assert.equal(query('evidence').body.data.files['bhagwati-15206458.xlsx/Sales Data'], profile.fileSha256);
  assert.deepEqual(before.observations.map(x => x.kind), ['Sales']);
  assert.equal(query('simulation', { dailyDemand: 5 }).status, 422);
  assert.equal(query('replay',null,params+'&revision='+ 'f'.repeat(40)).status,409);
  const input = { mode: 'CYCLE', initial: 10, firstDelivery: 5, snapshot: profile.snapshot, review: false };
  for (const invalid of [{ initial: null }, { initial: -1 }, { firstDelivery: 8 }, { batch: 23 }, { review: 1 }]) {
    assert.equal(query('simulation', { ...input,...invalid }).status,400);
  }
  assert.equal(query('simulation', input, params.replace('B01','B02')).status,409);
  const a = query('simulation', input).body.data;
  const b = query('simulation', { ...input, review: true }).body.data;
  assert.equal(a.planChecksum, b.planChecksum);
  assert.deepEqual(a.configuration, b.configuration);
  assert.notEqual(a.sampleChecksum, b.sampleChecksum);
  assert.deepEqual(a.comparisons.map(x => x.lostDemandUnits), [9,16,9]);
  assert.deepEqual(b.comparisons.map(x => x.lostDemandUnits), [0,3,0]);
  assert.deepEqual(a.comparisons[0].events.map(x => x.demand), before.history.map(r => r.sales));
  assert.equal(query('simulation',input).body.data.outputChecksum,a.outputChecksum);
  assert.deepEqual(query('replay').body.data,before);
  const end = params.replace('2022-10-31','2022-11-30');
  const snapshot = query('delivery-profile',null,end).body.data.snapshot;
  assert.equal(query('simulation', { ...input, snapshot, review: true },end).status,422);
});