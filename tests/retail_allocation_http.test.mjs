import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { intelligenceBase } from '../packages/retail_dashboard/intelligence_api.mjs';
import { startAllocationDashboard } from '../scripts/retail_allocation_dev.mjs';
import { readCase } from '../scripts/retail_allocation_case.mjs';
import { allocationRoot } from '../packages/retail_dashboard/allocation_index.mjs';

const real = { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'requires the train index and frontend:build' };

function runCase(scene, options = []) {
  const result = spawnSync(process.execPath, ['scripts/retail_allocation_case.mjs', '--case', scene, ...options],
    { timeout: 30000, maxBuffer: 128_000, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('explicit CLI positions request only the selected prefix without a findings lookup', () => {
  const routes = [];
  const api = { query(path, query) {
    routes.push(path);
    assert.equal(path, intelligenceBase + 'allocation.json');
    assert.equal(new URLSearchParams(query).get('view'), 'replay');
    return { status: 400, body: { code: 'STOP_AFTER_REQUEST' } };
  } };
  const args = ['--store','0','--date','2024-06-06','--product','500','--hour','13'];
  for (const bad of [args.slice(0,-2), [...args,'--case','lost'], [...args,'--review','--replay']]) {
    assert.throws(() => readCase(api, bad), /retail:allocation:case/);
  }
  assert.throws(() => readCase(api, args), /STOP_AFTER_REQUEST/);
  assert.equal(routes.length, 1);
});

test('open only the bound v2 loopback address and respect the stop time', real, async () => {
  const env = { SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_POLICY_ROOT: allocationRoot() };
  const opened = [];
  const visit = url => opened.push(url);
  await assert.rejects(startAllocationDashboard(['--open', '--case', 'unregistered'], env, visit));
  await assert.rejects(startAllocationDashboard(['--open'], { ...env, RETAIL_JOB_END: '2024-01-01' }, visit));
  assert.equal(opened.length, 0);
  for (const args of [[], ['--open'], ['--open', '--case', 'lost']]) {
    const { page, shutdown } = await startAllocationDashboard(args, env, visit);
    try {
      const url = new URL(page);
      assert.equal(url.hostname, '127.0.0.1');
      assert.equal(url.pathname, '/app/');
      assert.equal(url.hash, '#intelligence');
      assert.equal(url.searchParams.get('source'), 'RESEARCH');
      if (args.includes('--case')) assert.match(url.searchParams.get('allocation'), /^v2[.].+[.]review[.][a-f0-9]{64}$/);
      else assert.equal(url.searchParams.get('allocation'), 'v2');
      if (args.includes('--open')) assert.equal(opened.at(-1), page);
      else assert.equal(opened.length, 0);
      const app = await fetch(page);
      assert.equal(app.status, 200);
      await app.text();
      await assert.rejects(startAllocationDashboard(['--open'], { ...env, SMARTSTORE_FRONTEND_PORT: url.port }, visit),
        /already in use/);
    } finally { await shutdown(); }
  }
  assert.equal(opened.length, 2);
});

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
  assert.equal(a.selection.source, 'RETROSPECTIVE_EXAMPLE');
  assert.equal(a.selection.comparison, 'P2-P0');
  const explicit = spawnSync(process.execPath, ['scripts/retail_allocation_case.mjs', '--store', String(a.scope.store),
    '--product', String(a.scope.product), '--date', a.scope.date, '--hour', String(a.scope.hour)],
  { timeout: 30000, maxBuffer: 128_000, encoding: 'utf8', windowsHide: true });
  assert.equal(explicit.status, 0, explicit.stderr);
  assert.deepEqual(JSON.parse(explicit.stdout), { ...a, selection: { source: 'EXPLICIT_POSITION' } });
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
  const ex = new URLSearchParams({ store: String(a.scope.store), product: String(a.scope.product),
    date: a.scope.date, hour: String(a.scope.hour), model: a.scope.modelVersion });
  const why = base+'allocation-explanation.json?'+ex;
  const whyResponse = await fetch(why);
  assert.equal(whyResponse.status, 200);
  assert.equal(whyResponse.headers.get('cache-control'), 'no-store');
  const reasons = await whyResponse.json();
  assert.equal(reasons.score, a.atCursor.score);
  assert.ok(['AVAILABLE', 'NOT_RUN'].includes(reasons.status));
  if (reasons.explanation) assert.equal(reasons.explanation.sourceReference, a.atCursor.reference);
  assert.equal((await fetch(why+'&view=review')).status, 400);
  assert.equal((await fetch(why, { headers: { origin: 'https://other.invalid' } })).status, 403);
  const review = await (await fetch(route+'&view=review')).json();
  assert.deepEqual(review.review, b.review);
  const order = base+'allocation-order.json?'+ex;
  for (const suffix of ['', '&view=replay', '&view=review&view=replay', '&view=review&file=abc'])
    assert.equal((await fetch(order+suffix)).status, 400);
  const ranked = order+'&view=review';
  assert.equal((await fetch(ranked, { headers: { origin: 'https://other.invalid' } })).status, 403);
  assert.equal((await fetch(ranked, { method: 'POST' })).status, 405);
  const comparison = await fetch(ranked);
  assert.equal(comparison.status, 200);
  assert.equal(comparison.headers.get('cache-control'), 'no-store');
  const orders = await comparison.json();
  assert.equal(orders.focus.score, reasons.score);
  assert.equal(orders.variant, 'P2_EARLY');
  assert.equal(orders.checks.filter(x => x.decisions[0].reason === 'ISSUED').length,
    b.review.totals.find(t => t.policy === 'P2').used);
  // A warm review cache must not add results to the original prefix.
  assert.deepEqual(await (await fetch(route)).json(), body);
  for (const item of a.policies) {
    const work = body.allocations.find(v => v.policy === item.policy).work;
    assert.deepEqual(work.filter(w => w.product === a.scope.product), item.work);
  }
  assert.equal((await fetch(route,{ method:'POST' })).status, 405);
  assert.equal((await fetch(route,{ headers:{ origin:'https://other.invalid' } })).status, 403);
  assert.equal((await fetch(route+'&file=report')).status, 400);
  assert.equal((await fetch(base+'allocation-episodes.json?view=replay')).status, 400);
  assert.equal((await fetch(base+'allocation-findings.json?view=replay')).status, 400);
  assert.equal((await fetch(base+'allocation-changes.json?view=replay')).status, 400);
  assert.equal((await fetch(base+'overview.json')).status, 503);
  const link = new URL(a.url);
  assert.equal(link.searchParams.get('allocation').split('.').at(-1), a.positionChecksum);
  const app = await fetch(new URL(url).origin + link.pathname + link.search);
  assert.equal(app.status, 200);
  assert.match(app.headers.get('content-type'), /^text\/html/);
  await app.text();
});
