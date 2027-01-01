import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { dailyPolicyStores, verifyPolicyRuntime } from '../packages/retail_dashboard/inventory_policy_api.mjs';
import { inventoryBase, createInventoryQuery } from '../packages/retail_dashboard/inventory_api.mjs';
import { shiftDay } from '../packages/contracts/inventory_source.mjs';
import { defaultStudy, openInventory } from '../packages/dataset_manifest/inventory_reader.mjs';
import { storeSnapshot, replayProduct } from '../packages/retail_dashboard/inventory_store.mjs';
import { listingFields } from '../packages/retail_dashboard/inventory_views.mjs';

const route = name => inventoryBase + name + '.json';
const selected = 'dataset=set-c&store=STR-010&sku=PROD-0000148&date=2025-07-26';
const lt = 'dataset=freshretailnet-lt&window=validation&store=16&budget=10';
const date = '&date=2024-10-17';
const present = name => existsSync(join(defaultStudy(), name + '.json'));

test('daily peer evidence stops at the selected close and never changes the ledger or the selected store', {
  skip: ['alignment-set-c', 'alignment-set-d', 'set-c', 'set-d'].every(present) ? false : 'External comparisons required',
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const read = (r, q) => {
    const result = api.query(route(r), q);
    assert.equal(result.status, 200);
    return result.body.data;
  };
  const q = 'dataset=set-c&store=STR-026&sku=PROD-0000116&date=2024-10-28';
  const snapshot = read('snapshot', q);
  const { comparison } = read('reconciliation', q).alignment;
  assert.equal(comparison.status, 'DIAGNOSTIC');
  assert.equal(comparison.conversion, null);
  assert.equal(comparison.snapshot, snapshot.checksum);
  assert.deepEqual(comparison.examples.at(-1), { day: '2024-10-28', peers: 17, multiple: 27,
    supporting: 17, stores: 7, sales: 1, drop: 27, matches: true });
  assert.equal(comparison.examples.at(-2).multiple, null);
  assert.equal(comparison.examples.at(-2).matches, null);
  const past = read('replay', q.replace('10-28','10-26')+'&from=2024-10-01');
  assert.deepEqual(past.alignment.comparison.examples, comparison.examples.slice(0,-2));
  assert.deepEqual(read('replay', q+'&review=1').alignment.comparison, comparison);
  assert.equal(snapshot.ledger.unexplainedNetFlow, -26);
  const units = { stockUnit: 'reported-stock-unit', salesUnit: 'selling-unit',
    conversion: null, unitAssumption: 'ONE_FOR_ONE_UNVERIFIED' };
  assert.deepEqual(snapshot.ledger.comparisonUnits, units);
  assert.deepEqual(snapshot.forecast.comparisonUnits, units);
  const { decision, anomalies, observations } = read('replay', q);
  const decrease = anomalies.find(a => a.anomalyType === 'INVENTORY_DROP_UNEXPLAINED');
  assert.deepEqual(decrease.comparisonUnits, units);
  assert.match(decrease.possibleExplanations[0], /1:1/);
  assert.equal(decision.state, 'DIAGNOSTIC');
  assert.ok(decision.blockedBy.includes('STOCK_UNIT_UNVERIFIED'));
  assert.match(decision.recommendation, /cách cộng tồn/);
  const balance = observations.find(r => r.kind === 'InventorySnapshot');
  assert.equal(balance.quantityUnit, units.stockUnit);
  assert.ok(balance.qualityFlags.includes('STOCK_UNIT_UNVERIFIED'));
  assert.equal(observations.find(r => r.kind === 'Sales').quantityUnit, units.salesUnit);
  assert.deepEqual(read('snapshot', q), snapshot);
  const other = read('history', 'dataset=set-d&store=STR-1006&sku=PROD-138995&date=2026-03-21');
  assert.equal(other.alignment.comparison.examples.at(-1).multiple, 1);
  assert.equal(other.state.ledger.comparisonUnits, undefined);
  assert.notEqual(other.alignment.comparison.source, comparison.source);
});

