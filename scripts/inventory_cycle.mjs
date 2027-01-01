// Report every eligible scenario, with equal SKU rather than equal phase weighting.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { groceryInventory as source } from '../packages/contracts/inventory_source.mjs';
import { openInventory, replayProduct } from '../packages/retail_dashboard/inventory_store.mjs';
import { deliveryProfile, simulateDeliveryCycle } from '../packages/retail_dashboard/inventory_cycle.mjs';
import { writeStudy } from './inventory_output.mjs';

const paths = ['scripts/inventory_cycle.mjs', 'packages/retail_dashboard/inventory_cycle.mjs',
  'packages/retail_dashboard/whatif_operations.mjs', 'packages/retail_dashboard/inventory_ledger.mjs',
  'packages/contracts/inventory_observation.mjs', 'packages/contracts/inventory_source.mjs',
  'packages/retail_dashboard/inventory_store.mjs', 'packages/dataset_manifest/inventory_reader.mjs'];
const hash = path => createHash('sha256').update(readFileSync(new URL('../'+path, import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n')).digest('hex');
const mean = array => array.reduce((s,x) => s+x,0)/array.length;
const endpoints = array => [Math.min(...array), Math.max(...array)];
const compare = (records, key) => {
  const diff = records.map(r => r[key]-r.reference);
  return { greater: diff.filter(x => x > 1e-12).length, lower: diff.filter(x => x < -1e-12).length,
    ties: diff.filter(x => Math.abs(x) <= 1e-12).length, range: endpoints(diff) };
};

function aggregate(rows, arm) {
  const totals = [], fills = [];
  for (const [, phases] of Object.entries(Object.groupBy(rows, r => r.sku))) {
    const records = phases.map(r => r.comparisons[arm]);
    const day = records.map(r => r.dayService);
    const covered = records.filter(r => r.fillRate !== null);
    assert(covered.length === 0 || covered.length === phases.length);
    if (covered.length) fills.push(mean(covered.map(r => r.fillRate)));
    totals.push({ day: mean(day), reference: mean(phases.map(r => r.comparisons[0].dayService)),
      low: Math.min(...day), high: Math.max(...day),
      averageLots: mean(records.map(r => r.averageInventory)) / phases[0].batch });
  }
  assert.equal(totals.length, source.coverage.products);
  return { skus: totals.length, averageDayService: mean(totals.map(x => x.day)),
    meanSKUWorstPhase: mean(totals.map(x => x.low)), meanSKUBestPhase: mean(totals.map(x => x.high)),
    averageFillRate: fills.length ? mean(fills) : null, evaluableFillSKUs: fills.length,
    averageClosingInReportedLots: mean(totals.map(x => x.averageLots)),
    dayServiceVsA: compare(totals, 'day') };
}

function evaluate(reader) {
  const clock = performance.now(), cpu = process.cpuUsage();
  const log = createHash('sha256'), blocks = {}, memory = [];
  let pairedChecks = 0, unchanged = 0;
  for (const date of source.study.origins) {
    const groups = {};
    for (const record of reader.catalog(source.configuration.store, date)) {
      const reconstruct = () => replayProduct(reader, record, date, date).next().value.state;
      const state = reconstruct();
      assert.equal(state.inventoryStatus, 'UNKNOWN_INVENTORY');
      assert.deepEqual(state.issues, []);
      const { reportedBatch: batch, reportedIntervalDays: period } = deliveryProfile(reader, state);
      for (const [basis, initial] of Object.entries({ empty: 0, half: Math.ceil(batch / 2), full: batch })) {
        for (let firstDelivery = 1; firstDelivery <= period; firstDelivery++) {
          const options = { mode: 'CYCLE', snapshot: state.checksum, firstDelivery, initial };
          let plan;
          for (const review of [false, true]) {
            const run = simulateDeliveryCycle(reader, state, { ...options, review });
            if (review) {
              assert.equal(run.planChecksum, plan);
              pairedChecks++;
            } else plan = run.planChecksum;
            log.update(run.outputChecksum);
            const key = basis+'/'+run.mode;
            (groups[key] ??= []).push({ sku: record.sku, batch, comparisons: run.comparisons });
          }
        }
      }
      assert.deepEqual(reconstruct(), state);
      unchanged++;
      memory.push(process.memoryUsage.rss());
    }
    blocks[date] = Object.fromEntries(Object.entries(groups).map(([id, rows]) => [id, {
      phasePairs: rows.length,
      ...Object.fromEntries(['A','B','C'].map((arm, i) => [arm, aggregate(rows, i)])),
    }]));
  }
  const usage = process.cpuUsage(cpu);
  return { dataset: source.id, source: reader.sha256, version: source.schema, status: source.study.mode,
    protocol: hash('configs/research/inventory-bhagwati-v1.json'), implementations: Object.fromEntries(paths.map(p => [p,hash(p)])),
    release: 'RESEARCH_ONLY', unit: 'Average over possible phases for each SKU, then unweighted across all SKUs.',
    limits: source.exclusions, design: source.study, blocks, pairedChecks, trajectories: pairedChecks*2*3, unchanged,
    digest: log.digest('hex'), performance: { wallSeconds: (performance.now()-clock)/1000,
      cpuSeconds: (usage.user+usage.system)/1e6, meanPerSkuRss: Math.round(mean(memory)),
      peakRss: process.resourceUsage().maxRSS*1024 } };
}

const reader = openInventory(source.id);
try {
  const result = evaluate(reader);
  assert(reader.unchanged());
  writeStudy('cycle-study', result);
  console.log(result.pairedChecks, result.digest, result.performance);
  for (const [day, block] of Object.entries(result.blocks)) console.log(day, block['half/POST_REVIEW']);
} finally { reader.close(); }
