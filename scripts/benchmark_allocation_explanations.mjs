// Measure on-demand detail after opening the corresponding position.
// The two workloads stay separate. Neither retrains or scores a model.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { openPublishedAllocation } from '../packages/retail_dashboard/allocation_api.mjs';
import { allocationRoot, protocolSha256, selectorSha256, studyFolds } from '../packages/retail_dashboard/allocation_index.mjs';

const { values } = parseArgs({ options: { samples: { type: 'string', default: '32' }, fold: { type: 'string' },
  order: { type: 'boolean', default: false } } });
const route = values.order ? 'allocation-order' : 'allocation-explanation';
const samples = Number(values.samples);
const folds = values.fold ? [Number(values.fold)] : studyFolds;
assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 160 && folds.every(d => studyFolds.includes(d)),
  'Use [--samples 1..160] per week and optionally --fold 35, 42, 49, 70 or 77');
const root = allocationRoot();
const deadline = process.env.RETAIL_JOB_END ? Date.parse(process.env.RETAIL_JOB_END) : Date.now() + 180000;
const guard = () => assert.ok(Date.now() < deadline-5000, 'Stopped before deadline');
const ms = n => Number(n.toFixed(4));
function summary(list) {
  list.sort((x,y) => x-y);
  const q = f => ms(list[Math.ceil(list.length*f)-1]);
  return { n: list.length, p50: q(.5), p95: q(.95), p99: list.length >= 100 ? q(.99) : null };
}

// One qualifying origin per store. The first origin warms the explanation
// index for that week. The rest measure distinct requests and exact repeats.
function positions(fold) {
  const index = openPublishedAllocation(root, fold);
  const points = [];
  try {
    const threshold = Math.fround(index.meta.threshold);
    for (const { store } of index.stores) {
      guard();
      const { series } = index.read(store);
      seek: for (const [day, date] of index.week.entries()) for (let hour = 6; hour <= 18; hour++) {
        const sku = series.find(s => (s.origin(day,hour).score ?? -1) >= threshold);
        if (sku) {
          points.push({ store, product: sku.productId, date, hour });
          break seek;
        }
      }
      if (points.length === samples + 1) break;
    }
    assert.equal(points.length, samples+1);
    return { points, foldSha256: index.meta.foldSha256, primary: index.meta.primarySha256 };
  } finally { index.close(); }
}

const { server, url } = await startModernFrontend({ args: ['--public-retail'], env: {
  SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_POLICY_ROOT: root,
} });
const base = new URL(url).origin + '/retail/intelligence/';
async function get(route, params) {
  guard();
  const request = base + route + '.json?' + new URLSearchParams(params);
  const start = performance.now();
  const res = await fetch(request, { signal: AbortSignal.timeout(10000) });
  const text = await res.text();
  const data = JSON.parse(text);
  const elapsed = performance.now() - start;
  assert.equal(res.status, 200, data.code);
  assert.equal(data.protocolSha256, protocolSha256);
  assert.equal(data.selectorSha256, selectorSha256);
  return { data, text, elapsed };
}

try {
  assert.equal(server.address().address, '127.0.0.1');
  const digest = createHash('sha256'), weeks = [], unique = [], cached = [];
  let maxBytes = 0;
  for (const fold of folds) {
    const { points, foldSha256, primary } = positions(fold);
    const week = { fold, foldSha256, primary };
    for (const [i, point] of points.entries()) {
      const { data: frame } = await get('allocation', { ...point, view: values.order ? 'review' : 'replay' });
      assert.equal(Boolean(frame.review), values.order);
      const q = { ...point, model: frame.scope.modelVersion, protocol: protocolSha256,
        revision: frame.revision, selector: selectorSha256 };
      if (values.order) q.view = 'review';
      const a = await get(route, q);
      if (values.order) {
        assert.equal(a.data.focus.score, frame.timeline[point.hour-6].score);
        assert.equal(a.data.foldSha256, foldSha256);
        assert.equal(a.data.modelSha256, frame.scope.modelSha256);
        assert.equal(a.data.checks.filter(c => c.decisions[0].reason === 'ISSUED').length, frame.review.totals[1].used);
        assert.equal(a.data.variant, 'P2_EARLY');
      } else {
        assert.equal(a.data.status, 'AVAILABLE');
        assert.equal(a.data.explanation.modelSha256, primary);
        assert.equal(a.data.explanation.sourceReference, frame.timeline.at(-1).reference);
        assert.equal(a.data.score, frame.timeline.at(-1).score);
        assert.equal(a.data.explanation.score, a.data.score);
        assert.equal(a.data.explanation.terms.length, 3);
      }
      maxBytes = Math.max(maxBytes, Buffer.byteLength(a.text));
      digest.update(frame.positionChecksum).update(a.text);
      if (!i) week[values.order ? 'firstOrderMs' : 'firstExplanationMs'] = ms(a.elapsed);
      else {
        const b = await get(route, q);
        assert.equal(a.text, b.text);
        unique.push(a.elapsed);
        cached.push(b.elapsed);
      }
    }
    weeks.push(week);
  }
  const schemaVersion = values.order ? 'retail.allocation.order-http.v1' : 'retail.allocation.explanation-http.v1';
  console.log(JSON.stringify({ schemaVersion, node: process.version,
    protocolSha256, selectorSha256, weeks, samplesPerWeek: samples, uniqueMs: summary(unique),
    cacheHitMs: summary(cached), maxBytes, trace: digest.digest('hex'),
    peakProcessBytes: process.resourceUsage().maxRSS * 1024 }, null, 2));
} finally { await stopModernFrontendServer(server); }
