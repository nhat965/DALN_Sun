import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDecisionLayout } from '../packages/retail_dashboard/decision_layout.mjs';
import { buildUnifiedStoreFixture } from '../packages/retail_dashboard/store_fixture.mjs';

test('paired R11 presets preserve configuration and report modeled trade-offs', () => {
  const fixture = buildUnifiedStoreFixture();
  const report = buildDecisionLayout(fixture);
  assert.equal(report.scenarioType, 'PLACEMENT_COMPARISON_ON_MODELED_ROUTES');
  assert.equal(report.source.seed, 2026);
  assert.equal(report.source.layoutRevision, 0);
  assert.deepEqual(report.baseline.parameters, { placement: 'front' });
  assert.deepEqual(report.candidate.parameters, { placement: 'rear' });
  assert.deepEqual(report.baseline.map, report.candidate.map);
  assert.deepEqual(report.baseline.map.bounds, [0, 0, 12, 8]);
  assert.equal(report.baseline.map.verticalAxis, 'up');
  assert.equal(report.baseline.targetZoneId, 'product-featured');
  assert.equal(report.candidate.targetZoneId, 'product-low');
  assert.deepEqual(report.baseline.map.zones.find(zone => zone.id === report.candidate.targetZoneId).polygon,
    [[5.5, 5], [8, 5], [8, 7], [5.5, 7]]);

  const { metrics: front } = report.baseline;
  const { metrics: rear } = report.candidate;
  assert.deepEqual([front.arrivals, rear.arrivals], [35, 35]);
  assert.deepEqual([front.promotionExposures, rear.promotionExposures], [20, 12]);
  assert.deepEqual([front.promotionDwellSeconds, rear.promotionDwellSeconds], [60, 55]);
  assert.deepEqual([front.stationaryDwellSeconds, rear.stationaryDwellSeconds], [161, 68]);
  assert.deepEqual([front.checkoutArrivals, rear.checkoutArrivals], [23, 23]);
  assert.ok(Math.abs(front.distanceMetres - 391.2045044888195) < 1e-9);
  assert.ok(Math.abs(rear.distanceMetres - 434.2104951261391) < 1e-9);
  assert.doesNotMatch(JSON.stringify(report), /revenueMinor|arrival-0001/);
  assert.deepEqual(buildDecisionLayout(fixture, { placement: 'front' }).candidate.metrics, front);
});

test('layout gate rejects out-of-scope scenarios, invalid links and disconnected destinations', () => {
  const fixture = buildUnifiedStoreFixture();
  assert.throws(() => buildDecisionLayout(fixture, { placement: 'other' }), /Unsupported promotion placement/);
  assert.throws(() => buildDecisionLayout({ ...fixture, scope: { ...fixture.scope, mode: 'RESEARCH' } }), /Incompatible/);

  // Both the malformed endpoint and the disconnected required checkout node differ from the qualified graph.
  const badEdge = structuredClone(fixture);
  badEdge.layout.edges[0].to = 'absent-node';
  assert.throws(() => buildDecisionLayout(badEdge), /Unsupported R11 graph/);
  const disconnected = structuredClone(fixture);
  disconnected.layout.edges = disconnected.layout.edges.filter(edge => ![edge.from, edge.to].includes('checkout'));
  assert.throws(() => buildDecisionLayout(disconnected), /Unsupported R11 graph/);
});

test('layout gate rejects altered placements and paths that used to pass population matching', () => {
  const fixture = buildUnifiedStoreFixture();
  const project = mutate => {
    const copy = structuredClone(fixture);
    mutate(copy);
    return () => buildDecisionLayout(copy);
  };
  assert.throws(project(copy => { copy.placements[0].zoneId = 'product-essentials'; }), /placements/);
  assert.throws(project(copy => { copy.layout.promotion.nodeId = 'rear'; }), /placements/);
  assert.throws(project(copy => { copy.journeys[0].route = ['entrance', 'checkout']; }), /seeded routes/);
  assert.throws(project(copy => { copy.journeys[0].distanceMetres = 999; }), /seeded routes/);
  assert.throws(project(copy => { copy.spatialSummary.zones[0].visits = 999; }), /seeded routes/);
});
