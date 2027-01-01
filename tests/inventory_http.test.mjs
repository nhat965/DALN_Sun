import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import { inventoryHttpQuery } from '../packages/retail_dashboard/inventory_http.mjs';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';

const build = existsSync(new URL('../frontend/dist/index.html', import.meta.url));
test('inventory HTTP uses loopback opt-in, bounded bodies, disabled source and busy port handling',
  { skip: build ? false : 'requires frontend:build' }, async t => {
    const root = mkdtempSync(join(tmpdir(), 'inventory-http-'));
    const env = { SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_INVENTORY_ROOT: join(root, 'study') };
    const off = await startModernFrontend({ args: [], env });
    const app = await startModernFrontend({ args: ['--public-inventory'], env });
    t.after(async () => {
      await Promise.all([off, app].map(x => stopModernFrontendServer(x.server)));
      rmSync(root, { recursive: true });
    });
    const get = async (name, options, base = app) => fetch(new URL(inventoryBase + name, base.url), options);
    const blocked = await get('readiness.json', {}, off);
    assert.equal(blocked.status, 503);
    assert.equal((await blocked.json()).code, 'INVENTORY_DISABLED');
    const initial = await get('readiness.json');
    assert.equal(initial.headers.get('cache-control'), 'no-store');
    assert.ok((await initial.json()).sources.every(r => !r.available));
    await assert.rejects(startModernFrontend({ args: ['--public-inventory'], env: {
      ...env, SMARTSTORE_FRONTEND_PORT: new URL(app.url).port,
    } }), { code: 'EADDRINUSE' });
    assert.equal((await get('spatial-exercise.json?inspect=0')).status, 200);
    assert.equal((await get('readiness.json', { headers: { Origin: 'https://other.invalid' } })).status, 403);
    assert.equal((await get('stores.json?dataset=set-c&path=test')).status, 400);
    assert.equal((await get('simulation.json')).status, 405);
    const post = { method: 'POST', body: '{}' };
    assert.equal((await get('simulation.json', post)).status, 415);
    const headers = { 'Content-Type': 'application/json' };
    assert.equal((await get('simulation.json', { ...post, headers, body: '{' })).status, 400);
    assert.equal((await get('simulation.json', { ...post, headers, body: 'x'.repeat(8193) })).status, 413);
    const missing = await get('replay.json?dataset=set-d&store=bad&date=2025-10-01&sku=bad');
    assert.equal(missing.status, 503);
    assert.deepEqual(await missing.json(), {
      version: 'inventory.api.1', status: 'UNAVAILABLE', code: 'INDEX_NOT_READY',
    });
  });

const hasWorkers = availableParallelism() >= 2;
const overview = inventoryBase + 'overview.json';
const selection = 'dataset=set-d&store=STR-1006&date=2026-03-21';

test('concurrent Set D requests have a hard queue cap and canceled reads never touch the index',
  { skip: hasWorkers ? false : 'Single-core fallback' }, async t => {
    const api = inventoryHttpQuery(join(tmpdir(), 'study'));
    t.after(() => api.close());
    assert.equal(await api.whenReady(), false);
    let gone = false;
    const calls = Array.from({ length: 10 }, () => api.query(overview, selection, null, () => gone));
    gone = true;
    assert.equal((await api.query(overview, selection)).body.code, 'INVENTORY_BUSY');
    const cancelled = await Promise.all(calls);
    assert.ok(cancelled.every(r => r.status === 503 && r.body.code === 'CANCELLED'));
    assert.deepEqual(api.stats(), { local: 0, starts: 0, offloaded: 0, directOnly: false, busy: 1, cancelled: 10 });
    assert.equal((await api.query(overview, selection + '&path=bad')).status, 400);
  });

