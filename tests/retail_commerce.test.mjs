import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { get } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildCommerce } from '../packages/retail_dashboard/commerce.mjs';
import { makeCommerceFixture } from '../packages/retail_dashboard/commerce_fixture.mjs';
import {
  buildCommerceIntelligence, buildDemandForecast, makeCommerceBehavior,
} from '../packages/retail_dashboard/commerce_intelligence.mjs';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';

const date = day => `2026-01-${String(day).padStart(2, '0')}`;
const timestamp = (day, hours = '00') => `${date(day)}T${hours}:00:00Z`;
const line = (sku, quantity, unitPriceMinor, discountMinor = 0) => ({ sku, quantity, unitPriceMinor, discountMinor });
const testError = { code: 'RETAIL_COMMERCE_INVALID' };

function sampleInput() {
  return {
    schemaVersion: 1,
    scope: {
      id: 'qa-commerce-fixture', storeId: 'qa-store', mode: 'SIMULATION', classification: 'SIMULATED_DATA',
      currency: 'VND', timeZone: 'UTC', start: timestamp(1), end: timestamp(4),
    },
    coverage: [1, 2, 3].map(day => ({ date: date(day), complete: true })),
    catalog: [{ sku: 'A', name: 'Product A', group: 'Group' }, { sku: 'B', name: 'Product B', group: 'Group' }],
    receipts: [
      { id: 'original', timestamp: timestamp(1, '09'), status: 'SALE', lines: [line('A', 2, 100, 10), line('B', 1, 240)] },
      { id: 'void', timestamp: timestamp(2, '09'), status: 'CANCELED', lines: [line('B', 9, 400)] },
      { id: 'refund', timestamp: timestamp(3, '09'), status: 'REFUND', originalReceiptId: 'original', lines: [line('A', 1, 100, 5)] },
      { id: 'second', timestamp: timestamp(3, '10'), status: 'SALE', lines: [line('A', 1, 100)] },
    ],
    inventory: {
      opening: [{ sku: 'A', onHand: 3, threshold: 3 }, { sku: 'B', onHand: 1, threshold: 1 }],
      events: [
        { id: 'pending', timestamp: timestamp(2, '12'), sku: 'B', kind: 'INCOMING', quantity: 2 },
        { id: 'received', timestamp: timestamp(3, '08'), sku: 'A', kind: 'RESTOCK', quantity: 2 },
      ],
    },
  };
}

test('covered POS calendar retains explicit zero days and distinguishes sale, refund and canceled records', () => {
  const commerce = buildCommerce(sampleInput());
  assert.equal(commerce.scope.mode, 'SIMULATION');
  assert.equal(commerce.scope.classification, 'SIMULATED_DATA');
  assert.deepEqual(commerce.provenance, { classification: 'SIMULATED_DATA', fixtureId: 'qa-commerce-fixture' });
  const { totals, daily } = commerce.sales;
  const figures = day => [day.refundMinor, day.revenueMinor, day.transactions, day.units, day.soldUnits];
  assert.deepEqual(daily.map(day => day.date), [date(1), date(2), date(3)]);
  assert.deepEqual(daily.map(figures), [[0, 430, 1, 3, 3], [0, 0, 0, 0, 0], [95, 5, 1, 0, 1]]);
  assert.deepEqual(totals, {
    grossMinor: 540, discountMinor: 10, salesMinor: 530, refundMinor: 95, revenueMinor: 435,
    transactions: 2, units: 3, refundedUnits: 1, unitsPerTransaction: 1.5, averageTransactionValueMinor: 218,
  });
  assert.deepEqual(daily.map(day => day.unitsBySku), [{ A: 2, B: 1 }, { A: 0, B: 0 }, { A: 0, B: 0 }]);
  assert.deepEqual(daily.map(day => day.soldUnitsBySku), [{ A: 2, B: 1 }, { A: 0, B: 0 }, { A: 1, B: 0 }]);

  const canceledOnly = sampleInput();
  canceledOnly.receipts = [canceledOnly.receipts[1]];
  const noTransactions = buildCommerce(canceledOnly).sales.totals;
  assert.equal(noTransactions.revenueMinor, 0);
  assert.equal(noTransactions.transactions, 0);
  assert.equal(noTransactions.unitsPerTransaction, null);
  assert.equal(noTransactions.averageTransactionValueMinor, null);
});

