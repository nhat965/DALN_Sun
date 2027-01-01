import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';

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