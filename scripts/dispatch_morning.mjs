// CLI pipe: per-store verified score vectors only. -1 unavailable, -2 absent.
import { createInterface } from 'node:readline';
import { morningPlan, startMorning } from '../packages/retail_dashboard/morning_policy.mjs';
import { checkAllocation as check } from '../packages/retail_dashboard/allocation.mjs';

function unpack(payload, length) {
  const b = Buffer.from(payload, 'base64');
  check(b.length === length * 4);
  return Float32Array.from({ length }, (_, i) => b.readFloatLE(i * 4));
}

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const { store, keys, days, prior, threshold, scores, nPrior } = JSON.parse(line);
  check(Number.isInteger(nPrior) && nPrior >= 0 && nPrior <= 4096 && days.length === 7 &&
    keys.length > 0 && keys.length <= 4096 && keys.every((p, i) => !i || p > keys[i-1]));
  const history = unpack(prior, nPrior * 91);
  const plans = morningPlan(Array.from({ length: nPrior }, (_, i) => history.subarray(i*91, (i+1)*91)), threshold);
  const data = unpack(scores, keys.length * 91);
  const chunks = [];
  for (const [d, date] of days.entries()) {
    const step = startMorning(plans, store, date);
    for (let h=0; h<13; h++) {
      const rows = keys.map((product, i) => {
        const score = data[(d*13+h)*keys.length+i];
        check(score === -2 || score === -1 || (score >= 0 && score <= 1));
        return { store, product, date, hour: h+6, stock: score === -2 ? null : score === -1 ? 1 : 0,
          score: score < 0 ? null : score };
      });
      chunks.push(step(h+6, rows));
    }
  }
  process.stdout.write(JSON.stringify({ store, daySkus: plans.daySkus, plan: plans.P4,
    trace: Buffer.concat(chunks).toString('base64') }) + '\n');
}
