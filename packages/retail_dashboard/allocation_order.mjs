// Retrospective view of the two registered P2 arms. Both admit one frame
// at a time from 06. A different grant can change a later cooldown or budget.
import { advanceAllocation, allocationFrame, checkAllocation as check, startAllocation } from './allocation.mjs';
import { allocationScope } from './allocation_index.mjs';
import { reviewAllocation } from './allocation_review.mjs';

export const orderAnalysis = 'a149e70976b9a35f7eeef7637673f524b293cfcd230311a4395e410fd1cbd23e';

export function reviewOrder(index, { store, date, review, product, hour }) {
  const day = index.week.indexOf(date);
  check(review === true && day >= 0 && index.meta.split === 'train' && index.meta.auxiliary === true);
  const { plans, series } = index.read(store);
  const scope = allocationScope(index.meta, store, date);
  const lookup = new Map(series.map(item => [item.productId, item]));
  if (!lookup.has(product)) return null;
  const states = ['P2', 'P2_EARLY'].map(arm => startAllocation(scope, plans, arm));
  const checks = [];
  let focus = null;
  for (let h = 6; h <= 18; h++) {
    const rows = series.map(item => item.origin(day, h));
    const orders = states.map((state, i) => {
      const frame = allocationFrame(h, rows, i === 1);
      const decisions = new Map();
      advanceAllocation(state, frame, (row, reason, before, floor, rank) => {
        if (rank) decisions.set(row.product, { rank, reason, before, priority: row.priority });
      });
      return decisions;
    });
    for (const row of rows) {
      if (row.score === null || row.score < Math.fround(scope.threshold)) continue;
      const selected = h === hour && row.product === product;
      const decisions = orders.map(m => m.get(row.product));
      const issued = decisions.some(d => d.reason === 'ISSUED');
      if (!issued && !selected) continue;
      const item = { hour: h, product: row.product, score: row.score, early: row.early, decisions };
      if (selected) focus = item;
      if (issued) checks.push(item);
    }
  }
  // Preserve a distinction between a candidate's rank and an actual forecast
  // that spent a slot. A deferred candidate never counts as a false alert.
  const reviewed = checks.map(item => {
    const source = lookup.get(item.product);
    const outcome = reviewAllocation(h => source.stockAt(day, h), item.hour);
    check(outcome.status !== 'PENDING' && outcome.status !== 'INCOMPLETE');
    return { ...item, outcome };
  });
  return { review: true, analysisSha256: orderAnalysis, scope: 'EXPLORATORY_RETROSPECTIVE_ONLY',
    baseline: 'P2', variant: 'P2_EARLY', store, date, product, hour, threshold: scope.threshold,
    modelVersion: scope.modelVersion, modelSha256: scope.modelSha256, foldSha256: scope.foldSha256,
    schedule: plans.P2.schedule, focus, checks: reviewed };
}
