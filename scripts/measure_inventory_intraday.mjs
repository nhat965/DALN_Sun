// Replay every selected public facility through the shared observed-state and work API.
// Freeze the complete as-of pass before requesting any fifth-publication outcome.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import { intradayDates, intradayName, transferDates } from '../packages/dataset_manifest/inventory_nhi.mjs';
import { compareReminders } from '../frontend/src/intelligence/inventory/reminders.ts';
import { writeStudy } from './inventory_output.mjs';

const files = ['scripts/measure_inventory_intraday.mjs', 'packages/dataset_manifest/inventory_nhi.mjs',
  'packages/contracts/inventory_observation.mjs', 'packages/retail_dashboard/inventory_intraday_api.mjs',
  'packages/retail_dashboard/inventory_api.mjs', 'packages/retail_dashboard/inventory_ledger.mjs',
  'packages/retail_dashboard/evidence_state_reducer.mjs', 'packages/retail_dashboard/evidence_state_engine.mjs',
  'packages/retail_dashboard/inventory_decision.mjs', 'frontend/src/intelligence/inventory/reminders.ts',
  'frontend/src/intelligence/inventory/intradayCalendar.ts'];
const signatures = () => Object.fromEntries(files.map(f => [f, createHash('sha256').update(
  readFileSync(new URL('../'+f, import.meta.url), 'utf8').replaceAll('\r\n','\n')).digest('hex')]));
const implementations = signatures();
const date = process.argv[2] ?? intradayDates[1];
assert.ok(process.argv.length === 2 || process.argv.length === 3 && transferDates.includes(date));
const api = createInventoryQuery();
const started = performance.now(), cpu = process.cpuUsage();
const dataset = intradayName;
const issued = [], last = new Map(), cases = new Set(), alerts = new Set();
const hourly = {}, cohorts = {};
const totals = { current: 0, stillPositive: 0, falseZero: 0, tooOld: 0, missing: 0, staleQuantity: 0 };
let source, scores, model, protocol;
function get(route, q) {
  const response = api.query(inventoryBase + 'intraday-' + route + '.json',
    new URLSearchParams({ dataset, date, ...q, ...(route === 'replay' && { index: source, scoreIndex: scores }) }).toString());
  assert.equal(response.status, 200);
  const { body: { index, protocol: hash, data } } = response;
  source ??= index; scores ??= data.scoreIndex; protocol ??= hash;
  assert.ok(scores && data.scoreStatus === 'EXPLORATORY');
  assert.equal(index, source);
  assert.equal(data.scoreIndex, scores);
  assert.equal(hash, protocol);
  assert.equal(data.date, date);
  if (route === 'catalog') {
    assert.ok(!('review' in data || 'session' in data));
    return response.body;
  }
  assert.equal('session' in data, q.session === 1);
  return data;
}
function count(groups, key, outcome) {
  const row = groups[key] ??= { issued: 0, verified: 0, zero: 0, positive: 0, missing: 0, outside: 0 };
  row.issued++;
  if (outcome.status === 'MISSING') row.missing++;
  else if (outcome.status === 'OUTSIDE_WINDOW') row.outside++;
  else {
    assert.equal(outcome.status, 'OBSERVED');
    row.verified++;
    if (outcome.onHand === 0) row.zero++;
    else row.positive++;
  }
}