test('closing-date review excludes the focal store, preserves ranks, and never changes the historical cutoff', {
  skip: ['calendar-set-c', 'set-c'].every(present) ? false : 'External calendar index required',
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const store = 'dataset=set-c&store=STR-006&date=2025-01-26';
  const sku = store + '&sku=PROD-0000202';
  const get = (routeName, query) => {
    const r = api.query(route(routeName), query);
    assert.equal(r.status, 200);
    return r.body.data;
  };
  const before = get('replay', sku);
  const point = before.alignment.calendar.examples.at(-1);
  assert.deepEqual(point, { day: '2025-01-26', boundary: true, daysUntil: 28, sales: 0,
    delta: -1670, changed: true, matches: null, stores: 26, peers: 500, count: 320 });
  const weekday = get('replay', 'dataset=set-c&store=STR-006&sku=PROD-0000016&date=2024-06-04');
  const noSale = weekday.alignment.calendar.examples.at(-1);
  assert.equal(noSale.day, '2024-06-04');
  assert.equal(noSale.boundary, false);
  assert.equal(noSale.sales, 0);
  assert.equal(noSale.delta, 52);
  assert.equal(noSale.changed, true);
  assert.equal(noSale.matches, null);
  const sale = before.alignment.calendar.examples.find(r => r.day === '2025-01-24');
  assert.equal(sale.sales, 62);
  assert.equal(sale.matches, true);
  assert.ok(before.alignment.calendar.examples.every(r => r.day <= before.asOf));
  const after = get('replay', sku.replace('01-26', '02-04') + '&review=1');
  assert.deepEqual(after.alignment.calendar.examples.find(r => r.day === before.asOf), point);
  assert.deepEqual(get('replay', sku+'&review=1').state, before.state);
  const group = get('anomalies', store + '&flow=changed-without-sales&size=50');
  assert.deepEqual(group.noSaleChanges, { increases: 0, decreases: 14, proposed: 7 });
  assert.equal(group.items.length, 14);
  assert.ok(group.items.every(row => row.sales === 0 && row.issues.includes('INVENTORY_DROP_UNEXPLAINED')));
  const full = get('work-queue', store + '&size=50');
  assert.deepEqual(full.items.filter(item => group.items.some(r => r.productId === item.productId)), group.items);
  const smaller = get('work-queue', store + '&flow=changed-without-sales&budget=5');
  assert.deepEqual(smaller.items, group.items);
  assert.equal(smaller.noSaleChanges.proposed, 5);
  assert.equal(api.query(route('anomalies'), 'dataset=set-d&store=STR-1006&date=2026-01-19&flow=changed-without-sales').status, 400);
  assert.equal(api.query(route('anomalies'), store + '&flow=other').status, 400);
});

test('Set D coverage diagnostics preserve unknown balances, bounded hindsight and store-wide rank', {
  skip: present('set-d') ? false : 'External Set D partition required',
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const read = (name, query) => {
    const result = api.query(route(name), query);
    assert.equal(result.status, 200, query);
    return result.body.data;
  };
  const report = new URL('../reports/tasks/inventory_digital_twin_v1/reconciliation_metrics.json', import.meta.url);
  const checks = JSON.parse(readFileSync(report)).independentSQL.gapReview;
  for (const [label, c] of Object.entries(checks.examples)) {
    const q = new URLSearchParams({ dataset: 'set-d', store: c.store, sku: c.sku, date: c.day, channel: c.channel }).toString();
    const before = read('replay', q);
    assert.equal(before.state.onHand, null);
    assert.equal(before.state.inventoryStatus, 'UNKNOWN_INVENTORY');
    assert.equal(before.decision.action, 'REVIEW_MISSING_COVERAGE');
    assert.equal(before.dailyPlanning.allowed, false);
    assert.equal(before.gap.imputed, false);
    assert.equal(before.gap.kind, c.prior ? 'interrupted' : 'no-prior');
    assert.equal(before.gap.prior?.day ?? null, c.prior);
    assert.equal(before.gap.prior?.stock ?? null, c.previous);
    assert.ok(!('review' in before));
    if (c.postReview.first) assert.ok(!JSON.stringify(before).includes(c.postReview.first));
    const after = read('replay', q + '&review=1');
    for (const field of ['gap', 'state', 'decision', 'workItem']) assert.deepEqual(after[field], before[field]);
    assert.equal(after.review.coverage.truncated, label.includes('truncated'));
    assert.deepEqual(after.review.coverage.first, c.postReview.first ?
      { day: c.postReview.first, stock: c.postReview.stock } : null);
  }
  const q = 'dataset=set-d&store=STR-1006&date=2026-01-16';
  const interrupted = read('work-queue', q + '&gap=interrupted');
  const other = read('anomalies', q + '&gap=no-prior');
  assert.deepEqual(interrupted.salesGaps, { 'no-prior': 1, interrupted: 8 });
  assert.equal(other.total, 1);
  assert.equal(interrupted.total, 8);
  const first = read('work-queue', q + '&issue=SALES_WITHOUT_INVENTORY_COVERAGE');
  assert.deepEqual(first.items.filter(r => r.ageDays !== null), interrupted.items);
  assert.deepEqual(first.items.filter(r => r.ageDays === null), other.items);
  const older = read('replay', 'dataset=set-d&store=STR-1006&date=2026-01-14&sku=PROD-110206&from=2026-01-14');
  assert.equal(older.gap.prior.day, '2025-10-29');
  assert.equal(older.gap.equal, null);
  assert.equal(older.gap.prior.snapshot, read('snapshot',
    'dataset=set-d&store=STR-1006&date=2025-10-29&sku=PROD-110206').checksum);
  assert.equal(api.query(route('products'), q + '&gap=other').status, 400);
  assert.equal(api.query(route('products'), 'dataset=set-c&store=STR-006&date=2025-02-04&gap=interrupted').status, 400);
});

