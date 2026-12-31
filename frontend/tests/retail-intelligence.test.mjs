import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluation, getStudy, overview, parsePosition, positionHref, replay, stockouts } from '../src/intelligence/api.ts';
import { createIntelligenceQuery, intelligenceBase } from '../../packages/retail_dashboard/intelligence_api.mjs';
import { publicRetailRoot } from '../../packages/retail_dashboard/retail_history.mjs';

const real = { skip: process.env.SMARTSTORE_TEST_PUBLIC !== '1' && 'requires the frozen public study' };

test('a review link binds the origin, winning forecast and daily budget without future labels', real, t => {
  const service = createIntelligenceQuery(publicRetailRoot());
  t.after(() => service.close());
  const read = (resource, query = '') => service.query(intelligenceBase + resource + '.json', query).body;
  const pinned = overview.parse(read('overview'));
  const at = 'store=0&product=6&date=2024-06-26&hour=8&horizon=3';
  const current = replay.parse(read('replay', at));
  // Keep both published Windows bookmarks resolvable on a clean CI refit.
  assert.equal(current.positionChecksum, 'd11e9ab56b56c8edf33d4e72e7baf958ec3e51d7cb78cb0ef784df13cb6cd759');
  assert.equal(read('replay', 'store=0&product=118&date=2024-06-26&hour=21&horizon=16').positionChecksum,
    'd82c9fb31abc41d550177964af4fe9caed098d3c859cff43b482ebae8c3518ec');
  const review = replay.parse(read('replay', at + '&view=review&promotion=yes&category=170'));
  assert.equal(positionHref(current), positionHref(review));
  assert.notEqual(current.replayChecksum, review.replayChecksum);
  assert.notEqual(current.positionChecksum, read('replay', at + '&capacity=5').positionChecksum);
  assert.notEqual(current.positionChecksum, read('replay', at.replace('hour=8', 'hour=9')).positionChecksum);
  assert.notEqual(current.positionChecksum, read('replay', at.replace('horizon=3', 'horizon=1')).positionChecksum);
  const { search } = new URL(positionHref(review), 'http://127.0.0.1/app/');
  assert.deepEqual(parsePosition(search, pinned), { store: 0, product: 6, date: '2024-06-26', hour: 8,
    horizon: '3', capacity: '10', checksum: current.positionChecksum });
  assert.equal(parsePosition('?source=RESEARCH', pinned), null);
  for (const bad of [search + '&view=review', search + '&retailAt=1', search + '&dataset=site03',
    search.replace('.8.', '.25.'), search.replace('.6.', '.999.'), search.replace('2024-06-26', '2024-06-31'),
    search.replace('.3.10.', '.3.7.'), search.slice(0, -1), search.replace('RESEARCH', 'RETAIL_PILOT')]) {
    assert.equal(parsePosition(bad, pinned), 'invalid');
  }
});

