// Recount the P2 origins exposed by day review, independently of the
// Python trace. Keep the two groups separate, then pair within each hour.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { allocationRoot, studyFolds } from '../packages/retail_dashboard/allocation_index.mjs';
import { openPublishedAllocation } from '../packages/retail_dashboard/allocation_api.mjs';
import { reviewAllocationEpisodes, reviewIssuedDay } from '../packages/retail_dashboard/allocation_replay.mjs';

const { values } = parseArgs({ options: { fold: { type: 'string' } } });
const fold = Number(values.fold);
assert.ok(studyFolds.includes(fold) && String(fold) === values.fold);
const index = openPublishedAllocation(allocationRoot(), fold);

function count(store, date) {
  const q = { store, date, policy: 'P2', compare: 'P0', review: true };
  const slots = Array.from({ length: 13 }, () => ({ issued: 0, false: 0, near: 0, missed: 0 }));
  for (const item of reviewIssuedDay(index, q).checks) {
    if (item.decisions[0].reason !== 'ISSUED') continue;
    assert.ok(['FALSE', 'EARLY', 'NEAR'].includes(item.outcome.status));
    slots[item.hour-6].issued++;
    if (item.outcome.status === 'FALSE') slots[item.hour-6].false++;
  }
  // Keep the same bounded, reason-filtered pages as the review screen.
  for (const kind of ['NEAR', 'MISSED']) {
    const filter = 'A.'+kind+'.DEFERRED';
    const seen = new Set();
    let page = 0, total;
    do {
      const { items, counts } = reviewAllocationEpisodes(index, { ...q, filter, page: page++, size: 20 });
      total ??= counts[filter];
      assert.equal(counts[filter], total);
      assert.equal(items.length, Math.min(20, total - seen.size));
      for (const { product, early: [origin], decisions: [decision], start } of items) {
        const key = product+':'+start;
        assert.ok(!seen.has(key));
        seen.add(key);
        assert.ok(origin?.reason === 'DEFERRED' && [2,3].includes(start-origin.hour));
        assert.equal(decision.reason === 'NEAR', kind === 'NEAR');
        assert.notEqual(decision.reason, 'EARLY');
        const slot = slots[origin.hour-6];
        if (kind === 'NEAR') slot.near++;
        else slot.missed++;
      }
    } while (seen.size < total);
  }
  const vector = Array(10).fill(0);
  for (const slot of slots) {
    const held = slot.near + slot.missed;
    if (!held) continue;
    const bucket = slot.false ? 2 : slot.issued ? 1 : 0;
    vector[bucket] += slot.near;
    vector[3+bucket] += slot.missed;
    vector[6+bucket]++;
    vector[9] += Math.min(held, slot.false);
  }
  return vector;
}

try {
  for (const { store } of index.stores) {
    if (process.env.RETAIL_JOB_END) assert.ok(Date.now() < Date.parse(process.env.RETAIL_JOB_END)-5000);
    const days = index.week.map(date => count(store, date));
    if (!process.stdout.write(JSON.stringify({ store, days })+'\n')) await once(process.stdout, 'drain');
  }
} finally { index.close(); }
