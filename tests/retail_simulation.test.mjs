import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { get } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildSimulationInsights } from '../packages/retail_dashboard/decision_support.mjs';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';
import { loadRetailSimulation } from '../packages/retail_dashboard/simulation.mjs';

function request(port, pathname) {
  return new Promise((resolve, reject) => {
    const outgoing = get({ host: '127.0.0.1', port, path: pathname }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body }));
      response.on('error', reject);
    });
    outgoing.on('error', reject);
  });
}

test('simulation tracks distinguish empty samples, aisle flow, visits and observed dwell', () => {
  const simulation = loadRetailSimulation();
  assert.deepEqual(loadRetailSimulation(), simulation);
  assert.equal(simulation.scope.mode, 'SIMULATION');
  assert.equal(simulation.scope.id, 'retail-floor-simulation-v1');
  assert.equal(simulation.provenance.classification, 'SIMULATED_DATA');
  assert.equal(simulation.provenance.coordinateUnit, 'metre');
  assert.deepEqual(simulation.floor.bounds, [0, 0, 12, 8]);
  assert.deepEqual(simulation.totals, { visitors: 4, visits: 20, observedPersonSeconds: 44 });

  const times = Array.from({ length: 17 }, (_, second) => second);
  assert.deepEqual(simulation.occupancy.samples.map(sample => sample.seconds), times);
  assert.deepEqual(simulation.occupancy.samples.map(sample => sample.count), [0, 1, 2, 2, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 3, 2, 0]);
  assert.equal(simulation.occupancy.peak, 4);
  assert.equal(simulation.occupancy.mean, 48 / 17);
  const checkout = simulation.zoneOccupancy.find(({ zoneId }) => zoneId === 'checkout');
  assert.deepEqual(checkout.samples.map(sample => sample.seconds), times);
  assert.deepEqual(checkout.samples.map(sample => sample.count), [0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 3, 3, 2, 1, 0, 0, 0]);

  // Columns are visits, distinct subjects, observed seconds, seconds per visit and engagement.
  const zoneMetrics = Object.fromEntries(simulation.zoneMetrics.map(zone => [zone.zoneId, [
    zone.visits, zone.visitors, zone.dwellSeconds, zone.averageDwellSeconds, zone.engagement,
  ]]));
  assert.deepEqual(zoneMetrics, {
    entrance: [4, 4, 2, 0.5, 1],
    'product-featured': [4, 4, 5, 1.25, 1],
    'product-essentials': [3, 3, 2, 2 / 3, 0.75],
    'product-low': [1, 1, 2, 2, 0.25],
    checkout: [4, 4, 8, 2, 1],
    exit: [4, 4, 5, 1.25, 1],
  });
  const transitionCounts = Object.fromEntries(simulation.transitions.map(({ from, to, count }) => [`${from}→${to}`, count]));
  assert.deepEqual(transitionCounts, {
    'entrance→product-featured': 4,
    'product-featured→product-essentials': 3,
    'product-essentials→checkout': 1,
    'checkout→exit': 4,
  });

  const { zoneVisits } = simulation;
  assert.equal(zoneVisits.length, 20);
  assert.equal(zoneVisits.filter(({ leftCensored, zoneId }) => leftCensored && zoneId === 'entrance').length, 4);
  assert.equal(zoneVisits.filter(({ rightCensored, zoneId }) => rightCensored && zoneId === 'exit').length, 4);
  assert.ok(zoneVisits.every(({ zoneId, leftCensored, rightCensored }) =>
    leftCensored === (zoneId === 'entrance') && rightCensored === (zoneId === 'exit')));
  assert.equal(zoneVisits.filter(({ zoneId, dwellSeconds }) => zoneId === 'entrance' && dwellSeconds === 0).length, 2);
  assert.equal(zoneVisits.filter(({ zoneId, dwellSeconds }) => zoneId === 'exit' && dwellSeconds === 0).length, 1);
  for (const { zoneId, dwellSeconds } of simulation.zoneMetrics) {
    assert.equal(zoneVisits.filter(visit => visit.zoneId === zoneId).reduce((sum, visit) => sum + visit.dwellSeconds, 0), dwellSeconds);
  }
});

test('one-metre heatmap conserves 44 observed person-seconds across 13 cells', () => {
  const { heatmap, totals } = loadRetailSimulation();
  assert.equal(heatmap.cellSize, 1);
  assert.equal(heatmap.cells.length, 13);
  assert.equal(heatmap.cells.reduce((sum, { personSeconds }) => sum + personSeconds, 0), totals.observedPersonSeconds);
  const exposure = Object.fromEntries(heatmap.cells.map(({ x, y, personSeconds }) => [`${x},${y}`, personSeconds]));
  assert.deepEqual(exposure, {
    '1,4': 5, '2,4': 1, '3,2': 6, '4,2': 3, '6,2': 5, '8,4': 3, '9,4': 9,
    '9,3': 3, '11,3': 2, '11,4': 3, '5,4': 1, '6,6': 2, '7,6': 1,
  });
});

