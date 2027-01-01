import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { periodClose } from '../packages/retail_dashboard/inventory_weekly.mjs';
import { selectServiceTrial, serviceProfile } from '../packages/retail_dashboard/inventory_service.mjs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';

test('service comparison checks support and cost without treating a percentile as a guarantee', () => {
  const input = { volume: 100, active: 6, periods: 10, curve: [
    { percentile: 90, missed: 11, scoreCents: 10 }, { percentile: 85, missed: 9, scoreCents: 20 },
    { percentile: 75, missed: 10, scoreCents: 20 }, { percentile: 95, missed: 9, scoreCents: 20 },
  ] };
  assert.equal(selectServiceTrial(input, 90).percentile, 85);
  assert.equal(selectServiceTrial(input, 95).status, 'UNATTAINED');
  assert.equal(selectServiceTrial({ ...input, active: 5 }, 90).status, 'INSUFFICIENT_HISTORY');
  assert.equal(selectServiceTrial({ ...input, volume: 29 }, 90).percentile, null);
  assert.throws(() => selectServiceTrial(input, 99));
});

test('zero-demand histories keep an undefined fill and no proposal, and reject future periods', () => {
  const rows = Array.from({ length: 157 }, (_, i) => ({ store: 'x', sku: 'y', channel: '-',
    day: periodClose(i-156), units: 0, available: 1 }));
  const result = serviceProfile(rows);
  assert(result.options.every(o => o.percentile === null && o.rolling.fill === null && o.rolling.tests === 5));
  assert(result.curve.every(r => r.fill === null && r.missed === 0));
  assert.throws(() => serviceProfile([...rows, { ...rows[0], day: periodClose(1) }]), { code: 'INCOMPATIBLE_INDEX' });
  const mixed = structuredClone(rows);
  mixed[100].store = 'other';
  assert.throws(() => serviceProfile(mixed), { code: 'INCOMPATIBLE_INDEX' });
});

test('a real VN2 selection reuses the original trial and remains fixed under post-review', {
  skip: existsSync(join(defaultStudy(), 'vn2.json')) ? false : 'External VN2 study required',
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const simulate = (store, sku, review, percentile, date = '2024-04-14') => {
    const query = new URLSearchParams({ dataset: 'set-a', store, sku, date }).toString();
    const snapshot = api.query(inventoryBase+'snapshot.json', query).body.data.checksum;
    const r = api.query(inventoryBase+'simulation.json', query, { mode: 'VN2', snapshot, review, percentile });
    assert.equal(r.status, 200);
    return r.body.data;
  };
  const opening = simulate('63','124',false,80);
  const pick = opening.service.options.find(o => o.target === 90);
  assert.equal(pick.percentile, 95);
  assert.equal(opening.serviceChecksum, opening.service.checksum);
  assert.equal(opening.service.cutoff, opening.start);
  const after = simulate('63','124', true, pick.percentile);
  assert.deepEqual(after.service, opening.service);
  assert.deepEqual(simulate('63','124',false,95,'2024-05-05').service, opening.service);
  const trial = (d, name) => d.trials.find(t => t.method === name).total.unitsMissed;
  assert.equal(trial(after,'historical')-trial(after,'custom'), 101);
  const extra = simulate('19','17',true,60);
  assert.equal(trial(extra,'custom')-trial(extra,'historical'), 4);
});
