import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { api, applyStoreFilters, sameStoreScope, StoreApiError } from '../src/api.ts';

const frontend = fileURLToPath(new URL('../', import.meta.url));
const originalFetch = globalThis.fetch;
let child;
let origin;

before(async () => {
  child = spawn(process.execPath, ['start.mjs'], {
    cwd: frontend,
    env: { ...process.env, SMARTSTORE_FRONTEND_PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail(new Error('Wrapper startup timed out. Build the frontend first.')), 20_000);
    const fail = error => {
      clearTimeout(timer);
      reject(error);
    };
    child.once('error', fail);
    child.once('exit', code => fail(new Error('Wrapper exited before startup: ' + code)));
    let logs = '';
    child.stdout.on('data', chunk => {
      logs += chunk;
      const match = logs.match(/http:\/\/127\.0\.0\.1:\d+(?=\/app\/)/u);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
  });
  globalThis.fetch = (route, options) => originalFetch(new URL(route, origin), options);
});
after(() => {
  globalThis.fetch = originalFetch;
  child?.kill();
});

test('validates the connected store and keeps research and pilot modes separate', async () => {
  const [context, command, geometry, spatial, research, site03, pilot, checkout] = await Promise.all([
    api.context(), api.command(), api.geometry(), api.spatial(), api.research(), api.site03(), api.pilot(), api.checkout(),
  ]);
  assert.ok(sameStoreScope(context.scope, command.scope, geometry.scope, spatial.scope, checkout.scope));
  assert.equal(context.scope.classification, 'SIMULATED_DATA');
  assert.equal(research.mode, 'RESEARCH');
  assert.equal(research.scene041.classification, 'SYNTHETIC_RESEARCH');
  assert.ok(['AVAILABLE', 'UNAVAILABLE'].includes(site03.status));
  if (site03.status === 'AVAILABLE') assert.equal(site03.scope.classification, 'REAL_RETAIL_RESEARCH');
  assert.equal(pilot.status, 'NOT_CONNECTED');
  const selected = applyStoreFilters(context, command, { zoneId: 'product-featured', startSeconds: 60, endSeconds: 180 });
  assert.equal(selected.zones.length, 1);
  assert.deepEqual(selected.bins.map(bin => bin.startSeconds), [60, 120]);
  assert.throws(() => applyStoreFilters(context, { ...command, scope: { ...command.scope, storeId: 'unrelated-site' } }));
});

test('checkout detail carries the same aggregate metrics and shared arrivals as the scenario', async () => {
  const input = { kind: 'checkout', counters: 3, serviceSeconds: 60 };
  const [summary, detail] = await Promise.all([api.scenario(input), api.scenarioDetail(input)]);
  assert.ok(sameStoreScope(summary.scope, detail.scope));
  assert.equal(detail.timeReference, 'SCOPE_START');
  for (const branch of ['baseline', 'alternative']) {
    const { events, ...run } = detail[branch];
    assert.deepEqual(run, summary[branch]);
    assert.equal(events.length, summary.arrivals.total);
    assert.equal(events.filter(event => event.status === 'WAITING').length, run.metrics.waitingAtHorizon);
    assert.ok(events.every(event => event.status !== 'WAITING' || event.startSeconds === null));
  }
  assert.deepEqual(detail.baseline.events.map(event => event.arrivalSeconds),
    detail.alternative.events.map(event => event.arrivalSeconds));
});

test('layout detail preserves its paired scenario metrics and uses actual model paths', async () => {
  const input = { kind: 'layout', placement: 'rear' };
  const [summary, detail, spatial] = await Promise.all([api.scenario(input), api.scenarioDetail(input), api.spatial()]);
  assert.ok(sameStoreScope(summary.scope, detail.scope, spatial.scope));
  for (const branch of ['baseline', 'alternative']) {
    const { paths, heatmap, ...run } = detail[branch];
    assert.deepEqual(run, summary[branch]);
    assert.equal(paths.length, run.metrics.arrivals);
    assert.ok(heatmap.cells.length > 0);
    assert.equal(heatmap.cellSize, 1);
  }
  assert.deepEqual(detail.baseline.paths, spatial.paths);
  assert.notDeepEqual(detail.baseline.paths, detail.alternative.paths);
  assert.deepEqual(detail.baseline.paths.map(points => points[0]), detail.alternative.paths.map(points => points[0]));
});

test('inventory keeps daily projections in the compatible scenario and rejects invalid checkout input', async () => {
  const inventory = await api.scenario({ kind: 'inventory', sku: 'VN-BANH-01', delayDays: 7 });
  assert.equal(inventory.status, 'AVAILABLE');
  assert.equal(inventory.alternative.delayDays, 7);
  assert.equal(inventory.alternative.days.length, inventory.assumptions.horizonDays);
  const invalid = error => error instanceof StoreApiError && error.status === 400;
  await assert.rejects(api.scenario({ kind: 'checkout', counters: 99 }), invalid);
  await assert.rejects(api.scenarioDetail({ kind: 'checkout', counters: 99 }), invalid);
});
