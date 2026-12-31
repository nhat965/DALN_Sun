import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createModernFrontendServer, stopModernFrontendServer } from '../frontend/start.mjs';
import { createIntelligenceQuery, intelligenceBase } from '../packages/retail_dashboard/intelligence_api.mjs';
import { publicRetailRoot } from '../packages/retail_dashboard/retail_history.mjs';
import { publicRetail } from '../packages/contracts/retail_observation.mjs';

async function start(t, retailRoot) {
  const temp = mkdtempSync(path.join(tmpdir(), 'ss-risk-test-'));
  mkdirSync(path.join(temp, 'assets'));
  writeFileSync(path.join(temp, 'index.html'), '<!doctype html><title>Loopback test</title>');
  const server = createModernFrontendServer(temp, temp, {}, { retailRoot });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await stopModernFrontendServer(server);
    unlinkSync(path.join(temp, 'index.html'));
    rmdirSync(path.join(temp, 'assets'));
    rmdirSync(temp);
  });
  return 'http://127.0.0.1:' + server.address().port;
}

test('opt-in API fails closed without an index, never leaks paths or accepts writes', async t => {
  const url = await start(t);
  const endpoint = url + intelligenceBase + 'overview.json';
  const unavailable = await fetch(endpoint);
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { status: 'UNAVAILABLE', code: 'PUBLIC_RETAIL_NOT_READY' });
  assert.equal((await fetch(endpoint, { method: 'POST' })).status, 405);
  assert.equal((await fetch(endpoint, { headers: { origin: 'https://other.invalid' } })).status, 403);
  assert.equal((await fetch(endpoint + '?root=arbitrary')).status, 400);
  assert.equal((await fetch(url + intelligenceBase + 'risk.sqlite')).status, 404);
  const wrong = createIntelligenceQuery('invalid-root');
  assert.equal(wrong.query(intelligenceBase + 'catalog.json', 'store=1').status, 503);
  wrong.close();
});

const real = { skip: process.env.SMARTSTORE_TEST_PUBLIC !== '1' && 'requires public study outputs' };
const origin = 'store=0&product=6&date=2024-06-26&hour=8';

