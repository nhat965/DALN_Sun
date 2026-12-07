import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';

test('loopback lifecycle and optional research fail closed without interrupting simulation', async () => {
  const home = path.resolve(os.tmpdir());
  const directory = await mkdtemp(path.join(home, 'ra08-lifecycle-'));
  const distRoot = path.join(directory, 'dist');
  const source = path.join(directory, 'source');
  const env = { SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_DATA_ROOT: source };
  const live = new Set();
  const start = async options => {
    const instance = await startModernFrontend({ env, args: [], distRoot, ...options });
    live.add(instance.server);
    return instance;
  };
  const close = async server => {
    await stopModernFrontendServer(server);
    live.delete(server);
  };
  const expectedUnavailable = async (instance, route) => {
    const response = await fetch(new URL(route, instance.url));
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.status, 'NOT_AVAILABLE');
    assert.equal(body.prediction, undefined);
  };
  try {
    await assert.rejects(start(), /Frontend build missing/u);
    await assert.rejects(start({ env: { ...env, SMARTSTORE_FRONTEND_PORT: '' } }), /Invalid SMARTSTORE_FRONTEND_PORT/u);
    await mkdir(path.join(distRoot, 'assets'), { recursive: true });
    await writeFile(path.join(distRoot, 'index.html'), '<title>Synthetic lifecycle fixture</title>');
    await mkdir(source);

    // No config or optional real artifacts exist in this synthetic root.
    const first = await start();
    assert.equal(first.server.address().address, '127.0.0.1');
    assert.match(await (await fetch(first.url)).text(), /Synthetic lifecycle fixture/u);
    const context = await (await fetch(new URL('/store/context.json', first.url))).json();
    assert.equal(context.scope.classification, 'SIMULATED_DATA');
    await expectedUnavailable(first, '/retailaction/overview.json');
    const research = await (await fetch(new URL('/product/research.json', first.url))).json();
    assert.equal(research.site03.status, 'UNAVAILABLE');
    assert.equal(research.scene041.status, 'UNAVAILABLE');

    // A real HTTP listening socket owns the port while the second start fails.
    const port = first.server.address().port;
    const pinnedPort = { ...env, SMARTSTORE_FRONTEND_PORT: String(port) };
    await assert.rejects(start({ env: pinnedPort }), /already in use/u);
    await close(first.server);
    const restarted = await start({ env: pinnedPort });
    assert.equal(restarted.server.address().port, port);
    await close(restarted.server);

    // Well-formed config exists, but the pinned product/model bundle is missing.
    const configDir = path.join(source, 'configs', 'retailaction');
    await mkdir(configDir, { recursive: true });
    await writeFile(path.join(configDir, 'product-source-1.0.0.json'), JSON.stringify({
      schema_version: '1.0.0', product_root: 'fixture-missing-artifacts', manifest_sha256: 'a'.repeat(64),
    }));
    const missing = await start();
    for (const route of ['/retailaction/overview.json',
      '/retailaction/sample.json?split=validation&sample=000002&model=masked_mean_pair']) {
      await expectedUnavailable(missing, route);
    }
    await close(missing.server);

    // Exercise timeout cleanup with an active response. No foreign process is killed.
    const waiting = createServer((_request, response) => {
      response.writeHead(200);
      response.write('fixture');
    });
    await new Promise(resolve => waiting.listen(0, '127.0.0.1', resolve));
    live.add(waiting);
    const response = await fetch('http://127.0.0.1:' + waiting.address().port);
    assert.equal(response.status, 200);
    const disconnected = assert.rejects(response.text());
    await stopModernFrontendServer(waiting, 10);
    live.delete(waiting);
    await disconnected;
  } finally {
    for (const server of live) await stopModernFrontendServer(server);
    assert.equal(path.dirname(directory), home);
    assert.match(path.basename(directory), /^ra08-lifecycle-/u);
    await rm(directory, { force: true, recursive: true });
  }
});