try {
  const stream = createHash('sha256');
  let prior;
  const publicationOutputChecksums = [];
  for (let step = 0; step <= 60; step++) {
    const catalog = get('catalog', { step, sku: 'MASK-A' });
    const { watch, asOf, fresh } = catalog.data;
    const plan = await compareReminders(catalog, prior);
    publicationOutputChecksums.push(plan.outputChecksum);
    prior = catalog;
    model ??= watch.model;
    assert.equal(watch.model, model);
    assert.equal(watch.items.length, Math.ceil(watch.total/100));
    let repeats = 0;
    for (const row of watch.items) {
      const { store, sku } = row;
      const key = store + '/' + sku;
      const prev = last.get(key);
      assert.equal(row.previous, prev >= step-5 ? prev : null);
      if (row.previous !== null) repeats++;
      last.set(key, step);
      const q = { step, store, sku };
      const { state, score, decision, workItem, alert, mode, review, scenario } = get('replay', q);
      assert.equal(mode, 'AS_OF');
      assert.equal(review, undefined);
      assert.equal(state.knownAt, asOf);
      assert.equal(score.model, model);
      assert.equal(score.position, row.position);
      assert.equal(score.risk, row.risk);
      assert.equal(score.budget, watch.budget);
      assert.ok(score.explanation && !score.production);
      assert.equal(score.explanation.features.find(v => v.key === 'remaining').value, row.remaining);
      assert.equal(state.onHand, row.remaining);
      assert.equal(state.knownReceipts, null);
      assert.equal(state.repeatedPublication, !fresh);
      assert.equal(decision.snapshotChecksum, state.checksum);
      assert.equal(decision.action, 'MONITOR_STOCKOUT_RISK');
      assert.equal(workItem.status, 'OPEN');
      assert.equal(workItem.ownerGroup, null);
      assert.equal(workItem.alertReference, alert.alertId);
      assert.equal(alert.decisionReference, decision.decisionId);
      cases.add(workItem.caseReference);
      alerts.add(alert.alertId);
      assert.equal(scenario.observedSnapshotChecksum, state.checksum);
      assert.equal(scenario.configuration.stride, 5);
      assert.equal(scenario.realOrders, false);
      if (scenario.guarded === null) scenario.carried === null ? totals.missing++ : totals.tooOld++;
      else if (scenario.guarded === 0) totals.falseZero++;
      else {
        totals.stillPositive++;
        if (scenario.guarded !== state.onHand) totals.staleQuantity++;
      }
      totals.current++;
      const signed = { q, asOf, fresh, repeat: row.previous !== null, position: row.position,
        decision: decision.decisionId, snapshot: state.checksum, alert: alert.alertId, work: workItem.workItemId };
      issued.push(signed);
      stream.update(JSON.stringify(signed));
    }
    assert.equal(repeats, watch.repeats);
  }
  const frozen = stream.digest('hex');
  assert.equal(issued.length, alerts.size);
  const frozenAt = performance.now();
  const sessions = new Map();
  let paired = 0;
  for (const row of issued) {
    const { q, asOf, fresh, repeat } = row;
    const after = get('replay', { ...q, review: 1 });
    assert.equal(after.mode, 'POST_REVIEW');
    assert.equal(after.state.checksum, row.snapshot);
    assert.equal(after.decision.decisionId, row.decision);
    assert.equal(after.workItem.workItemId, row.work);
    assert.equal(after.alert.alertId, row.alert);
    assert.ok(after.review.status === 'OUTSIDE_WINDOW' || after.review.asOf > asOf);
    const pair = q.store + '/' + q.sku;
    if (!sessions.has(pair)) {
      const audit = get('replay', { ...q, review: 1, session: 1 });
      assert.equal(audit.mode, 'POST_REVIEW');
      assert.equal(audit.session.model, model);
      assert.equal(audit.session.rows.length, 61);
      assert.ok(!('decision' in audit || 'workItem' in audit));
      sessions.set(pair, new Map(audit.session.rows.filter(r => r.selected).map(r => [r.step,r])));
    }
    const stored = sessions.get(pair);
    const comparison = stored.get(q.step);
    assert.equal(comparison.at, asOf);
    assert.equal(comparison.risk, after.score.risk);
    assert.equal(comparison.remaining, after.state.onHand);
    assert.equal(comparison.targetAt, after.review.asOf ?? null);
    assert.equal(comparison.targetBalance, after.review.onHand ?? null);
    assert.equal(comparison.result, after.review.status === 'OBSERVED' ?
      after.review.onHand === 0 ? 'HIT' : 'FALSE_ALERT' : after.review.status);
    assert.ok(stored.delete(q.step));
    paired++;
    for (const group of ['all', q.sku, repeat ? 'seenInLastFive' : 'notInLastFive',
      fresh ? 'newSourceTime' : 'repeatedSourceTime', q.sku + (repeat ? '-repeat' : '-new')]) {
      count(cohorts, group, after.review);
    }
    count(hourly, asOf.slice(11,13) + ' UTC', after.review);
  }
  assert.ok([...sessions.values()].every(v => v.size === 0));
  assert.equal(sessions.size, cases.size);
  const spent = process.cpuUsage(cpu);
  const performanceStats = { asOfSeconds: (frozenAt-started)/1000, postReviewSeconds: (performance.now()-frozenAt)/1000,
    cpuSeconds: (spent.system+spent.user)/1e6, peakRss: process.resourceUsage().maxRSS*1024 };
  assert.deepEqual(signatures(), implementations);
  const result = { schema: 'inventory.nhi.work.1', dataset, date, source, protocol, scores, model, implementations,
    status: 'RETROSPECTIVE_ONLY', scope: 'All global top 1% selections. One case per facility and item this morning. ' +
      'Last five refers to previous publications on the same pair, not staff actions. No suppression or reranking.',
    observations: 61, orderedDecisionsSha256: frozen, distinctCases: cases.size, proposals: issued.length,
    postReviewIdentical: issued.length, cohorts, hourly, guardedEveryFifth: totals, performance: performanceStats };
  result.sessionVerification = { publicationOutputChecksums, paired, sessions: sessions.size };
  writeStudy(date === intradayDates[1] ? 'nhi-work' : 'nhi-work-' + date, result);
  console.log(JSON.stringify({ date, proposals: issued.length, paired, distinctCases: cases.size, frozen, performanceStats }));
} finally {
  api.close();
}
