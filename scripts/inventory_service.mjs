// Post hoc sensitivity: measure stock/service trade-offs without changing any registered VN2 comparator.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { writeStudy } from './inventory_output.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { defaultStudy, openInventory } from '../packages/dataset_manifest/inventory_reader.mjs';
import { serviceProfile, serviceProtocol, serviceRules as study } from '../packages/retail_dashboard/inventory_service.mjs';
import { openChallenge, weeklyComparison, weeklyTrajectory, weeklyRules as rules } from '../packages/retail_dashboard/inventory_weekly.mjs';

const { targets, cutoff, historyWeeks, seed, resamples } = study;
const methods = ['published', 'historical', ...targets.map(t => 'target'+t)];
const arms = () => Object.fromEntries(methods.map(key => [key, {
  scoreCents: 0, holdingCents: 0, missedCents: 0, demand: 0, ordered: 0, unitsMissed: 0, pairs: 0,
}]));
const stats = () => Object.fromEntries(targets.map(t => [t, {
  offers: 0, insufficient: 0, infeasible: 0, offersWithDemand: 0, reached: 0, percentiles: {},
  rolling: { tests: 0, proposed: 0, withDemand: 0, reached: 0, units: 0, missed: 0, scoreCents: 0 },
  proposedOnly: { published: arms().published, historical: arms().historical, candidate: arms().historical },
  vsHistorical: { lowerCost: 0, higherCost: 0, lessMissed: 0, moreMissed: 0, cheaperButMoreMissed: 0,
    dearerButLessMissed: 0, dominated: 0, dominates: 0, identical: 0 },
}]));
const add = (arm, row) => {
  for (const k of Object.keys(arm)) arm[k] += k === 'pairs' ? 1 : row[k];
};
const rate = (n, missed) => n ? (n-missed)/n : null;
const fill = r => rate(r.demand, r.unitsMissed);
function finish(group) {
  for (const total of Object.values(group)) {
    assert.equal(total.scoreCents, total.holdingCents + total.missedCents);
    total.fill = fill(total);
  }
}

function assess(target, trial, results, label, historic, published) {
  const aggregate = results[target], { rolling, vsHistorical: vs } = aggregate;
  for (const k of Object.keys(rolling)) rolling[k] += label.rolling[k];
  if (!label.percentile) {
    aggregate[label.status === 'INSUFFICIENT_HISTORY' ? 'insufficient' : 'infeasible']++;
    return;
  }
  aggregate.offers++;
  aggregate.percentiles[label.percentile] = (aggregate.percentiles[label.percentile] ?? 0) + 1;
  if (trial.demand) {
    aggregate.offersWithDemand++;
    if (100*(trial.demand-trial.unitsMissed) >= target*trial.demand) aggregate.reached++;
  }
  const only = aggregate.proposedOnly;
  add(only.historical, historic);
  add(only.published, published);
  add(only.candidate, trial);
  const cost = Math.sign(trial.scoreCents-historic.scoreCents);
  const missed = Math.sign(trial.unitsMissed-historic.unitsMissed);
  vs.lowerCost += Number(cost < 0);
  vs.higherCost += Number(cost > 0);
  vs.lessMissed += Number(missed < 0);
  vs.moreMissed += Number(missed > 0);
  if (cost === 0 && missed === 0) vs.identical++;
  else if (cost*missed < 0) vs[cost < 0 ? 'cheaperButMoreMissed' : 'dearerButLessMissed']++;
  else vs[cost+missed > 0 ? 'dominated' : 'dominates']++;
}

function bootstrap(groups) {
  const samples = [];
  let state = seed;
  for (let draw = 0; draw < resamples; draw++) {
    const row = arms();
    for (let i = 0; i < groups.length; i++) {
      state = (Math.imul(state, 1664525)+1013904223) >>> 0;
      const group = groups[Math.floor(state/4294967296*groups.length)];
      for (const name of methods) for (const k of ['demand','unitsMissed','scoreCents','pairs']) {
        row[name][k] += group[name][k];
      }
    }
    assert(row.published.demand > 0);
    samples.push(row);
  }
  const interval = map => {
    const values = samples.map(map).sort((a,b) => a-b);
    return [values[Math.floor(resamples*.025)], values[Math.ceil(resamples*.975)-1]];
  };
  return Object.fromEntries(targets.map(t => [t, Object.fromEntries(['historical', 'published'].map(reference => {
    const k = 'target'+t;
    return [reference, {
      centsPerPair95: interval(row => (row[k].scoreCents-row[reference].scoreCents)/row[k].pairs),
      fillPoints95: interval(row => 100*(fill(row[k])-fill(row[reference]))),
    }];
  }))]));
}