test('movement flow counts only observed cross-cell steps and retains direction', () => {
  const { flow } = loadRetailSimulation();
  assert.equal(flow.cellSize, 1);
  assert.equal(flow.edges.length, 14);
  assert.equal(flow.edges.reduce((sum, edge) => sum + edge.count, 0), 25);
  assert.deepEqual(Object.fromEntries(flow.edges.map(({ from, to, count }) => [`${from}→${to}`, count])), {
    '1,4→2,4': 1, '2,4→3,2': 1, '3,2→4,2': 3, '4,2→6,2': 3, '6,2→8,4': 2,
    '8,4→9,4': 3, '9,4→11,4': 3, '1,4→3,2': 3, '6,2→9,3': 1, '9,3→11,3': 1,
    '3,2→5,4': 1, '5,4→6,6': 1, '6,6→7,6': 1, '7,6→8,4': 1,
  });
});

test('simulation insights apply gated rules to explicit fixture denominators', () => {
  const fixture = loadRetailSimulation();
  const insights = buildSimulationInsights(fixture);
  assert.equal(insights.length, 5);
  assert.deepEqual(Object.fromEntries(insights.map(({ id, value }) => [id, value])), {
    merchandising: 1, staffing: 4, flow: 1, checkout: 3, 'low-engagement': 0.25,
  });
  for (const { title, kpi, unit, scope, reason, conditions, limitations, evaluation } of insights) {
    assert.ok(title && kpi && unit && scope && reason && conditions && limitations && evaluation);
  }
  const wrongScope = { ...fixture, scope: { ...fixture.scope, mode: 'RESEARCH' } };
  assert.throws(() => buildSimulationInsights(wrongScope), TypeError);
  const wrongProvenance = { ...fixture, provenance: { ...fixture.provenance, classification: 'REAL' } };
  assert.throws(() => buildSimulationInsights(wrongProvenance), TypeError);
  const wrongFixture = { ...fixture, provenance: { ...fixture.provenance, fixtureId: 'different-fixture' } };
  assert.throws(() => buildSimulationInsights(wrongFixture), TypeError);
  const sparseVisitors = { ...fixture, totals: { ...fixture.totals, visitors: 3 } };
  assert.deepEqual(buildSimulationInsights(sparseVisitors), []);
  const sparseSamples = { ...fixture, occupancy: { ...fixture.occupancy, samples: fixture.occupancy.samples.slice(1) } };
  assert.deepEqual(buildSimulationInsights(sparseSamples), []);
  const withoutCheckoutSample = {
    ...fixture,
    zoneOccupancy: fixture.zoneOccupancy.map(row => row.zoneId === 'checkout'
      ? { ...row, samples: row.samples.filter(({ seconds }) => seconds !== 10) }
      : row),
  };
  assert.equal(buildSimulationInsights(withoutCheckoutSample).some(({ id }) => id === 'checkout'), false);
});

test('product routes keep synthetic measurements separate from missing research and pilot evidence', async context => {
  const emptyRoot = await mkdtemp(path.join(os.tmpdir(), 'smartstore-product-'));
  context.after(() => rmdir(emptyRoot));
  const server = await createRetailProductServer(emptyRoot);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));
  const { port } = server.address();
  assert.equal((await request(port, '/product/')).status, 200);

  const overview = await request(port, '/product/overview.json');
  assert.equal(overview.status, 200);
  const simulation = JSON.parse(overview.body);
  assert.deepEqual(simulation.scope, loadRetailSimulation().scope);
  assert.equal(simulation.provenance.classification, 'SIMULATED_DATA');
  assert.equal(simulation.insights.length, 5);

  const research = await request(port, '/product/research.json');
  assert.equal(research.status, 200);
  const { mode, site03, scene041, ...extraResearch } = JSON.parse(research.body);
  assert.equal(mode, 'RESEARCH');
  assert.deepEqual(extraResearch, {});
  const { label: siteLabel, ...siteAvailability } = site03;
  const { label: sceneLabel, ...sceneAvailability } = scene041;
  assert.ok(siteLabel && sceneLabel);
  assert.deepEqual(siteAvailability, { status: 'UNAVAILABLE' });
  assert.deepEqual(sceneAvailability, { status: 'UNAVAILABLE', classification: 'SYNTHETIC_RESEARCH' });

  const pilot = await request(port, '/product/pilot.json');
  assert.equal(pilot.status, 200);
  const { mode: pilotMode, status, items, ...extraPilot } = JSON.parse(pilot.body);
  assert.equal(pilotMode, 'RETAIL_PILOT');
  assert.equal(status, 'NOT_CONNECTED');
  assert.deepEqual(extraPilot, {});
  assert.ok(items.length > 0);
  for (const { id, label, requirement, ...extraItem } of items) {
    assert.ok(id && label && requirement);
    assert.deepEqual(extraItem, {});
  }

  for (const route of [
    '/research/', '/replay/', '/product/overview.json?mode=RESEARCH',
    '/product/pilot/overview.json', '/product/research/overview.json',
  ]) {
    assert.equal((await request(port, route)).status, 404, route);
  }
});
