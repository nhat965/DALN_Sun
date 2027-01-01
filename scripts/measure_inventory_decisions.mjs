// Conditional missing-feed experiments on immutable daily histories. Faults never touch the SQLite source.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { writeStudy } from './inventory_output.mjs';
import { inventoryRevision, movementKind, shiftDay } from '../packages/contracts/inventory_observation.mjs';
import { createInventorySession, buildInventoryBundle } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { planningAvailability } from '../packages/retail_dashboard/inventory_simulation.mjs';
import { openInventory, indexedPeriods, scopeOf, startOfWindow } from '../packages/retail_dashboard/inventory_store.mjs';

const protocol = 'configs/research/inventory-decision-sensitivity-v1.json';
const file = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const plan = JSON.parse(file(protocol));
assert.equal(plan.revision, inventoryRevision);
assert.equal(plan.classification, 'SIMULATION_ONLY');
const implementations = Object.fromEntries([
  protocol, 'scripts/measure_inventory_decisions.mjs',
  'packages/contracts/evidence_state.mjs', 'packages/contracts/inventory_source.mjs',
  'packages/contracts/inventory_observation.mjs', 'packages/dataset_manifest/inventory_reader.mjs',
  'packages/retail_dashboard/evidence_state_engine.mjs', 'packages/retail_dashboard/evidence_state_reducer.mjs',
  'packages/retail_dashboard/inventory_store.mjs', 'packages/retail_dashboard/inventory_ledger.mjs',
  'packages/retail_dashboard/inventory_decision.mjs', 'packages/retail_dashboard/inventory_simulation.mjs',
].map(name => [name, createHash('sha256').update(file(name)).digest('hex')]));
const modes = ['inventoryUnavailable', 'salesUnavailable', 'oneBatchLate'];
assert.deepEqual(Object.keys(plan.perturbations), [...modes, 'duplicateDelivery', 'restore']);
const inc = (counts, key) => { counts[key] = (counts[key] ?? 0) + 1; };
const point = s => ({ day: s.businessDate, stock: s.onHand, sales: s.knownSales, issues: s.issues });
const histogram = () => ({ statuses: {}, actions: {}, balance: 0, highPriority: 0, forecastThreshold: 0,
  residual: 0, planning: 0, canEstimate: 0 });
const stratum = () => ({
  populationKeys: 0, sampled: 0, missingBalance: 0, evaluated: 0, negative: 0, newBalanceRows: 0,
  baseline: histogram(), duplicateEquivalent: 0, requiredReplay: 0, restored: 0, examples: {},
  changes: Object.fromEntries(modes.map(k => [k, {
    ...histogram(), transitions: {}, differentAction: 0, lostUrgent: 0, addedUrgent: 0,
    newlyUnclassifiedRisk: 0, lostResidual: 0, lostPlanning: 0, addedPlanning: 0,
  }])),
});

function observe(report, state, history) {
  const { decision, alert, workItem } = buildInventoryBundle(state);
  const { allowed, canEstimate } = planningAvailability({ state, history: [...history, point(state)] });
  const high = ['HIGH', 'REVIEW'].includes(decision?.priority);
  const action = decision?.action ?? 'NONE';
  if (decision) {
    assert.equal(alert.decisionReference, decision.decisionId);
    assert.equal(workItem.alertReference, alert.alertId);
    assert.equal(workItem.ownerGroup, null);
    assert.equal(workItem.status, 'OPEN');
  }
  if (state.onHand === null || state.onHand < 0) assert.ok(!allowed);
  inc(report.statuses, state.inventoryStatus);
  inc(report.actions, action);
  report.balance += Number(state.onHand !== null);
  report.highPriority += Number(high);
  report.forecastThreshold += Number(state.forecast.threshold !== null);
  report.residual += Number(state.ledger.unexplainedNetFlow !== null);
  report.planning += Number(allowed);
  report.canEstimate += Number(canEstimate);
  return { status: state.inventoryStatus, high, action, allowed, canEstimate, onHand: state.onHand,
    sales: state.knownSales, residual: state.ledger.unexplainedNetFlow, threshold: state.forecast.threshold,
    checksum: state.checksum };
}

