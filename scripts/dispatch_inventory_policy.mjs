// One bounded store-week per line, no outcome or stockout labels from future buckets.
import { createInterface } from 'node:readline';
import { checkAllocation as check } from '../packages/retail_dashboard/allocation.mjs';
import { morningPlan, startMorning } from '../packages/retail_dashboard/morning_policy.mjs';
import { adaptivePlan, startAdaptive, decodeScores, currentFrame, legacy } from '../packages/retail_dashboard/inventory_policy.mjs';

for await (const input of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const { store, keys, days, prior, threshold, scores, nPrior, weights, variants, budgets } = JSON.parse(input);
  check(Number.isInteger(nPrior) && nPrior >= 0 && nPrior <= 4096 && days.length === 7 &&
    keys.length > 0 && keys.length <= 4096 && keys.every((p, i) => !i || p > keys[i-1]) &&
    budgets.length <= 3 && budgets.includes(10) && new Set(budgets).size === budgets.length);
  const block = decodeScores(Buffer.from(prior, 'base64'), nPrior * 91);
  const history = Array.from({ length: nPrior }, (_, i) => block.subarray(i * 91, (i + 1) * 91));
  const plans = budgets.map(k => adaptivePlan(history, threshold, k, weights, variants));
  const original = morningPlan(history, threshold);
  const data = decodeScores(Buffer.from(scores, 'base64'), keys.length * 91);
  const blocks = budgets.map(() => []);
  for (const [d, date] of days.entries()) {
    const control = startMorning(original, store, date);
    const steps = plans.map(plan => startAdaptive(plan, store, date));
    for (let h = 0; h < 13; h++) {
      const frame = currentFrame(store, date, h + 6, keys, data, (d * 13 + h) * keys.length);
      const expected = control(h + 6, frame);
      for (const [index, step] of steps.entries()) {
        const trace = step(h + 6, frame);
        if (budgets[index] === 10) check(expected.equals(trace.subarray(0, legacy.length * frame.length)));
        blocks[index].push(trace);
      }
    }
  }
  const traces = blocks.map(parts => Buffer.concat(parts).toString('base64'));
  process.stdout.write(JSON.stringify({ store, traces }) + '\n');
}
