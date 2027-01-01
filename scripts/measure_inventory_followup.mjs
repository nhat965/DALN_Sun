// Count dated evidence independently of the reducer. Work is frozen before follow-up.
// No panel expansion, outcome joins in the serving path or raw data in the report.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dayDistance, inventoryRevision, shiftDay } from '../packages/contracts/inventory_source.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { defaultStudy, openInventory } from '../packages/dataset_manifest/inventory_reader.mjs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import { inventoryReviewVersion } from '../packages/retail_dashboard/inventory_decision.mjs';
import { openQueueView } from '../packages/retail_dashboard/inventory_queue_view.mjs';
import { horizons, workReviewVersion } from '../packages/retail_dashboard/inventory_work_review.mjs';
import { writeStudy } from './inventory_output.mjs';

const config = 'configs/research/inventory-work-review-v1.json';
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const protocol = JSON.parse(read(config));
const reference = 'reports/tasks/inventory_digital_twin_v1/queue_rotation.json';
const archive = JSON.parse(read(reference)).results;
const inputs = [config, reference, 'scripts/measure_inventory_followup.mjs',
  'packages/retail_dashboard/inventory_api.mjs', 'packages/retail_dashboard/inventory_work_review.mjs'];
const implementations = Object.fromEntries(inputs.map(file => [file, createHash('sha256').update(read(file)).digest('hex')]));
assert.equal(protocol.version, workReviewVersion);
assert.equal(protocol.reference, inventoryReviewVersion);
assert.equal(protocol.revision, inventoryRevision);
assert.deepEqual(protocol.horizons, horizons);
const primary = protocol.primaryBudget;
const width = horizons.at(-1);
const demos = {
  'set-c': [['STR-016', '2026-04-20', 'PROD-0000310'], ['STR-006', '2025-01-26', 'PROD-0000202'],
    ['STR-006', '2025-02-04', 'PROD-0000202'], ['STR-010', '2025-07-26', 'PROD-0000148'],
    ['STR-001', '2025-02-05', 'PROD-0000126'], ['STR-026', '2024-10-28', 'PROD-0000116']],
  'set-d': [['STR-1006', '2026-03-21', 'PROD-138995'], ['STR-1006', '2026-01-19', 'PROD-100353'],
    ['STR-1006', '2026-01-16', 'PROD-100435'], ['STR-1198', '2026-04-03', 'PROD-159674'],
    ['STR-1222', '2026-04-02', 'PROD-100805']],
};

const key = (sku, channel) => sku + '/' + channel;
const laterDue = (a, b) => b != null && b.action === a.action && b.reason === a.reason;
const bin = rank => rank <= 5 ? '1-5' : rank <= 10 ? '6-10' : rank <= 20 ? '11-20' : '>20';
const through = () => ({ complete: 0, anyNewRecord: 0, anySameDue: 0, sameDueWithoutNewRecord: 0,
  noBalance: 0, sameDueNoBalance: 0, sameDueOnlyOriginal: 0, anyValueChange: 0 });
const group = () => ({ origins: 0, missingOrigin: 0, throughSeven: through(),
  exact: Object.fromEntries(horizons.map(n => [n, { observedWindow: 0, censored: 0, missing: 0, firstAfterGap: 0,
    sameRecord: 0, otherRecord: 0, otherRecordSameValue: 0, negative: 0, zero: 0, positive: 0, sameDue: 0,
    sameDueSameRecord: 0, sameDueMissing: 0 }])) });
const compact = () => ({ origins: 0, missingOrigin: 0, throughSeven: through() });

// Read one store. An inclusive binary search over disjoint intervals also
// handles isolated dates. Open ends are never incremented or expanded.
function dates(reader, store, first, last) {
  const map = new Map();
  const daily = reader.dataset === 'set-c';
  let records = 0;
  for (const { record, lines, intervals } of reader.storeSeries(store, first, last)) {
    const data = daily ? lines : intervals;
    const k = key(record.sku, record.channel);
    assert.ok(!map.has(k));
    map.set(k, data);
    records += data.length;
    for (let i = 1; i < data.length; i++) {
      assert.ok(daily ? data[i-1].day < data[i].day : data[i-1].end < data[i].start);
    }
  }
  return { records, find(k, day) {
    const data = map.get(k);
    let a = 0, b = data.length;
    while (a < b) {
      const m = (a + b) >>> 1;
      if ((daily ? data[m].day : data[m].start) <= day) a = m+1;
      else b = m;
    }
    const row = data[b-1];
    return !row || row.stock === null || (daily ? row.day !== day : row.end < day) ? null : row;
  } };
}

