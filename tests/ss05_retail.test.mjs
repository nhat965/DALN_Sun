import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createModernFrontendServer, stopModernFrontendServer } from '../frontend/start.mjs';
import { associateSkuSales, checkRetailCompatibility, createRetailContextQuery, retailContextPath } from '../packages/retail_dashboard/retail_context.mjs';
import { retailForecast } from '../packages/retail_dashboard/retail_forecast.mjs';
import { readRetailSales } from '../packages/retail_dashboard/retail_sales.mjs';
import { buildUnifiedStoreFixture } from '../packages/retail_dashboard/store_fixture.mjs';
import { buildInventorySource } from '../packages/retail_dashboard/store_inventory_connected.mjs';

const fixture = buildUnifiedStoreFixture();
const whole = { start: 0, end: 240 };
const simulation = 'mode=SIMULATION';
const featured = report => report.behavior.zones.find(zone => zone.id === 'product-featured');
const expectedSales = [
  [0, 240, 7, 10, 13, 689_000, 98_429],
  [0, 120, 3, 5, 6, 300_000, 100_000],
  [120, 240, 4, 5, 7, 389_000, 97_250],
  [120, 121, 1, 1, 1, 89_000, 89_000],
  [119, 120, 0, 0, 0, 0, null],
];

test('receipt accounting matches the independent seven-receipt oracle and half-open boundaries', () => {
  for (const [start, end, ...expected] of expectedSales) {
    const sales = readRetailSales(fixture, { start, end });
    assert.deepEqual([sales.transactions, sales.lineCount, sales.units, sales.grossRecordedMinor, sales.avgRecordedTicketMinor], expected);
    assert.deepEqual([sales.refundsMinor, sales.netMinor, sales.discountsMinor, sales.taxMinor], [null, null, null, null]);
    assert.equal(sales.rows.reduce((sum, row) => sum + row.revenueMinor, 0), sales.grossRecordedMinor);
    assert.equal(sales.inventory.throughSeconds, 240);
    assert.deepEqual(sales.inventory.rows.map(row => [row.openingUnits, row.receivedUnits, row.soldUnits, row.onHandUnits, row.status]), [
      [4, 4, 6, 2, 'LOW_STOCK'], [6, 0, 4, 2, 'LOW_STOCK'], [3, 0, 3, 0, 'STOCKOUT'],
    ]);
  }
});

test('invalid receipts and placement scope are rejected, while missing balances preserve validated POS', () => {
  for (const mutation of [
    x => { delete x.commerce.receipts; },
    x => x.commerce.receipts.push(x.commerce.receipts[0]),
    x => x.commerce.receipts[0].items.push(x.commerce.receipts[0].items[0]),
    x => { x.commerce.receipts[0].seconds = 240; },
    x => { x.commerce.receipts[0].items[0].quantity = 0; },
    x => { x.commerce.scope.storeId = 'other-store'; },
    x => { x.placements[0].fromSeconds = 1; },
  ]) {
    const source = structuredClone(fixture);
    mutation(source);
    assert.equal(createRetailContextQuery('.', source)(simulation).status, 503);
  }
  for (const inventory of [undefined, [], fixture.commerce.inventory.map(row => ({ ...row, openingUnits: 0 }))]) {
    const source = structuredClone(fixture);
    source.commerce.inventory = inventory;
    const response = createRetailContextQuery('.', source)(simulation);
    assert.equal(response.status, 200);
    const report = response.body;
    assert.equal(report.sales.grossRecordedMinor, 689_000);
    assert.deepEqual([report.inventory.status, report.inventory.throughSeconds, report.inventory.rows], ['UNAVAILABLE', null, []]);
    assert.ok(report.catalog.every(row => row.inventory === null && row.forecast.status === 'UNAVAILABLE'));
  }
});

test('join checks compare every scoped dimension and require supported simulation values', () => {
  const { body } = createRetailContextQuery('.')(simulation);
  const accepted = body.scope;
  assert.deepEqual(checkRetailCompatibility(body.behaviorScope, accepted), { status: 'AVAILABLE', mismatches: [] });
  for (const [key, value] of Object.entries({
    mode: 'RESEARCH', classification: 'real', storeId: 'citic', floorId: 'elsewhere', fixtureRevision: 'other',
    layoutVersion: 'other-layout', layoutRevision: 1, placementRevision: null, clockId: 'HallSeg-PTS',
    timeUnit: 'frames', quantityUnit: 'kg', currency: 'USD', start: 1, end: 239, coordinateRef: 'other-ref',
    coverage: 'INCOMPLETE', timebase: { numerator: 1, denominator: 25 },
  })) {
    const rejected = checkRetailCompatibility({ ...accepted, [key]: value }, accepted);
    assert.equal(rejected.status, 'INCOMPATIBLE');
    assert.ok(rejected.mismatches.includes(key), key);
  }
  for (const invalid of [{ ...accepted, classification: 'real' }, { ...accepted, placementRevision: null },
    { ...accepted, coverage: 'INCOMPLETE' }, { ...accepted, start: 240 }, { ...accepted, storeId: 'other-store' }]) {
    assert.equal(checkRetailCompatibility(invalid, invalid).status, 'INCOMPATIBLE');
  }
});