test('actual forecast is the same at the origin and in hindsight, future labels are review only', real, async t => {
  const service = createIntelligenceQuery(publicRetailRoot());
  t.after(() => service.close());
  const fetchStudy = (name, query) => {
    const r = service.query(intelligenceBase + name + '.json', query);
    assert.equal(r.status, 200);
    return JSON.parse(JSON.stringify(r.body));
  };
  const pinned = overview.parse(fetchStudy('overview', ''));
  const q = 'store=0&product=6&date=2024-06-26&hour=8&horizon=3';
  const raw = fetchStudy('replay', q);
  const early = replay.parse(raw);
  const review = fetchStudy('replay', q + '&view=review');
  const after = replay.parse(review);
  assert.equal(early.followUp, undefined);
  assert.deepEqual(early.snapshot, after.snapshot);
  assert.deepEqual(early.queue.items.map(t => t.decision), after.queue.items.map(t => t.decision));
  assert.deepEqual(after.followUp.map(t => t.hour), [9, 10, 11]);
  assert.ok(after.followUp[2].status === 'OUT_OF_STOCK');
  if (pinned.explanations || process.env.SMARTSTORE_TEST_EXPLANATIONS === '1') {
    assert.equal(early.explanation.sourceReference, 'eval:413:8');
    assert.deepEqual(early.explanation, after.explanation);
    for (const change of [
      b => { b.explanation.sourceReference = 'eval:413:9'; },
      b => { b.explanation.terms[0].contribution *= -1; },
      b => { b.queue.items[0].explanation.modelSha256 = '0'.repeat(64); },
    ]) {
      const b = structuredClone(review);
      change(b);
      assert.equal(replay.safeParse(b).success, false);
    }
  }
  for (const change of [
    b => { b.followUp = after.followUp; },
    b => { b.timeline[0].outcome = { status: 'CLEAR', lead: null }; },
    b => { b.forecasts[1].horizon = 6; },
    b => { b.snapshot.observation.sourceVersion = 'other'; },
    b => { b.scope.store++; },
    b => { b.release.groundTruthRelease = 'VERIFIED'; },
    b => { b.queue.items[0].workItem.executable = true; },
    b => { b.queue.items[0].workItem.sku = 'other'; },
    b => { b.queue.items[0].alert.snapshotReference = 'wrong'; },
    b => { b.queue.items.find(r => r.product === 6).outcome = { status: 'HIT', lead: 3 }; },
  ]) {
    const b = structuredClone(raw);
    change(b);
    assert.equal(replay.safeParse(b).success, false);
  }
  for (const change of [
    b => { b.followUp[0].reference = 'eval:413:10'; },
    b => { b.followUp[0].status = 'OUT_OF_STOCK'; },
    b => { b.followUp[1].date = '2024-06-27'; },
    b => { b.followUp.pop(); },
  ]) {
    const b = structuredClone(review);
    change(b);
    assert.equal(replay.safeParse(b).success, false);
  }
  let payload = review;
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
  const load = () => getStudy('replay', replay, q + '&view=review', new AbortController().signal, pinned);
  assert.deepEqual(await load(), after);
  payload = { ...review, revision: 'other' };
  await assert.rejects(load, /REVISION_CHANGED/);
  payload = structuredClone(review);
  payload.forecasts[0].modelSha256 = '1'.repeat(64);
  await assert.rejects(load, /REVISION_CHANGED/);
  payload = fetchStudy('evaluation', 'horizon=3&view=review');
  const verify = period => getStudy('evaluation', evaluation, 'horizon=' + period, new AbortController().signal, pinned);
  assert.equal((await verify(3)).policyHorizon, 3);
  await assert.rejects(verify(6), /REVISION_CHANGED/);
  payload.policies[2].lead1++;
  assert.equal(evaluation.safeParse(payload).success, false);
});

test('stockout review rejects a fabricated recovery, inconsistent reason, future slot and stale scope', real, async t => {
  const service = createIntelligenceQuery(publicRetailRoot());
  t.after(() => service.close());
  const pinned = overview.parse(service.query(intelligenceBase + 'overview.json', '').body);
  const q = 'store=0&product=6&from=2024-06-26&date=2024-07-02&hour=21&view=review&capacity=10';
  const input = service.query(intelligenceBase + 'stockouts.json', q).body;
  t.mock.method(globalThis, 'fetch', async () => Response.json(input));
  const load = query => getStudy('stockouts', stockouts, query, new AbortController().signal, pinned);
  assert.equal((await load(q)).items[0].origin.reference, 'eval:413:8');
  await assert.rejects(load(q.replace('product=6', 'product=38')), /REVISION_CHANGED/);
  await assert.rejects(load(q.replace('capacity=10', 'capacity=5')), /REVISION_CHANGED/);
  for (const tamper of [
    b => { b.items[0].recoveredAt = 16; }, b => { b.items[2].reason = 'WARNED'; },
    b => { b.items[1].origin.reference = 'eval:413:21'; }, b => { b.items[0].origin.hour = 11; },
    b => { b.items[4].last = 22; }, b => { b.hour = 12; }, b => { b.items.reverse(); },
    b => { b.items[0].origin.score = 0; }, b => { b.items[4].leftCensored = false; },
  ]) {
    const b = structuredClone(input);
    tamper(b);
    assert.equal(stockouts.safeParse(b).success, false);
  }
});

test('next day review has 16 separate labels, with no carry-over or invented last-day outcome', real, t => {
  const service = createIntelligenceQuery(publicRetailRoot());
  t.after(() => service.close());
  const review = (product, date) => replay.parse(service.query(intelligenceBase + 'replay.json',
    'store=0&product=' + product + '&date=' + date + '&hour=21&horizon=16&view=review').body);
  const first = review(118, '2024-06-26');
  assert.equal(first.followUp.length, 16);
  assert.equal(first.followUp[0].reference, 'eval:288:6');
  assert.ok(first.followUp.every(r => r.date === '2024-06-27' && r.status === 'IN_STOCK'));
  assert.equal(first.forecasts.at(-1).outcome.status, 'CLEAR');
  const last = review(6, '2024-07-02');
  assert.equal(last.forecasts.at(-1).outcome.status, 'NO_FOLLOW_UP');
  assert.deepEqual(last.followUp, []);
});