// At most eight daily frames remain live in the rolling pass. Each key is unique.
function dated(frame) {
  const index = new Map(frame.jobs.map(r => [key(r.productId, r.channelId), r]));
  assert.equal(index.size, frame.jobs.length);
  return { ...frame, index };
}

function count(frames, book, stats, byStore) {
  const start = frames[0];
  const n = frames.length - 1;
  for (const row of start.jobs) {
    const k = key(row.productId, row.channelId);
    const initial = book.find(k, start.date);
    assert.equal(initial?.stock ?? null, row.onHand);
    const buckets = [stats.all, stats.ranks[bin(row.rank)] ??= group()];
    for (const limit of protocol.budgets) if (row.rank <= limit) buckets.push(stats.budgets[limit]);
    if (row.rank <= primary) buckets.push(stats.reasons[row.reason] ??= group(), byStore);
    for (const g of buckets) {
      g.origins++;
      if (!initial) g.missingOrigin++;
      if (g.exact) for (const h of horizons) if (h > n) g.exact[h].censored++;
    }
    let fresh = false, balance = false, repeat = false, changed = false;
    for (let t = 1; t <= n; t++) {
      const next = book.find(k, frames[t].date);
      const due = laterDue(row, frames[t].index.get(k));
      const same = next && initial && next.line === initial.line;
      if (due) repeat = true;
      if (next) {
        balance = true;
        if (!same) fresh = true;
        if (initial && initial.stock !== next.stock) changed = true;
      }
      if (horizons.includes(t)) for (const g of buckets) {
        if (!g.exact) continue;
        const h = g.exact[t];
        h.observedWindow++;
        if (due) h.sameDue++;
        if (!next) {
          h.missing++;
          if (due) h.sameDueMissing++;
        } else {
          h[next.stock < 0 ? 'negative' : next.stock > 0 ? 'positive' : 'zero']++;
          if (!initial) h.firstAfterGap++;
          else if (same) {
            h.sameRecord++;
            if (due) h.sameDueSameRecord++;
          } else {
            h.otherRecord++;
            if (initial.stock === next.stock) h.otherRecordSameValue++;
          }
        }
      }
    }
    if (n === width) for (const g of buckets) {
      const w = g.throughSeven;
      w.complete++;
      if (fresh) w.anyNewRecord++;
      if (repeat) w.anySameDue++;
      if (changed) w.anyValueChange++;
      if (!balance) w.noBalance++;
      if (repeat && !fresh) {
        w.sameDueWithoutNewRecord++;
        w[balance ? 'sameDueOnlyOriginal' : 'sameDueNoBalance']++;
      }
    }
  }
}

function verifyCounts(g) {
  const w = g.throughSeven;
  assert.equal(w.sameDueWithoutNewRecord, w.sameDueOnlyOriginal + w.sameDueNoBalance);
  assert.ok(w.anyValueChange <= w.anyNewRecord && w.anyNewRecord + w.noBalance <= w.complete);
  if (!g.exact) return;
  assert.equal(w.complete, g.exact[width].observedWindow);
  for (const h of Object.values(g.exact)) {
    assert.equal(g.origins, h.observedWindow + h.censored);
    assert.equal(h.observedWindow, h.missing + h.sameRecord + h.otherRecord + h.firstAfterGap);
    assert.equal(h.observedWindow, h.missing + h.positive + h.negative + h.zero);
    assert.ok(h.sameDue <= h.observedWindow && h.sameDue >= h.sameDueSameRecord + h.sameDueMissing);
  }
}