test('placement conservation leaves ambiguous zones unallocated and same-zone shelves count once', () => {
  const rows = [{ sku: 'A', units: 10, revenueMinor: 50_000 }, { sku: 'B', units: 2, revenueMinor: 7_000 },
    { sku: 'C', units: 1, revenueMinor: 9_000 }];
  const placed = associateSkuSales(rows, [
    { sku: 'A', zoneId: 'X', shelfId: 'x1' }, { sku: 'A', zoneId: 'Y', shelfId: 'y1' },
    { sku: 'B', zoneId: 'X', shelfId: 'x1' }, { sku: 'B', zoneId: 'X', shelfId: 'x2' },
  ]);
  assert.deepEqual(placed.map(row => [row.zoneId, row.units, row.revenueMinor, row.status, row.shelfAttribution]), [
    [null, 10, 50_000, 'AMBIGUOUS_ZONE', 'AMBIGUOUS'], ['X', 2, 7_000, 'MAPPED', 'AMBIGUOUS'],
    [null, 1, 9_000, 'UNMAPPED', 'UNAVAILABLE'],
  ]);
  assert.equal(rows.reduce((sum, row) => sum + row.units, 0), placed.reduce((sum, row) => sum + row.units, 0));
});

test('daily history matches independent rolling-origin oracles for both baselines', () => {
  const expected = [
    ['VN-BANH-01', 4, 17, 1, 4 / 17, -.5, 1.5, 6 / 17, -.5],
    ['VN-GAO-01', 2, 9, 11 / 12, 11 / 27, -5 / 12, 1.5, 6 / 9, -.5],
    ['VN-MAT-01', 1, 4, 2 / 3, 2 / 3, 0, 1, 1, 0],
  ];
  for (const [sku, daily, actual, ...scores] of expected) {
    const result = retailForecast(fixture, sku);
    const { movingAverage, lastValue } = result.evaluation;
    assert.deepEqual([result.predictedDailyUnits, result.forecastTotalUnits, movingAverage.n, lastValue.n, movingAverage.actualUnits, lastValue.actualUnits],
      [daily, daily * 7, 4, 4, actual, actual]);
    const got = [movingAverage.mae, movingAverage.wape, movingAverage.bias, lastValue.mae, lastValue.wape, lastValue.bias];
    got.forEach((value, index) => assert.ok(Math.abs(value - scores[index]) < 1e-12, sku + ' score ' + index));
  }
});

test('forecast uses earlier observations, preserves unknowns and separates ETA from on-hand', () => {
  const sku = 'VN-BANH-01';
  const input = buildInventorySource(fixture.scope);
  const history = input.history.filter(row => row.sku === sku);
  history.slice(-3).forEach((row, index) => { row.soldUnits = 2 + index * 2; });
  assert.equal(retailForecast(fixture, sku, input).predictedDailyUnits, 4);
  history.at(-1).coverage = 'MISSING';
  assert.equal(retailForecast(fixture, sku, input).predictedDailyUnits, null);
  history.at(-1).coverage = 'COMPLETE';
  history.at(-1).stockout = true;
  assert.equal(retailForecast(fixture, sku, input).predictedDailyUnits, null);
  history.forEach(row => { row.soldUnits = 0; row.stockout = false; });
  const zero = retailForecast(fixture, sku, input);
  assert.equal(zero.predictedDailyUnits, 0);
  assert.equal(zero.evaluation.lastValue.mae, 0);
  assert.equal(zero.evaluation.lastValue.wape, null);
  const empty = retailForecast(fixture, sku, { ...input, history: [] });
  assert.equal(empty.evaluation.status, 'INSUFFICIENT_DATA');
  assert.equal(empty.evaluation.lastValue.mae, null);
  assert.throws(() => retailForecast(fixture, sku, { ...input, anchorSeconds: 239 }), /Incompatible/);
  const later = buildInventorySource(fixture.scope);
  later.pendingShipments[0].etaDate = '2026-12-08';
  const stock = structuredClone(fixture);
  stock.commerce.inventory[0].openingUnits = 9; // 9 + 4 − 6 = 7 units at the anchor.
  const risk = retailForecast(stock, sku, later).replenishment;
  assert.deepEqual([risk.demandDuringLeadTime, risk.onHandUnits, risk.eligibleInboundUnits, risk.shortfallUnits], [12, 7, 0, 5]);
  const original = retailForecast(fixture, sku).replenishment;
  assert.deepEqual([original.demandDuringLeadTime, original.onHandUnits, original.eligibleInboundUnits, original.shortfallUnits], [12, 2, 8, 2]);
  const honey = retailForecast(fixture, 'VN-MAT-01').replenishment;
  assert.deepEqual([honey.shortfallUnits, honey.shortfallBeforeEtaUnits], [0, 1]);
});