test('actual HTTP replay is scoped by time and product, with a separate review-only path', real, async t => {
  const base = await start(t, publicRetailRoot());
  const get = async (name, q = '') => {
    const r = await fetch(base + intelligenceBase + name + '.json?' + q);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const json = await r.text();
    assert.ok(Buffer.byteLength(json) <= 196608);
    const result = JSON.parse(json);
    if (name === 'overview') {
      assert.equal(result.source, publicRetail.source);
      assert.equal(result.licenseUrl, publicRetail.licenseUrl);
    }
    // Exempt just the two pinned https:// URLs, whose "s:/" also matches the drive check.
    assert.doesNotMatch(json.replace(publicRetail.source, '').replace(publicRetail.licenseUrl, ''),
      /sqlite|parquet|[a-z]:[\\/]|SmartStore_Datasets/i);
    assert.equal(result.revision, publicRetail.revision);
    assert.equal(result.release.realDataReplay, 'NOT_RUN');
    assert.equal(result.release.groundTruthRelease, 'BLOCKED');
    assert.equal(result.evidenceClass, 'PUBLIC_RESEARCH_DATA');
    return result;
  };
  const overview = await get('overview');
  assert.equal(overview.stores.length, 898);
  assert.equal(overview.products, 865);
  assert.equal((await get('catalog', 'store=0')).products.length, 74);
  const first = await get('replay', origin);
  assert.equal(first.scope.asOf, '2024-06-26T09:00');
  assert.equal(first.scope.hour, 8);
  assert.equal(first.timeline.length, 3);
  assert.ok(first.timeline.every(t => t.hour <= 8 && t.outcome === null));
  assert.equal(first.forecasts.find(f => f.horizon === 3).outcome, null);
  assert.equal(first.context, null);
  assert.ok(!Object.hasOwn(first, 'followUp'));
  const tomorrow = await get('replay', origin + '&horizon=16');
  assert.equal(tomorrow.timeline.at(-1).alertHorizon, 3);
  assert.equal(tomorrow.timeline.at(-1).score, null);
  assert.equal(tomorrow.timeline.at(-1).alert, true);
  assert.ok(first.ranking.results.every(row => row.activity === null && row.outcome === null));
  const candidate = v => v.queue.items.find(w => w.product === 6 && w.hour === 8);
  assert.equal(candidate(first).outcome.status, 'PENDING');
  assert.equal(candidate(first).decision.stateReference, first.snapshot.snapshotId);
  assert.equal(candidate(first).workItem.executable, false);
  if (overview.explanations || process.env.SMARTSTORE_TEST_EXPLANATIONS === '1') {
    assert.equal(first.explanation.method, 'TreeSHAP');
    assert.deepEqual(first.explanation, candidate(first).explanation);
    assert.equal(first.explanation.sourceReference, first.snapshot.observation.lineage.sourceReference);
    assert.equal(first.explanation.modelSha256, candidate(first).decision.modelSha256);
    const { base, remaining, terms, score } = first.explanation;
    assert.equal(score, candidate(first).decision.score);
    assert.equal(terms[0].feature, 'slotRisk');
    const margin = terms.reduce((sum, v) => sum + v.contribution, base + remaining);
    assert.ok(Math.abs(1 / (1 + Math.exp(-margin)) - score) < 1e-6);
    assert.equal(tomorrow.explanation, null);
  }
  const retrospect = await get('replay', origin + '&view=review');
  assert.deepEqual(candidate(retrospect).outcome, { status: 'HIT', lead: 3 });
  assert.deepEqual(candidate(retrospect).decision, candidate(first).decision);
  assert.deepEqual(retrospect.snapshot, first.snapshot);
  assert.deepEqual(retrospect.explanation, first.explanation);
  assert.deepEqual(retrospect.followUp.map(v => [v.hour, v.status, v.reference]), [
    [9, 'IN_STOCK', 'eval:413:9'], [10, 'IN_STOCK', 'eval:413:10'], [11, 'OUT_OF_STOCK', 'eval:413:11'],
  ]);
  const outcome = await get('replay', origin.replace('hour=8', 'hour=11'));
  assert.equal(retrospect.followUp[2].snapshotId, outcome.snapshot.snapshotId);
  assert.equal(retrospect.followUp[2].sale, outcome.timeline.at(-1).sale);
  const later = await get('replay', origin.replace('hour=8', 'hour=15'));
  assert.equal(later.timeline[5].status, 'OUT_OF_STOCK');
  assert.deepEqual(later.timeline.at(-1).events, ['AVAILABILITY_RECOVERED']);
  assert.equal(later.timeline[8].duration, 4);
  assert.deepEqual(await get('replay', origin), first);
  const train = await get('replay', 'store=0&product=6&date=2024-03-28&hour=15&kind=observed');
  assert.equal(train.ranking.total, train.scope.products);
  assert.equal(train.queue.total, 0);
  assert.ok(train.timeline.every(row => row.score === null && !row.alert));
  const evalView = await get('evaluation', 'view=review');
  assert.equal(evalView.models.length, 8);
  assert.equal(evalView.policies[2].alerts, 61108);
  assert.ok(evalView.policies.every(p => p.hits === p.lead1 + p.lead2 + p.lead3));
  assert.equal(evalView.quality.validFraction, 1);
  assert.equal(evalView.episodes.allEpisodes, evalView.episodes.noEligibleOrigin +
    evalView.episodes.firstReachable + evalView.episodes.additionalEvents);
  assert.equal((await (await fetch(base + '/store/context.json')).json()).scope.mode, 'SIMULATION');
});

