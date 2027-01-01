import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { morningPlan, startMorning } from '../packages/retail_dashboard/morning_policy.mjs';
import { policies as original, reasons } from '../packages/retail_dashboard/allocation.mjs';

const week = n => Array.from({ length: Math.ceil(n/7) }, (_, i) =>
  Float32Array.from({ length: 91 }, (__, j) => i*7+Math.floor(j/13) < n ? .5 : .1));
const file = name => readFileSync(new URL('../' + name, import.meta.url));

test('one count per SKU-day and exact floor boundaries', () => {
  for (const [n, floor] of [[70, 10], [71, 4], [140, 4], [141, 2]]) {
    const plan = morningPlan(week(n), .5);
    assert.equal(plan.daySkus, n);
    assert.equal(plan.P4.opening, floor);
    assert.deepEqual(plan.P4.schedule, plan.P2.schedule.map(v => Math.max(floor, v)));
    assert.ok(Object.isFrozen(plan.P4.schedule));
  }
  assert.deepEqual(original, ['P0', 'P1', 'P2', 'P3']);
});

test('missing or unscorable history falls back to P0 with a reason', () => {
  for (const inputs of [[], [Array(91).fill(-1)], [Array(91).fill(-2)]]) {
    const plan = morningPlan(inputs, .3);
    assert.ok(plan.P4.fallback);
    assert.deepEqual(plan.P4.schedule, plan.P0.schedule);
  }
  assert.throws(() => morningPlan([Array(91).fill(NaN)], .3));
});

test('a day is ordered, bounded, isolated and deterministic with repeated scores', () => {
  const plan = morningPlan(week(77), .25);
  const date = '2025-04-14';
  const rows = (store, hour) => Array.from({length: 15}, (_, product) =>
    ({store, date, product, hour, stock: 0, score: .5}));
  const run = () => {
    const step = startMorning(plan, 2, date);
    assert.throws(() => step(7, rows(2, 7)));
    assert.throws(() => step(6, rows(1, 6)));
    const selected = [];
    for (let hour=6; hour<19; hour++) {
      const trace = step(hour, rows(2, hour)).subarray(60);
      const hits = [...trace].flatMap((v, i) => v % 8 === reasons.ISSUED ? [i] : []);
      selected.push(...hits);
      if (hour === 6) assert.deepEqual(hits, [0, 1, 2, 3]);
      assert.ok(selected.length <= plan.P4.schedule[hour-6]);
    }
    assert.equal(selected.length, 10);
    return selected;
  };
  assert.deepEqual(run(), run());
});

test('published aggregates reconcile and preserve the failed morning criterion', () => {
  const x = JSON.parse(file('reports/tasks/retail_morning_v3/hourly.json'));
  assert.equal(x.protocol, createHash('sha256').update(file('configs/research/retail-morning-v3.json')).digest('hex'));
  assert.equal(x.eval, 'NOT_READ');
  assert.equal(x.default, 'P0');
  assert.equal(x.passed, false);
  assert.equal(x.gates.morning, false);
  assert.ok(x.dailyIntervals.morningLost.upper > .02);
  for (const part of [x.weeks, Object.values(x.groups)]) {
    for (const key of ['storeDays', 'episodes', 'morningLost', 'morningGained']) {
      assert.equal(part.reduce((n, r) => n + r[key], 0), x.total[key]);
    }
    for (const [id, arm] of Object.entries(x.total.arms)) {
      for (const k of Object.keys(arm)) assert.equal(part.reduce((n, r) => n + r.arms[id][k], 0), arm[k]);
      assert.equal(arm.issued, arm.early + arm.near + arm.false);
      assert.equal(arm.duplicates + arm.overBudget, 0);
    }
  }
  const day = JSON.parse(file('reports/tasks/retail_morning_v3/daily.json'));
  assert.equal(day.hourlyLabels, false);
  assert.equal(Object.values(day.intervalCoverageD).reduce((a, b) => a+b), day.salesKeysD);
});
