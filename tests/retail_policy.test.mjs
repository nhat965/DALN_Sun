import assert from 'node:assert/strict';
import test from 'node:test';
import { dates, publicHour } from '../packages/contracts/retail_observation.mjs';
import { buildResearchBundle, createRetailSession } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { dayPrefix, openRiskStudy, outcomeAt, selectWork } from '../packages/retail_dashboard/retail_policy.mjs';
import { publicRetailRoot } from '../packages/retail_dashboard/retail_history.mjs';
import { reviewDay } from '../packages/retail_dashboard/intelligence_replay.mjs';

const lock = { threshold: 0.2, modelSha256: '3'.repeat(64) };

function series(productId, states, probabilities, cutoff) {
  return {
    productId, storeId: 5,
    hour(day, h) {
      assert.ok(h <= cutoff, 'future observation accessed');
      return publicHour(productId, 5, productId, day, h, states[h] ?? 0, 0);
    },
    risk(day, h) {
      assert.ok(h <= cutoff, 'future forecast accessed');
      return states[h] || h > 18 ? null : probabilities[h] ?? 0;
    },
  };
}

test('rank only within the current hour, break ties by product and suppress overlapping horizons', () => {
  const x = Array.from({ length: 6 }, (_, i) => series(6 - i, {}, { 6: .2, 7: .9, 8: .7, 9: .5 }, 9));
  const prefix = dayPrefix(x, 90, 9, lock);
  const picks = selectWork(prefix, 5);
  assert.deepEqual(picks.map(s => [s.product, s.hour]), [[1, 6], [2, 6], [3, 6], [4, 6], [5, 6]]);
  assert.equal(selectWork(prefix, null).length, 12);
  assert.deepEqual(selectWork(prefix, 0), []);
  assert.throws(() => selectWork(prefix, 8));
  assert.throws(() => dayPrefix([...x, x[0]], 90, 7, lock));
  assert.throws(() => dayPrefix([...x, { ...x[0], storeId: 2, productId: 8 }], 90, 7, lock));
});

test('an observed episode stops at the cursor and cannot take credit for a second outage', () => {
  const item = series(4, { 19: 1, 21: 1 }, { 18: .25 }, 21);
  assert.deepEqual(reviewDay([item], 90, 21, lock)(4, 10).map(e => [e.reason, e.start, e.recoveredAt]),
    [['WARNED', 19, 20], ['NOT_FIRST', 21, null]]);
  const cut = series(4, { 19: 1 }, { 18: .25 }, 19);
  const [episode] = reviewDay([cut], 90, 19, lock)(4, 10);
  assert.equal(episode.last, 19);
  assert.equal(episode.recoveredAt, null);
  const suppressed = series(9, { 10: 1 }, { 6: .71, 8: .63 }, 10);
  const [miss] = reviewDay([suppressed], 90, 10, lock)(9, 10);
  assert.equal(miss.reason, 'COOLDOWN');
  assert.deepEqual(miss.origin, { hour: 8, score: .63, rank: null, reference: 'eval:63:8' });
});

test('a deferred signal consumes no cooldown and a cumulative cap cannot use future hours', () => {
  const schedule = [0, 2, 2, 3, 4, 5, 6, 6, 7, 8, 9, 9, 10];
  const x = [series(2, {}, { 6: .4, 7: .5 }, 9), series(4, {}, { 8: .9, 9: .8 }, 9),
    series(1, {}, { 9: .7 }, 9)];
  const prefix = dayPrefix(x, 90, 9, lock);
  const picks = selectWork(prefix, 10, schedule);
  assert.deepEqual(picks.map(s => [s.product, s.hour]), [[2, 7], [4, 8], [1, 9]]);
  const earlier = selectWork(dayPrefix(x, 90, 8, lock), 10, schedule);
  assert.deepEqual(earlier, picks.slice(0, 2));
  assert.throws(() => selectWork(prefix, 10, schedule.slice(1)));
  assert.throws(() => selectWork(prefix, 10, schedule.with(3, 0)));
  assert.throws(() => selectWork(prefix, 10, schedule.with(12, 11)));
  assert.throws(() => selectWork(prefix, 5, schedule));
});

