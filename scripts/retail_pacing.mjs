// One train-only validation week. No labels for scoring reach this selector.
// Each in-stock origin has one float32 risk. -1 means out at that origin,
// verified by the Python worker against the complete publisher vectors.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { publicRetail } from '../packages/contracts/retail_observation.mjs';
import { rank, selectWork } from '../packages/retail_dashboard/retail_policy.mjs';

const input = readFileSync(0);
const data = JSON.parse(input);
const { schemaVersion, revision, split, origin, threshold, pairs, schedules } = data;
assert.equal(schemaVersion, 'retail.pacing.v1');
assert.equal(revision, publicRetail.revision);
assert.equal(split, 'train');
assert.ok([56, 63].includes(origin) && threshold > 0 && threshold <= 1);
const scores = Buffer.from(data.littleEndianF32, 'base64');
assert.equal(scores.length, pairs.length * 7 * 13 * 4);
const stores = new Map();
for (const [i, [store, product]] of pairs.entries()) {
  assert.ok(Number.isInteger(store) && store % 13 === 3 && Number.isInteger(product));
  if (!stores.has(store)) stores.set(store, new Map());
  assert.ok(!stores.get(store).has(product));
  stores.get(store).set(product, i);
}
const picks = { chronological: [], even: [], history: [] };
const even = Array.from({ length: 13 }, (_, i) => Math.ceil(10 * (i + 1) / 13));
for (const [store, products] of stores) {
  const plans = { chronological: null, even, history: schedules[store] };
  assert.ok(Array.isArray(plans.history));
  for (let day = 0; day < 7; day++) {
    const hours = new Map();
    for (let slot = 0; slot < 13; slot++) {
      const hour = 6 + slot;
      const bySku = new Map(), ranking = [];
      for (const [product, i] of products) {
        const score = scores.readFloatLE(((i * 7 + day) * 13 + slot) * 4);
        assert.ok(score === -1 || (score >= 0 && score <= 1));
        const row = { product, hour, stock: score === -1 ? 1 : 0, score };
        bySku.set(product, row);
        if (row.stock === 0) ranking.push(row);
      }
      hours.set(hour, { bySku, ranking: ranking.sort(rank) });
    }
    for (const [name, plan] of Object.entries(plans)) {
      for (const row of selectWork({ hours, lock: { threshold } }, 10, plan)) {
        picks[name].push([products.get(row.product), day, row.hour - 6]);
      }
    }
  }
}
process.stdout.write(JSON.stringify({ schemaVersion, sha256: createHash('sha256').update(input).digest('hex'), picks }));