// Validate the complete response against the original queue and independent
// dated lookup, plus a single-cutoff replay for status and work identifiers.
function verifyApi(api, reader, store, date, frames, book, stats, timings, sku) {
  const base = { dataset: reader.dataset, store, date, revision: inventoryRevision, index: reader.sha256 };
  const call = (route, params, status = 200) => {
    const r = api.query(inventoryBase + route + '.json', new URLSearchParams(params).toString());
    assert.equal(r.status, status, [base.dataset, store, date, route, r.body.code].join(' '));
    return r.body.data;
  };
  const selection = { ...base, budget: String(primary) };
  const jobs = frames[0].jobs;
  const read = (query, marked) => {
    call('inspection-review', query, 400);
    const start = performance.now();
    const result = call('inspection-review', { ...query, review: '1' });
    const { outputChecksum, ...payload } = result;
    const elapsed = performance.now() - start;
    if (!marked) timings.push(elapsed);
    assert.equal(outputChecksum, evidenceChecksum(payload));
    const { rows, available, horizons: h, inputChecksum, through: cutoff, mode, completion,
      classification, realActions, ...scope } = payload;
    assert.deepEqual(scope, { ...base, version: workReviewVersion, reference: inventoryReviewVersion, budget: primary,
      due: jobs.length, selection: marked ? 'MARKED' : 'PROPOSED' });
    assert.equal(inputChecksum, evidenceChecksum([scope, rows.map(({ days, ...row }) => row)]));
    assert.equal(available, frames.length-1);
    assert.equal(cutoff, frames.at(-1).date);
    assert.deepEqual([mode, completion, classification, realActions], ['POST_REVIEW', 'UNVERIFIED', 'RETROSPECTIVE_ONLY', false]);
    assert.equal(rows.length, marked ? 1 : Math.min(primary, jobs.length));
    const totals = Array.from({ length: available }, () => ({ missing: 0, firstAfterGap: 0, sameRecord: 0,
      otherRecord: 0, negative: 0, zero: 0, positive: 0, sameDue: 0, sameCase: 0 }));
    for (const [i, row] of rows.entries()) {
      const k = key(row.sku, row.channel);
      if (!marked) assert.equal(row.rank, i+1);
      else assert.deepEqual([row.sku, row.channel, row.snapshot, row.check.workItemId],
        [query.sku, query.channel, query.snapshot, query.work]);
      assert.equal(row.rank, frames[0].index.get(k)?.rank ?? null);
      assert.equal(row.days.length, available);
      for (const [t, p] of [row, ...row.days].entries()) {
        const frame = frames[t];
        const job = frame.index.get(k);
        const stock = book.find(k, frame.date);
        const file = reader.dataset === 'set-c' ? 'set-c/daily.parquet' : 'set-d/stock.parquet';
        assert.deepEqual([p.day, p.stock, p.effectiveFrom, p.record], [frame.date, stock?.stock ?? null,
          stock?.start ?? stock?.day ?? null, stock ? file + '#' + stock.line : null]);
        const snapshot = call('replay', { ...base, sku: row.sku, channel: row.channel, date: p.day, from: p.day });
        const { state, decision: d, workItem: w } = snapshot;
        assert.ok(!('review' in snapshot) && !('days' in snapshot) && snapshot.mode === 'AS_OF');
        assert.deepEqual([state.knownAt, state.onHand, state.checksum, state.inventoryStatus], [p.day, p.stock, p.snapshot, p.status]);
        assert.equal(Boolean(d?.due), Boolean(job));
        if (job) assert.deepEqual([d.reasonCode, d.action, d.priority], [job.reason, job.action, job.priority]);
        assert.deepEqual(p.check, d ? { action: d.action, reason: d.reasonCode, priority: d.priority, due: d.due,
          caseReference: d.caseReference, decisionId: d.decisionId, workItemId: w.workItemId, status: 'OPEN' } : null);
        if (d) assert.ok(w.status === 'OPEN' && w.ownerGroup === null);
        stats.points++;
        if (t === 0) continue;
        const same = d?.action === row.check.action && d?.reasonCode === row.check.reason;
        const due = same && d.due;
        const change = !stock ? 'MISSING' : !row.record ? 'FIRST_AFTER_GAP' : row.record === p.record ? 'SAME_RECORD' : 'OTHER_RECORD';
        assert.deepEqual([p.change, p.sameCase, p.sameDue], [change, same, due]);
        const c = totals[t-1];
        if (!stock) c.missing++;
        else {
          c[stock.stock < 0 ? 'negative' : stock.stock > 0 ? 'positive' : 'zero']++;
          c[!row.record ? 'firstAfterGap' : row.record === p.record ? 'sameRecord' : 'otherRecord']++;
        }
        if (same) c.sameCase++;
        if (due) c.sameDue++;
      }
    }
    assert.deepEqual(h, horizons.map(days => ({ days, censored: days > available, counts: totals[days-1] ?? null })));
    stats[marked ? 'marked' : 'queues']++;
    stats.rows += rows.length;
    if (marked) stats.examples.push({ store, date, sku, channel: query.channel, stock: rows[0].stock,
      reason: rows[0].check.reason, rank: rows[0].rank, after: rows[0].days.map(p => [p.stock, p.change,
        p.check?.reason ?? null, p.check?.due ?? false]), outputChecksum });
    return outputChecksum;
  };
  const digest = read(selection, false);
  if (sku) {
    const chosen = call('inspection', { ...selection, sku });
    if (chosen.review) read({ ...selection, sku, channel: chosen.channel, snapshot: chosen.snapshot, work: chosen.review.workItemId }, true);
    else stats.demosWithoutWork.push({ store, date, sku });
  }
  return digest;
}

