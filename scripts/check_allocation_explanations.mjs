// Audit the train-only reader against every eligible frozen origin. No new
// model predictions, labels or policy decisions are needed for this check.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { openPublishedAllocation } from '../packages/retail_dashboard/allocation_api.mjs';
import { openTrainReasons } from '../packages/retail_dashboard/allocation_explanation.mjs';
import { allocationRoot, studyFolds } from '../packages/retail_dashboard/allocation_index.mjs';
import { readPublicJson } from '../packages/retail_dashboard/retail_history.mjs';

const { values } = parseArgs({ options: { fold: { type: 'string' } } });
const fold = Number(values.fold);
assert.ok(studyFolds.includes(fold) && String(fold) === values.fold, 'Use --fold 35, 42, 49, 70 or 77');
const root = allocationRoot();
const index = openPublishedAllocation(root, fold);
let reader;
try {
  reader = openTrainReasons(root, index.meta);
  assert.ok(reader, 'Run retail:allocation -- explain for this week first');
  const meta = readPublicJson(root, 'd' + fold + '-reasons.json');
  const cutoff = Math.fround(index.meta.threshold);
  const byFirstTerm = {};
  const digest = createHash('sha256');
  let origins = 0, signals = 0, maxError = 0;
  for (const { store } of index.stores) {
    if (process.env.RETAIL_JOB_END) assert.ok(Date.now() < Date.parse(process.env.RETAIL_JOB_END) - 3000);
    const { series } = index.read(store);
    for (const sku of series) {
      for (let d = 0; d < 7; d++) for (let h = 6; h <= 18; h++) {
        const { score } = sku.origin(d, h);
        if (score === null) continue;
        origins++;
        if (score < cutoff) continue;
        const x = reader.get(sku, d, h);
        assert.equal(x.score, score);
        assert.equal(x.sourceReference, 'train:' + (sku.ordinal*90 + fold + d) + ':' + h);
        assert.equal(x.modelSha256, index.meta.primarySha256);
        const [a,b,c] = x.terms.map(t => Math.abs(t.contribution));
        assert.ok(a >= b && b >= c);
        const raw = x.terms.reduce((s,t) => s + t.contribution, x.base + x.remaining);
        maxError = Math.max(maxError, Math.abs(1/(1+Math.exp(-raw)) - score));
        const { feature } = x.terms[0];
        byFirstTerm[feature] = (byFirstTerm[feature] ?? 0) + 1;
        digest.update(JSON.stringify([store, sku.productId, x]) + '\n');
        signals++;
      }
    }
  }
  assert.equal(origins, index.meta.origins);
  assert.equal(signals, meta.signals);
  assert.ok(maxError < 1e-6);
  console.log(JSON.stringify({ fold, origins, signals, byFirstTerm, maxError, readerSha256: digest.digest('hex'),
    modelSha256: index.meta.primarySha256, descriptorChecksum: meta.checksum, indexBytes: meta.index.bytes }));
} finally { reader?.close(); index.close(); }