function sample(reader, record, scope, day, group, digest) {
  const first = startOfWindow(record, day, 1);
  const source = reader.series(record, first, day);
  const uninterrupted = createInventorySession(scope);
  if (source.previous) uninterrupted.seedBalanceDate(source.previous);
  const history = [];
  let current;
  for (const { day: t, rows } of indexedPeriods(scope, source, first, day)) {
    if (t === day) current = rows;
    else history.push(point(uninterrupted.step(t, rows)));
  }
  const balances = current.filter(r => r.kind === 'InventorySnapshot');
  if (!balances.length) { group.missingBalance++; return; }
  assert.equal(balances.length, 1);
  const prior = JSON.parse(JSON.stringify(uninterrupted.checkpoint()));
  const restored = () => createInventorySession(scope, prior);
  const actual = uninterrupted.step(day, current);
  assert.ok(actual.onHand !== null && actual.knownSales !== null);
  const reference = buildInventoryBundle(actual);
  const base = observe(group.baseline, actual, history);
  group.evaluated++;
  if (actual.onHand < 0) group.negative++;
  if (balances[0].effectiveFrom === day) group.newBalanceRows++;
  const update = state => {
    assert.equal(state.checksum, actual.checksum);
    assert.deepEqual(buildInventoryBundle(state), reference);
  };
  update(restored().step(day, [...current, ...current].reverse()));
  group.duplicateEquivalent++;
  const states = [actual.checksum];
  const inputs = {
    inventoryUnavailable: current.filter(r => r.kind !== 'InventorySnapshot'),
    salesUnavailable: current.filter(r => r.kind !== 'Sales'),
    oneBatchLate: current.filter(r => r.kind === 'InventorySnapshot' && r.effectiveFrom < day),
  };
  for (const mode of modes) {
    const fork = restored(), counts = group.changes[mode];
    const state = fork.step(day, inputs[mode]);
    const contrast = observe(counts, state, history);
    states.push(state.checksum);
    if (mode === 'inventoryUnavailable') {
      assert.equal(state.onHand, null);
      assert.equal(state.knownSales, actual.knownSales);
      assert.ok(!contrast.allowed);
      if (actual.knownSales > 0) assert.equal(contrast.action, 'REVIEW_MISSING_COVERAGE');
    } else {
      assert.equal(state.knownSales, null);
      assert.equal(state.forecast.threshold, null);
    }
    assert.equal(state.ledger.unexplainedNetFlow, null);
    inc(counts.transitions, base.action + ' -> ' + contrast.action);
    counts.differentAction += Number(base.action !== contrast.action);
    counts.lostUrgent += Number(base.high && !contrast.high);
    counts.addedUrgent += Number(!base.high && contrast.high);
    counts.lostResidual += Number(base.residual !== null && contrast.residual === null);
    counts.lostPlanning += Number(base.allowed && !contrast.allowed);
    counts.addedPlanning += Number(!base.allowed && contrast.allowed);
    counts.newlyUnclassifiedRisk += Number(base.status === 'LOW_STOCK_CANDIDATE' &&
      (contrast.threshold === null || contrast.onHand === null));
    if (!group.examples[mode] && base.high && base.action !== contrast.action) {
      group.examples[mode] = { store: record.store, sku: record.sku, channel: record.channel, day, base, contrast };
    }
    if (mode === 'oneBatchLate') {
      assert.throws(() => fork.step(day, current), { code: 'LATE_REPLAY_REQUIRED' });
      group.requiredReplay++;
      update(restored().step(day, current));
      group.restored++;
    }
  }
  digest.update(JSON.stringify(states));
}

function measure(id) {
  const elapsed = performance.now(), cpu = process.cpuUsage(), rss = [];
  const reader = openInventory(id), digest = createHash('sha256');
  const strata = { positive: stratum(), explicitZero: stratum() };
  let allKeys = 0, firstKeys = 0, excludedMovements = 0;
  const stores = new Set(), products = new Set();
  try {
    for (const { store } of reader.stores) {
      for (const { record, lines } of reader.storeSeries(store, reader.summary.first, reader.summary.last)) {
        const scope = scopeOf(reader.dataset, record);
        for (let i = 0; i < lines.length;) {
          const start = i, day = lines[i].day;
          while (i < lines.length && lines[i].day === day) i++;
          allKeys++;
          if (day === record.first) { firstKeys++; continue; }
          const period = lines.slice(start, i);
          if (period.some(r => movementKind(r) !== 'Sales' || r.units === null)) { excludedMovements++; continue; }
          const key = period.some(r => r.units > 0) ? 'positive' : 'explicitZero';
          const group = strata[key];
          group.populationKeys++;
          const token = createHash('sha256').update(scope.namespace + '/' + day).digest().readUInt32BE(0);
          if (token % plan.divisors[key]) continue;
          group.sampled++;
          const before = group.evaluated;
          sample(reader, record, scope, day, group, digest);
          if (group.evaluated > before) { stores.add(store); products.add(record.sku); }
        }
      }
      rss.push(process.memoryUsage.rss());
    }
    assert.ok(reader.unchanged());
    assert.equal(allKeys, firstKeys + excludedMovements + strata.positive.populationKeys + strata.explicitZero.populationKeys);
    for (const g of Object.values(strata)) {
      assert.equal(g.evaluated + g.missingBalance, g.sampled);
      for (const k of ['duplicateEquivalent', 'requiredReplay', 'restored']) assert.equal(g[k], g.evaluated);
    }
    const time = process.cpuUsage(cpu);
    return { id, index: reader.sha256, allKeys, firstKeys, excludedMovements, stores: stores.size, products: products.size,
      strata, orderedStateDigest: digest.digest('hex'), performance: {
        seconds: (performance.now()-elapsed)/1000, cpuSeconds: (time.user+time.system)/1e6, storeEndSamples: rss.length,
        meanRss: Math.round(rss.reduce((s,n) => s+n,0)/rss.length), processPeakRss: process.resourceUsage().maxRSS*1024,
      } };
  } finally { reader.close(); }
}

const studies = plan.datasets.map(id => {
  const report = measure(id);
  console.log(id, report.performance, report.strata.positive.evaluated, report.strata.explicitZero.evaluated);
  return report;
});
writeStudy('decision-sensitivity', { schema: plan.schema, classification: plan.classification,
  input: plan.input, implementations, studies });
