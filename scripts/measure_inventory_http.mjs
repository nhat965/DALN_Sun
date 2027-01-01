// Measured on production assets and the immutable public indexes. Uses a private loopback listener.
import assert from 'node:assert/strict';
import { writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { cpus, totalmem } from 'node:os';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { shiftDay } from '../packages/contracts/inventory_source.mjs';

const start = performance.now(), cpu = process.cpuUsage();
const app = await startModernFrontend({ args: ['--public-inventory'], env: { ...process.env, SMARTSTORE_FRONTEND_PORT: '0' } });
const report = { version: 'inventory.http.1', host: { os: process.platform, node: process.version, cpu: cpus()[0].model,
  logicalProcessors: cpus().length, ram: totalmem() }, mode: 'real', bootMs: performance.now() - start,
  scope: 'Single-process sequential loopback fetch through body parse. Cold is first call per group, not a flush of filesystem caches.',
  routes: {}, indexes: {}, requests: 0, bytes: 0 };
const memory = [];
const summary = a => {
  const sorted = a.toSorted((x,y) => x-y);
  const percentile = p => sorted[Math.ceil(sorted.length*p)-1];
  return { n: a.length, p50: percentile(.5), p95: percentile(.95),
    p99: a.length >= 100 ? percentile(.99) : null, max: sorted.at(-1) };
};
const a = { dataset: 'set-a', store: '45', sku: '17', date: '2023-02-19' };
const shop = { dataset: 'test-shop', store: 'SHOP', date: '2023-04-23' };
const c = { dataset: 'set-c', store: 'STR-026', sku: 'PROD-0000116', date: '2024-10-28' };
const d = { dataset: 'set-d', store: 'STR-1006', sku: 'PROD-138995', date: '2026-03-21' };
const hourly = { dataset: 'freshretailnet-lt', window: 'validation', store: '16', date: '2024-10-17', budget: '10' };
const busiest = { dataset: 'set-d', store: 'STR-1010', date: '2026-04-24' };
const name = route => inventoryBase + route + '.json';
const direct = createInventoryQuery();
async function request(route, query, payload) {
  const target = new URL(name(route) + '?' + new URLSearchParams(query), app.url);
  const begin = performance.now();
  const response = await fetch(target, payload ? {
    method: 'POST', body: JSON.stringify(payload), headers: { 'Content-Type': 'application/json' },
  } : {});
  const body = await response.text();
  const result = JSON.parse(body);
  const ms = performance.now()-begin;
  assert.equal(response.status, 200, route + ' ' + result.code + ' ' + target.search);
  assert.equal(result.version, 'inventory.api.1');
  if (result.index) {
    const key = query.window ?? query.dataset;
    report.indexes[key] ??= result.index;
    assert.equal(result.index, report.indexes[key]);
  }
  const bytes = Buffer.byteLength(body);
  report.requests++;
  report.bytes += bytes;
  memory.push(process.memoryUsage.rss());
  return { ms, bytes, data: result.data };
}
async function measure(label, route, params, n = 100, payload) {
  const cold = await request(route, params(0), payload);
  const samples = [], sizes = [];
  for (let i = 1; i <= n; i++) {
    const r = await request(route, params(i), payload);
    samples.push(r.ms);
    sizes.push(r.bytes);
    if (route === 'replay') assert.equal(r.data.asOf, params(i).date);
    if (route === 'allocation') assert.equal(r.data.curve.length, Number(params(i).hour)-5);
    if (route === 'simulation') assert.equal(r.data.outputChecksum, cold.data.outputChecksum);
  }
  report.routes[label] = { firstMs: cold.ms, ms: summary(samples), wireBytes: summary(sizes) };
  console.log(label, 'p95', report.routes[label].ms.p95.toFixed(2));
  return cold;
}
try {
  const one = await measure('C_history', 'replay', i => ({ ...c, date: shiftDay(c.date,-i) }));
  await measure('D_interval_history', 'replay', i => ({ ...d, date: shiftDay(d.date,-i%8) }));
  await measure('VN2_weekly_history', 'replay', i => ({ ...a, date: shiftDay(a.date,-7*(i%40)) }));
  await measure('shop_weekly_history', 'replay', i => ({ ...shop, sku: 'A159343', date: shiftDay(shop.date, -7*i) }));
  await measure('shop_uncached', 'overview', i => ({ ...shop, date: shiftDay(shop.date, -7*i) }), 40);
  await measure('D_filter_cached', 'products', i => ({ ...busiest, page: 1+i%30, size: 15 }));
  await measure('D_store_day_uncached', 'overview', i => ({ ...busiest, date: shiftDay(busiest.date,-(i+1)) }), 40);
  await measure('LT_hourly', 'allocation', i => ({ ...hourly, hour: 6 + i % 13 }));
  await measure('simulation_3x100', 'simulation', () => c, 100,
    { policy: 'reorder', days: 21, samples: 100, variability: 2, scenarios: ['S0','S3','S9'] });
  await measure('spatial_synthetic', 'spatial-exercise', i => ({ inspect: i%2 }), 25);
  assert.equal((await request('replay', c)).data.state.checksum, one.data.state.checksum);
  const phases = [];
  for (let phase = 0; phase < 8; phase++) {
    for (let i = 0; i < 125; i++) {
      const date = shiftDay(c.date, -i);
      const row = await request('replay', { ...c, date });
      assert.equal(row.data.mode, 'AS_OF');
      assert.equal(row.data.state.businessDate, date);
      assert.equal(row.data.review, undefined);
    }
    global.gc?.();
    const { heapUsed, rss, external } = process.memoryUsage();
    phases.push({ cumulative: (phase+1) * 125, heapUsed, rss, external });
  }
  report.longReplay = { source: 'set-c', repeatedDays: 125, phases, explicitGC: !!global.gc };
  // Separate in-process cache sample, no substitution for the end-to-end HTTP measurements.
  for (let i = 0; i < 10; i++) {
    for (const route of ['overview','products','anomalies','work-queue']) {
      const q = { dataset: 'set-c', store: c.store, date: shiftDay(c.date, -i) };
      assert.equal(direct.query(name(route), new URLSearchParams(q).toString()).status, 200);
    }
  }
  const cache = direct.stats();
  assert.deepEqual(cache, { hits: 30, misses: 10, cacheEntries: 6 });
  report.lookupCache = { ...cache, rate: cache.hits / (cache.hits + cache.misses),
    pattern: '10 unique Set C store-days, four consecutive listing endpoints each, separate in-process test' };
  const spent = process.cpuUsage(cpu);
  report.process = { seconds: (performance.now()-start)/1000, cpuSeconds: (spent.user+spent.system)/1e6,
    meanSampledRss: Math.round(memory.reduce((s, x) => s+x, 0)/memory.length), rssSamples: memory.length,
    peakRss: process.resourceUsage().maxRSS*1024 };
  const target = join(defaultStudy(), 'http-metrics.json');
  writeFileSync(target + '.part', JSON.stringify(report, null, 2) + '\n');
  renameSync(target + '.part', target);
  console.log(report.requests, report.process);
} finally {
  direct.close();
  await stopModernFrontendServer(app.server);
}