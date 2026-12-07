import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createModernFrontendServer, stopModernFrontendServer } from '../frontend/start.mjs';
import { createDecisionContextQuery, decisionContextPath, decisionDeltas, priorityBins } from '../packages/retail_dashboard/decision_context.mjs';
import { buildUnifiedStoreFixture } from '../packages/retail_dashboard/store_fixture.mjs';
import { simulateQueue } from '../packages/retail_dashboard/whatif_operations.mjs';

const get = createDecisionContextQuery('.');
const simulation = 'mode=SIMULATION';
const queueTotals = ({ completedCount, waitingAtHorizon, inServiceAtHorizon, abandoned }) =>
  [completedCount, waitingAtHorizon, inServiceAtHorizon, abandoned];
const closeTo = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, `${a} != ${b}`);

test('FCFS handles simultaneous arrivals, inclusive completion and exclusive service start at cutoff', () => {
  const pair = simulateQueue({ arrivals: [0, 1], horizonSeconds: 4, counters: 1, serviceSeconds: 2 });
  assert.deepEqual(pair.events.map(({ startSeconds, endSeconds, waitSeconds }) => [startSeconds, endSeconds, waitSeconds]),
    [[0, 2, 0], [2, 4, 1]]);
  const boundary = simulateQueue({ arrivals: [0, 1], horizonSeconds: 2, counters: 1, serviceSeconds: 2 });
  assert.deepEqual(boundary.events.map((event) => event.status), ['COMPLETED', 'WAITING']);
  assert.equal(boundary.events[1].waitLowerBoundSeconds, 1);
  const tie = simulateQueue({ arrivals: [0, 0, 0], horizonSeconds: 4, counters: 2, serviceSeconds: 2 });
  assert.deepEqual(tie.events.map(event => event.waitSeconds), [0, 0, 2]);
  assert.equal(tie.metrics.maxQueueLength, 1);
  assert.equal(tie.metrics.utilization, 0.75);
  const empty = simulateQueue({ arrivals: [], horizonSeconds: 4, counters: 1, serviceSeconds: 2 });
  assert.deepEqual([empty.metrics.completedCount, empty.metrics.meanWaitSeconds, empty.metrics.p95WaitSeconds], [0, null, null]);
});

test('canonical checkout comparison holds 23 arrivals fixed and reproduces counter and duration sensitivities', () => {
  const full = get(simulation).body;
  assert.deepEqual(full.source.bins.map(({ arrivals }) => arrivals), [5, 5, 6, 7]);
  const expected = [[1, 4, 18, 1, 76.6, 215], [2, 8, 13, 2, 53.5, 421],
    [3, 12, 8, 3, 31 + 4 / 15, 623], [4, 16, 3, 4, 12.75, 804]];
  for (const [count, complete, waiting, active, mean, busy] of expected) {
    const result = get(simulation + '&kind=checkout&counters=' + count).body;
    assert.deepEqual(result.baseline.parameters, { counters: 1, serviceSeconds: 45 });
    const { metrics, profile } = result.candidate;
    assert.deepEqual(queueTotals(metrics), [complete, waiting, active, 0]);
    assert.equal(metrics.arrivalCount, complete + waiting + active);
    assert.equal(metrics.busySeconds, busy);
    closeTo(metrics.meanWaitSeconds, mean);
    assert.deepEqual(profile.at(-1), { seconds: 240, waiting, completed: complete, inService: active });
  }
  const faster = get(simulation + '&counters=1&serviceSeconds=35').body;
  assert.deepEqual(queueTotals(faster.candidate.metrics), [6, 16, 1, 0]);
  assert.equal(faster.comparison.completedCount.absolute, 2);
  assert.equal(full.recommendation.objectiveResult, 'CANDIDATE_IMPROVES_OBJECTIVE');
  assert.equal(full.recommendation.humanReview, true);
});

test('staffing ranks traffic windows with ties and leaves staffing capacity unavailable', () => {
  const input = [1, 4, 4, 0].map((arrivals, index) => ({ startSeconds: index * 60, arrivals })).reverse();
  assert.deepEqual(priorityBins(input).map(row => row.startSeconds), [60, 120]);
  assert.deepEqual(priorityBins([{ startSeconds: 0, arrivals: 0 }]), []);
  const result = get(simulation + '&kind=staffing').body;
  assert.deepEqual(result.source.bins.map(({ arrivals, peakOccupancy }) => [arrivals, peakOccupancy]), [[9,5],[8,5],[10,5],[8,5]]);
  assert.deepEqual(result.source.checkoutBins.map(({ arrivals }) => arrivals), [5,5,6,7]);
  assert.equal(result.candidate.parameters.bin, 120);
  assert.equal(result.source.availableStaff, null);
  assert.equal(result.source.capacityPerStaff, null);
  assert.equal(result.recommendation.evidence.candidateValue, 10);
  assert.equal(get(simulation + '&kind=staffing&bin=180').body.candidate.metrics.arrivals, 8);
});