test('a changed legacy runtime input cannot silently alter LT replay on an old study', () => {
  verifyPolicyRuntime();
  assert.throws(() => verifyPolicyRuntime(() => '0'.repeat(64)), { code: 'INCOMPATIBLE_INDEX' });
});

test('staleness is linked to an earlier balance even beyond the window without filling the gap or revealing its end', {
  skip: present('set-c') ? false : 'External Set C index required',
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const query = (key, selection) => {
    const result = api.query(route(key), new URLSearchParams(selection).toString());
    assert.equal(result.status, 200);
    return result.body.data;
  };
  const store = { dataset: 'set-c', store: 'STR-016', date: '2026-04-20' };
  const all = query('overview', store);
  assert.deepEqual(all.staleGroups[0], { lastSeen: '2025-12-27', ageDays: 114, outsideWindow: true,
    products: 18, due: 2, proposed: 0 });
  assert.equal(all.staleGroups.reduce((sum, g) => sum + g.products, 0), all.counts.stale);
  const group = query('anomalies', { ...store, lastSeen: '2025-12-27', size: 50 });
  assert.equal(group.items.length, 18);
  assert.ok(group.items.every(r => r.sourceQuality === 'STALE' && r.ageDays === 114 && r.onHand === null));
  assert.deepEqual(group.staleGroups, all.staleGroups);
  const first = group.items[0];
  assert.equal(query('work-queue', { ...store, q: first.productId }).items[0].rank, first.rank);
  assert.equal(query('products', { ...store, lastSeen: '2025-12-27', allocation: 'proposed' }).total, 0);
  for (const choice of [{ lastSeen: store.date }, { lastSeen: '2026-02-30' }, { lastSeen: '2025-12-27', dataset: 'set-d' }]) {
    const q = new URLSearchParams({ ...store, ...choice }).toString();
    assert.equal(api.query(route('anomalies'), q).status, 400);
  }
  const item = { dataset: 'set-c', store: 'STR-007', sku: 'PROD-0000110' };
  const original = query('replay', { ...item, date: '2024-08-24' });
  const row = original.observations.find(r => r.kind === 'InventorySnapshot');
  for (const [date, age] of [['2024-09-20', 27], ['2024-09-21', 28], ['2026-01-27', 521], ['2024-08-25', 1]]) {
    const q = { ...item, date };
    const { state, decision, stale, dailyPlanning } = query('replay', q);
    assert.equal(state.knownSales, null);
    assert.equal(state.onHand, null);
    assert.equal(dailyPlanning.allowed, false);
    assert.equal(stale.imputed, false);
    assert.equal(stale.ageDays, age);
    assert.equal(stale.outsideWindow, age >= 28);
    assert.equal(stale.snapshot, decision.snapshotChecksum);
    assert.equal(stale.prior.snapshot, original.state.checksum);
    assert.equal(stale.prior.observationId, row.observationId);
    assert.equal(stale.prior.checksum, row.checksum);
    assert.equal(stale.prior.fileSha256, row.lineage.fileSha256);
    assert.equal(stale.prior.stock, row.quantity);
    assert.equal(stale.prior.sourceRecordReference, row.sourceRecordReference);
    for (const endpoint of ['evidence', 'decisions', 'reconciliation', 'history']) {
      const data = query(endpoint, q);
      assert.deepEqual(data.stale, stale);
      assert.ok(!JSON.stringify(data).includes('2026-01-28'));
    }
  }
  assert.equal(query('replay', { ...item, date: '2026-01-28' }).stale, undefined);
});