test('concurrent listings keep the requested source, date and page, including stale-index failures', {
  skip: hasWorkers && existsSync(join(defaultStudy(), 'set-d.json')) ? false : 'External inventory and multiple cores required',
}, async t => {
  const parallel = inventoryHttpQuery(defaultStudy());
  const serial = inventoryHttpQuery(defaultStudy(), true);
  t.after(() => { parallel.close(); serial.close(); });
  const start = await parallel.query(overview, selection);
  assert.equal(start.status, 200);
  const cases = [
    [inventoryBase + 'work-queue.json', selection + '&page=2&budget=20'],
    [overview, selection.replace('STR-1006', 'STR-1198')],
    [overview, selection.replace('2026-03-21', '2026-01-19')],
    [overview, selection + '&index=' + '0'.repeat(64)],
  ];
  const expected = cases.map(([path, query]) => serial.query(path, query));
  assert.deepEqual(expected.map(r => r.status), [200, 200, 200, 409]);
  assert.equal(await parallel.whenReady(), true);
  // Queue one read behind a busy helper, then disconnect its client before the
  // helper posts its first result. The discarded item never reaches SQLite.
  const previous = parallel.stats();
  let disconnected = false;
  const burst = cases.map(([path, query], index) =>
    parallel.query(path, query, null, () => index === 3 && disconnected));
  disconnected = true;
  const replies = await Promise.all(burst);
  assert.deepEqual(replies.map(r => r.status), [200, 200, 200, 503]);
  assert.equal(replies[3].body.code, 'CANCELLED');
  assert.equal(parallel.stats().cancelled, previous.cancelled + 1);
  assert.equal(parallel.stats().offloaded, previous.offloaded + 1);
  for (const order of [[0,1,2,3], [2,0,3,1], [3,2,1,0]]) {
    const fresh = await Promise.all(order.map(i => parallel.query(...cases[i])));
    for (const [p,i] of order.entries()) assert.equal(JSON.stringify(fresh[p]), JSON.stringify(expected[i]));
  }
  assert.ok(parallel.stats().offloaded > 0);
  assert.equal(parallel.stats().busy, 0);
  // A successor is allowed into the worker's queue only with a close
  // notification. Disconnect at subscription, before postMessage.
  let subscriptions = 0, detached = 0;
  const queue = disconnect => Promise.all(cases.map(([path, raw]) =>
    parallel.query(path, raw, null, () => false, abort => {
      subscriptions++;
      if (disconnect) abort();
      return () => { detached++; };
    })));
  const canceled = await queue(true);
  assert.deepEqual(canceled.map(r => r.status), [200, 200, 200, 503]);
  assert.equal(canceled[3].body.code, 'CANCELLED');
  assert.equal(parallel.stats().cancelled, previous.cancelled + 2);
  assert.equal(JSON.stringify(await queue(false)), JSON.stringify(expected));
  assert.equal(subscriptions, 2);
  assert.equal(detached, subscriptions);
});

test('a later arrival cannot restart the eight-second deadline on a pending worker read', {
  skip: hasWorkers && existsSync(join(defaultStudy(), 'set-d.json')) ? false : 'External inventory and multiple cores required',
}, async t => {
  const api = inventoryHttpQuery(defaultStudy());
  t.after(() => api.close());
  assert.equal((await api.query(overview, selection)).status, 200);
  assert.ok(await api.whenReady());
  // Keep this turn synchronous so no worker result is delivered in between.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const firstLocal = api.query(overview, selection);
  const firstWorker = api.query(overview, selection);
  t.mock.timers.tick(7000);
  const secondLocal = api.query(overview, selection);
  const secondWorker = api.query(overview, selection, null, () => false, () => () => {});
  t.mock.timers.tick(1001);
  assert.equal(await api.whenReady(), false);
  api.close();
  const responses = await Promise.all([firstWorker, secondWorker, firstLocal, secondLocal]);
  assert.deepEqual(responses.map(r => r.body.code), ['INDEX_NOT_READY', 'INDEX_NOT_READY', 'CANCELLED', 'CANCELLED']);
});
