// Export only count vectors for the Python timing cross-check. Each vector
// covers one policy, one day and all SKUs in the store, using the UI reader.
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { once } from 'node:events';
import { allocationRoot, studyFolds } from '../packages/retail_dashboard/allocation_index.mjs';
import { openPublishedAllocation } from '../packages/retail_dashboard/allocation_api.mjs';
import { reviewAllocationEpisodes, reviewIssuedDay } from '../packages/retail_dashboard/allocation_replay.mjs';

const { values } = parseArgs({ options: { fold: { type: 'string' } } });
const fold = Number(values.fold);
assert.ok(studyFolds.includes(fold) && String(fold) === values.fold);
const index = openPublishedAllocation(allocationRoot(), fold);
const causes = ['NO_WINDOW', 'BELOW_THRESHOLD', 'COOLDOWN', 'EXHAUSTED', 'DEFERRED'];
const follow = ['NEXT_SLOT', 'LATER', 'TO_CLOSE', 'CLOSED', 'UNKNOWN'];

function pair(store, date, policy, compare) {
  const q = { store, date, policy, compare, review: true, filter: 'all', size: 1, page: 0 };
  const { counts } = reviewAllocationEpisodes(index, q);
  const { checks, totals } = reviewIssuedDay(index, q);
  return totals.map(({ counts: actual }, i) => {
    const before = outcome => causes.map(code => counts[[i ? 'B' : 'A',outcome,code].join('.')]);
    const near = before('NEAR'), missed = before('MISSED');
    const issued = checks.filter(x => x.decisions[i].reason === 'ISSUED');
    const tails = follow.map(value => issued.filter(x => x.followUp === value).length);
    const total = a => a.reduce((s,n) => s+n,0);
    assert.equal(total(near), actual.NEAR);
    assert.equal(total(tails), actual.FALSE);
    assert.equal(total(missed) + actual.EARLY + actual.NEAR, counts.all - counts.unreachable);
    return [actual.EARLY, ...near, ...missed, ...tails];
  });
}

try {
  for (const { store } of index.stores) {
    if (process.env.RETAIL_JOB_END) assert.ok(Date.now() < Date.parse(process.env.RETAIL_JOB_END)-5000);
    const days = index.week.map(date => [...pair(store,date,'P0','P1'), ...pair(store,date,'P2','P3')]);
    if (!process.stdout.write(JSON.stringify({ store, days })+'\n')) await once(process.stdout,'drain');
    if ((store+1) % 200 === 0) console.error('d'+fold, store+1, 'stores checked for timing');
  }
} finally { index.close(); }