function run(reader, book) {
  const started = performance.now(), cpu = process.cpuUsage(), stores = [], cohorts = {}, examples = {};
  const trace = createHash('sha256');
  const totals = arms(), conditions = stats();
  let checks = 0;
  assert.equal(book.fit.protocol, study.parentProtocolSha256);
  for (const { store } of reader.stores) {
    const bucket = arms();
    for (const { lines, record: { sku } } of reader.storeSeries(store, reader.summary.first, reader.summary.last)) {
      const prefix = lines.slice(0, historyWeeks);
      const profile = serviceProfile(prefix);
      assert.equal(prefix.at(-1).day, cutoff);
      // Selection is complete. Only now reveal the eight weeks and reference orders for scoring.
      const { initial, trials, group } = weeklyComparison(lines, book, store, sku, null, true);
      const published = trials.find(r => r.method === 'published').total;
      const historical = trials.find(r => r.method === 'historical').total;
      const compared = { published, historical };
      const cohort = cohorts[group] ??= { totals: arms(), targets: stats() };
      for (const label of profile.options) {
        const { target, percentile } = label;
        const path = elapsed => weeklyTrajectory(prefix, elapsed, initial, 'custom', percentile/100);
        let trial = historical;
        if (percentile !== null) {
          const outcome = path(lines.slice(historyWeeks));
          trial = outcome.total;
          for (let i = 0; i < rules.orderRounds; i++) {
            const replay = path(lines.slice(historyWeeks, historyWeeks+i));
            assert.equal(replay.next.units, outcome.steps[i].order);
            assert.deepEqual(replay.steps, outcome.steps.slice(0,i));
            checks++;
          }
          if (target === study.primaryExampleTarget) {
            const delta = trial.unitsMissed-historical.unitsMissed, cents = trial.scoreCents-historical.scoreCents;
            const row = { store, sku, group, percentile, delta, cents, historical, candidate: trial };
            if (delta < (examples.mostUnitsRecovered?.delta ?? 0)) examples.mostUnitsRecovered = row;
            if (cents > (examples.largestCostIncrease?.cents ?? 0)) examples.largestCostIncrease = row;
            if (delta > (examples.mostAdditionalShortage?.delta ?? 0)) examples.mostAdditionalShortage = row;
          }
        }
        assert.equal(trial.demand, published.demand);
        assert.equal(trial.setupCents, published.setupCents);
        compared['target'+target] = trial;
        for (const subset of [conditions, cohort.targets]) assess(target, trial, subset, label, historical, published);
      }
      trace.update(JSON.stringify([store, sku, profile.checksum, compared]));
      for (const [method, row] of Object.entries(compared)) {
        for (const set of [totals, cohort.totals, bucket]) add(set[method], row);
      }
    }
    stores.push(bucket);
  }
  assert(reader.unchanged() && book.unchanged());
  assert.equal(totals.published.pairs, book.coverage.pairs);
  assert.equal(totals.published.scoreCents, rules.referenceScoreCents);
  const paired = bootstrap(stores);
  for (const group of [{ totals, targets: conditions }, ...Object.values(cohorts)]) {
    finish(group.totals);
    for (const s of Object.values(group.targets)) {
      assert.equal(s.offers + s.insufficient + s.infeasible, group.totals.published.pairs);
      assert.equal(s.rolling.tests, group.totals.published.pairs*5);
      s.rolling.fill = rate(s.rolling.units, s.rolling.missed);
      finish(s.proposedOnly);
    }
  }
  const used = process.cpuUsage(cpu);
  const implementations = Object.fromEntries(['scripts/inventory_service.mjs', 'packages/retail_dashboard/inventory_service.mjs']
    .map(path => [path, createHash('sha256').update(readFileSync(new URL('../'+path, import.meta.url), 'utf8')
      .replaceAll('\r\n','\n')).digest('hex')]));
  const signature = { source: reader.sha256, reference: book.sha256, protocol: serviceProtocol, implementations,
    mode: 'SIMULATION_ONLY', status: 'EXPLORATORY', seed, resamples, cutoff, stores: stores.length };
  const summary = { ...signature, inputChecksum: evidenceChecksum(signature), trace: trace.digest('hex'),
    checks, totals, conditions, cohorts, paired, examples, limits: [study.motivation, study.unit, study.comparison] };
  const result = { ...summary, outputChecksum: evidenceChecksum(summary),
    performance: { wallSeconds: (performance.now()-started)/1000, cpuSeconds: (used.system+used.user)/1e6,
      processPeakRSS: process.resourceUsage().maxRSS*1024 } };
  writeStudy('vn2-service', result);
  console.log(JSON.stringify({ totals, paired, examples, checks, outputChecksum: result.outputChecksum }, null, 2));
}

const reader = openInventory('set-a');
try {
  const book = openChallenge(defaultStudy(), reader);
  try { run(reader, book); } finally { book.close(); }
} finally { reader.close(); }
