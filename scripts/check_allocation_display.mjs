// Read published 50K train forecasts only. Verify the relative order users
// see around decision thresholds and the implied budget of every P2 label.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { allocationRates, historicalShare } from '../frontend/src/intelligence/allocationRates.ts';
import { pct } from '../frontend/src/intelligence/format.ts';
import { allocationRoot, study } from '../packages/retail_dashboard/allocation_index.mjs';
import { openPublishedAllocation } from '../packages/retail_dashboard/allocation_api.mjs';
import { createAllocationStream } from '../packages/retail_dashboard/allocation_replay.mjs';

const { values: { group } } = parseArgs({ options: { group: { type: 'string', default: 'retrospective' } } });
assert.ok(['development', 'retrospective'].includes(group));
const code = readFileSync(new URL('../frontend/src/intelligence/allocationRates.ts', import.meta.url), 'utf8');
const displayCodeSha256 = createHash('sha256').update(code.replaceAll('\r\n', '\n')).digest('hex');
const num = label => Number(label.replace(',', '.').replace('%', ''));

function checkPlan({ mass, P2 }, stats) {
  if (P2.fallback) return;
  const total = mass.reduce((a,b) => a+b, 0);
  let cumulative = 0;
  for (const [i, released] of P2.schedule.entries()) {
    const value = (cumulative += mass[i]) / total;
    const old = num(pct(value));
    stats.scheduleSlots++;
    if (old % 10 === 0 && value !== old/100) stats.roundedBoundary++;
    if (Math.ceil(old/10) !== released) stats.wrongImpliedReleases++;
    const shown = historicalShare(mass, i+6, released);
    const implied = shown.startsWith('hơn ') ? num(shown.slice(4))/10 + 1 :
      shown.startsWith('dưới ') ? num(shown.slice(5))/10 : Math.ceil(num(shown)/10);
    if (implied !== released) stats.unresolved++;
  }
}

for (const fold of study.folds[group]) {
  const index = openPublishedAllocation(allocationRoot(), fold);
  const threshold = index.meta.threshold;
  const cutoff = Math.fround(threshold);
  const stats = { fold, foldSha256: index.meta.foldSha256, displayCodeSha256, eligible: 0,
    hiddenBelow: 0, hiddenAbove: 0, exactAtThreshold: 0, hiddenAtP3: 0, p3Deferred: 0,
    scheduleSlots: 0, roundedBoundary: 0, wrongImpliedReleases: 0, unresolved: 0 };
  try {
    for (const { store } of index.stores) {
      if (process.env.RETAIL_JOB_END) assert.ok(Date.now() < Date.parse(process.env.RETAIL_JOB_END) - 3000);
      checkPlan(index.read(store).plans, stats);
      for (const date of index.week) {
        const stream = createAllocationStream(index, { store, date, policy: 'P3' });
        while (stream.cursor < 18) stream.next(({ score }, reason, before, floor) => {
          if (score === null) return;
          stats.eligible++;
          if (score === cutoff) stats.exactAtThreshold++;
          // At one fractional percentage digit, a rounding bin is 0.001 wide.
          if (Math.abs(score-cutoff) > .00101 && Math.abs(score-floor) > .00101) return;
          const old = pct(score);
          if (score !== cutoff && old === pct(cutoff)) stats[score < cutoff ? 'hiddenBelow' : 'hiddenAbove']++;
          if (score !== floor && floor !== cutoff && old === pct(floor)) {
            stats.hiddenAtP3++;
            if (reason === 'DEFERRED') stats.p3Deferred++;
          }
          const shown = allocationRates({ score, decisions: [{ floor: cutoff }, { floor }] }, threshold);
          if (Math.sign(num(shown.score)-num(shown.threshold)) !== Math.sign(score-cutoff) ||
              Math.sign(num(shown.score)-num(shown.floors[1])) !== Math.sign(score-floor)) stats.unresolved++;
        });
      }
    }
    assert.equal(stats.eligible, index.meta.origins);
    console.log(JSON.stringify(stats));
    assert.equal(stats.unresolved, 0);
  } finally { index.close(); }
}
