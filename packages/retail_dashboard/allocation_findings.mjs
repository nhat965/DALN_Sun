// All aggregate and event outcomes, including the LT transfer, are only
// reachable from an explicit postmortem query. Never attach them to replay.
import { lstatSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { checkAllocation as check, policies } from './allocation.mjs';
import { protocolSha256, selectorSha256, study, transferSha256 } from './allocation_index.mjs';
import { capacitySpec } from './allocation_capacity.mjs';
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

// Optional, post-hoc 50K summary. Never join transfers, use outcomes as
// admission features, or require a new export for an existing v2 replay.
const loadSpec = 'e8e7e51547f8ad1ef41b658f5c96f35f9524770e72f444c8a2d1ade8d6af4673';
const strata = ['atMostK', 'oneToTwoK', 'overTwoK'];
export function priorLoadReview(root, result, original) {
  let ref;
  try {
    const group = result.population;
    check(['development', 'retrospective'].includes(group));
    ref = readPublicJson(root, group + '-prior-load-ref.json');
    const { checksum, ...binding } = ref;
    check(checksum === evidenceChecksum(binding) && ref.analysisSha256 === loadSpec &&
      evidenceChecksum(ref.source) === evidenceChecksum(original));
    const report = JSON.parse(verifiedSummary(root, ref.summary, group + '-prior-load.json'));
    check(report.schemaVersion === 'retail.allocation.prior-load.v1' &&
      report.scope === 'EXPLORATORY_RETROSPECTIVE_ONLY' && report.group === group && report.stores === 898 &&
      report.analysisSha256 === loadSpec && report.protocolSha256 === protocolSha256 &&
      report.selectorSha256 === selectorSha256 && evidenceChecksum(report.source) === evidenceChecksum(original) &&
      report.seed === study.seed && report.samples === study.metrics.resamples &&
      report.weeks.length === result.weeks.length && report.weeks.every((week,i) =>
        week.fold === result.weeks[i].fold && week.foldSha256 === result.weeks[i].foldSha256));
    const { P0, P2 } = result.combined.policies;
    const { switchingStores, bins } = report.combined;
    check(Number.isSafeInteger(switchingStores) && switchingStores >= 0 && switchingStores <= 898);
    const rows = strata.map(key => {
      const { storeDays: days, stores, counts, rates, ci95 } = bins[key];
      const full = counts.P0Full;
      check([days, stores, full].every(Number.isSafeInteger) && stores >= 30 && stores <= 898 &&
        days >= 7*stores && days <= 7*stores*report.weeks.length && days%7 === 0 &&
        full >= 0 && full <= days && rates.P0Full === full/days);
      const change = name => {
        const delta = counts['P2-P0'][name], perDay = rates['P2-P0'][name];
        const range = ci95['P2-P0'][name];
        check(Number.isSafeInteger(delta) && perDay === delta/days && Math.abs(perDay) <= 10 &&
          Array.isArray(range) && range.length === 2 && range.every(n => Number.isFinite(n) && Math.abs(n) <= 10) &&
          range[0] <= range[1]);
        return { delta, perDay, ci95: range };
      };
      return { key, days, stores, full, early: change('early'), false: change('false') };
    });
    check(rows.reduce((n,x) => n+x.days, 0) === P0.storeDays && rows.reduce((n,x) => n+x.full, 0) === P0.fullDays &&
      ['early','false'].every(k => rows.reduce((n,x) => n+x[k].delta, 0) === P2[k] - P0[k]));
    return { status: 'AVAILABLE', scope: report.scope, analysisSha256: loadSpec, sha256: ref.summary.sha256,
      switchingStores, rows };
  } catch (error) {
    return { status: !ref && error.code === 'ENOENT' ? 'NOT_RUN' : 'UNAVAILABLE' };
  }
}

const timingSpec = '67d6a61d70dd647948d9dfa97c1971438ad2a212f8979c5b064a455cb1c6cfb7';
const earlyReasons = ['NO_WINDOW', 'BELOW_THRESHOLD', 'COOLDOWN', 'EXHAUSTED', 'DEFERRED'];
const timingKeys = { near: earlyReasons, missed: earlyReasons, false: ['NEXT_SLOT','LATER','TO_CLOSE','CLOSED','UNKNOWN'] };

// Publish only complete, checked 50K groups. The one-shot transfer is never
// opened here, even when it is visible in other parts of the comparison.
export function timingReview(root, result, original) {
  try {
    const { population: group, weeks } = result;
    check(['development','retrospective'].includes(group) && weeks.length === study.folds[group].length);
    const rows = policies.map(policy => ({ policy, near: {}, missed: {}, false: {} }));
    const receipts = [];
    for (const [i,week] of weeks.entries()) {
      check(study.folds[group][i] === week.fold);
      const { checksum, ...evidence } = readPublicJson(root, 'd'+week.fold+'-timing.json');
      const { inputSha256, measuredDays, compared, mismatches, dailySha256, policies: counts, ...binding } = evidence;
      check(checksum === evidenceChecksum(evidence) && inputSha256 === evidenceChecksum(binding) &&
        binding.schemaVersion === 'retail.allocation.timing.v1' && binding.scope === 'EXPLORATORY_RETROSPECTIVE_ONLY' &&
        binding.analysisSha256 === timingSpec && binding.protocolSha256 === protocolSha256 &&
        binding.selectorSha256 === selectorSha256 && binding.group === group &&
        ['fold','foldSha256','traceSha256','modelSha256'].every(k => binding[k] === week[k]) &&
        evidenceChecksum(binding.source) === evidenceChecksum(original) &&
        measuredDays === 898*7 && compared === measuredDays*4*16 && mismatches === 0 &&
        [binding.codeSha256,dailySha256].every(s => /^[a-f0-9]{64}$/.test(s)));
      receipts.push(checksum);
      const qualifying = rows.map(row => {
        const totals = week.policies[row.policy];
        const item = counts[row.policy];
        check(item.early === totals.early);
        let eligible = totals.early;
        for (const [key, names] of Object.entries(timingKeys)) {
          let sum = 0;
          for (const name of names) {
            const n = item[key][name];
            check(Number.isSafeInteger(n) && n >= 0);
            sum += n;
            row[key][name] = (row[key][name] ?? 0) + n;
            if (key !== 'false' && ['COOLDOWN','EXHAUSTED','DEFERRED'].includes(name)) eligible += n;
          }
          check(sum === totals[key === 'missed' ? 'missedReachable' : key]);
        }
        return eligible;
      });
      check(qualifying.every(n => n === qualifying[0]));
    }
    return { status: 'AVAILABLE', scope: 'EXPLORATORY_RETROSPECTIVE_ONLY', analysisSha256: timingSpec, receipts, rows };
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'NOT_RUN' : 'UNAVAILABLE' };
  }
}

