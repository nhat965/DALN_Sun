import assert from 'node:assert/strict';
import test from 'node:test';
import { dates } from '../packages/contracts/retail_observation.mjs';
import { advanceAllocation, allocationCheckpoint, allocationFrame, allocationVersion, hourlyPlans,
  policies, startAllocation } from '../packages/retail_dashboard/allocation.mjs';
import { checkSchedule, selectWork } from '../packages/retail_dashboard/retail_policy.mjs';

const scope = { store: 2, date: dates[35], threshold: .21, policyVersion: allocationVersion,
  dataSha256: '1'.repeat(64), protocolSha256: '2'.repeat(64), foldSha256: '3'.repeat(64), modelSha256: '4'.repeat(64) };
const week = (n, score) => Array.from({ length: n }, () => Float32Array.from({ length: 91 }, (_, i) =>
  typeof score === 'number' ? score : score(i % 13)));
const plans = hourlyPlans(week(20, i => i < 7 ? .1 : .64), scope.threshold);
const row = (product, hour, score = .6, stock = 0) => ({ store: 2, date: dates[35], product, hour, score, stock });
const many = (hour, score = .6) => Array.from({ length: 16 }, (_, i) => row(15-i, hour, score));
const run = (state, rows, aux = false) => {
  const result = [];
  advanceAllocation(state, allocationFrame(rows[0].hour, rows, aux),
    ({ product }, reason, used) => result.push([product, reason, used]));
  return result;
};

test('all releases are bounded integers, sparse and missing history are explicit', () => {
  assert.deepEqual(plans.P1.schedule, [1, 2, 3, 4, 4, 5, 6, 7, 7, 8, 9, 10, 10]);
  assert.equal(plans.P2.schedule[6], 1);
  assert.equal(plans.P3.reserve[0][9], Math.fround(.64));
  assert.equal(plans.P3.reserve[12][9], Math.fround(.21));
  for (const p of policies) if (plans[p].schedule) checkSchedule(plans[p].schedule);
  for (const a of [[1], Array(13).fill(0), plans.P1.schedule.with(0, -1), plans.P1.schedule.with(5, 2),
    plans.P1.schedule.with(3, 3.5), plans.P1.schedule.with(11, 11)]) assert.throws(() => checkSchedule(a));
  assert.equal(hourlyPlans([], .2).P2.fallback, 'INCOMPLETE_HISTORY');
  assert.equal(hourlyPlans(week(3, -1), .2).P2.fallback, 'NO_PRIOR_ORIGIN');
  assert.deepEqual(hourlyPlans(week(3, .1), .2).P2.schedule, plans.P1.schedule);
  assert.equal(hourlyPlans(week(1, .8), .2).P3.fallback, 'SPARSE_PRIOR');
  assert.throws(() => hourlyPlans(week(2, 1.1), .2));
});

test('P3 reserves on weak signals, admits high scores immediately and exhausts at most ten', () => {
  const state = startAllocation(scope, plans, 'P3');
  assert.ok(run(state, many(6)).every(x => x[1] === 'DEFERRED'));
  assert.deepEqual(run(state, many(7, .8)).slice(9, 11), [[9, 'ISSUED', 9], [10, 'EXHAUSTED', 10]]);
  assert.equal(state.used, 10);
  for (let h = 8; h <= 18; h++) run(state, many(h));
  checkSchedule(state.releases);
  assert.equal(state.issued.length, 10);
});

test('float32 equality, SKU ties, cooldown only after admission, gaps and recovery', () => {
  const state = startAllocation(scope, plans, 'P1');
  assert.deepEqual(run(state, [row(20, 6, .21), row(3, 6, Math.fround(.21))]),
    [[3, 'ISSUED', 0], [20, 'DEFERRED', 1]]);
  assert.deepEqual(run(state, [row(3, 7, null, null), row(20, 7)]), [[3, 'MISSING', 1], [20, 'ISSUED', 1]]);
  assert.deepEqual(run(state, [row(3, 8), row(20, 8, null, 1)]), [[20, 'UNAVAILABLE', 2], [3, 'COOLDOWN', 2]]);
  assert.deepEqual(run(state, [row(20, 9), row(3, 9)]), [[3, 'ISSUED', 2], [20, 'ISSUED', 3]]);
  assert.equal(run(state, [row(4, 10, .209)])[0][1], 'BELOW_THRESHOLD');
  assert.throws(() => run(state, [row(1, 12)]));
  assert.throws(() => run(state, [{ ...row(2, 11), store: 3 }]));
  assert.throws(() => run(state, [{ ...row(2, 11), date: dates[36] }]));
  assert.equal(startAllocation({ ...scope, date: dates[36] }, plans, 'P1').used, 0);
});

test('hourly replay equals original selector, exact restart at a day boundary and within day', () => {
  for (const arm of policies) {
    const hours = new Map();
    const continuous = startAllocation(scope, plans, arm);
    let resumed = startAllocation(scope, plans, arm);
    for (let h = 6; h <= 18; h++) {
      const frame = allocationFrame(h, many(h, h % 4 === 1 ? .85 : .45));
      hours.set(h, frame);
      advanceAllocation(continuous, frame);
      if (h === 11 || h === 16) {
        const saved = JSON.parse(JSON.stringify(allocationCheckpoint(resumed)));
        for (const k of ['dataSha256', 'protocolSha256', 'foldSha256', 'modelSha256']) {
          assert.throws(() => startAllocation({ ...scope, [k]: '5'.repeat(64) }, plans, arm, saved));
        }
        assert.throws(() => startAllocation(scope, plans, arm, { ...saved, remaining: saved.remaining + 1 }));
        resumed = startAllocation(scope, plans, arm, saved);
      }
      advanceAllocation(resumed, frame);
    }
    assert.deepEqual(allocationCheckpoint(continuous), allocationCheckpoint(resumed));
    if (arm !== 'P3') {
      const orig = selectWork({ hours, lock: scope }, 10, plans[arm].schedule);
      assert.deepEqual(orig.map(x => [x.hour, x.product]), continuous.issued.map(x => [x.hour, x.product]));
    }
  }
});

test('the auxiliary order changes neither eligibility nor daily capacity', () => {
  const state = startAllocation(scope, plans, 'P2_EARLY');
  assert.deepEqual(run(state, [{ ...row(1, 6, .1), early: .99 }, { ...row(2, 6, .27), early: .51 },
    { ...row(3, 6, .4), early: .15 }], true), [[1, 'BELOW_THRESHOLD', 0], [2, 'ISSUED', 0], [3, 'DEFERRED', 1]]);
});
