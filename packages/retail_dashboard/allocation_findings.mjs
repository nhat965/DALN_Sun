// All aggregate and event outcomes, including the LT transfer, are only
// reachable from an explicit postmortem query. Never attach them to replay.
import { lstatSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { checkAllocation as check, policies } from './allocation.mjs';
import { protocolSha256, selectorSha256, study, transferSha256 } from './allocation_index.mjs';
import { readPublicJson } from './retail_history.mjs';

export function verifiedSummary(root, descriptor, expectedName) {
  const file = path.join(root, expectedName);
  const stat = lstatSync(file);
  check(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 500000 && stat.size === descriptor.bytes &&
    descriptor.name === expectedName);
  const buffer = readFileSync(file);
  check(createHash('sha256').update(buffer).digest('hex') === descriptor.sha256);
  return buffer;
}

function storeTable(root, group, result) {
  const rows = verifiedSummary(root, result.storeTable, group + '-stores.csv').toString('utf8').trim().split('\n');
  check(rows.length === 899);
  const keys = rows[0].split(',');
  return { rows, keys };
}

function storeResult({ rows, keys }, result, store) {
  const values = rows[store+1].split(',').map(Number);
  check(values.length === keys.length && values.every(n => Number.isSafeInteger(n) && n >= 0));
  const s = Object.fromEntries(keys.map((key, i) => [key, values[i]]));
  check(s.store === store && s.storeDays === 7 * result.weeks.length);
  return { store, days: s.storeDays, products: s.catalog, both: s.both, p2Only: s.p2Only,
    p0Only: s.p0Only, neither: s.neither, policies: policies.map(policy => {
      const [issued, early, near, falseCount, exhausted] =
        ['issued', 'early', 'near', 'false', 'exhausted'].map(k => s[policy + '_' + k]);
      check(issued === early + near + falseCount && issued <= 10 * s.storeDays);
      return { policy, issued, early, near, false: falseCount, exhausted };
    }) };
}

export function reviewedStore(root, folds, group, store) {
  const result = studyResult(root, folds, group);
  return storeResult(storeTable(root, group, result), result, store);
}

// Keep each missed episode in exactly one bucket. Decisions to defer at
// individual hours are not misses if a later check reaches that episode.
function outcomeSummary(result) {
  const { policies: all, paired, bootstrap } = result.combined;
  const { reachable, allEpisodes, opening, noOrigin, notFirst, incompleteEpisodes } = all.P0;
  const days = all.P0.storeDays;
  check(bootstrap.unit === 'store' && bootstrap.seed === study.seed &&
    bootstrap.resamples === study.metrics.resamples && bootstrap.storeDays === days &&
    days === (result.population === 'transfer' ? 982 : 898) * 7 * result.weeks.length &&
    reachable + opening + noOrigin + notFirst + incompleteEpisodes === allEpisodes &&
    paired.both + paired.neither + paired.p2Only + paired.p0Only === reachable &&
    paired.both + paired.p2Only === all.P2.hits && paired.both + paired.p0Only === all.P0.hits);
  const summary = policies.map(policy => {
    const x = all[policy];
    const { below, cooldown, deferred, exhausted } = x.miss;
    check(x.storeDays === days && x.reachable === reachable && x.allEpisodes === allEpisodes &&
      x.issued === x.early + x.near + x.false && x.issued <= 10*days &&
      x.hits === x.early + x.near && x.missedReachable === reachable - x.hits &&
      [below,cooldown,deferred,exhausted].every(n => Number.isSafeInteger(n) && n >= 0) &&
      below + cooldown + deferred + exhausted === x.missedReachable);
    const comparison = policy === 'P0' ? null : bootstrap.contrasts[policy+'-P0'];
    if (policy !== 'P0') check(['early','false'].every(k => comparison[k].delta === x[k] - all.P0[k] &&
      comparison[k].perDay === comparison[k].delta / days && comparison[k].ci95[0] <= comparison[k].ci95[1]));
    return { policy, days, issued: x.issued, early: x.early, near: x.near, false: x.false,
      precision: x.precision, recall: x.reachableRecall, budgetMiss: exhausted,
      missed: x.missedReachable, below, cooldown, deferred, idleDays: x.idleDays,
      medianExhaustedHour: x.medianExhaustedHour,
      versusP0: comparison && { early: comparison.early, false: comparison.false } };
  });
  return { paired, summary, coverage: { allEpisodes, reachable, opening, noOrigin, notFirst, incompleteEpisodes },
    delta: summary[2].versusP0 };
}

// Compare issuance at the origin, not at the onset. Read only the sealed
// aggregate for this population. No SKU or store joins across releases.
function hourlyReview(root, result) {
  const slice = JSON.parse(verifiedSummary(root, result.slices, result.population + '-slices.json'));
  const { first, fields, hourArmCounts } = slice.origin;
  const metrics = ['issued', 'early', 'near', 'false'];
  check(first === 6 && hourArmCounts.length === 13 && fields.length === 4 && fields.every((k,i) => k === metrics[i]));
  return policies.map((policy, arm) => {
    check(slice.arms[arm] === policy);
    const stats = result.combined.policies[policy];
    const slots = hourArmCounts.map((row, i) => {
      const counts = row[arm];
      check(counts.length === 4 && counts.every(v => Number.isSafeInteger(v) && v >= 0) &&
        counts[0] === counts[1] + counts[2] + counts[3]);
      const [issued, early, near, wrong] = counts;
      return { hour: first + i, issued, early, near, false: wrong };
    });
    check(stats.overBudget === 0 && stats.duplicates === 0 && stats.incompleteWork === 0 &&
      metrics.every(k => slots.reduce((sum, x) => sum + x[k], 0) === stats[k]));
    return { policy, slots, fullDays: stats.fullDays, fullBy12: stats.exhaustedBy12 };
  });
}

function transferResult(root) {
  let once;
  try {
    once = readPublicJson(root, 'lt-once.json');
    const locked = readPublicJson(root, 'lt-lock.json');
    const registered = JSON.parse(readFileSync(new URL('../../reports/tasks/retail_alert_policy_v2/lt_lock.json', import.meta.url)));
    check(evidenceChecksum(registered) === evidenceChecksum(locked) && once.inputSha256 === locked.inputSha256 &&
      once.modelSha256 === locked.modelSha256 && locked.transferSha256 === transferSha256 &&
      locked.protocolSha256 === protocolSha256 && locked.selectorSha256 === selectorSha256);
    const result = JSON.parse(verifiedSummary(root, once.results, 'transfer-results.json'));
    const [week] = result.weeks;
    check(result.population === 'transfer' && result.scope === 'TEMPORAL_TRANSFER' && result.weeks.length === 1 &&
      week.fold === 'lt' && week.foldSha256 === once.foldSha256 && week.modelSha256 === locked.modelSha256 &&
      result.protocolSha256 === protocolSha256 && week.protocolSha256 === protocolSha256 &&
      week.threshold === locked.threshold && week.selectorSha256 === selectorSha256 &&
      week.primarySha256 === locked.primarySha256 && week.mismatches === 0 &&
      week.dataSha256 === locked.quality.eval.sha256 && week.firstDate === locked.quality.eval.windowStart);
    return { status: 'AVAILABLE', days: result.combined.policies.P0.storeDays, stores: week.cohort.scoredStores,
      source: locked.scoreNamespace, protocolSha256: locked.transferSha256, primarySha256: locked.primarySha256,
      threshold: week.threshold, start: week.firstDate, ...outcomeSummary(result), hourly: hourlyReview(root, result) };
  } catch (e) { return { status: !once && e.code === 'ENOENT' ? 'NOT_RUN' : 'UNAVAILABLE' }; }
}

function studyResult(root, folds, group) {
  const publication = folds.get(study.folds[group][0]).publication;
  const result = JSON.parse(verifiedSummary(root, publication.review, group + '-results.json'));
  check(result.population === group && result.protocolSha256 === protocolSha256 &&
    result.scope === 'RETROSPECTIVE_ONLY' && result.weeks.length === study.folds[group].length &&
    result.weeks.every((w, i) => w.fold === study.folds[group][i] && w.mismatches === 0 &&
      w.foldSha256 === folds.get(w.fold)?.meta.foldSha256 && w.selectorSha256 === selectorSha256));
  return result;
}

export function allocationFindings(root, folds, store, group) {
  const result = studyResult(root, folds, group);
  const examples = Object.entries(result.examples).map(([kind, x]) => {
    check(['saved', 'lost', 'near'].includes(kind) && study.folds[group].includes(x.fold));
    const hour = x.policies[kind === 'lost' ? 'P0' : 'P2'].hour;
    return { kind, store: x.store, product: x.product, date: x.date, hour, onset: x.onset };
  });
  const storeReview = storeResult(storeTable(root, group, result), result, store);
  return { group, examples, storeReview, hourly: hourlyReview(root, result),
    transfer: transferResult(root), ...outcomeSummary(result) };
}

export const storeCohorts = Object.freeze(['all', 'small', 'medium', 'large', 'external']);
const inGroup = (key, store, products) => ({
  all: true, small: products <= 40, medium: products > 40 && products <= 70,
  large: products > 70, external: store % 11 === 0 && store % 13 !== 3,
})[key];

// A cell represents the signs of two paired changes over the same days.
// Rows: early up/equal/down. Columns: false down/equal/up. Filtering is
// strictly post hoc and does not change admission, thresholds or budgets.
export function compareStores(root, folds, group, { policy, compare, cohort, cell, size, page }) {
  const result = studyResult(root, folds, group);
  const table = storeTable(root, group, result);
  const a = policies.indexOf(policy), b = policies.indexOf(compare);
  check(a !== b && a >= 0 && b >= 0 && storeCohorts.includes(cohort));
  const counts = Array(9).fill(0);
  const rows = [];
  const totals = [0, 0, 0, 0];
  const days = 7 * result.weeks.length;
  for (let store = 0; store < 898; store++) {
    const entry = storeResult(table, result, store);
    if (!inGroup(cohort, store, entry.products)) continue;
    const first = entry.policies[a], second = entry.policies[b];
    const early = second.early - first.early;
    const unwanted = second.false - first.false;
    const index = (1 - Math.sign(early)) * 3 + 1 + Math.sign(unwanted);
    counts[index]++;
    totals[0] += first.early;
    totals[1] += second.early;
    totals[2] += first.false;
    totals[3] += second.false;
    if (cell === null || cell === index) {
      rows.push({ store, products: entry.products, early, false: unwanted, cell: index });
    }
  }
  const n = counts.reduce((x,y) => x+y);
  const expected = cohort === 'all' ? result.combined.policies : result.combined.groups[cohort].policies;
  check(n * days === expected[policy].storeDays &&
    totals.every((v,i) => v === expected[i%2 ? compare : policy][i < 2 ? 'early' : 'false']));
  rows.sort((x,y) => Math.abs(y.early) - Math.abs(x.early) || Math.abs(y.false) - Math.abs(x.false) || x.store-y.store);
  return { review: true, group, days, policy, compare, cohort, cell, size, page, counts, stores: n,
    deltaEarly: totals[1] - totals[0], deltaFalse: totals[3] - totals[2],
    total: rows.length, items: rows.slice(page*size, (page+1)*size) };
}