test('invalid and mismatched filters fail before data access, broken metadata is unavailable', t => {
  const directory = mkdtempSync(join(tmpdir(), 'inventory-reader-'));
  const folder = join(directory, 'study');
  mkdirSync(folder);
  const api = createInventoryQuery(folder);
  t.after(() => { api.close(); rmSync(directory, { recursive: true }); });
  const get = (k, q) => api.query(route(k), q);
  for (const q of [selected + '&path=/tmp/data', selected + '&date=2025-02-29', selected + '&review=true',
    selected.replace('2025-07-26', '2025-02-31'), selected.replace('set-c', 'freshretailnet-lt')]) {
    assert.equal(get('replay', q).status, 400);
  }
  assert.equal(get('allocation', lt + date + '&hour=21').status, 400);
  assert.equal(get('policy-comparison', lt + '&week=2024-10-14').status, 400);
  assert.equal(get('policy-comparison', lt + '&week=2024-10-14&date=2024-10-17&review=0').status, 400);
  assert.equal(get('policy-comparison', lt + '&week=2024-10-14&date=2024-10-21&review=1').status, 400);
  assert.equal(get('policy-catalog', 'dataset=set-c&window=validation').status, 400);
  const catalog = 'dataset=freshretailnet-lt&window=validation&week=2024-10-14';
  assert.equal(get('policy-catalog', catalog + '&date=2024-10-21').status, 400);
  assert.equal(get('policy-catalog', catalog + '&date=2024-10-15&review=1').status, 400);
  assert.equal(get('products', 'dataset=set-c&store=S&date=2025-01-01&size=200').status, 400);
  for (const rejected of ['&page=1', '&budget=9', '&review=1', '&issue=STALE_INVENTORY']) {
    assert.equal(get('inspection', selected + rejected).status, 400);
  }
  assert.equal(get('toString', '').status, 404);
  assert.equal(get('replay', selected).status, 503);
  writeFileSync(join(folder, 'set-c.json'), '{"sha256":"../other"}');
  assert.equal(get('replay', selected).body.code, 'INDEX_NOT_READY');
  assert.equal(JSON.stringify(get('readiness', '')).includes(directory), false);
});

test('window evidence resolves previous balances, including gaps, without post-review labels or future boundaries', {
  skip: !present('set-d') || !present('set-c') ? 'External public index required' : false,
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  for (const q of [selected, 'dataset=set-d&store=STR-1006&sku=PROD-100353&date=2026-01-19']) {
    const { state } = api.query(route('replay'), q).body.data;
    const evidence = api.query(route('evidence'), q).body.data;
    assert.equal(evidence.checksum, state.checksum);
    assert.equal(evidence.windowDigest, state.windowDigest);
    assert.equal(evidence.actualAvailabilityTimes, null);
    assert.equal(evidence.periods.length, state.sourceCoverage.periods);
    assert.equal(evidence.periods[0].day, state.windowStart);
    const first = evidence.periods[0];
    const earlier = api.query(route('evidence'), q.replace(state.businessDate, first.day)).body.data;
    assert.equal(earlier.checksum, first.checksum);
    assert.equal(earlier.windowDigest, first.windowDigest);
    assert.equal(earlier.periods[0].day, first.windowStart);
    if (state.datasetId === 'set-c') assert.ok(first.windowStart < state.windowStart);
    assert.equal(evidence.periods.at(-2).stock, state.ledger.previousOnHand);
    assert.equal(evidence.periods.at(-1).stock, state.onHand);
    for (const p of evidence.periods) {
      assert.ok(p.day <= state.knownAt);
      for (const r of p.sources) {
        assert.ok(r.effectiveFrom <= p.day && r.availableAt <= p.day);
        assert.match(evidence.files[r.sourceRecordReference.split('#')[0]], /^[a-f0-9]{64}$/);
        assert.equal(r.effectiveTo, undefined);
        assert.equal(r.audit, undefined);
      }
    }
    assert.equal(api.query(route('evidence'), q+'&review=1').status, 400);
    assert.ok(!JSON.stringify(evidence).includes('9999-12-31'));
  }
});