test('inventory applies sales and restock, keeps incoming separate and rejects overselling', () => {
  const { inventory } = buildCommerce(sampleInput());
  const bySku = Object.fromEntries(inventory.items.map(({ sku, onHand, incoming, suggested, status }) => [
    sku, { onHand, incoming, suggested, status },
  ]));
  assert.deepEqual(bySku, {
    A: { onHand: 2, incoming: 0, suggested: 1, status: 'LOW_STOCK' },
    B: { onHand: 0, incoming: 2, suggested: 0, status: 'STOCKOUT' },
  });
  assert.deepEqual(inventory.history.map(({ sku, kind, delta, onHand }) => [sku, kind, delta, onHand]), [
    ['A', 'SALE', -2, 1], ['B', 'SALE', -1, 0], ['B', 'INCOMING', 0, 0], ['A', 'RESTOCK', 2, 3], ['A', 'SALE', -1, 2],
  ]);

  const input = sampleInput();
  input.inventory.opening[0].onHand = 1;
  assert.throws(() => buildCommerce(input), testError);
  const incomingIsNotStock = sampleInput();
  incomingIsNotStock.receipts.push({ id: 'unavailable-sale', timestamp: timestamp(3, '11'), status: 'SALE', lines: [line('B', 1, 240)] });
  assert.throws(() => buildCommerce(incomingIsNotStock), testError);
});

test('linked partial receipts consume pending quantities and adjustments change physical stock', () => {
  const input = sampleInput();
  input.inventory.events.push(
    { id: 'partial-delivery', timestamp: timestamp(3, '07'), sku: 'B', kind: 'RECEIVE', quantity: 1, incomingId: 'pending' },
    { id: 'damaged-stock', timestamp: timestamp(3, '08'), sku: 'B', kind: 'ADJUSTMENT', quantity: -1 },
  );
  const { inventory } = buildCommerce(input);
  const { onHand, incoming, suggested, status } = inventory.items.find(item => item.sku === 'B');
  assert.deepEqual({ onHand, incoming, suggested, status }, { onHand: 0, incoming: 1, suggested: 0, status: 'STOCKOUT' });
  assert.deepEqual(inventory.history.filter(row => row.sku === 'B').map(row => [row.kind, row.quantity, row.delta, row.onHand, row.incoming]), [
    ['SALE', 1, -1, 0, 0], ['INCOMING', 2, 0, 0, 2], ['RECEIVE', 1, 1, 1, 1], ['ADJUSTMENT', -1, -1, 0, 1],
  ]);

  const overReceipt = structuredClone(input);
  overReceipt.inventory.events.push({ id: 'excess', timestamp: timestamp(3, '09'), sku: 'B', kind: 'RECEIVE', quantity: 2, incomingId: 'pending' });
  assert.throws(() => buildCommerce(overReceipt), testError);
  const wrongSku = structuredClone(input);
  wrongSku.inventory.events[2].sku = 'A';
  assert.throws(() => buildCommerce(wrongSku), testError);
  const belowZero = structuredClone(input);
  belowZero.inventory.events[3].quantity = -2;
  assert.throws(() => buildCommerce(belowZero), testError);
});

test('adapter rejects incomplete input, duplicate IDs and uncapped or unmatched refunds', () => {
  const invalidInputs = [
    ['missing inventory', input => { delete input.inventory; }],
    ['missing coverage date', input => { input.coverage.splice(1, 1); }],
    ['incomplete coverage', input => { input.coverage[1].complete = false; }],
    ['duplicate coverage date', input => { input.coverage[1].date = input.coverage[0].date; }],
    ['date outside scope', input => { input.receipts[1].timestamp = timestamp(4); }],
    ['duplicate receipt', input => { input.receipts[1].id = input.receipts[0].id; }],
    ['duplicate catalog SKU', input => { input.catalog[1].sku = input.catalog[0].sku; }],
    ['duplicate receipt line SKU', input => { input.receipts[0].lines[1].sku = 'A'; }],
    ['duplicate inventory event', input => { input.inventory.events[1].id = input.inventory.events[0].id; }],
    ['unknown original receipt', input => { input.receipts[2].originalReceiptId = 'unknown'; }],
    ['refund of cancellation', input => { input.receipts[2].originalReceiptId = 'void'; }],
    ['refund before original sale', input => { input.receipts[2].timestamp = timestamp(1, '08'); }],
    ['refund quantity above original sale', input => { input.receipts[2].lines[0] = line('A', 3, 100); }],
    ['refund amount above original sale', input => { input.receipts[2].lines[0] = line('A', 1, 191); }],
    ['cumulative refund above original sale', input => {
      input.receipts.push({ id: 'refund-again', timestamp: timestamp(3, '11'), status: 'REFUND', originalReceiptId: 'original', lines: [line('A', 1, 100)] });
    }],
    ['cross-mode data', input => { input.scope.mode = 'RESEARCH'; }],
    ['mixed provenance', input => { input.scope.classification = 'REAL'; }],
  ];
  for (const [label, mutate] of invalidInputs) {
    const input = sampleInput();
    mutate(input);
    assert.throws(() => buildCommerce(input), testError, label);
  }
});

