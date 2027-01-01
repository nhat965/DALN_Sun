import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { shiftDay } from '../packages/contracts/inventory_source.mjs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import { defaultStudy } from '../packages/retail_dashboard/inventory_store.mjs';
import { openInventory } from '../packages/dataset_manifest/inventory_reader.mjs';
import { openQueueView, queueViews } from '../packages/retail_dashboard/inventory_queue_view.mjs';
import { rotateWeek } from '../packages/retail_dashboard/inventory_rotation.mjs';

function frame(n, count = 16) {
  const jobs = Array.from({ length: count }, (_, i) => ({ rank: i+1, productId: String(i+1).padStart(2,'0'),
    channelId: 'CH-1', action: 'VERIFY_STOCK_LEVEL', reason: 'OUT_OF_STOCK_OBSERVED', shortfallShare: null,
    priority: 'HIGH', issues: [], inventoryStatus: 'OUT_OF_STOCK_OBSERVED', onHand: 0, sales: null, threshold: null }));
  return { date: shiftDay('2026-03-16', n), jobs };
}

test('rotation retains every new default proposal, never twice defers a repeated case, and is prefix-stable', () => {
  const frames = Array.from({ length: 7 }, (_, n) => frame(n));
  const before = structuredClone(frames);
  const series = rotateWeek(frames, 5);
  assert.equal(series.slots, 35);
  assert.deepEqual(series.days.map(d => d.changes.length), [0,5,0,5,0,1,0]);
  assert.equal(series.days.at(-1).original.cases, 5);
  assert.equal(series.days.at(-1).proposed.cases, 16);
  assert.deepEqual(frames, before);
  frames[5].jobs = [];
  assert.deepEqual(rotateWeek(frames,5).days.slice(0,5), series.days.slice(0,5));
  assert.deepEqual(rotateWeek(frames.slice(0,3),5).days, series.days.slice(0,3));
  assert.equal(rotateWeek(frames,5).days[6].changes.length, 0);
  assert.throws(() => rotateWeek([frame(6),frame(7)],5));
  assert.throws(() => rotateWeek([frame(0),frame(2)],10));
  assert.throws(() => rotateWeek([frame(0)],7));
});

test('guarded cannot trade away changed evidence, a different action, or an unknown share for zero', () => {
  const yesterday = frame(0);
  const day = frame(1);
  day.jobs[0].sales = 0;
  day.jobs[1].issues = ['ZERO_ON_HAND_WITH_SALES'];
  day.jobs[2].action = 'REVIEW_REPLENISHMENT';
  day.jobs[3].threshold = 8;
  day.jobs[5].shortfallShare = 0;
  day.jobs[6].action = 'REVIEW_REPLENISHMENT';
  day.jobs[7].reason = 'REPEATED_STOCKOUT';
  day.jobs[8].priority = 'MEDIUM';
  const trace = rotateWeek([yesterday, day],5);
  assert.deepEqual(trace.days[1].changes, [{ repeated: day.jobs[4], added: day.jobs[9] }]);
  assert.equal(rotateWeek([yesterday,day],5,'spread').days[1].changes.length, 4);
  assert.equal(rotateWeek([yesterday,day],20).days[1].changes.length, 0);
});

test('daily tie comparison disallows user-written observations, weekly data and future labels', t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const get = q => api.query(inventoryBase + 'queue-comparison.json',q);
  const params = 'dataset=set-d&store=STR-1006&date=2026-03-21';
  for (const arg of ['&review=1','&sku=PROD-138995','&action=test','&budget=0','&budget=10&budget=5']) {
    assert.equal(get(params + arg).status, 400);
  }
  assert.equal(get(params.replace('set-d','set-a')).status, 400);
});

test('Set D paired display preserves the actual work queue and historical decision at both sides of the boundary',
  { skip: !existsSync(join(defaultStudy(), 'set-d.json')) && 'External Set D index required' }, t => {
    const api = createInventoryQuery();
    t.after(() => api.close());
    const read = (route, more = '') => {
      const r = api.query(inventoryBase + route + '.json', 'dataset=set-d&store=STR-1006&date=2026-03-21' + more);
      assert.equal(r.status, 200);
      return r.body.data;
    };
    const before = read('work-queue', '&size=50');
    const replay = read('queue-comparison');
    assert.equal(replay.status, 'SIMULATION_ONLY');
    assert.equal(replay.assigned, false);
    assert.equal(replay.from, '2026-03-16');
    assert.equal(replay.slots, 60);
    const row = replay.days.at(-1);
    assert.equal(row.original.cases, 10);
    assert.equal(row.proposed.cases, 40);
    assert.equal(row.due, before.counts.due);
    for (const x of Object.values(row.changes[0])) {
      assert.equal(before.items[x.rank-1].productId, x.productId);
      const state = read('replay', '&sku=' + x.productId + '&channel=' + x.channelId);
      assert.equal(state.decision.action, x.action);
      assert.equal(state.decision.reasonCode, x.reason);
      assert.equal(state.workItem.ownerGroup, null);
      assert.equal(state.workItem.status, 'OPEN');
    }
    assert.deepEqual(read('work-queue', '&size=50'), before);
  });

test('each ordered store-day frame from the current builder matches the recorded study, including empty days',
  { skip: ['set-c','set-d'].some(key => !existsSync(join(defaultStudy(), 'queue-' + key + '.json'))) &&
      'Requires optional external due-work indexes' }, () => {
    const reference = JSON.parse(readFileSync(new URL(
      '../reports/tasks/inventory_digital_twin_v1/queue_rotation.json', import.meta.url), 'utf8')).results;
    for (const dataset of ['set-c', 'set-d']) {
      const expected = reference[dataset];
      const reader = openInventory(dataset);
      let view;
      try {
        assert.equal(reader.sha256, expected.source);
        view = openQueueView(defaultStudy(), reader);
        const hash = createHash('sha256');
        let days = 0, jobs = 0;
        for (const { store, first } of reader.stores) {
          for (let day = first; day <= reader.summary.last; day = shiftDay(day, 1)) {
            const frame = view.at(store, day);
            hash.update(JSON.stringify([store, frame]));
            days++;
            jobs += frame.jobs.length;
          }
        }
        assert.ok(reader.unchanged() && view.unchanged());
        assert.equal(days, expected.days);
        assert.equal(jobs, expected.jobs);
        assert.equal(hash.digest('hex'), expected.orderedInput);
      } finally { view?.close(); reader.close(); }
    }
  });

test('optional C and D queues replay identically to fresh work lists without any derived index',
  { skip: ['set-c','set-d'].some(key => !existsSync(join(defaultStudy(), 'queue-' + key + '.json'))) &&
      'Requires optional external due-work indexes' }, t => {
    const indexed = queueViews(defaultStudy());
    const live = queueViews(join(defaultStudy(), 'absent-projection'));
    t.after(() => { indexed.close(); live.close(); });
    for (const [dataset, store] of [['set-c','STR-016'], ['set-d','STR-1006']]) {
      const reader = openInventory(dataset);
      try {
        const q = { store, date: '2026-03-22', budget: '10' };
        const { view, ...actual } = indexed.compare(reader, q);
        const { view: fallback, ...rebuilt } = live.compare(reader, q);
        assert.match(view, /^[0-9a-f]{64}$/);
        assert.equal(fallback, null);
        assert.deepEqual(actual, rebuilt);
        assert.equal(actual.days.length, 7);
        const cutoff = indexed.compare(reader, { ...q, date: '2026-03-19' });
        assert.deepEqual(actual.days.slice(0,4), cutoff.days);
      } finally { reader.close(); }
    }
  });
