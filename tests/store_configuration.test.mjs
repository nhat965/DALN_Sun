import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createModernFrontendServer, stopModernFrontendServer } from '../frontend/start.mjs';
import { demoStoreConfiguration, validateStoreCameraConfig } from '../packages/retail_dashboard/store_camera_registration.mjs';

const configurationPath = '/store/configuration.json';
const validationPath = '/store/configuration/validate';
const request = (method, value) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });

test('SS-02 fixture and validation preserve spatial relationships and provenance', () => {
  const config = demoStoreConfiguration();
  assert.deepEqual(validateStoreCameraConfig(config), { valid: true, issues: [] });
  assert.ok(config.zones.some(zone => zone.kind === 'entrance'));
  assert.ok(config.zones.some(zone => zone.kind === 'product'));
  assert.ok(config.shelves.length && config.checkouts.length && config.cameras.length);
  for (const [code, patch] of [
    ['VERSION', config => config.schemaVersion++],
    ['SCOPE', config => config.mode = 'RESEARCH'],
    ['SCOPE', config => config.mode = 'RETAIL_PILOT'],
    ['COORDINATES', config => config.floor.unit = 'pixel'],
    ['IDENTITY', config => config.cameras.push(structuredClone(config.cameras[0]))],
    ['GEOMETRY', config => config.cameras[0].position[0] = Infinity],
    ['GEOMETRY', config => config.zones[0].bounds = [4, 3, 2, 1]],
    ['GEOMETRY', config => config.shelves[0].bounds = config.floor.bounds],
    ['ZONE_REFERENCE', config => config.shelves[0].zoneId = 'missing'],
    ['ZONE_REFERENCE', config => config.checkouts[0].queueZoneId = 'exit'],
    ['BUSINESS_REFERENCE', config => config.business.posRef = 'other-site'],
    ['BUSINESS_REFERENCE', config => config.shelves[0].sku = 'unknown'],
    ['SOURCE_REFERENCE', config => config.cameras[0].sourceRef = 'some/relative/path'],
    ['CALIBRATION_REFERENCE', config => config.cameras[0].position = [4, 4]],
    ['COVERAGE', config => config.cameras[0].coverage.kind = 'VERIFIED'],
  ]) {
    const invalid = structuredClone(config);
    patch(invalid);
    assert.ok(validateStoreCameraConfig(invalid).issues.some(issue => issue.code === code), code);
  }
  config.cameras.push({ id: 'offline-camera', name: 'Camera chưa có nguồn', position: [1, 1],
    sourceRef: null, calibrationRef: null, coverage: null, orientationDegrees: null });
  assert.equal(validateStoreCameraConfig(config).valid, true);
});

async function harness(context) {
  const root = mkdtempSync(path.join(tmpdir(), 'smartstore-ss02-'));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const dist = path.join(root, 'dist');
  mkdirSync(path.join(dist, 'assets'), { recursive: true });
  writeFileSync(path.join(dist, 'index.html'), '<!doctype html>');
  async function start() {
    const server = createModernFrontendServer(root, dist);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return { server, fetch: (route, options) => fetch(`http://127.0.0.1:${server.address().port}${route}`, options) };
  }
  return { root, start };
}

test('SS-02 API validates, persists across restarts, and arbitrates stale writers', async context => {
  const { start } = await harness(context);
  const first = await start();
  const second = await start();
  context.after(() => Promise.all([first, second].filter(item => item.server.listening).map(item => stopModernFrontendServer(item.server))));
  const draft = await first.fetch(configurationPath).then(response => response.json());
  assert.equal(draft.revision, 0);
  const { configuration } = draft;
  configuration.cameras[0].name = 'Camera cửa vào';
  const result = await first.fetch(validationPath, request('POST', configuration));
  assert.deepEqual(await result.json(), { valid: true, issues: [] });
  const competing = structuredClone(draft);
  competing.configuration.cameras[0].name = 'Camera quầy';
  const responses = await Promise.all([first.fetch(configurationPath, request('PUT', draft)), second.fetch(configurationPath, request('PUT', competing))]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  const saved = await responses.find(response => response.ok).json();
  assert.equal(saved.revision, 1);
  const invalid = structuredClone(saved);
  invalid.configuration.cameras[0].sourceRef = 'different-site';
  assert.equal((await first.fetch(configurationPath, request('PUT', invalid))).status, 422);
  assert.equal((await first.fetch(validationPath, { ...request('POST', {}), body: '{' })).status, 400);
  assert.equal((await first.fetch(validationPath, request('POST', 'x'.repeat(140000)))).status, 413);
  assert.equal((await first.fetch(configurationPath + '?other=store')).status, 400);
  assert.equal((await first.fetch(configurationPath, { ...request('PUT', saved), headers: { Origin: 'https://example.org', 'Content-Type': 'application/json' } })).status, 403);
  assert.equal((await first.fetch(configurationPath, { method: 'POST' })).status, 405);
  await stopModernFrontendServer(first.server);
  const fresh = await start();
  try { assert.deepEqual(await fresh.fetch(configurationPath).then(response => response.json()), saved); }
  finally { await stopModernFrontendServer(fresh.server); }
});

test('SS-02 storage refuses a redirected directory and fails closed on corrupt data', async context => {
  const { root, start } = await harness(context);
  const { server, fetch } = await start();
  context.after(() => stopModernFrontendServer(server));
  const generated = path.join(root, 'reports', 'generated');
  const directory = path.join(generated, 'store-configuration');
  const other = path.join(root, 'other');
  mkdirSync(generated, { recursive: true });
  mkdirSync(other);
  symlinkSync(other, directory, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await fetch(configurationPath)).status, 503);
  assert.equal((await fetch(configurationPath, request('PUT', { revision: 0, configuration: demoStoreConfiguration() }))).status, 503);
  rmSync(directory);
  mkdirSync(directory);
  writeFileSync(path.join(directory, 'revision-1.json'), '{');
  assert.equal((await fetch(configurationPath)).status, 503);
});
