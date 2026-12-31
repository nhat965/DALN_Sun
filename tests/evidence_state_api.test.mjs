import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createModernFrontendServer, stopModernFrontendServer } from '../frontend/start.mjs';
import { verifySyntheticReplay } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { buildModernData } from '../packages/retail_dashboard/modern_data.mjs';
import { buildUnifiedStoreFixture } from '../packages/retail_dashboard/store_fixture.mjs';

test('evidence state API returns simulation bundle with traceable operational objects', () => {
  const modern = buildModernData();
  const result = modern.handleQuery('/store/evidence-state.json');
  assert.equal(result.status, 200);
  assert.equal(result.body.schemaVersion, '1.0.0');
  assert.equal(result.body.scope.storeId, result.body.snapshot.storeId);
  assert.equal(result.body.scope.fixtureRevision, result.body.snapshot.sessionId);
  assert.equal(result.body.scope.layoutVersion, result.body.snapshot.geometrySummary[0]);
  assert.equal(result.body.scope.clockId, result.body.replay.timeline.timeline_id);
  assert.equal(result.body.mode, 'SIMULATION_ONLY');
  assert.equal(result.body.snapshot.evidenceSummary.status, 'CANDIDATE');
  assert.equal(result.body.decision.state, 'CANDIDATE');
  assert.equal(result.body.alert.decisionReference, result.body.decision.decisionId);
  assert.equal(result.body.workItem.alertReference, result.body.alert.alertId);
  assert.match(result.body.workItem.replayReference, /^replay:/u);
  assert.equal(result.body.replay.deterministic, true);
  assert.equal(JSON.stringify(result.body).includes('payload'), false);
});

test('evidence state API exposes conflict and stale failure paths without verified claims', () => {
  const modern = buildModernData();
  const conflict = modern.handleQuery('/store/evidence-state.json', 'conflict=1');
  assert.equal(conflict.status, 200);
  assert.equal(conflict.body.snapshot.releaseState, 'HOLD_FOR_REVIEW');
  assert.equal(conflict.body.decision.state, 'HOLD_FOR_REVIEW');
  assert.equal(conflict.body.alert.lifecycle, 'OPEN');
  assert.equal(conflict.body.workItem.status, 'OPEN');
  const stale = modern.handleQuery('/store/evidence-state.json', 'stale=1');
  assert.equal(stale.status, 200);
  assert.equal(stale.body.snapshot.observationsApplied.length, 0);
  assert.equal(stale.body.snapshot.evidenceSummary.status, 'BLOCKED');
  assert.equal(stale.body.simulatedState.status, 'WITHHELD');
  assert.equal(stale.body.decision, null);
  assert.equal(stale.body.alert, null);
  assert.equal(stale.body.workItem, null);
  assert.equal(stale.body.releaseLimitation.groundTruthRelease, 'BLOCKED');
  assert.equal(modern.handleQuery('/store/evidence-state.json', 'unknown=1').status, 400);
});

test('API rejects malformed or duplicate flags and sanitizes internal errors', () => {
  const fixture = buildUnifiedStoreFixture();
  const { handleQuery } = buildModernData(fixture);
  const route = '/store/evidence-state.json';
  for (const query of ['stale', 'stale=', 'stale=-1', 'stale=0&stale=1', 'conflict=2',
    'conflict=1&%63onflict=0', 'conflict=true', 'mode=REAL_STORE', 'root=SECRET_SENTINEL', 'x'.repeat(33),
    'snapshot=alternate', 'decision=CANDIDATE', 'tick=360', 'zone=other', 'geometryVersion=foreign']) {
    const result = handleQuery(route, query);
    assert.equal(result.status, 400, query);
    assert.equal(result.body.status, 'INVALID_INPUT');
    assert.doesNotMatch(JSON.stringify(result.body), /SECRET_SENTINEL|REAL_STORE|stack|sourcePath/);
  }
  assert.deepEqual(handleQuery(route, 'stale=0&conflict=0'), handleQuery(route));
  fixture.scope.floorId = 'SECRET_SENTINEL';
  const result = handleQuery(route);
  assert.equal(result.status, 500);
  assert.equal(result.body.status, 'UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(result.body), /SECRET_SENTINEL|stack|sourcePath|INCOMPATIBLE/);
});

test('loopback HTTP smoke validates replay, redaction and same-origin guards on the modern route', async t => {
  const root = await mkdtemp(join(tmpdir(), 'smartstore-evidence-http-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'index.html'), '<title>Simulation fixture</title>');
  const server = createModernFrontendServer(root, root);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => stopModernFrontendServer(server));
  const url = 'http://127.0.0.1:' + server.address().port + '/store/evidence-state.json';
  for (const [suffix, options] of [['', {}], ['?conflict=1', { conflict: true }], ['?stale=1', { stale: true }]]) {
    const response = await fetch(url + suffix);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^application\/json/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
    const body = await response.json();
    assert.doesNotMatch(JSON.stringify(body), /"payload"|"observations"|sourcePath|privateRoot|commerce|receipts|customerId|userId/);
    assert.equal(verifySyntheticReplay(body, options), true);
    t.diagnostic('GET /store/evidence-state.json' + suffix + ' HTTP ' + response.status + ' ' + body.snapshot.evidenceSummary.status);
  }
  assert.equal((await fetch(url + '?conflict=bad')).status, 400);
  assert.equal((await fetch(url, { method: 'POST' })).status, 405);
  assert.equal((await fetch(url, { headers: { Origin: 'https://example.invalid' } })).status, 403);
});
