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

function count(store, date, products) {
  const q = { store, date, policy: 'P2', compare: 'P0', review: true };
  const slots = Array.from({ length: 13 }, () => ({ issued: 0, false: 0, near: 0, missed: 0 }));
  for (const item of reviewIssuedDay(index, q).checks) {
    if (item.decisions[0].reason !== 'ISSUED') continue;
    assert.ok(['FALSE', 'EARLY', 'NEAR'].includes(item.outcome.status));
    slots[item.hour-6].issued++;
    if (item.outcome.status === 'FALSE') slots[item.hour-6].false++;
  }
  // At most eight separate onsets per SKU in a sixteen-hour day. This is
  // internal data for one store. HTTP pages remain limited to 20.
  const { items, counts } = reviewAllocationEpisodes(index, { ...q, filter: 'all', page: 0, size: products * 8 });
  assert.equal(items.length, counts.all);
  for (const { early: [origin], decisions: [decision], start } of items) {
    if (origin?.reason !== 'DEFERRED') continue;
    assert.ok([2,3].includes(start-origin.hour) && decision.reason !== 'EARLY');
    const slot = slots[origin.hour-6];
    if (decision.reason === 'NEAR') slot.near++;
    else slot.missed++;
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
    const products = index.read(store).series.length;
    const days = index.week.map(date => count(store, date, products));
    if (!process.stdout.write(JSON.stringify({ store, days })+'\n')) await once(process.stdout, 'drain');
  }
} finally { index.close(); }
