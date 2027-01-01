import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { inventoryRevision } from '../packages/contracts/inventory_source.mjs';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import { recordChange } from '../packages/retail_dashboard/inventory_work_review.mjs';
import { inspectionAccess } from '../packages/retail_dashboard/inventory_inspection_access.mjs';

function client(t) {
  const api = createInventoryQuery();
  t.after(() => api.close());
  return (name, params, status = 200) => {
    const req = api.query(inventoryBase + name + '.json', new URLSearchParams(params).toString());
    assert.equal(req.status, status, name + ' · ' + (req.body.code ?? 'OK'));
    return req.body.data;
  };
}
const present = dataset => existsSync(join(defaultStudy(), dataset + '.json'));
const base = { dataset: 'set-d', store: 'STR-1006', date: '2026-03-21', budget: '10',
  revision: inventoryRevision, index: 'a'.repeat(64), review: '1' };
const route = 'inspection-review';

test('reuse verified inspection handles, revalidate markers and fall back to the full listing on damage', () => {
  const reader = { dataset:base.dataset, sha256:base.index, stores:[{store:base.store,first:base.date}],
    cadence:1, summary:{last:base.date}, unchanged:()=>true };
  let generation = 1, closed = 0, opened = 0;
  const projections = inspectionAccess('synthetic', (_,source) => {
    opened++;
    const stamp = generation;
    return { source:source.sha256, close:()=>{closed++;}, unchanged:()=>stamp === generation,
      at() {
        if (stamp === 3) throw Error('bad frame');
        return { jobs:[] };
      } };
  });
  const prior = projections.proposed(reader, base);
  assert.equal(prior.available,0);
  assert.deepEqual(projections.proposed(reader,base),prior);
  assert.equal(opened,1);
  generation++;
  assert.deepEqual(projections.proposed(reader,base),prior);
  assert.equal(closed,1);
  const index = 'b'.repeat(64);
  assert.notEqual(projections.proposed({...reader,sha256:index},{...base,index}).outputChecksum,prior.outputChecksum);
  assert.equal(opened,3);
  generation++;
  assert.equal(projections.proposed(reader,base),null);
  assert.equal(closed,4);
  assert.equal(projections.proposed(reader,{...base,sku:'SKU'}),null);
  assert.throws(()=>projections.plan(reader,{...base,store:'invalid'}),{code:'STORE_NOT_FOUND'});
  assert.equal(opened,4);
  projections.close();
});

test('require explicit retrospective scope, pinned study and a complete work reference before index access', t => {
  const call = client(t);
  for (const variant of [{ review: '0' }, { dataset: 'set-a' }, { budget: '21' }, { channel: 'CH-1' },
    { q: 'x' }, { work: 'work:0' }, { sku: 'PROD-138995', channel: 'CH-1', snapshot: base.index }]) {
    call(route, { ...base, ...variant }, 400);
  }
  for (const omitted of ['review', 'index', 'budget', 'revision', 'store', 'date']) {
    const params = { ...base };
    delete params[omitted];
    call(route, params, 400);
  }
  call('work-queue', base, 400);
  assert.equal(recordChange(null, null), 'MISSING');
  assert.equal(recordChange('ref1', null), 'MISSING');
  assert.equal(recordChange(null, 'ref1'), 'FIRST_AFTER_GAP');
  assert.equal(recordChange('ref1', 'ref1'), 'SAME_RECORD');
  assert.equal(recordChange('ref1', 'ref2'), 'OTHER_RECORD');
});

