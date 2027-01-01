// Aggregate counts only. No client, supplier, raw article code or original file leaves the local projection.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { apparelSource } from '../packages/contracts/inventory_source.mjs';
import { openApparel } from '../packages/dataset_manifest/inventory_apparel.mjs';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { replayApparel } from '../packages/retail_dashboard/inventory_apparel.mjs';
import { writeStudy } from './inventory_output.mjs';

const implementations = Object.fromEntries([
  'configs/research/inventory-apparel-v1.json', 'scripts/measure_inventory_apparel.mjs',
  'packages/dataset_manifest/inventory_apparel.mjs', 'packages/dataset_manifest/inventory_reader.mjs',
  'packages/dataset_validation/inventory_apparel.py', 'packages/contracts/inventory_source.mjs',
  'packages/contracts/inventory_observation.mjs', 'packages/retail_dashboard/inventory_apparel.mjs',
  'packages/retail_dashboard/inventory_decision.mjs', 'packages/retail_dashboard/inventory_ledger.mjs',
  'packages/retail_dashboard/evidence_state_reducer.mjs', 'packages/retail_dashboard/evidence_state_engine.mjs',
].map(name => [name, createHash('sha256').update(readFileSync(new URL('../' + name, import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n')).digest('hex')]));
const report = {
  source: apparelSource.source, attribution: apparelSource.attribution, license: apparelSource.license,
  revision: apparelSource.revision, release: apparelSource.release, implementations,
  input: 'PUBLIC_RESEARCH_DATA', scope: 'PUBLISHER_REPORTED', mode: 'SIMULATION_ONLY',
  limits: apparelSource.protocol.metric, evaluated: 0, both: 0, observations: {}, signedAmounts: {},
  explicitZeros: 0, ambiguousCopies: 0, workItems: {}, eventDates: 0, verifiedReceipts: 0,
  knownBalances: 0, scenarios: {}, prefixChecks: 0,
};
const add = (table, key, n = 1) => { table[key] = (table[key] ?? 0) + n; };
const clock = performance.now(), cpu = process.cpuUsage(), memory = [];
const digest = createHash('sha256');
const study = defaultStudy();
const reader = openApparel(study);
try {
  const { last, products } = reader.summary;
  report.index = reader.sha256;
  report.coverage = reader.summary;
  const catalog = new Set();
  for (let page = 1; page <= Math.ceil(products/50); page++) {
    const part = reader.products(last, '', page, 50);
    assert.equal(part.total, products);
    for (const { sku } of part.items) {
      assert.ok(!catalog.has(sku));
      catalog.add(sku);
      const { state, movements, timeline, simulation } = replayApparel(reader, sku, last);
      assert.equal(state.inventoryStatus, 'UNKNOWN_INVENTORY');
      assert.equal(state.onHand, null);
      assert.equal(state.knownReceipts, null);
      assert.equal(state.checksum, simulation.observedSnapshotChecksum);
      report.evaluated++;
      report.eventDates += timeline.length;
      for (const event of movements) {
        add(report.observations, event.kind);
        add(report.signedAmounts, event.kind, event.quantity);
        if (event.quantity === 0) report.explicitZeros++;
        if (event.kind === 'ReplenishmentOrder' && event.valueStatus === 'UNVERIFIED') report.ambiguousCopies++;
      }
      if (movements.some(r => r.kind === 'Sales' && r.quantity > 0) &&
          movements.some(r => r.kind === 'ReplenishmentOrder')) report.both++;
      for (const { review } of timeline) if (review) {
        assert.equal(review.status, 'OPEN');
        assert.equal(review.owner, null);
        assert.ok(review.alertId && review.workItemId && review.decisionId);
        add(report.workItems, review.reason);
      }
      const { comparison } = simulation;
      const [same, day1, day3, day7, all, credit] = comparison;
      assert.ok(same.minimum <= day1.minimum && day1.minimum <= day3.minimum && day3.minimum <= day7.minimum);
      assert.ok(same.minimum >= all.minimum && same.minimum >= credit.minimum);
      for (const scenario of comparison) {
        const stats = report.scenarios[scenario.id] ??= {
          lag: scenario.delay, articles: 0, pooled: 0, bySize: 0, hiddenByPooling: 0, onlyWhenSplit: 0, higher: 0,
          lower: 0, sales: 0, assumedArrivals: 0, pending: 0, excludedRepeated: 0, assumedCredits: 0,
        };
        stats.articles += Number(scenario.minimum > 0);
        stats.pooled += scenario.pooled;
        stats.bySize += scenario.minimum;
        stats.hiddenByPooling += scenario.hiddenByPooling;
        stats.onlyWhenSplit += Number(scenario.pooled === 0 && scenario.minimum > 0);
        stats.higher += Number(scenario.minimum > same.minimum);
        stats.lower += Number(scenario.minimum < same.minimum);
        stats.sales += scenario.sales;
        stats.assumedArrivals += scenario.assumedArrivals;
        stats.pending += scenario.pending;
        stats.excludedRepeated += scenario.repeated;
        stats.assumedCredits += scenario.credits;
      }
      // Reopen an earlier event with SQL bounded at that day. No later event may modify that state.
      if (timeline.length > 1) {
        const prior = timeline[Math.floor((timeline.length-1)/2)];
        const prefix = replayApparel(reader, sku, prior.day);
        assert.equal(prefix.state.checksum, prior.snapshot);
        assert.deepEqual(prefix.movements, movements.filter(r => r.day <= prior.day));
        assert.deepEqual(prefix.timeline, timeline.filter(r => r.day <= prior.day));
        report.prefixChecks++;
      }
      digest.update(state.checksum);
      digest.update(simulation.outputChecksum);
    }
    memory.push(process.memoryUsage.rss());
  }
  assert.equal(report.evaluated, products);
  assert.equal(report.observations.ReplenishmentOrder, apparelSource.files[0].rows);
  assert.equal(report.observations.Sales + report.observations.NetUnits, apparelSource.files[1].rows);
  assert.ok(reader.unchanged());
  report.outputChecksum = digest.digest('hex');
} finally { reader.close(); }
const spent = process.cpuUsage(cpu);
report.performance = { seconds: (performance.now()-clock)/1000, cpuSeconds: (spent.user+spent.system)/1e6,
  peakRss: process.resourceUsage().maxRSS*1024, meanPageRss: memory.reduce((a,b) => a+b,0)/memory.length };
writeStudy('apparel-study', report);
console.log(report.coverage, report.signedAmounts, report.scenarios.same, report.performance);
