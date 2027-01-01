// Compact, day-ordered view of the checks exposed by the review endpoint.
// Python independently reconstructs the same fields from the locked trace.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { reasons } from '../packages/retail_dashboard/allocation.mjs';
import { allocationRoot, allocationScope, studyFolds } from '../packages/retail_dashboard/allocation_index.mjs';
import { openPublishedAllocation } from '../packages/retail_dashboard/allocation_api.mjs';
import { createIntelligenceQuery, intelligenceBase } from '../packages/retail_dashboard/intelligence_api.mjs';

const { values } = parseArgs({ options: { fold: { type: 'string' } } });
const fold = Number(values.fold);
assert.ok(studyFolds.includes(fold) && String(fold) === values.fold);
const root = allocationRoot();
const index = openPublishedAllocation(root, fold);
const api = createIntelligenceQuery('public-train-only', root);
const view = new DataView(new ArrayBuffer(4));
function bits(score) {
  view.setFloat32(0, score);
  return view.getUint32(0);
}
try {
  for (const { store } of index.stores) {
    if (process.env.RETAIL_JOB_END) assert.ok(Date.now() < Date.parse(process.env.RETAIL_JOB_END)-5000);
    const product = index.read(store).series[0].productId;
    const days = index.week.map(date => {
      const { modelVersion, modelSha256 } = allocationScope(index.meta, store, date);
      const params = { store, product, date, hour: 6, view: 'review', model: modelVersion };
      const r = api.query(intelligenceBase+'allocation-order.json', new URLSearchParams(params).toString());
      assert.equal(r.status, 200);
      assert.equal(r.body.modelSha256, modelSha256);
      assert.equal(r.body.store, store);
      assert.equal(r.body.date, date);
      assert.equal(r.body.checks.length <= 20, true);
      return r.body.checks.map(x => [x.hour, x.product, x.outcome.lead, bits(x.score), bits(x.early),
        ...x.decisions.flatMap(d => [d.rank, d.before * 8 + reasons[d.reason], bits(d.priority)])]);
    });
    if (!process.stdout.write(JSON.stringify({ store, days })+'\n')) await once(process.stdout, 'drain');
  }
} finally {
  api.close();
  index.close();
}