test('the review follows the unfiltered budget prefix and distinguishes a new day from a new interval', {
  skip: !present('set-d') && 'External Set D partition required',
}, t => {
  const call = client(t);
  const { index } = call('stores', { dataset: 'set-d' });
  const { review, ...scope } = { ...base, index };
  const fromFrame = call(route, { ...scope, review });
  const before = call('work-queue', { ...scope, size: '20' });
  const result = call(route, { ...scope, review });
  assert.deepEqual(fromFrame,result);
  const { outputChecksum, ...payload } = result;
  assert.equal(outputChecksum, evidenceChecksum(payload));
  assert.equal(result.rows.length, 10);
  assert.deepEqual(result.rows.map(r => r.sku), before.items.slice(0, 10).map(r => r.productId));
  assert.deepEqual(call(route, { ...scope, budget: '5', review }).rows, result.rows.slice(0, 5));
  const larger = call(route, { ...scope, budget: '20', review });
  assert.equal(larger.rows.length, 20);
  assert.deepEqual(larger.rows.slice(0, 10), result.rows);
  assert.ok(Buffer.byteLength(JSON.stringify(larger)) < 500 * 1024);
  assert.equal(result.horizons[2].counts.sameRecord, 10);
  const address = { ...scope, sku: 'PROD-138995', channel: 'CH-1' };
  const ticket = call('inspection', address);
  const q = { ...address, review, snapshot: ticket.snapshot, work: ticket.review.workItemId };
  const item = call(route, q);
  assert.equal(item.rows[0].rank, 30);
  assert.equal(item.rows[0].stock, -2);
  assert.ok(item.rows[0].days.every(d => d.sameDue && d.check.status === 'OPEN' && d.change === 'SAME_RECORD' &&
    d.stock === -2 && d.snapshot !== ticket.snapshot && d.check.workItemId !== q.work));
  for (const mismatch of [{ snapshot: base.index }, { work: 'work:' + 'b'.repeat(32) },
    { date: '2026-03-22' }, { sku: 'PROD-100357' }, { index: base.index }, { channel: '-' }]) {
    call(route, { ...q, ...mismatch }, 409);
  }
  assert.deepEqual(call('work-queue', { ...scope, size: '20' }), before);
  assert.deepEqual(call('inspection', address), ticket);
  assert.deepEqual(call(route, q), item);
  assert.ok(!JSON.stringify(before).includes('sameDue'));
});

test('unknown days stay unknown and a first balance after a gap is not a measured change', {
  skip: !present('set-d') && 'External Set D partition required',
}, t => {
  const call = client(t);
  const { index } = call('stores', { dataset: 'set-d' });
  const report = call(route, { ...base, date: '2026-01-16', index });
  const row = report.rows[0];
  assert.equal(row.sku, 'PROD-100435');
  assert.equal(row.record, null);
  assert.ok(row.days.slice(0, 6).every(p => p.change === 'MISSING' && p.stock === null && !p.sameDue));
  assert.equal(row.days[6].change, 'FIRST_AFTER_GAP');
  assert.equal(row.days[6].stock, 1);
  assert.equal(row.days[6].check, null);
  assert.equal(report.completion, 'UNVERIFIED');
  assert.equal(report.realActions, false);
});

test('separate rows with unchanged stock, monitored work and right-censoring at the Set C boundary', {
  skip: !present('set-c') && 'External Set C partition required',
}, t => {
  const call = client(t);
  const { last, index } = call('stores', { dataset: 'set-c' });
  const q = { ...base, index, dataset: 'set-c', store: 'STR-006', date: '2025-02-04' };
  const [row] = call(route, q).rows;
  assert.equal(row.stock, 2);
  assert.ok(row.days.every(d => d.change === 'OTHER_RECORD' && d.stock === 2 && d.sameDue));
  const end = call(route, { ...q, date: last, store: 'STR-016' });
  assert.equal(end.available, 0);
  assert.ok(end.horizons.every(h => h.censored && h.counts === null));
  const partial = call(route, { ...q, date: '2026-04-18', store: 'STR-016' });
  assert.deepEqual(partial.horizons.map(r => r.censored), [false, true, true]);
  assert.ok(partial.rows.every(r => r.days.length === 2 && r.days.at(-1).day === last));
  const { review, ...key } = { ...q, store: 'STR-010', sku: 'PROD-0000148', channel: '-', date: '2025-07-26' };
  const ticket = call('inspection', key);
  const monitored = call(route, { ...key, review, snapshot: ticket.snapshot, work: ticket.review.workItemId });
  assert.equal(monitored.rows[0].rank, null);
  assert.equal(monitored.rows[0].check.due, false);
  assert.equal(monitored.rows[0].days[0].check.reason, 'INVENTORY_DROP_UNEXPLAINED');
  assert.equal(monitored.rows[0].days[0].sameDue, false);
});