function study(reader, view, api) {
  const before = process.cpuUsage(), started = performance.now(), memory = [];
  const { dataset, summary: { first, last } } = reader;
  const expected = archive[dataset];
  const hash = createHash('sha256'), responses = createHash('sha256');
  const budgets = Object.fromEntries(protocol.budgets.map(k => [k, group()]));
  const all = group(), stores = {}, ranks = {}, reasons = {};
  const checks = { queues: 0, marked: 0, rows: 0, points: 0, demosWithoutWork: [], examples: [] };
  const times = [];
  let days = 0, empty = 0, stockRecords = 0, apiSeconds = 0;
  for (const { store, first: start } of reader.stores) {
    const book = dates(reader, store, start, last);
    stockRecords += book.records;
    const mid = shiftDay(start, Math.ceil(dayDistance(start, last)/2));
    let middle, end;
    const sample = new Map(demos[dataset].filter(([s]) => s === store).map(([, d, sku]) => [d, sku]));
    const frames = [];
    const entry = stores[store] = { ...compact(), days: 0, empty: 0 };
    for (let date = start; date <= last; date = shiftDay(date, 1)) {
      const frame = view.at(store, date);
      hash.update(JSON.stringify([store, frame]));
      frames.push(dated(frame));
      days++;
      entry.days++;
      if (frame.jobs.length === 0) { empty++; entry.empty++; }
      else { end = date; if (!middle && date >= mid) middle = date; }
      if (frames.length > width) {
        count(frames, book, { all, ranks, budgets, reasons }, entry);
        frames.shift();
      }
    }
    while (frames.length) { count(frames, book, { all, ranks, budgets, reasons }, entry); frames.shift(); }
    for (const date of [middle, end]) if (date && !sample.has(date)) sample.set(date, null);
    const time = performance.now();
    for (const [date, sku] of sample) {
      const window = [];
      for (let d = date; d <= last && window.length <= width; d = shiftDay(d, 1)) window.push(dated(view.at(store, d)));
      responses.update(verifyApi(api, reader, store, date, window, book, checks, times, sku));
    }
    apiSeconds += (performance.now() - time)/1000;
    assert.ok(reader.unchanged() && view.unchanged());
    memory.push(process.memoryUsage.rss());
  }
  const orderedInput = hash.digest('hex');
  assert.deepEqual([days, all.origins, orderedInput, reader.sha256], [expected.days, expected.jobs, expected.orderedInput, expected.source]);
  for (const g of [all, ...Object.values(budgets), ...Object.values(ranks),
    ...Object.values(reasons), ...Object.values(stores)]) verifyCounts(g);
  const sum = groups => Object.values(groups).reduce((n,g) => n+g.origins, 0);
  assert.equal(sum(ranks), all.origins);
  assert.equal(sum(reasons), budgets[primary].origins);
  assert.equal(sum(stores), budgets[primary].origins);
  const used = process.cpuUsage(before);
  times.sort((a,b) => a-b);
  const pct = q => times[Math.ceil(q*times.length)-1];
  const timing = { totalSeconds: (performance.now()-started)/1000, includingVerificationSeconds: apiSeconds,
    cpuSeconds: (used.system+used.user)/1e6, processPeakRSS: process.resourceUsage().maxRSS*1024,
    meanStoreEndRSS: Math.round(memory.reduce((n,r) => n+r,0)/memory.length),
    inProcessPrimaryQueueMs: { n: times.length, p50: pct(0.5), p95: pct(0.95), max: times.at(-1) } };
  console.log(dataset, all.origins, 'due work origins checked,', checks.points, 'linked API states,', timing.totalSeconds.toFixed(1), 's');
  return { first, last, index: reader.sha256, queue: view.sha256, orderedInput, days, empty, stockRecords,
    all, budgets, ranks, reasons, stores, checks: { ...checks, orderedQueues: responses.digest('hex') }, timing };
}

const api = createInventoryQuery();
const results = {};
try {
  for (const dataset of protocol.datasets) {
    const reader = openInventory(dataset);
    try {
      const view = openQueueView(defaultStudy(), reader);
      try { results[dataset] = study(reader, view, api); } finally { view.close(); }
    } finally { reader.close(); }
  }
} finally { api.close(); }
writeStudy('work-review', { schema: workReviewVersion, protocol: config, classification: protocol.status, primary,
  implementations, unit: 'Due jobs by store, product, channel and day. Repeated origins and overlapping follow-up remain separate.',
  exact: 'Day n after an origin. observedWindow counts in-panel dates including missing balances. sameDue requires the original action and reason to be due again.',
  throughSeven: 'Complete seven-day windows only. A different source row or first row after a gap counts as new even if the number is unchanged. noBalance means no number all seven days.',
  examples: 'Per subsequent date in order: [stock, record comparison, primary reason or null, due]. The rank is null for monitored work.',
  timing: 'One Windows process across both datasets. Reported queue latencies exclude HTTP, auxiliary reading, verification calls and browser time.',
  limits: 'No physical inspection, confirmation, causal outcome, independence assumption, closure, ordering or ranking change.',
  results });
