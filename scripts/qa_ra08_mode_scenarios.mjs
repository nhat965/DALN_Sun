// Independent arithmetic and scope checks against the actual local wrapper. Read only.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

const [origin, output] = process.argv.slice(2);
const url = new URL(origin);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.origin, origin);
assert.equal(url.protocol, 'http:');
assert.ok(output);
const get = async (route, code = 200) => {
  const response = await fetch(origin + route, { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, code, route);
  return response.json();
};
const context = await get('/store/context.json');
assert.equal(context.scope.mode, 'SIMULATION');
assert.equal(context.scope.classification, 'SIMULATED_DATA');
const queries = [
  'kind=checkout&counters=2&serviceSeconds=45',
  'kind=layout&placement=rear',
  'kind=inventory&sku=VN-BANH-01&delayDays=2',
];
const scenarios = [];
for (const query of queries) {
  const scenario = await get('/store/scenario.json?' + query);
  assert.deepEqual(scenario.scope, context.scope);
  for (const name of ['baseline', 'alternative']) {
    const metrics = scenario[name].metrics;
    if (query.startsWith('kind=checkout')) {
      assert.equal(metrics.arrivalCount, metrics.completedCount + metrics.inServiceAtHorizon + metrics.waitingAtHorizon);
      assert.equal(metrics.startedCount, metrics.completedCount + metrics.inServiceAtHorizon);
      assert.equal(metrics.utilization, metrics.busySeconds / metrics.counterSeconds);
    } else if (query.startsWith('kind=layout')) {
      assert.ok(metrics.promotionExposures <= metrics.arrivals);
      assert.ok(metrics.distanceMetres > 0);
    } else {
      assert.equal(metrics.lostDemandUnits + metrics.fulfilledUnits, metrics.demandUnits);
      assert.equal(metrics.fillRate, metrics.fulfilledUnits / metrics.demandUnits);
    }
  }
  scenarios.push({ query, classification: scenario.scope.classification,
    baseline: scenario.baseline.metrics, alternative: scenario.alternative.metrics });
}
const research = await get('/retailaction/overview.json');
assert.equal(research.dataset.asset_class, 'real');
assert.equal(research.dataset.revision, '49cb590723db921a4bd5a38adea92f6abd3f7a00');
assert.equal(research.model.revision, 'ra02-rgb-grid-mlp-1.0.0-masked_mean_pair');
assert.equal(Object.hasOwn(research, 'revenue'), false);
assert.equal(Object.hasOwn(research, 'transactions'), false);
const pilot = await get('/product/pilot.json');
assert.equal(pilot.status, 'NOT_CONNECTED');
assert.equal(Object.hasOwn(pilot, 'revenue'), false);
assert.equal(Object.hasOwn(pilot, 'kpis'), false);
const rejection = await get('/store/scenario.json?kind=checkout&counters=2&serviceSeconds=45&source=RESEARCH', 400);
assert.equal(rejection.status, 'INVALID_INPUT');
await writeFile(output, JSON.stringify({ asset_class: 'real', fixture_asset_class: 'synthetic', origin, status: 'PASS',
  scope: 'Live read-only HTTP: explicit top-level wire scopes and arithmetic invariants; browser cache and rendering checked separately.',
  research: { revision: research.dataset.revision, model: research.model.revision },
  pilot: { status: pilot.status }, scenarios, mixed_source_query_rejected: true }, null, 2) + '\n', { flag: 'wx' });
