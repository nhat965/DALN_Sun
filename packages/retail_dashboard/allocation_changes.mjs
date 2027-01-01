// Only for a historical review. Pair early hits by first onset, false
// positives by exact origin. A later outage must never rescue a false issue.
import { checkAllocation as check, K } from './allocation.mjs';
import { allocationScope, study } from './allocation_index.mjs';
import { reviewedStore } from './allocation_findings.mjs';
import { reviewIssuedDay } from './allocation_replay.mjs';

export const changeKinds = Object.freeze(['earlyGain', 'earlyLoss', 'falseSaved', 'falseAdded']);

function dailyChanges(checks, date, modelVersion) {
  const items = [];
  for (const { product, hour, decisions, outcome } of checks) {
    const [a, b] = decisions.map(x => x.reason === 'ISSUED');
    if (a === b || outcome.status === 'NEAR') continue;
    const early = outcome.status === 'EARLY';
    check(early || outcome.status === 'FALSE');
    const onset = early ? hour + outcome.lead : null;
    const otherSide = a ? 1 : 0;
    const other = early && checks.find(x => x.product === product &&
      x.decisions[otherSide].reason === 'ISSUED' && x.outcome.lead > 0 && x.hour + x.outcome.lead === onset);
    if (other && other.outcome.status === 'EARLY') continue;
    const kind = early ? (b ? 'earlyGain' : 'earlyLoss') : (b ? 'falseAdded' : 'falseSaved');
    const otherReason = decisions[otherSide].reason;
    check(['COOLDOWN','EXHAUSTED','DEFERRED'].includes(otherReason));
    items.push({ kind, date, modelVersion, product, hour, onset, used: decisions[1-otherSide].after,
      otherReason, nearHour: other ? other.hour : null });
  }
  return items;
}

export function storeChanges(root, folds, getIndex, group, { store, policy, compare, review }) {
  check(review === true && policy !== compare);
  const sealed = reviewedStore(root, folds, group, store);
  const cases = Object.fromEntries(changeKinds.map(kind => [kind, []]));
  const totals = [policy, compare].map(() => ({ issued: 0, early: 0, near: 0, false: 0 }));
  let days = 0;
  for (const fold of study.folds[group]) {
    const index = getIndex(fold);
    check(index.meta.split === 'train' && index.meta.fold === fold && index.week.length === 7);
    for (const date of index.week) {
      const day = reviewIssuedDay(index, { store, date, policy, compare, review });
      const { modelVersion } = allocationScope(index.meta, store, date);
      for (const item of dailyChanges(day.checks, date, modelVersion)) cases[item.kind].push(item);
      for (const [i, entry] of day.totals.entries()) {
        check(entry.used <= K && entry.counts.INCOMPLETE === 0);
        totals[i].issued += entry.used;
        totals[i].early += entry.counts.EARLY;
        totals[i].near += entry.counts.NEAR;
        totals[i].false += entry.counts.FALSE;
      }
      days++;
    }
  }
  // Reconcile against Python's independently published store table before
  // exposing any example, including when one policy issued nothing.
  const [a, b] = [policy, compare].map(id => sealed.policies.find(x => x.policy === id));
  const counts = Object.fromEntries(changeKinds.map(k => [k, cases[k].length]));
  check(sealed.days === days && [a,b].every((row,i) =>
    Object.entries(totals[i]).every(([metric,n]) => row[metric] === n)) &&
    counts.earlyGain - counts.earlyLoss === b.early - a.early &&
    counts.falseAdded - counts.falseSaved === b.false - a.false);
  return { cases, counts, days };
}