test('aggregate joins use complete matching store dates and keep phase comparison descriptive', () => {
  const commerce = buildCommerce(makeCommerceFixture());
  const behavior = makeCommerceBehavior();
  const result = buildCommerceIntelligence(commerce, behavior);
  assert.equal(result.status, 'AVAILABLE');
  assert.equal(commerce.sales.totals.salesMinor, 7_073_000);
  assert.equal(commerce.sales.totals.refundMinor, 161_000);
  assert.equal(commerce.sales.totals.revenueMinor, 6_912_000);
  assert.equal(commerce.sales.totals.transactions, 54);
  assert.equal(commerce.sales.totals.units, 199);
  assert.equal(commerce.sales.daily.reduce((sum, day) => sum + day.soldUnits, 0), 202);
  assert.deepEqual(result.totals, { entries: 683, transactions: 54, transactionRate: 54 / 683, revenueMinor: 6_912_000 });
  assert.equal(result.traffic.length, 28);
  assert.deepEqual(result.traffic.find(day => day.date === date(8)), {
    date: date(8), entries: 0, revenueMinor: 0, transactions: 0, transactionRate: null,
  });
  assert.deepEqual(result.comparison.before, {
    start: date(1), end: date(15), entries: 315, transactions: 26, transactionRate: 26 / 315, revenueMinor: 3_455_000,
  });
  assert.deepEqual(result.comparison.after, {
    start: date(15), end: date(29), entries: 368, transactions: 28, transactionRate: 28 / 368, revenueMinor: 3_457_000,
  });
  assert.deepEqual(Object.fromEntries(result.zones.map(({ zoneId, entries, engagement, units, revenueMinor }) => [
    zoneId, [entries, engagement, units, revenueMinor],
  ])), {
    featured: [336, 336 / 683, 95, 2_350_000],
    essentials: [221, 221 / 683, 9, 612_000],
    specialty: [125, 125 / 683, 15, 1_335_000],
  });
  for (const insight of result.insights) {
    assert.ok(insight.evidence && insight.scope && insight.assumptions && insight.limitations && insight.evaluation);
  }

  const alteredScopes = [
    { storeId: 'different-store' }, { classification: 'REAL' }, { id: 'different-fixture' },
    { mode: 'RESEARCH' }, { start: timestamp(2) }, { timeZone: 'Asia/Bangkok' },
  ];
  for (const scope of alteredScopes) {
    const invalid = buildCommerceIntelligence(commerce, { ...behavior, scope: { ...behavior.scope, ...scope } });
    assert.equal(invalid.status, 'UNAVAILABLE', JSON.stringify(scope));
  }
  const sameUtcWindow = { ...behavior, scope: { ...behavior.scope, start: '2026-01-01T00:00:00.000Z' } };
  assert.deepEqual(buildCommerceIntelligence(commerce, sameUtcWindow), result);
  const incompleteBehavior = { ...behavior, daily: behavior.daily.filter(day => day.date !== date(8)) };
  assert.equal(buildCommerceIntelligence(commerce, incompleteBehavior).status, 'UNAVAILABLE');
  const unboundedDenominator = structuredClone(behavior);
  unboundedDenominator.daily[0].zoneEntries.featured = behavior.daily[0].entries + 1;
  assert.equal(buildCommerceIntelligence(commerce, unboundedDenominator).status, 'UNAVAILABLE');
  const withUnrelatedIdentifiers = structuredClone(behavior);
  Object.assign(withUnrelatedIdentifiers.daily[0], { cameraId: 'unrelated-camera', personId: 'unrelated-person' });
  assert.deepEqual(buildCommerceIntelligence(commerce, withUnrelatedIdentifiers), result);
});

