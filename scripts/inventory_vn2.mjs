// Reproduce the published VN2 cost components before comparing the registered policies.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, fsyncSync, openSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { defaultStudy, openInventory } from '../packages/dataset_manifest/inventory_reader.mjs';
import { challenge, demandGroup, fitWeekly, openChallenge, weeklyComparison, weeklyRules as rules } from '../packages/retail_dashboard/inventory_weekly.mjs';

const empty = () => ({ pairs: 0, scoreCents: 0, setupCents: 0, holdingCents: 0, missedCents: 0, ordered: 0,
  demand: 0, unitsMissed: 0, closing: 0, fallbacks: 0, improvedPairs: 0, worsePairs: 0, tiedPairs: 0 });
const bucket = () => Object.fromEntries(rules.comparators.map(k => [k, empty()]));
function accumulate(target, row, reference) {
  target.pairs++;
  for (const [key, v] of Object.entries(row.total)) target[key] += v;
  const diff = row.total.scoreCents - reference.total.scoreCents;
  target[diff < 0 ? 'improvedPairs' : diff > 0 ? 'worsePairs' : 'tiedPairs']++;
  target.fallbacks += row.steps.filter(r => r.fallback).length;
}
function paired(byStore) {
  const keys = rules.comparators.filter(k => k !== 'published');
  const samples = Object.fromEntries(keys.map(k => [k, []]));
  let seed = rules.seed;
  for (let i = 0; i < rules.resamples; i++) {
    const totals = Object.fromEntries(keys.map(k => [k, 0]));
    let n = 0;
    for (let j = 0; j < byStore.length; j++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const b = byStore[Math.floor(byStore.length * seed / 4294967296)];
      n += b.published.pairs;
      for (const k of keys) totals[k] += b[k].scoreCents - b.published.scoreCents;
    }
    for (const k of keys) samples[k].push(totals[k] / n);
  }
  return Object.fromEntries(keys.map(k => {
    const scores = samples[k].sort((a, b) => a - b);
    return [k, { betterStores: byStore.filter(r => r[k].scoreCents < r.published.scoreCents).length,
      worseStores: byStore.filter(r => r[k].scoreCents > r.published.scoreCents).length,
      pairedDifferenceCentsPerPair95: [scores[Math.floor(rules.resamples * 0.025)], scores[Math.ceil(rules.resamples * 0.975) - 1]] }];
  }));
}
function score(reader, book) {
  const start = performance.now(), cpu = process.cpuUsage(), stores = [];
  const weeks = Array.from({ length: rules.weeks }, () => ({ holding: 0, missed: 0 }));
  const digest = createHash('sha256');
  const totals = bucket(), cohorts = {}, examples = {};
  let flagOff = 0, runtime = 0, prefixChecks = 0;
  for (const { store } of reader.stores) {
    const current = bucket();
    for (const { record, lines } of reader.storeSeries(store, reader.summary.first, reader.summary.last)) {
      const { sku } = record;
      const before = performance.now();
      const data = weeklyComparison(lines, book, store, sku, null, true);
      runtime += performance.now() - before;
      digest.update(JSON.stringify([store, sku, data]));
      cohorts[data.group] ??= bucket();
      const [reference, , , historical] = data.trials;
      flagOff += lines.slice(rules.weeklyHistory).filter(r => !r.available).length;
      for (const trial of data.trials) {
        for (const set of [current, totals, cohorts[data.group]]) accumulate(set[trial.method], trial, reference);
      }
      for (const [i, row] of reference.steps.entries()) {
        weeks[i].holding += row.holdingCents;
        weeks[i].missed += row.missedCents;
      }
      const diff = historical.total.scoreCents - reference.total.scoreCents;
      const direction = diff < 0 ? 'largestGain' : 'largestLoss';
      if (Math.abs(diff) > Math.abs(examples[direction]?.diff ?? 0)) {
        examples[direction] = { store, sku, diff, group: demandGroup(lines.slice(0, rules.weeklyHistory)),
          published: reference.total, historical: historical.total };
      }
      // Replay each decision on the truncated inputs. Published orders may never be read during planning.
      const safe = { ...book, published() { throw Error('Reference orders crossed the review boundary'); } };
      for (let i = 0; i < rules.orderRounds; i++) {
        const partial = weeklyComparison(lines.slice(0, rules.weeklyHistory + i), safe, store, sku);
        for (const t of partial.trials) {
          const original = data.trials.find(r => r.method === t.method);
          assert.equal(t.next.units, original.steps[i].order);
          assert.deepEqual(t.steps, original.steps.slice(0, i));
          prefixChecks++;
        }
      }
    }
    stores.push(current);
  }
  assert(reader.unchanged() && book.unchanged());
  assert.equal(totals.published.pairs, 599);
  assert.deepEqual(weeks.map(r => r.holding), rules.referenceHoldingCents);
  assert.deepEqual(weeks.map(r => r.missed), rules.referenceMissedCents);
  assert.equal(totals.published.scoreCents, rules.referenceScoreCents);
  assert(Object.values(totals).every(r => r.setupCents === totals.published.setupCents && r.demand === totals.published.demand));
  const intervals = paired(stores);
  const used = process.cpuUsage(cpu);
  const report = {
    version: challenge.schema, status: 'SIMULATION_ONLY', scope: 'RETROSPECTIVE_ONLY',
    citation: challenge.attribution, revision: challenge.revision, source: reader.sha256, reference: book.sha256,
    protocol: book.fit.protocol, observationEnd: rules.knownThrough, seed: rules.seed, bootstrapDraws: rules.resamples,
    coverage: book.coverage, training: book.fit.groups, trainingQuantiles: rules.quantiles, prefixChecks,
    stores: stores.length, scenarios: totals.published.pairs * rules.comparators.length, weeks,
    replay: digest.digest('hex'), totals, intervals, cohorts, examples, closedWithoutStockFlag: flagOff,
    costs: 'All amounts are in integer EUR cents using challenge coefficients. No store profit or actual cost. Score weeks 3-8 only. Ordered covers all six rounds. Closing sums ending levels in scored weeks.',
    limits: 'Reported sales used as contest demand. Censoring possible. Initial stocks, order files, full delivery and two-week lead are challenge inputs, not actual store receipts. Study conditional on one public scenario.',
    performance: { wallSeconds: (performance.now() - start) / 1000, cpuSeconds: (used.system + used.user) / 1e6,
      primarySimulationMs: runtime, processPeakRSS: process.resourceUsage().maxRSS * 1024 },
  };
  report.summaryChecksum = evidenceChecksum([report.protocol, report.replay, totals, intervals, cohorts]);
  const target = join(defaultStudy(), 'vn2-study.json');
  const temp = target + '.' + process.pid + '.part';
  const handle = openSync(temp, 'wx');
  try { writeFileSync(handle, JSON.stringify(report, null, 2) + '\n'); fsyncSync(handle); }
  finally { closeSync(handle); }
  renameSync(temp, target);
  console.log(JSON.stringify({ totals, intervals, prefixChecks, examples, performance: report.performance }, null, 2));
}

const reader = openInventory('set-a');
try {
  if (process.argv[2] === 'fit') console.log(JSON.stringify(fitWeekly(reader)));
  else {
    assert.equal(process.argv[2], 'score');
    const book = openChallenge(defaultStudy(), reader);
    try { score(reader, book); }
    finally { book.close(); }
  }
} finally { reader.close(); }