test('indexed historical replay separates observed, predicted and post-review data', {
  skip: !present('forecast-set-c') || !present('set-d') ? 'External public index required' : false,
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const get = (k, q) => api.query(route(k), q);
  const replay = get('replay', selected).body.data;
  assert.equal(replay.state.onHand, 16);
  assert.equal(replay.mode, 'AS_OF');
  assert.equal(replay.review, undefined);
  assert.equal(replay.predictions.status, 'AVAILABLE');
  assert.equal(replay.predictions.current[0].explanation.drivers.length, 2);
  assert.ok(replay.predictions.timeline.every(r => r.day <= replay.asOf));
  assert.ok(replay.predictions.current.every(r => r.cutoff <= replay.asOf && r.q10 <= r.q50 && r.q50 <= r.q90));
  const after = get('replay', selected + '&review=1').body.data;
  assert.deepEqual(after.review.outcomes.slice(0, 2).map(x => x.stock), [0, 54]);
  assert.deepEqual(after.state, replay.state);
  assert.deepEqual(after.alignment, replay.alignment);
  assert.equal(replay.alignment.through, replay.asOf);
  assert.deepEqual(get('reconciliation', selected).body.data.alignment, replay.alignment);
  const prefix = get('history', selected + '&from=2025-07-26').body.data.alignment;
  assert.equal(prefix.from, prefix.through);
  assert.ok(prefix.eligible <= 1);
  assert.ok(!prefix.latest || prefix.latest.day === prefix.from);
  assert.equal(replay.alignment.eligible, replay.alignment.exact + replay.alignment.larger + replay.alignment.smaller);
  assert.deepEqual(after.predictions, replay.predictions);
  const issue = get('replay', selected.replace('2025-07-26', '2025-07-27')).body.data;
  const limit = issue.predictions.current[0].sensitivity;
  assert.equal(limit.observed, issue.state.knownSales);
  assert.equal(limit.upperBound, null);
  assert.equal(limit.priorCount, 28);
  assert.ok(limit.scenario > limit.observed);
  const forecast = replay.predictions.current.find(r => r.horizon === 7);
  const forecastInput = { index: replay.predictions.checksum, model: forecast.model, statistic: 'q90' };
  const simulate = (changes = {}) => api.query(route('simulation'), selected, { days: 7, forecastInput, ...changes });
  const planned = simulate().body.data;
  assert.equal(planned.observedSnapshotChecksum, replay.state.checksum);
  assert.equal(planned.forecastReference.units, forecast.q90);
  assert.equal(planned.unitAssumption, 'ONE_FOR_ONE_UNVERIFIED');
  assert.equal(planned.scenarios[0].firstSample.demandUnits, Math.round(forecast.q90));
  assert.equal(simulate().body.data.outputChecksum, planned.outputChecksum);
  assert.equal(simulate({ days: 8 }).status, 400);
  assert.equal(simulate({ dailyDemand: 10 }).status, 400);
  assert.equal(simulate({ forecastInput: { ...forecastInput, units: 99 } }).status, 400);
  assert.equal(simulate({ forecastInput: { ...forecastInput, model: 'f'.repeat(64) } }).status, 409);
  assert.equal(simulate({ forecastInput: { ...forecastInput, index: 'f'.repeat(64) } }).status, 409);
  assert.deepEqual(get('replay', selected).body.data, replay);
  const missing = 'dataset=set-d&store=STR-1006&sku=PROD-100353&date=2026-01-19';
  const row = get('history', missing).body.data;
  const unassessed = get('products', 'dataset=set-d&store=STR-1006&date=2026-01-19&risk=unassessed').body.data;
  assert.equal(unassessed.total, unassessed.counts.unassessed);
  assert.ok(unassessed.total && unassessed.items.every(x => x.onHand > 0 && x.threshold === null));
  assert.equal(unassessed.counts.assessable + unassessed.counts.unassessed,
    unassessed.counts.observed - unassessed.counts.zero - unassessed.counts.negative);
  assert.equal(row.state.onHand, null);
  assert.equal(row.state.channelId, 'CH-1');
  assert.deepEqual(get('history', missing + '&channel=CH-1').body.data, row);
  assert.equal(get('history', missing + '&channel=CH-2').status, 404);
  assert.equal(row.predictions.status, 'UNSUPPORTED');
  assert.equal(row.decision.action, 'REVIEW_MISSING_COVERAGE');
  assert.equal(api.query(route('simulation'), missing, {}).status, 422);
  assert.equal(get('ledger', selected + '&index=' + '0'.repeat(64)).status, 409);
  assert.equal(get('replay', selected + '&from=2023-10-01').status, 400);
  assert.equal(get('replay', selected.replace('STR-010', 'invalid')).status, 404);
  assert.equal(get('replay', selected.replace('PROD-0000148', 'invalid')).status, 404);
  assert.equal(get('spatial-binding', selected).body.data.status, 'UNBOUND');
});

test('Set D rolling prefixes match raw SQL after backward seeks, store changes and cache replacement', {
  skip: present('set-d') ? false : 'External daily index required',
}, t => {
  const reader = openInventory('set-d');
  t.after(() => reader.close());
  const latest = reader.summary.last;
  for (const [store, offset] of [['STR-1010', 0], ['STR-1010', 55], ['STR-1010', 4],
    ['STR-1006', 40], ['STR-1006', 100], ['STR-1006', 125], ['STR-1198', 0], ['STR-1044', 0],
    ['STR-1010', 1], ['STR-1109', 4], ['STR-1006', 104], ['STR-1010', 240]]) {
    const day = shiftDay(latest, -offset), from = shiftDay(day, -27);
    const expected = [...reader.storeSeries(store, from, day)];
    const recent = [...reader.listingSeries(store, from, day)];
    assert.equal(recent.length, expected.length);
    for (const [i, group] of recent.entries()) {
      assert.deepEqual(group, expected[i]);
      if (i % 151 === 0) {
        const { record, ...content } = group;
        assert.deepEqual(content, reader.series(record, from, day));
      }
    }
  }
  assert.throws(() => [...reader.listingSeries('STR-1010', '2026-03-30', '2026-04-25')],
    { code: 'DATE_OUT_OF_RANGE' });
});

