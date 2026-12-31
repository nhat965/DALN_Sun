import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { intelligenceBase } from '../packages/retail_dashboard/intelligence_api.mjs';
import { allocationRoot } from '../packages/retail_dashboard/allocation_index.mjs';

const real = { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'requires the train index and frontend:build' };

function runCase(scene, options = []) {
  const result = spawnSync(process.execPath, ['scripts/retail_allocation_case.mjs', '--case', scene, ...options],
    { timeout: 30000, maxBuffer: 128_000, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('case CLI replays real, read-only HTTP positions without a v1 study', real, async t => {
  const policyRoot = allocationRoot();
  const env = { SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_POLICY_ROOT: policyRoot,
    SMARTSTORE_PUBLIC_RETAIL_ROOT: 'no-v1-study' };
  const { server, url } = await startModernFrontend({ env, args: ['--public-retail'] });
  t.after(() => stopModernFrontendServer(server));
  assert.equal(server.address().address, '127.0.0.1');
  const base = new URL(url).origin + intelligenceBase;
  const [a,b] = [runCase('saved', ['--replay']), runCase('saved')];
  assert.equal(a.positionChecksum, b.positionChecksum);
  assert.equal(a.review, null);
  assert.ok(b.review.episodes.length > 0);
  const q = new URLSearchParams(Object.fromEntries(['store','date','product','hour','policy','compare']
    .map(k => [k, a.scope[k]])));
  q.set('position', a.positionChecksum);
  const route = base+'allocation.json?'+q;
  const r = await fetch(route);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('cross-origin-resource-policy'), 'same-origin');
  const body = await r.json();
  assert.deepEqual(body.timeline.at(-1), a.atCursor);
  assert.equal(body.positionChecksum, b.positionChecksum);
  const review = await (await fetch(route+'&view=review')).json();
  assert.deepEqual(review.review, b.review);
  for (const item of a.policies) {
    const work = body.allocations.find(v => v.policy === item.policy).work;
    assert.deepEqual(work.filter(w => w.product === a.scope.product), item.work);
  }
  assert.equal((await fetch(route,{ method:'POST' })).status, 405);
  assert.equal((await fetch(route,{ headers:{ origin:'https://other.invalid' } })).status, 403);
  assert.equal((await fetch(route+'&file=report')).status, 400);
  assert.equal((await fetch(base+'allocation-episodes.json?view=replay')).status, 400);
  assert.equal((await fetch(base+'allocation-findings.json?view=replay')).status, 400);
  assert.equal((await fetch(base+'overview.json')).status, 503);
  const link = new URL(a.url);
  assert.equal(link.searchParams.get('allocation').split('.').at(-1), a.positionChecksum);
  const app = await fetch(new URL(url).origin + link.pathname + link.search);
  assert.equal(app.status, 200);
  assert.match(app.headers.get('content-type'), /^text\/html/);
  await app.text();
});