test('recommendations read actual outputs, preserve no-change and null relative delta on zero', () => {
  assert.deepEqual(decisionDeltas({ a: 0, b: null }, { a: 5, b: 3 }), { a: { absolute: 5, relative: null } });
  const zero = get(simulation + '&counters=1').body;
  assert.equal(zero.recommendation.objectiveResult, 'UNCHANGED');
  assert.equal(zero.recommendation.evidence.baselineValue, 18);
  assert.equal(zero.recommendation.evidence.candidateValue, 18);
  const layout = get(simulation + '&kind=layout').body;
  assert.equal(layout.recommendation.objectiveResult, 'BASELINE_BETTER_ON_OBJECTIVE');
  assert.equal(layout.scenarioType, 'PLACEMENT_COMPARISON_ON_MODELED_ROUTES');
  const inventory = get(simulation + '&kind=inventory&sku=VN-MAT-01&etaDays=0').body;
  assert.equal(inventory.recommendation.objectiveResult, 'CANDIDATE_IMPROVES_OBJECTIVE');
  assert.equal(inventory.baseline.metrics.lostDemandUnits, 1);
  assert.equal(inventory.candidate.metrics.lostDemandUnits, 0);
  assert.equal(inventory.unavailable.realImpact, 'NOT_EVALUATED');
});

test('decision runner leaves canonical inputs intact and rejects out-of-domain scenario values', () => {
  const fixture = buildUnifiedStoreFixture();
  const snapshot = structuredClone(fixture);
  const query = createDecisionContextQuery('.', fixture);
  for (const scenario of ['&kind=checkout', '&kind=inventory&etaDays=7', '&kind=layout', '&kind=staffing']) {
    assert.equal(query(simulation + scenario).status, 200);
  }
  assert.deepEqual(fixture, snapshot);
  for (const suffix of ['&counters=0','&counters=5','&serviceSeconds=9','&serviceSeconds=Infinity','&counters=NaN',
    '&kind=inventory&etaDays=-1','&kind=inventory&etaDays=31','&kind=inventory&dailyDemand=-1','&kind=inventory&orderQuantity=0',
    '&kind=layout&placement=custom','&kind=staffing&bin=1','&objective=profit','&anything=x','&kind=unknown','&counters=1&counters=2']) {
    assert.equal(query(simulation + suffix).status, 400, suffix);
  }
  const noStock = structuredClone(fixture);
  noStock.commerce.inventory[0].openingUnits = -1;
  const missing = createDecisionContextQuery('.', noStock)(simulation + '&kind=inventory');
  assert.equal(missing.body.status, 'UNAVAILABLE');
  assert.equal(missing.body.recommendation, undefined);
});

test('modern HTTP decision route isolates modes and checks revisions without modifying store configuration', async context => {
  const root = mkdtempSync(path.join(tmpdir(), 'smartstore-ss06-'));
  mkdirSync(path.join(root, 'assets'));
  writeFileSync(path.join(root, 'index.html'), '<!doctype html>');
  const server = createModernFrontendServer(root, root);
  context.after(async () => {
    await stopModernFrontendServer(server);
    rmSync(root, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const decision = (query = simulation, options) => fetch(origin + decisionContextPath + '?' + query, options);
  const original = await decision();
  assert.equal(original.status, 200);
  assert.equal(original.headers.get('cache-control'), 'no-store');
  const check = await original.json();
  assert.equal(check.scope.layoutRevision, 0);
  assert.equal(check.mode, 'SIMULATION');
  assert.equal((await decision(simulation, { method: 'POST' })).status, 405);
  assert.equal((await decision(simulation, { headers: { Origin: 'https://other.invalid' } })).status, 403);
  for (const suffix of ['&store=citic','&floor=HA','&clock=pts','&start=1','&end=120','&fixture=other',
    '&revision=3','&placementRevision=other','&unit=VND']) {
    assert.equal((await decision(simulation + suffix)).status, 409, suffix);
  }
  for (const mode of ['RESEARCH', 'RETAIL_PILOT']) {
    const data = await decision('mode=' + mode).then(reply => reply.json());
    assert.equal(data.status, 'UNAVAILABLE');
    assert.deepEqual(Object.keys(data).sort(), ['message', 'mode', 'schemaVersion', 'status']);
  }
  assert.equal((await decision(simulation + '&zone=HA')).status, 400);
  assert.equal((await decision(simulation + '&kind=inventory&sku=no-sku')).status, 400);
  const configuration = origin + '/store/configuration.json';
  const snapshot = await fetch(configuration).then(reply => reply.json());
  assert.equal(snapshot.revision, 0);
  snapshot.configuration.zones.find(zone => zone.id === 'product-featured').bounds[3] = 1.9;
  assert.equal((await fetch(configuration, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(snapshot) })).status, 200);
  const saved = await decision(simulation + '&kind=layout&layout=saved&revision=1');
  assert.equal(saved.status, 409);
  assert.equal((await saved.json()).baseline, undefined);
  assert.equal((await decision(simulation + '&layout=fixture')).status, 200);
  assert.equal((await fetch(configuration).then(reply => reply.json())).revision, 1);
});