test('modern endpoint serves aggregate-only fixture data, rejects mismatches and isolates modes', async context => {
  const root = mkdtempSync(path.join(tmpdir(), 'smartstore-ss05-'));
  mkdirSync(path.join(root, 'assets'));
  writeFileSync(path.join(root, 'index.html'), '<!doctype html>');
  const server = createModernFrontendServer(root, root);
  context.after(async () => {
    await stopModernFrontendServer(server);
    rmSync(root, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const send = (suffix = '', init) => fetch(origin + retailContextPath + '?' + simulation + suffix, init);
  const full = await send('&zone=product-featured&sku=VN-BANH-01').then(response => response.json());
  assert.deepEqual(full.selected, { zone: 'product-featured', sku: 'VN-BANH-01' });
  assert.deepEqual([full.behavior.arrivals, full.behavior.occupancy.numerator, full.behavior.occupancy.denominator, full.behavior.heatmap.seconds,
    full.behavior.dwellSeconds, full.checkout.arrivals], [35, 754, 240, 719, 430, 23]);
  assert.deepEqual([featured(full).validSamples, featured(full).dwellSeconds, featured(full).associatedSkuSalesMinor], [225, 205, 150_000]);
  assert.deepEqual(full.placements.map(row => [row.sku, row.zoneId, row.shelfId]), [
    ['VN-BANH-01', 'product-featured', 'featured-display'], ['VN-GAO-01', 'product-essentials', 'essentials-shelf'],
    ['VN-MAT-01', 'product-low', 'specialty-shelf'],
  ]);
  assert.equal(full.mapping.associatedMinor, full.sales.grossRecordedMinor);
  assert.equal(full.behavior.fragments, undefined);
  assert.equal(full.sales.receipts, undefined);
  assert.equal(full.conversion.status, 'NOT_APPLICABLE');
  assert.equal((await send('', { headers: { Origin: 'https://example.org' } })).status, 403);
  assert.equal((await send('', { method: 'POST' })).status, 405);
  assert.equal((await fetch(origin + retailContextPath + '?mode=INVALID')).status, 400);
  for (const query of ['&start=120&end=120', '&end=241', '&start=NaN', '&sku=unknown', '&zone=HA', '&start=0&start=1', '&extra=unknown']) {
    assert.equal((await send(query)).status, 400, query);
  }
  for (const query of ['&store=citic', '&floor=HA', '&clock=PTS', '&fixture=other', '&revision=1', '&currency=USD', '&unit=kg']) {
    assert.equal((await send(query)).status, 409, query);
  }
  for (const mode of ['RESEARCH', 'RETAIL_PILOT']) {
    const response = await fetch(origin + retailContextPath + '?mode=' + mode);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.status, 'UNAVAILABLE');
    assert.deepEqual(Object.keys(data).sort(), ['message', 'mode', 'schemaVersion', 'status']);
  }
  const configurationUrl = origin + '/store/configuration.json';
  const snapshot = await fetch(configurationUrl).then(response => response.json());
  snapshot.configuration.zones.find(row => row.id === 'product-featured').bounds[3] = 1.9;
  const save = await fetch(configurationUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot) });
  assert.equal(save.status, 200);
  assert.equal((await send('&layout=saved&revision=0')).status, 409);
  const saved = await send('&layout=saved&revision=1').then(response => response.json());
  assert.deepEqual(saved.compatibility, { status: 'INCOMPATIBLE', mismatches: ['layoutRevision', 'placementRevision'] });
  assert.deepEqual([featured(saved).validSamples, featured(saved).associatedSkuSalesMinor, featured(saved).skus.length], [0, null, 0]);
  assert.equal(saved.behavior.trajectoriesRegenerated, false);
  assert.deepEqual(saved.behavior.occupancy, full.behavior.occupancy);
  assert.deepEqual(saved.sales, full.sales);
  assert.deepEqual(saved.inventory, full.inventory);
});
