import assert from 'node:assert/strict';
import { writeStudy } from './inventory_output.mjs';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { inventoryHistory } from '../packages/retail_dashboard/inventory_api.mjs';
import { openInventory } from '../packages/retail_dashboard/inventory_store.mjs';
import { simulateReplenishment, scenarioNames, simulationVersion } from '../packages/retail_dashboard/inventory_simulation.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';

const implementations = Object.fromEntries(['scripts/inventory_sensitivity.mjs',
  'packages/retail_dashboard/inventory_simulation.mjs', 'packages/retail_dashboard/whatif_operations.mjs',
  'packages/retail_dashboard/inventory_ledger.mjs'].map(name => [name, createHash('sha256')
  .update(readFileSync(new URL('../' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n')).digest('hex')]));

const origins = [
  ['STR-018', 'PROD-0000071', '2024-10-01'], ['STR-026', 'PROD-0000116', '2024-10-28'],
  ['STR-006', 'PROD-0000122', '2024-03-02'], ['STR-018', 'PROD-0000227', '2024-07-08'],
  ['STR-008', 'PROD-0000203', '2024-06-06'], ['STR-016', 'PROD-0000033', '2025-02-26'],
  ['STR-016', 'PROD-0000284', '2024-05-27'], ['STR-012', 'PROD-0000091', '2025-07-03'],
  ['STR-003', 'PROD-0000120', '2024-05-01'], ['STR-006', 'PROD-0000124', '2024-07-04'],
  ['STR-008', 'PROD-0000043', '2025-05-07'], ['STR-010', 'PROD-0000014', '2024-04-07'],
];
const plans = ['none', 'fixed', 'reorder', 'minmax', 'periodic', 'safety', 'forecast', 'quantile'];
const leads = [1, 3, 7];
const setup = { days: 21, variability: 2, safety: 1, point: 3, minimum: 1, quantity: 10, maximum: 20, period: 7,
  samples: 200, capacity: 30, seed: 2601 };
const average = a => a.reduce((s, x) => s + x, 0) / a.length;
function describe(results) {
  const paired = results.map(r => r.distribution.mean);
  const fields = Object.keys(paired[0]);
  return { ...Object.fromEntries(fields.map(f => [f, paired.some(r => r[f] === null) ? null : average(paired.map(r => r[f]))])),
    meanHalfRunChange: average(results.map(r => r.distribution.halfRunMeanDifference)) };
}

export function sensitivity() {
  const clock = performance.now(), cpu = process.cpuUsage();
  const reader = openInventory('set-c');
  const examples = [], runs = new Map(), hashes = [];
  let trajectories = 0;
  function add(name, run) {
    trajectories += run.scenarios.length * setup.samples;
    if (!runs.has(name)) runs.set(name, []);
    runs.get(name).push(run.scenarios);
    hashes.push(run.outputChecksum);
  }
  try {
    for (const [i, [store, sku, date]] of origins.entries()) {
      const q = { store, sku, date };
      const detail = inventoryHistory(reader, q);
      const before = evidenceChecksum(detail);
      assert.equal(detail.history.length, 28);
      assert(detail.history.every(r => r.stock > 0 && r.sales !== null && r.sales < 10));
      assert(detail.history.filter(r => r.sales > 0).length >= 8 && detail.state.onHand <= 12);
      const record = { ...q, stock: detail.state.onHand, velocity: detail.state.forecast.velocity, seed: setup.seed + i,
        checksum: detail.state.checksum, comparisons: [] };
      for (const leadTime of leads) {
        const config = { ...setup, leadTime, seed: record.seed, policy: 'reorder', scenarios: Object.keys(scenarioNames) };
        const run = simulateReplenishment(detail, config);
        add('lead' + leadTime, run);
        record.comparisons.push({ leadTime, input: run.inputChecksum, output: run.outputChecksum,
          lostMean: run.scenarios[0].distribution.mean.lostDemandUnits, lostPI95: run.scenarios[0].distribution.range95 });
      }
      for (const policy of plans) {
        const result = simulateReplenishment(detail, { ...setup, seed: record.seed, policy, leadTime: 3, scenarios: ['S0'] });
        add(policy, result);
      }
      assert.equal(evidenceChecksum(detail), before);
      assert.equal(inventoryHistory(reader, q).state.checksum, record.checksum);
      examples.push(record);
    }
  } finally { reader.close(); }
  const spent = process.cpuUsage(cpu);
  const leadSensitivity = {};
  for (const lead of leads) {
    const scenarios = runs.get('lead' + lead);
    leadSensitivity[lead] = Object.fromEntries(Object.keys(scenarioNames).map((id, i) => {
      const values = scenarios.map(r => r[i]);
      const differences = scenarios.map(r => r[i].distribution.mean.lostDemandUnits - r[0].distribution.mean.lostDemandUnits);
      const pairedLossDelta = average(differences);
      // Independent seeds across origins. Combine simulation standard errors only.
      const halfWidth = Math.sqrt(values.reduce((total, r) => {
        const { estimate, mc95 } = r.distribution.pairedLoss;
        return total + (mc95[1] - estimate) ** 2;
      }, 0)) / values.length;
      return [id, { ...describe(values), pairedLossDelta,
        pairedMonteCarlo95: [pairedLossDelta - halfWidth, pairedLossDelta + halfWidth],
        fewerLost: differences.filter(d => d < 0).length, moreLost: differences.filter(d => d > 0).length }];
    }));
  }
  const policies = Object.fromEntries(plans.map(name => [name, describe(runs.get(name).map(r => r[0]))]));
  return { mode: 'SIMULATION_ONLY', source: 'set-c', version: simulationVersion, implementations, indexSha256: reader.sha256,
    setup, selection: 'Purposive high-activity examples. 28 consecutive days of positive balances and 0–9 observed sales, >=8 days with sales, starting balance 1–12. Not representative.',
    interpretation: 'Mean per origin across paired empirical draws, then equal weight per series. Lost sales. Extra delay uniform 0–2 days. Paired Monte Carlo 95% normal intervals measure conditional simulation error for the fixed 12 origins. No costs, receipts, expiry or causal business outcomes observed. LostPI95 is a within-scenario predictive range, not a causal confidence interval.',
    examples, scenarios: scenarioNames, leadSensitivity, policiesAtThreeDays: policies,
    digest: evidenceChecksum(hashes), trajectories, unchanged: examples.length, performance: {
      wallSeconds: (performance.now() - clock) / 1000, cpuSeconds: (spent.user + spent.system) / 1e6,
      processPeakRSS: process.resourceUsage().maxRSS * 1024,
    } };
}
const result = sensitivity();
writeStudy('simulation-study', result);
console.log(result.trajectories, result.performance, result.policiesAtThreeDays);