test('review links a real episode to its first warning, budget or unavailable forecast without looking past the cursor', real, async t => {
  const base = await start(t, publicRetailRoot());
  const url = base + intelligenceBase + 'stockouts.json?';
  const review = async q => {
    const res = await fetch(url + q);
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.ok(Buffer.byteLength(body) < 196608);
    return JSON.parse(body);
  };
  const q = 'store=0&product=6&from=2024-06-26&date=2024-07-02&hour=21&view=review';
  for (const invalid of [q.replace('&view=review', ''), q.replace('review', 'replay'),
    q.replace('06-26', '06-25'), q + '&horizon=6', q + '&path=bad', q + '&hour=12']) {
    assert.equal((await fetch(url + invalid)).status, 400);
  }
  assert.equal((await fetch(url + q + '&model=other')).status, 409);
  assert.equal((await fetch(url + q.replace('product=6', 'product=0'))).status, 404);
  assert.deepEqual((await review(origin + '&view=review')).items, []);
  const one = (await review(origin.replace('hour=8', 'hour=11') + '&view=review')).items;
  assert.equal(one.length, 1);
  assert.deepEqual([one[0].last, one[0].recoveredAt], [11, null]);
  const week = await review(q);
  assert.equal(week.view, 'REVIEW_ONLY');
  assert.equal(week.items[0].episodeId, one[0].episodeId);
  assert.deepEqual(week.items.map(e => [e.start, e.last, e.recoveredAt, e.reason, e.origin?.rank ?? null]), [
    [11, 14, 15, 'WARNED', 2], [21, 21, null, 'BELOW_THRESHOLD', null],
    [17, 21, null, 'CAPACITY', 72], [18, 21, null, 'CAPACITY', 30], [6, 13, 14, 'NO_ORIGIN', null],
  ]);
  const unlimited = await review(q + '&capacity=threshold');
  assert.equal(unlimited.items[2].reason, 'WARNED');
  assert.deepEqual(week.items[2].origin, unlimited.items[2].origin);
  assert.equal((await review(q + '&capacity=0')).items[0].reason, 'DISABLED');
  assert.equal((await review(q)).reviewChecksum, week.reviewChecksum);
  assert.notEqual(week.reviewChecksum, unlimited.reviewChecksum);
});

test('bounded queries reject invalid joins, dates, paths, unsupported scopes and stale model caches', real, () => {
  const service = createIntelligenceQuery(publicRetailRoot());
  const replay = q => service.query(intelligenceBase + 'replay.json', q);
  try {
    for (const extra of ['&hour=6', '&from=2024-06-27', '&from=2024-02-30', '&category=999', '&size=25',
      '&path=C:/', '&view=forecast', '&capacity=1', '&promotion=no', '&store=1', '&horizon=2', '&__proto__=0']) {
      assert.equal(replay(origin + extra).status, 400, extra);
    }
    for (const extra of ['&revision=main', '&model=old']) assert.equal(replay(origin + extra).status, 409);
    assert.equal(replay(origin.replace('product=6', 'product=0')).status, 404);
    assert.equal(service.query(intelligenceBase + 'evaluation.json', '').status, 400);
    const view = replay(origin + '&view=review&from=2024-03-28&size=20&capacity=threshold').body;
    assert.equal(view.history.at(-1).date, view.scope.date);
    assert.equal(view.history.at(-1).hours, 3);
    assert.equal(view.ranking.results.length, 20);
    const filtered = replay(origin + '&view=review&promotion=yes&risk=above&size=2').body;
    assert.ok(filtered.ranking.results.every(row => row.above && row.activity));
    const second = replay(origin + '&page=1').body;
    const first = replay(origin).body;
    assert.ok(second.ranking.results.every(row => !first.ranking.results.some(r => r.product === row.product)));
    assert.deepEqual(second.queue, first.queue);
  } finally { service.close(); }
  assert.equal(replay(origin).status, 503);
});
