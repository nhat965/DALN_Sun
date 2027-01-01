import { test } from 'node:test';
import assert from 'node:assert/strict';
import { morningPlan, startMorning } from '../packages/retail_dashboard/morning_policy.mjs';
import { adaptivePlan, startAdaptive, currentFrame, policyStudy } from '../packages/retail_dashboard/inventory_policy.mjs';
import { reasons } from '../packages/retail_dashboard/allocation.mjs';

const date = '2025-01-13', store = 18;
const history = Array.from({ length: 24 }, (_, i) =>
  Float32Array.from({ length: 91 }, (_, j) => ((i * 13 + 31 * j) % 21) / 25));
const variants = Object.keys(policyStudy.variants);
const plan = (k, prior = history) => adaptivePlan(prior, .2, k, Array(13).fill(1), variants);
const frame = (hour, values) => currentFrame(store, date, hour, values.map((_, i) => i), values, 0);
const reason = (buf, arm, sku, count) => buf[arm * count + sku] % 8;

test('K=10 matches every legacy reason, tie, cooldown and capacity on every hour, including fallback', () => {
  for (const prior of [history, [], [new Float32Array(91).fill(-1)]]) {
    const old = startMorning(morningPlan(prior, .2), store, date);
    const next = startAdaptive(plan(10, prior), store, date);
    for (let h = 6; h <= 18; h++) {
      const rows = frame(h, [.201, .201, -.0, -1, -2, h/20, .47, .11, .9]);
      const expected = old(h, rows), actual = next(h, rows);
      assert.deepEqual(actual.subarray(0, expected.length), expected);
      if (h < 12) {
        for (const a of [5, 7]) {
          assert.deepEqual(actual.subarray(a*rows.length, (a+1)*rows.length), expected.subarray(0, rows.length));
        }
      }
    }
  }
});

test('sensitivity budgets use the registered scaled floors and transfer unspent capacity, no work past K', () => {
  for (const k of [5, 10, 20]) {
    const p = plan(k);
    assert.equal(p.arms.P4.opening, Math.ceil(k * (k === 20 ? .4 : .2)));
    const run = startAdaptive(p, store, date);
    const used = Array(10).fill(0);
    for (let h = 6; h <= 18; h++) {
      const scores = Array(23).fill(h < 18 ? .1 : .9);
      const trace = run(h, frame(h, scores));
      for (const [j, v] of trace.entries()) if (v % 8 === reasons.ISSUED) used[Math.floor(j / 23)]++;
    }
    assert.deepEqual(used, Array(10).fill(k));
  }
});

test('P5 opens on a prefix, ignores future changes, keeps a gap in cooldown and requires the next hour', () => {
  const p = plan(5, []);
  function replay(later) {
    const step = startAdaptive(p, store, date);
    const log = [.55, -2, .7, .8, -1, later].map((v, i) => step(6+i, frame(6+i, [v])));
    assert.throws(() => step(13, frame(13, [.5])), /Incompatible|Invalid/);
    return log.map(t => reason(t, 5, 0, 1));
  }
  const a = replay(.5), b = replay(.1);
  assert.deepEqual(a.slice(0, -1), b.slice(0, -1));
  assert.deepEqual(a, [7, 0, 4, 7, 1, 7]);
  assert.throws(() => plan(0));
});
