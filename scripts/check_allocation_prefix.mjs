// Test-only receiver for the train prefix intervention. Only a summary and
// digests leave this process. Never publish modified rows or call review.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { hourlyPlans } from '../packages/retail_dashboard/allocation.mjs';
import { allocationRoot, studyFolds } from '../packages/retail_dashboard/allocation_index.mjs';
import { createAllocationQuery, openPublishedAllocation } from '../packages/retail_dashboard/allocation_api.mjs';

let raw = '';
process.stdin.setEncoding('utf8');
for await (const part of process.stdin) {
  raw += part;
  assert.ok(raw.length <= 2_000_000);
}
const { fold, foldSha256, packets } = JSON.parse(raw);
assert.ok(studyFolds.includes(fold));
assert.deepEqual(packets.map(p => p.store), [0, 18]);
const root = allocationRoot();
const index = openPublishedAllocation(root, fold);
const base = createAllocationQuery(root, () => ({ ...index, close() {} }));
const report = { fold, foldSha256, cases: [], futureReads: 0 };
const result = createHash('sha256');
function probe({ store, products, ordinals, prior, trials }) {
  const source = index.read(store);
  const plans = hourlyPlans(prior, index.meta.threshold);
  assert.deepEqual(plans, source.plans);
  assert.deepEqual(products, source.series.map(s => s.productId));
  assert.deepEqual(ordinals, source.series.map(s => s.ordinal));
  assert.deepEqual(trials.map(x => [x.day, x.cut]), [[0,6],[3,12],[6,18]]);
  for (const trial of trials) {
    const { day, cut, stock, sale, score, early } = trial;
    const date = index.week[day];
    let through = 5;
    function guard(d, h) {
      if (d !== day || h < 6 || h > through) {
        report.futureReads++;
        throw Error('Replay read outside the requested prefix');
      }
    }
    const altered = source.series.map((sku,i) => {
      // Positive control. A test that forgot to change the future must fail.
      assert.notEqual(stock[i][cut-5], sku.stockAt(day, cut+1));
      assert.notEqual(sale[i][cut-5], sku.hour(day, cut+1).sale);
      const values = h => ({ stock: stock[i][h-6], sale: sale[i][h-6] });
      const risk = x => x === -1 ? null : x;
      return { ...sku,
        stockAt(d,h) { guard(d,h); return stock[i][h-6]; },
        hour(d,h) { guard(d,h); return { ...sku.hour(d,h), ...values(h) }; },
        origin(d,h) {
          guard(d,h);
          return { ...sku.origin(d,h), ...values(h), score: risk(score[i][h-6]), early: risk(early[i][h-6]) };
        },
      };
    });
    // Separate caches and no review route. All four policies must agree at
    // every origin, on every page, including when the focus SKU changes.
    const changed = createAllocationQuery(root, (_, d) => {
      assert.equal(d, fold);
      return { ...index, close() {}, read(s) { assert.equal(s, store); return { plans, series: altered }; } };
    });
    const check = { store, products: products.length, date, cut, responses: 0, scored: 0, comparedRows: 0 };
    try {
      for (through = 6; through <= cut; through++) {
        if (process.env.RETAIL_JOB_END) assert.ok(Date.now() < Date.parse(process.env.RETAIL_JOB_END)-3000);
        for (const [i,s] of altered.entries()) {
          const origin = s.origin(day,through);
          assert.deepEqual(origin, source.series[i].origin(day,through));
          if (origin.score !== null) check.scored++;
        }
        for (const [policy, compare] of [['P0','P2'],['P1','P3']]) {
          const seen = new Set();
          for (let page = 0; page*20 < products.length; page++) {
            const q = { store: String(store), product: 'focus', date, policy, compare, view: 'replay',
              page: String(page), size: '20', hour: String(through) };
            const before = base.query('allocation', q);
            const after = changed.query('allocation', q);
            assert.equal(before.status, 200);
            assert.equal(after.status, 200);
            assert.equal(after.body.review, null);
            const serialized = JSON.stringify(after.body);
            assert.ok(serialized === JSON.stringify(before.body), JSON.stringify(q));
            result.update(serialized);
            for (const row of after.body.ranking.items) seen.add(row.product);
            check.comparedRows += after.body.ranking.items.length;
            check.responses++;
          }
          assert.equal(seen.size, products.length);
        }
      }
      report.cases.push(check);
    } finally { changed.close(); }
  }
}
try {
  assert.equal(index.meta.foldSha256, foldSha256);
  for (const packet of packets) probe(packet);
  assert.equal(report.futureReads, 0);
  console.log(JSON.stringify({ ...report, responseSha256: result.digest('hex') }));
} finally { base.close(); index.close(); }