test('a confirmed outage ends suppression but never rewrites a prior work item', () => {
  const data = series(14, { 7: 1 }, { 6: .5, 8: .7, 9: .9 }, 9);
  const work = selectWork(dayPrefix([data], 90, 9, lock), 10);
  assert.deepEqual(work.map(row => row.hour), [6, 8]);
  const frame = createRetailSession(data).append(data.hour(90, 6)).frame;
  const bundle = buildResearchBundle(frame, work[0]);
  assert.deepEqual(bundle, buildResearchBundle(frame, work[0]));
  assert.equal(bundle.decision.event.eventType, 'STOCKOUT_RISK_CANDIDATE');
  assert.equal(bundle.decision.snapshotChecksum, frame.currentStateChecksum);
  assert.equal(bundle.alert.decisionReference, bundle.decision.decisionId);
  assert.equal(bundle.workItem.alertReference, bundle.alert.alertId);
  assert.equal(bundle.workItem.replayReference, frame.replayReference);
  assert.equal(bundle.workItem.ownerGroup, null);
  assert.equal(bundle.workItem.queue, 'RESEARCH_ONLY');
  assert.equal(bundle.workItem.executable, false);
  assert.equal(bundle.decision.releaseState, 'BLOCKED_PREFLIGHT');
  assert.equal(bundle.decision.createdEventTime, dates[90] + 'T07:00');
  assert.throws(() => { bundle.alert.lifecycle = 'CLOSED'; });
  for (const change of [{ score: .1 }, { score: NaN }, { hour: 8 }, { horizon: 1 }, { product: 8 }, { store: 1 },
    { date: dates[89] }, { modelSha256: 'main' }]) {
    assert.throws(() => buildResearchBundle(frame, { ...work[0], ...change }), { code: 'INVALID_RISK_ORIGIN' });
  }
  const out = createRetailSession(data).append(data.hour(90, 7)).frame;
  assert.throws(() => buildResearchBundle(out, { ...work[0], hour: 7 }));
});

test('replay cannot read a future label or evaluate a next-day forecast without follow-up', () => {
  const s = series(14, { 9: 1 }, {}, 8);
  assert.equal(outcomeAt(s, 90, 6, 3, 8, false).status, 'PENDING');
  assert.equal(outcomeAt(s, 90, 21, 16, 21, false).status, 'PENDING');
  assert.equal(outcomeAt(s, 96, 21, 16, 21, true).status, 'NO_FOLLOW_UP');
  const later = series(14, { 9: 1 }, {}, 21);
  assert.deepEqual(outcomeAt(later, 90, 6, 3, 8, true), { status: 'HIT', lead: 3 });
  assert.deepEqual(outcomeAt(later, 90, 21, 16, 21, true), { status: 'HIT', lead: 12 });
  assert.equal(outcomeAt(later, 90, 10, 3, 13, false).status, 'CLEAR');
});

test('actual public SKU recovers after the predicted outage, outside the training split',
  { skip: process.env.SMARTSTORE_TEST_PUBLIC !== '1' && 'requires verified public evaluation' }, () => {
    const db = openRiskStudy(publicRetailRoot());
    try {
      const store = db.products(0).map(({ product }) => db.read(0, product));
      const s = db.read(0, 6);
      const prefix = dayPrefix(store, 90, 10, db.locks[3]);
      const pick = selectWork(prefix, 10).find(r => r.product === 6);
      assert.equal(pick.hour, 8);
      assert.equal(s.risk(89, 8), null);
      assert.deepEqual(outcomeAt(s, 90, 8, 3, 10, false), { status: 'PENDING', lead: null });
      assert.deepEqual(outcomeAt(s, 90, 8, 3, 10, true), { status: 'HIT', lead: 3 });
      assert.equal(s.hour(90, 15).stock, 0);
      assert.equal(s.risk(90, 14), null);
      assert.ok(s.risk(96, 21, 16) === null || s.hour(96, 21).stock === 0);
    } finally { db.close(); }
  });