const contentionSpec = '04ffaeb7385b2c8966a62f541710b6e8dfc16ddfc951396647037d1b6ac42c43';
const supplements = {
  capacity: { spec: capacitySpec, columns: 16 },
  contention: { spec: contentionSpec, columns: 10 },
};

// Bind every postmortem to the published decision trace, not just the week.
// Both supplements refer to the same earlier-signal attribution.
function* reviewWeeks(root, result, original, timing, kind) {
  const { spec, columns } = supplements[kind];
  const { population: group, weeks } = result;
  check(['development','retrospective'].includes(group) && weeks.length === study.folds[group].length &&
    timing.analysisSha256 === timingSpec && timing.receipts.length === weeks.length);
  for (const [i,week] of weeks.entries()) {
    check(study.folds[group][i] === week.fold);
    const { checksum, ...doc } = readPublicJson(root, 'd'+week.fold+'-'+kind+'.json');
    const { inputSha256, compared, mismatches, dailySha256, totals, ...binding } = doc;
    check(evidenceChecksum(doc) === checksum && evidenceChecksum(binding) === inputSha256 &&
      binding.schemaVersion === 'retail.allocation.'+kind+'.v1' && binding.scope === 'EXPLORATORY_RETROSPECTIVE_ONLY' &&
      binding.analysisSha256 === spec && binding.protocolSha256 === protocolSha256 &&
      binding.selectorSha256 === selectorSha256 && binding.timingChecksum === timing.receipts[i] &&
      (kind !== 'contention' || binding.policy === 'P2') && compared === 898*7*columns &&
      ['fold','foldSha256','traceSha256','modelSha256'].every(k => binding[k] === week[k]) &&
      evidenceChecksum(binding.source) === evidenceChecksum(original) && mismatches === 0 &&
      [binding.codeSha256,dailySha256].every(s => /^[a-f0-9]{64}$/.test(s)));
    yield { week, checksum, totals };
  }
}