test('sold-unit forecasts use 21 initial days and 7 rolling one-step holdout predictions', () => {
  const commerce = buildCommerce(makeCommerceFixture());
  const forecast = buildDemandForecast(commerce);
  assert.equal(forecast.status, 'AVAILABLE');
  assert.equal(forecast.metric, 'MAE');
  assert.equal(forecast.trainDays, 21);
  assert.equal(forecast.holdoutDays, 7);
  const byMethod = new Map(forecast.models.map(model => [model.id, model]));
  assert.equal(byMethod.size, 3);
  const expected = {
    naive: { predictions: [5, 8, 11, 4, 7, 10, 7], mae: 23 / 7, next: 6 },
    'seasonal-naive': { predictions: [7, 6, 9, 6, 9, 8, 5], mae: 15 / 7, next: 8 },
    'moving-average': { predictions: [22 / 3, 7, 8, 23 / 3, 22 / 3, 7, 8], mae: 2, next: 23 / 3 },
  };
  for (const [id, oracle] of Object.entries(expected)) {
    const model = byMethod.get(id);
    assert.ok(model, id);
    assert.deepEqual(model.predictions.map(({ date: day }) => day), Array.from({ length: 7 }, (_, i) => date(i + 22)));
    assert.deepEqual(model.predictions.map(({ actual }) => actual), [8, 11, 4, 7, 10, 7, 6]);
    assert.deepEqual(model.predictions.map(({ predicted }) => predicted), oracle.predictions);
    assert.ok(Math.abs(model.mae - oracle.mae) < 1e-10);
    assert.deepEqual(model.next, { date: date(29), predicted: oracle.next });
  }

  const changed = structuredClone(commerce);
  changed.sales.daily[27].soldUnits += 30;
  const recomputed = buildDemandForecast(changed);
  for (const model of recomputed.models) {
    assert.deepEqual(model.predictions.map(({ predicted }) => predicted), expected[model.id].predictions);
    assert.equal(model.predictions.at(-1).actual, 36);
  }
  assert.equal(recomputed.models.find(({ id }) => id === 'naive').next.predicted, 36);
  const missingDay = { ...commerce, sales: { ...commerce.sales, daily: commerce.sales.daily.filter(day => day.date !== date(8)) } };
  assert.equal(buildDemandForecast(missingDay).status, 'UNAVAILABLE');
});

function request(port, pathname) {
  return new Promise((resolve, reject) => {
    const outgoing = get({ host: '127.0.0.1', port, path: pathname }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body }));
      response.on('error', reject);
    });
    outgoing.on('error', reject);
  });
}

test('synthetic commerce starts without saved research evidence and stays exclusive to simulation', async context => {
  const emptyRoot = await mkdtemp(path.join(os.tmpdir(), 'smartstore-commerce-'));
  context.after(() => rmdir(emptyRoot));
  const server = await createRetailProductServer(emptyRoot);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));
  const { port } = server.address();
  const commerce = await request(port, '/product/commerce.json');
  assert.equal(commerce.status, 200);
  const result = JSON.parse(commerce.body);
  assert.equal(result.scope.mode, 'SIMULATION');
  assert.equal(result.scope.classification, 'SIMULATED_DATA');
  assert.equal(result.sales.totals.revenueMinor, 6_912_000);
  assert.equal(result.forecast.status, 'AVAILABLE');
  assert.equal(result.intelligence.status, 'AVAILABLE');

  for (const [route, mode] of [['/product/research.json', 'RESEARCH'], ['/product/pilot.json', 'RETAIL_PILOT']]) {
    const response = await request(port, route);
    assert.equal(response.status, 200);
    const payload = JSON.parse(response.body);
    assert.equal(payload.mode, mode);
    assert.equal(payload.commerce ?? null, null);
    assert.equal(payload.forecast ?? null, null);
  }
  for (const route of ['/product/commerce.json?mode=RESEARCH', '/product/commerce.json?mode=RETAIL_PILOT', '/research/commerce.json']) {
    assert.equal((await request(port, route)).status, 404, route);
  }
});