test('a missing Set D interval stays unknown on both sides of a backward seek and the listing matches replay', {
  skip: present('set-d') ? false : 'External daily index required',
}, t => {
  const reader = openInventory('set-d');
  t.after(() => reader.close());
  const store = 'STR-1006', sku = 'PROD-100435';
  const record = reader.product(store, sku, 'CH-1', '2026-01-15');
  const seen = new Map();
  for (const day of ['2026-01-15', '2026-01-16', '2026-01-23', '2026-01-16', '2026-01-15']) {
    const { state } = replayProduct(reader, record, day, day).next().value;
    const product = storeSnapshot(reader, store, day).products.find(r => r.productId === sku && r.channelId === record.channel);
    assert.deepEqual(product, listingFields(state));
    if (seen.has(day)) assert.equal(state.checksum, seen.get(day));
    seen.set(day, state.checksum);
    if (day === '2026-01-16') {
      assert.equal(product.onHand, null);
      assert.equal(product.ageDays, 1);
      assert.equal(product.inventoryStatus, 'UNKNOWN_INVENTORY');
      assert.ok(product.issues.includes('SALES_WITHOUT_INVENTORY_COVERAGE'));
    } else assert.notEqual(product.onHand, null);
  }
});

test('inspection explains the cutoff on the full queue and reads previous reasons only', {
  skip: present('set-d') && present('set-c') ? false : 'External daily indexes required',
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const query = (k, params) => api.query(route(k), new URLSearchParams(params).toString()).body.data;
  const scope = { dataset: 'set-d', store: 'STR-1006', date: '2026-03-21' };
  const product = { ...scope, sku: 'PROD-138995', channel: 'CH-1' };
  const history = query('replay', product);
  const select = budget => query('inspection', { ...product, budget });
  const first = select(5);
  const wider = select(20);
  assert.equal(first.snapshot, history.state.checksum);
  assert.equal(first.review.workItemId, history.workItem.workItemId);
  assert.equal(first.review.decisionId, history.decision.decisionId);
  assert.equal(first.review.position, 'deferred');
  assert.equal(first.review.reason, 'STABLE_ORDER');
  assert.deepEqual(wider.review.selected, first.review.selected);
  assert.deepEqual(first.review.previous, { from: '2026-02-22', periods: 27, sameReason: 2, last: '2026-03-20' });
  assert.equal(Object.values(first.review.ahead).reduce((s, v) => s+v, 0), first.review.selected.rank-1);
  assert.equal(first.review.selected.rank, query('work-queue', { ...scope, q: product.sku }).items[0].rank);
  assert.equal(first.review.peer.productId, query('work-queue', { ...scope, budget: 5, size: 5 }).items[4].productId);
  assert.equal(wider.review.peer.rank, 20);
  const proposed = query('inspection', { dataset: 'set-c', store: 'STR-006', date: '2025-02-04', sku: 'PROD-0000202' });
  assert.equal(proposed.review.position, 'proposed');
  assert.equal(proposed.review.peer.rank, 11);
  assert.equal(proposed.review.reason, 'PRIORITY');
  const later = api.query(route('inspection'), selected).body.data.review;
  assert.equal(later.position, 'monitoring');
  assert.equal(later.selected.rank, null);
  assert.equal(later.peer, null);
  assert.deepEqual(query('replay', product), history);
});

test('Set D requires an explicit rate and preserves the underlying open review after simulation', {
  skip: present('set-d') ? false : 'External interval source required',
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const q = 'dataset=set-d&store=STR-1198&sku=PROD-159674&date=2026-04-03';
  const replay = () => api.query(route('replay'), q).body.data;
  const before = replay();
  assert.deepEqual(before.dailyPlanning, { allowed: true, canEstimate: false, eligibleHistory: 10, totalHistory: 28 });
  assert.deepEqual(api.query(route('replay'), q + '&from=2026-04-03').body.data.dailyPlanning, before.dailyPlanning);
  assert.equal(before.state.ledger.unexplainedNetFlow, -1);
  assert.equal(before.decision.action, 'CHECK_INVENTORY_RECORD');
  assert.equal(before.workItem.alertReference, before.alert.alertId);
  assert.equal(before.alert.decisionReference, before.decision.decisionId);
  assert.equal(api.query(route('simulation'), q, {}).body.code, 'NO_SALES_HISTORY');
  const input = { dailyDemand: 1 };
  const result = api.query(route('simulation'), q, input).body.data;
  assert.equal(result.origins.dailyDemand, 'USER_ASSUMPTION');
  assert.equal(result.observedSnapshotChecksum, before.state.checksum);
  assert.deepEqual(result.scenarios.map(r => r.firstSample.lostDemandUnits), [1, 3, 5]);
  assert.equal(api.query(route('simulation'), q, input).body.data.outputChecksum, result.outputChecksum);
  assert.deepEqual(replay(), before);
});

