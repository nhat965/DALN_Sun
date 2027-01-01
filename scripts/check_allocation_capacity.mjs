import assert from 'node:assert/strict';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { openPublishedAllocation } from '../packages/retail_dashboard/allocation_api.mjs';
import { reviewCapacity } from '../packages/retail_dashboard/allocation_capacity.mjs';
import { allocationRoot, studyFolds } from '../packages/retail_dashboard/allocation_index.mjs';

const { values } = parseArgs({ options: { fold: { type: 'string' } } });
const fold = Number(values.fold);
assert.ok(studyFolds.includes(fold) && String(fold) === values.fold);
const index = openPublishedAllocation(allocationRoot(), fold);
try {
  for (const { store } of index.stores) {
    if (process.env.RETAIL_JOB_END) assert.ok(Date.now() < Date.parse(process.env.RETAIL_JOB_END) - 5000);
    const days = index.week.map(date => {
      const { latest, P0, P1, P2 } = reviewCapacity(index, { store, date, review: true });
      return [...latest, P0, P1, P2];
    });
    if (!process.stdout.write(JSON.stringify({ store, days })+'\n')) await once(process.stdout, 'drain');
  }
} finally { index.close(); }