export function contentionReview(root, result, original, timing) {
  try {
    if (timing.status !== 'AVAILABLE') return { status: timing.status };
    const bucket = () => ({ noneIssued: 0, issuedAllHit: 0, issuedAnyFalse: 0 });
    const totals = { near: bucket(), missed: bucket(), hours: bucket(), pairs: 0 };
    const receipts = [];
    const sum = obj => obj.noneIssued + obj.issuedAllHit + obj.issuedAnyFalse;
    for (const { week, checksum, totals: x } of reviewWeeks(root, result, original, timing, 'contention')) {
      for (const key of Object.keys(totals.hours)) {
        for (const k of ['near','missed','hours']) {
          check(Number.isSafeInteger(x[k][key]) && x[k][key] >= 0);
          totals[k][key] += x[k][key];
        }
        const episodes = x.near[key]+x.missed[key];
        check(x.hours[key] <= episodes && (x.hours[key] === 0) === (episodes === 0));
      }
      const p = week.policies.P2;
      check(sum(x.hours) <= 898*7*13 && sum(x.near) <= p.near && sum(x.missed) <= p.missedReachable &&
        Number.isSafeInteger(x.pairs) && x.hours.issuedAnyFalse <= x.pairs &&
        x.pairs <= Math.min(p.false, x.near.issuedAnyFalse + x.missed.issuedAnyFalse));
      totals.pairs += x.pairs;
      receipts.push(checksum);
    }
    const p = timing.rows.find(x => x.policy === 'P2');
    check(sum(totals.near) === p.near.DEFERRED && sum(totals.missed) === p.missed.DEFERRED);
    return { status: 'AVAILABLE', scope: 'EXPLORATORY_RETROSPECTIVE_ONLY', analysisSha256: contentionSpec,
      policy: 'P2', receipts, ...totals };
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'NOT_RUN' : 'UNAVAILABLE' };
  }
}

// Use only postmortem counts verified against this exact model, trace and
// timing analysis. Missing supplements do not invalidate ordinary replay.
export function capacityReview(root, result, original, timing) {
  try {
    if (timing.status !== 'AVAILABLE') return { status: timing.status };
    const empty = () => ({ ceiling: 0, additionalLoss: 0, affectedDays: 0 });
    const totals = { days: 0, qualified: 0, noSignalDays: 0, competingDays: 0, budgetBound: 0, budgetLoss: 0,
      P1: empty(), P2: empty() };
    const receipts = [];
    const integer = x => Number.isSafeInteger(x) && x >= 0;
    for (const { week, checksum, totals: x } of reviewWeeks(root, result, original, timing, 'capacity')) {
      for (const key of ['days','qualified','noSignalDays','competingDays','budgetBound','budgetLoss']) {
        check(integer(x[key]));
        totals[key] += x[key];
      }
      check(x.days === 898*7 && x.qualified <= week.policies.P0.reachable &&
        x.budgetBound + x.budgetLoss === x.qualified && x.competingDays + x.noSignalDays <= x.days &&
        x.budgetBound <= 10*(x.days-x.noSignalDays) && x.budgetBound >= 10*x.competingDays &&
        x.competingDays <= x.budgetLoss && week.policies.P0.early <= x.budgetBound && week.policies.P3.early <= x.budgetBound);
      for (const k of ['P1','P2']) {
        for (const key of Object.keys(totals[k])) {
          check(integer(x[k][key]));
          totals[k][key] += x[k][key];
        }
        check(x[k].ceiling + x[k].additionalLoss === x.budgetBound && x[k].ceiling >= week.policies[k].early &&
          x[k].affectedDays <= x[k].additionalLoss && x[k].affectedDays <= x.days-x.noSignalDays &&
          x[k].additionalLoss <= 10*x[k].affectedDays);
      }
      receipts.push(checksum);
    }
    const p = timing.rows[0];
    const high = x => x.COOLDOWN + x.EXHAUSTED + x.DEFERRED;
    check(totals.qualified === result.combined.policies.P0.early + high(p.near) + high(p.missed));
    return { status: 'AVAILABLE', scope: 'EXPLORATORY_RETROSPECTIVE_ONLY', analysisSha256: capacitySpec,
      receipts, ...totals };
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'NOT_RUN' : 'UNAVAILABLE' };
  }
}

export function allocationFindings(root, folds, store, group) {
  const result = studyResult(root, folds, group);
  const examples = Object.entries(result.examples).map(([kind, x]) => {
    check(['saved', 'lost', 'near'].includes(kind) && study.folds[group].includes(x.fold));
    const hour = x.policies[kind === 'lost' ? 'P0' : 'P2'].hour;
    return { kind, store: x.store, product: x.product, date: x.date, hour, onset: x.onset };
  });
  const storeReview = storeResult(storeTable(root, group, result), result, store);
  const original = folds.get(result.weeks[0].fold).publication.review;
  const timing = timingReview(root, result, original);
  return { group, examples, storeReview, timing, capacity: capacityReview(root, result, original, timing),
    contention: contentionReview(root, result, original, timing),
    priorLoad: priorLoadReview(root, result, original), hourly: hourlyReview(root, result),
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