test('Set D transition replay binds the score to its state and excludes next balances until review', {
  skip: present('balance-set-d') ? false : 'External Set D transition study required',
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  for (const [store, sku, date, actual] of [['STR-1198', 'PROD-159674', '2026-04-03', 1],
    ['STR-1222', 'PROD-100805', '2026-04-02', 0]]) {
    const query = new URLSearchParams({ dataset: 'set-d', store, sku, date }).toString();
    const replay = suffix => api.query(route('replay'), query + suffix).body.data;
    const regular = replay('');
    const r = regular.balanceRisk;
    assert.equal(r.status, 'AVAILABLE');
    assert.equal(r.snapshot, regular.state.checksum);
    assert.equal(r.origin, date);
    assert.ok(r.historical.last < date && r.trainingCutoff <= r.calibrationCutoff && r.calibrationCutoff <= date);
    assert.equal(r.crossed, true);
    assert.equal(r.changesPriority, false);
    assert.equal(regular.review, undefined);
    assert.ok(!('outcome' in r));
    assert.deepEqual(r, replay('&from=' + date).balanceRisk);
    const reviewed = replay('&review=1');
    assert.deepEqual(reviewed.balanceRisk, r);
    assert.equal(reviewed.review.outcomes[0].stock, actual);
    assert.deepEqual(reviewed.decision, regular.decision);
  }
});

test('shifted weekly shop keeps fractional units, missing stock, negatives and exact tenths distinct', {
  skip: present('test-shop') ? false : 'External weekly shop history required',
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const query = (sku, date) => new URLSearchParams({ dataset: 'test-shop', store: 'SHOP', date, sku }).toString();
  const read = (sku, day) => api.query(route('replay'), query(sku, day)).body.data;
  const fraction = read('A203032', '2020-10-04').state;
  assert.equal(fraction.knownSales, 90.3);
  assert.equal(fraction.ledger.unexplainedNetFlow, 0.3);
  assert.equal(fraction.sourceQuality, 'LEDGER_ONLY');
  assert.equal(fraction.timePrecision, 'WEEK');
  assert.equal(api.query(route('simulation'), query('A203032', '2020-10-04'), {}).status, 422);
  const missing = read('A159343', '2021-02-21');
  assert.equal(missing.decision.action, 'REVIEW_MISSING_COVERAGE');
  assert.equal(missing.state.onHand, null);
  assert.equal(missing.state.knownSales, 4);
  assert.equal(missing.observations.find(r => r.kind === 'InventorySnapshot').valueStatus, 'MISSING');
  const negative = read('A297738', '2021-01-31').state;
  assert.equal(negative.onHand, -190);
  assert.equal(negative.inventoryStatus, 'NEGATIVE_INVENTORY');
  assert.equal(api.query(route('replay'), query('A297738', '2021-02-01')).status, 400);
});

test('the LT catalog reads only its opening hour, including observed stockout and excluding later arrivals', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE blocks(week TEXT, store INTEGER PRIMARY KEY, current BLOB) STRICT');
  const week = '2024-10-14', next = shiftDay(week, 1);
  const put = db.prepare('INSERT OR REPLACE INTO blocks VALUES(?, ?, ?)');
  const missing = Buffer.alloc(91*8);
  for (let i = 0; i < missing.length; i += 4) missing.writeFloatLE(-2, i);
  const later = Buffer.from(missing), now = Buffer.from(missing);
  now.writeFloatLE(-1, 4);
  later.writeFloatLE(.4, 13*8);
  put.run(week, 2, now);
  put.run(week, 3, later);
  const day = dailyPolicyStores(db);
  assert.deepEqual(day(week, week), [2]);
  assert.deepEqual(day(week, next), [3]);
  // Replace the complete suffix, starting at 07h. Earlier eligibility stays identical.
  later.fill(0, 8);
  now.fill(0, 8);
  put.run(week, 2, now);
  put.run(week, 3, later);
  assert.deepEqual(day(week, week), [2]);
  assert.deepEqual(day(week, next), [2, 3]);
});

