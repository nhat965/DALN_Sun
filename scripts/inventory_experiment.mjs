import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { writeStudy } from './inventory_output.mjs';
import { openInventory, scopeOf, indexedPeriods, replayProduct } from '../packages/retail_dashboard/inventory_store.mjs';
import { createInventorySession, buildInventoryBundle } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { groceryInventory, inventoryFiles, dayDistance, shiftDay } from '../packages/contracts/inventory_observation.mjs';
import { inventoryReviewVersion, reviewSummary } from '../packages/retail_dashboard/inventory_decision.mjs';
import { comparisonUnits, ledgerVersion } from '../packages/retail_dashboard/inventory_ledger.mjs';

const implementations = Object.fromEntries([
  'scripts/inventory_experiment.mjs',
  'packages/contracts/inventory_observation.mjs',
  'packages/contracts/inventory_source.mjs',
  'packages/contracts/evidence_state.mjs',
  'packages/dataset_manifest/inventory_reader.mjs',
  'packages/retail_dashboard/evidence_state_engine.mjs',
  'packages/retail_dashboard/evidence_state_reducer.mjs',
  'packages/retail_dashboard/inventory_store.mjs',
  'packages/retail_dashboard/inventory_ledger.mjs',
  'packages/retail_dashboard/inventory_decision.mjs',
].map(name => [name, createHash('sha256').update(readFileSync(new URL('../' + name, import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n')).digest('hex')]));

const inc = (object, key, amount = 1) => { object[key] = (object[key] ?? 0) + amount; };
const base = r => ({ dataset: r.dataset, index: r.sha256, ...r.summary, ledgerVersion,
  ...(comparisonUnits(r.dataset) && { comparisonUnits: comparisonUnits(r.dataset) }),
  implementations, mode: 'RESEARCH_ONLY', evidenceClass: 'PUBLIC_RESEARCH_DATA', rejected: {}, examples: {} });
const timing = () => {
  const start = performance.now(), cpu = process.cpuUsage(), samples = [];
  return {
    sample() { samples.push(process.memoryUsage.rss()); },
    end(n) {
      const time = (performance.now() - start) / 1000;
      const spent = process.cpuUsage(cpu);
      return { wallSeconds: time, cpuSeconds: (spent.user + spent.system) / 1e6,
        processPeakRSS: process.resourceUsage().maxRSS * 1024,
        averageSampledRSS: Math.round(samples.reduce((a, b) => a + b, 0) / samples.length),
        rssSamples: samples.length, rowsPerSecond: n / time };
    },
  };
};
function example(s) {
  const { decision, alert, workItem } = buildInventoryBundle(s);
  return { dataset: s.datasetId, store: s.storeId, sku: s.productId, channel: s.channelId, date: s.businessDate,
    onHand: s.onHand, sales: s.knownSales, status: s.inventoryStatus, issues: s.issues, residual: s.ledger.unexplainedNetFlow,
    decision: decision?.action ?? null, linked: Boolean(workItem && workItem.alertReference === alert?.alertId),
    threshold: s.forecast.threshold, velocity: s.forecast.velocity, checksum: s.checksum };
}
function reconstruct(reader) {
  const weekly = reader.cadence === 7;
  const grocery = reader.dataset === groceryInventory.id;
  const shop = reader.dataset === 'test-shop';
  const out = { ...base(reader), rows: 0, states: 0, balances: 0, internalGaps: 0, missingTailExcluded: true,
    workload: { priority: {}, actions: {}, unchangedFromPrevious: 0, candidatePeriods: 0, episodeStarts: 0 },
    status: {}, issues: {}, issuesOnSourceRows: {}, raw: {}, flows: {}, audit: { flagged: 0, byIssue: {}, withAny: 0 },
    note: 'Coverage between first and last source row of each series. Audit flags are retrospective only.' };
  const clock = timing();
  const hash = createHash('sha256');
  const workloads = new Map();
  const schedule = { version: inventoryReviewVersion, eligible: 0, scheduledLater: 0, urgent: 0,
    urgentDeferredByCadence: 0, byReason: {}, budgets: {} };
  let best = 0;
  for (const { store } of reader.stores) {
    for (const record of reader.catalog(store, reader.summary.last)) {
      const data = reader.series(record, record.first, reader.summary.last);
      const last = data.lines.at(-1).day;
      const calendar = dayDistance(record.first, last) / reader.cadence + 1;
      out.internalGaps += calendar - data.lines.length;
      out.rows += data.lines.length;
      for (const row of data.lines) {
        inc(out.raw, 'returnFlag_' + row.returnFlag + '_units_' + Math.sign(row.units));
        if (grocery && row.units === 0) inc(out.raw, 'zeroSales');
        if (shop && row.stock === null) inc(out.raw, 'beforeLedger');
        if (!Number.isInteger(row.units)) inc(out.raw, 'fractionalSales');
        if (row.stock === 0 && row.units > 0) inc(out.raw, 'zeroWithPositiveSignedUnits');
        if (row.available === 0) inc(out.raw, 'weeklyUnavailableFlag');
        if (row.available === 0 && row.units > 0) inc(out.raw, 'unavailableWithSales');
      }
      const before = out.states;
      let priorAction = null;
      for (const { state: s, rows, audit } of replayProduct(reader, record, record.first, last, data)) {
        out.states++;
        hash.update(s.checksum);
        inc(out.status, s.inventoryStatus);
        const review = reviewSummary(s);
        const bucket = store + '/' + s.businessDate;
        if (!workloads.has(bucket)) workloads.set(bucket, { all: 0, due: 0, urgent: 0 });
        const current = workloads.get(bucket);
        if (review) {
          current.all++;
          if (review.due) { current.due++; schedule.eligible++; }
          else { schedule.scheduledLater++; inc(schedule.byReason, review.cadence); }
          if (review.priority === 'REVIEW' || review.priority === 'HIGH') {
            current.urgent++;
            schedule.urgent++;
            if (!review.due) schedule.urgentDeferredByCadence++;
          }
          out.workload.candidatePeriods++;
          inc(out.workload.priority, review.priority);
          inc(out.workload.actions, review.action);
          if (priorAction === review.action) out.workload.unchangedFromPrevious++;
          else out.workload.episodeStarts++;
        }
        priorAction = review?.action ?? null;
        if (s.onHand !== null) out.balances++;
        for (const issue of s.issues) inc(out.issues, issue);
        if (!rows.length) continue;
        const { observedDelta, unexplainedNetFlow: residual, status } = s.ledger;
        inc(out.flows, status);
        if (observedDelta !== null) inc(out.flows, 'delta_' + Math.sign(observedDelta));
        if (residual !== null) {
          inc(out.flows, 'net_' + Math.sign(residual));
          inc(out.flows, 'netUnits_' + Math.sign(residual), residual);
        }
        if (audit) {
          out.audit.flagged++;
          if (s.issues.length) out.audit.withAny++;
        }
        for (const issue of s.issues) {
          inc(out.issuesOnSourceRows, issue);
          if (audit) inc(out.audit.byIssue, issue);
          if (!out.examples[issue] && s.forecast.periods >= 14) out.examples[issue] = example(s);
        }
        if (s.inventoryStatus === 'LOW_STOCK_CANDIDATE' && !s.issues.length && s.forecast.observations === 28 &&
            s.forecast.expectedShortfall > best && s.onHand <= 20 && s.forecast.velocity < 10) {
          best = s.forecast.expectedShortfall;
          out.examples.risk = example(s);
        }
      }
      assert.equal(out.states - before, calendar);
      clock.sample();
    }
  }
  if (grocery) {
    assert.equal(out.rows, groceryInventory.file.rows);
    assert.equal(out.balances, 0);
    assert.equal(out.status.UNKNOWN_INVENTORY, out.rows);
    assert.equal(out.workload.candidatePeriods, 0);
    out.note = 'Daily volume only. No inventory series. Static lot profiles stay outside this ledger.';
  } else assert.equal(out.rows, inventoryFiles[shop ? 'test-shop/history.parquet' : weekly ? 'set-a/weekly.parquet' : 'set-c/daily.parquet'].rows);
  assert.equal(out.states, out.rows + out.internalGaps);
  if (reader.dataset === 'set-c') assert.equal(out.rows, out.balances);
  if (shop) {
    assert.equal(out.balances + out.raw.beforeLedger, out.rows);
    out.note = 'Shifted public history only. A week-end ledger level can be carried forward. No warehouse receipts, hidden weeks or physical counts. SHOP is a local identifier.';
  }
  assert.equal(schedule.urgentDeferredByCadence, 0);
  assert.equal(schedule.eligible + schedule.scheduledLater, out.workload.candidatePeriods);
  schedule.storePeriods = workloads.size;
  for (const k of [5, 10, 20]) {
    const totals = { proposedBefore: 0, proposedAfter: 0, dueAboveCapacity: 0, urgentAboveCapacity: 0 };
    for (const row of workloads.values()) {
      totals.proposedBefore += Math.min(row.all, k);
      totals.proposedAfter += Math.min(row.due, k);
      totals.dueAboveCapacity += Math.max(0, row.due-k);
      totals.urgentAboveCapacity += Math.max(0, row.urgent-k);
    }
    schedule.budgets[k] = totals;
  }
  out.workload.schedule = schedule;
  out.ledgerCoverage = out.balances / out.states;
  out.workload.basis = 'Potential checks per SKU-period before inspection budget. Consecutive same actions are not independently verified incidents.';
  out.timelineCoverage = out.rows / out.states;
  out.orderedStatesSha256 = hash.digest('hex');
  out.performance = clock.end(out.rows);
  return out;
}

function intervals(reader) {
  const clock = timing(), hash = createHash('sha256');
  const out = { ...base(reader), salesRows: 0, intervals: 0, keys: 0, keysWithMultipleLines: 0, linesAfterJoin: 0,
    spans: { gaps: 0, gapDays: 0, overlaps: 0, invalid: 0, open: 0, negative: 0, zero: 0 },
    coverage: { positive: 0, zero: 0, negative: 0, missing: 0, conflict: 0 }, issuesOnKeys: {}, flows: {},
    positiveSalesMissing: 0, note: 'All keyed source rows, including returns. Inclusive endpoints. Balance comparisons on consecutive days only. Only two-day windows for key-level reconciliation. Examples replay 28 periods.' };
  for (const { store } of reader.stores) {
    for (const { record, lines, intervals } of reader.storeSeries(store, reader.summary.first, reader.summary.last)) {
      const scope = scopeOf(reader.dataset, record);
      out.intervals += intervals.length;
      out.salesRows += lines.length;
      let end = null;
      for (const span of intervals) {
        if (span.start > span.end) out.spans.invalid++;
        if (span.end === '9999-12-31') out.spans.open++;
        if (end !== null && span.start <= end) out.spans.overlaps++;
        if (end && dayDistance(end, span.start) > 1) {
          out.spans.gaps++;
          out.spans.gapDays += dayDistance(end, span.start) - 1;
        }
        if (span.stock < 0) out.spans.negative++;
        if (span.stock === 0) out.spans.zero++;
        if (span.stock < 0 && !out.examples.negative && span.stock < -1 && dayDistance(record.first, span.start) > 28) {
          out.examples.negative = example(replayProduct(reader, record, span.start, span.start).next().value.state);
        }
        if (end === null || span.end > end) end = span.end;
      }
      let p = 0;
      for (let i = 0; i < lines.length;) {
        const start = i, day = lines[i].day;
        while (i < lines.length && lines[i].day === day) i++;
        out.keys++;
        if (i - start > 1) out.keysWithMultipleLines++;
        const yesterday = shiftDay(day, -1);
        while (p < intervals.length && intervals[p].end < yesterday) p++;
        let q = p;
        while (q < intervals.length && intervals[q].start <= day) q++;
        const data = { lines: lines.slice(start, i), intervals: intervals.slice(p, q) };
        const session = createInventorySession(scope);
        let s;
        for (const period of indexedPeriods(scope, data, yesterday, day)) {
          s = session.step(period.day, period.rows);
          if (period.day === day) out.linesAfterJoin += period.rows.filter(r =>
            ['Sales', 'Return', 'NetUnits'].includes(r.kind)).length;
        }
        const bucket = s.conflictReasons.length ? 'conflict' : s.onHand === null ? 'missing' :
          s.onHand < 0 ? 'negative' : s.onHand === 0 ? 'zero' : 'positive';
        hash.update(JSON.stringify([store, record.sku, record.channel, day, s.onHand, s.knownSales, s.knownReturns]));
        inc(out.coverage, bucket);
        inc(out.flows, s.ledger.status);
        for (const type of s.issues) inc(out.issuesOnKeys, type);
        if (bucket === 'missing' && (s.knownSales ?? s.ledger.partialAmounts?.Sales) > 0) {
          out.positiveSalesMissing++;
          if (!out.examples.missing && start >= 3 && intervals.length && dayDistance(record.first, day) > 28) {
            out.examples.missing = example(replayProduct(reader, record, day, day).next().value.state);
          }
        }
      }
    }
    clock.sample();
  }
  assert.equal(out.salesRows, inventoryFiles['set-d/sales.parquet'].rows);
  assert.equal(out.intervals, inventoryFiles['set-d/stock.parquet'].rows);
  assert.equal(out.linesAfterJoin, out.salesRows);
  assert.equal(Object.values(out.coverage).reduce((a, b) => a + b), out.keys);
  out.baselineDifference = { keys: out.keys - 123928, missing: out.coverage.missing - 32866 };
  out.orderedKeysSha256 = hash.digest('hex');
  out.joinCoverage = (out.keys - out.coverage.missing - out.coverage.conflict) / out.keys;
  out.performance = clock.end(out.intervals + out.salesRows);
  return out;
}

for (const dataset of process.argv.length > 2 ? process.argv.slice(2) : ['set-c', 'set-d', 'set-a', 'test-shop', 'bhagwati']) {
  const reader = openInventory(dataset);
  try {
    const result = dataset === 'set-d' ? intervals(reader) : reconstruct(reader);
    assert(reader.unchanged());
    writeStudy('metrics-' + dataset, result);
    console.log(dataset, result.performance, result.rows ?? result.keys, result.coverage ?? result.status);
  } finally { reader.close(); }
}