test('LT prefix agrees with sealed daily totals at every K, no outcomes outside explicit review', {
  skip: present('policy-validation') ? false : 'External LT validation study required',
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const get = (name, q) => {
    const result = api.query(route(name), q);
    assert.equal(result.status, 200);
    assert.equal(result.body.default, 'P0');
    return result.body.data;
  };
  const week = 'dataset=freshretailnet-lt&window=validation&week=2024-10-21';
  const monday = get('policy-catalog', week);
  assert.equal(monday.mode, 'AS_OF');
  assert.equal(monday.date, '2024-10-21');
  assert.ok(!monday.stores.includes(723));
  assert.ok(get('policy-catalog', week + '&date=2024-10-22').stores.includes(723));
  const all = get('policy-catalog', week + '&review=1');
  assert.equal(all.mode, 'POST_REVIEW');
  assert.ok(all.stores.includes(723));
  const request = lt.replace('store=16', 'store=723') + '&date=2024-10-21&hour=6';
  assert.equal(api.query(route('allocation'), request).body.code, 'STORE_NOT_FOUND');
  for (const k of [5, 10, 20]) {
    const base = lt.replace('budget=10', 'budget=' + k);
    const totals = get('policy-comparison', base + '&week=2024-10-14&review=1');
    assert.equal(totals.audit, undefined);
    const detailed = get('policy-comparison', base + '&week=2024-10-14' + date + '&review=1');
    assert.deepEqual(detailed.days, totals.days);
    assert.ok(detailed.audit.rows.length <= k * 6);
    const final = get('allocation', base + date + '&hour=18');
    assert.equal(final.mode, 'AS_OF');
    for (const [arm, n] of Object.entries(final.spend)) {
      assert.equal(n, totals.days[3].results[arm].issued);
      assert.ok(n <= k);
      assert.equal(totals.days.reduce((v, d) => v+d.results[arm].early, 0), totals.storeTotals[arm].early);
    }
  }
  const q = lt + date + '&hour=11&sku=156';
  const at11 = get('allocation', q);
  const item = at11.items[0];
  assert.equal(item.arms.P3.reason, 'DEFERRED');
  assert.equal(item.arms.P5.reason, 'ISSUED');
  assert.equal(at11.curve.at(-1).hour, 11);
  assert.equal(item.postReview, undefined);
  const reviewed = get('allocation', q + '&review=1');
  assert.deepEqual(reviewed.spend, at11.spend);
  assert.equal(reviewed.items[0].postReview.lead, 2);
  const failed = lt.replace('store=16', 'store=358') + '&date=2024-10-19';
  const calls = get('policy-comparison', failed + '&week=2024-10-14&review=1').audit.rows;
  const morning = calls.find(r => r.sku === 376 && r.onset === 14);
  assert.deepEqual(morning.calls, { P0: { hour: 11, lead: 3, slot: 10, page: 1 } });
  assert.equal(calls.filter(r => r.sku === 241 && r.onset === null).length, 4);
  const last = calls.find(r => r.calls.P5?.slot === 10);
  assert.deepEqual([last.sku, last.onset, last.calls.P5.hour], [241, null, 15]);
  const prefix = get('allocation', failed + '&hour=11&page=' + morning.calls.P0.page);
  assert.equal(prefix.audit, undefined);
  const choice = prefix.items.find(r => r.sku === 376);
  assert.equal(choice.postReview, undefined);
  assert.equal(choice.arms.P5.reason, 'DEFERRED');
  assert.ok(choice.arms.P5.floor > choice.score && choice.score > prefix.threshold);
});

test('weekly materialization matches a full SKU replay, excludes later periods and reports open capacity', {
  skip: present('view-test-shop') ? false : 'External materialized weekly view required',
}, async t => {
  const { openInventory } = await import('../packages/dataset_manifest/inventory_reader.mjs');
  const { openShopView, listingFields } = await import('../packages/retail_dashboard/inventory_views.mjs');
  const api = createInventoryQuery();
  const source = openInventory('test-shop');
  const view = openShopView(defaultStudy(), source);
  t.after(() => { view.close(); source.close(); api.close(); });
  for (const day of ['2020-10-04', '2021-02-21', '2022-12-25', '2023-04-23']) {
    const params = 'dataset=test-shop&store=SHOP&date=' + day;
    const data = view.at(day);
    assert.equal(data.trend.at(-1).date, day);
    assert.equal(data.products.length, 2904);
    const listing = api.query(route('work-queue'), params + '&budget=10').body.data;
    assert.equal(listing.counts.due + listing.counts.monitoring, listing.counts.work);
    assert.equal(listing.urgentAboveCapacity, Math.max(listing.counts.urgent - 10, 0));
    assert.equal(listing.proposed + listing.deferred, listing.counts.due);
    for (const key of ['proposed', 'deferred', 'monitoring', 'total']) {
      const expected = key === 'monitoring' ? listing.counts.monitoring : listing[key];
      assert.equal(listing.workGroups.reduce((n, r) => n + r[key], 0), expected);
    }
    for (const group of listing.workGroups.filter(g => g.deferred)) {
      const narrowed = api.query(route('work-queue'), params + '&action=' + group.action + '&allocation=deferred').body.data;
      assert.equal(narrowed.total, group.deferred);
      assert.deepEqual(narrowed.workGroups, listing.workGroups);
      assert.ok(narrowed.items.every(r => r.rank > 10 && r.review.action === group.action));
    }
    for (const sku of ['A203032', 'A159343', 'A297738']) {
      const actual = data.products.find(p => p.productId === sku);
      const state = api.query(route('snapshot'), params + '&sku=' + sku).body.data;
      assert.deepEqual(actual, listingFields(state));
    }
  }
  assert.throws(() => view.at('2023-04-24'), { code: 'DATE_OUT_OF_RANGE' });
});
