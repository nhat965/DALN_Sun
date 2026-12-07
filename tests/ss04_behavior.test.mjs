import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { computeBehavior } from '../packages/spatial_foundation/behavior_metrics.mjs';
import { createModernFrontendServer, stopModernFrontendServer } from '../frontend/start.mjs';
import { buildUnifiedStoreFixture } from '../packages/retail_dashboard/store_fixture.mjs';
import { demoStoreConfiguration } from '../packages/retail_dashboard/store_camera_registration.mjs';
import { simulationBehaviorInput } from '../packages/retail_dashboard/simulated_behavior.mjs';

const rectangle = (x, y, right, top) => [[x, y], [right, y], [right, top], [x, top]];
const approx = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
const baseInput = ({ maxFrame = 12, tracks, frames }) => ({
  scope: { maxFrame, verticalAxis: 'down', ticksPerFrame: 512, timebase: { numerator: 1, denominator: 12800 } },
  bounds: [0, 0, 3, 1], coverage: rectangle(0, 0, 3, 1),
  zones: [{ id: 'A', label: 'A', polygon: rectangle(0, 0, 1, 1) }, { id: 'B', label: 'B', polygon: rectangle(1, 0, 2, 1) }],
  tracks, frames, capabilities: { footfall: { status: 'UNAVAILABLE' } },
});

const observed = (frame, position, segment = 1) => ({ frame, position, segment, state: 'OBSERVED', mappingStatus: 'VALID' });

test('occupancy oracle counts processed zero, excludes unavailable and unprocessed from mean', () => {
  const input = baseInput({ maxFrame: 5, frames: [0, 1, 2, 4].map(index => ({ index, processed: index < 3 })), tracks: [
    { id: 'a', points: [observed(0, [.1, .2]), observed(1, [.6, .1])] },
    { id: 'b', points: [observed(0, [.7, .2])] },
  ] });
  const result = computeBehavior(input, { start: 0, end: 5, cellSize: .5 });
  assert.deepEqual(result.occupancy.series.map(row => row.count), [2, 1, 0, null, null]);
  assert.deepEqual([result.occupancy.mean, result.occupancy.peak, result.occupancy.denominator], [1, 2, 3]);
  assert.deepEqual([result.quality.unavailableFrames, result.quality.unprocessedFrames], [1, 1]);
  const unavailable = computeBehavior(input, { start: 3, end: 5, cellSize: .5 });
  assert.equal(unavailable.status, 'NO_PROCESSED_FRAMES');
  assert.equal(unavailable.occupancy.mean, null);
  input.tracks.push(input.tracks[0]);
  assert.throws(() => computeBehavior(input, { start: 0, end: 5, cellSize: .5 }), /DUPLICATE_BEHAVIOR_TRACK/);
});

test('independent adjacent-span oracle conserves heat and records dwell censoring and direct transitions', () => {
  const points = [[.1,.1],[.6,.1],[1.1,.1],[1.6,.1],null,[.1,.6],[.6,.6],null,[1.1,.6],[2.1,.6],[1.6,.6],[1.7,.6]]
    .map((position, frame) => position ? observed(frame, position, frame < 5 ? 1 : 2) :
      { frame, position: null, segment: frame < 5 ? 1 : 2, state: 'MISSING',
        mappingStatus: frame === 4 ? 'NO_OBSERVATION' : 'OUTSIDE_PUBLISHER_COVERAGE' });
  const input = baseInput({ tracks: [{ id: 'local-1', points }], frames: points.map(({ frame: index }) => ({ index, processed: true })) });
  const result = computeBehavior(input, { start: 0, end: 12, cellSize: .5 });
  assert.deepEqual(result.occupancy.series.map(row => row.count), [1,1,1,1,0,1,1,0,1,1,1,1]);
  approx(result.heatmap.seconds, .28);
  assert.equal(result.heatmap.cells.length, 7);
  assert.deepEqual(result.heatmap.cells.map(cell => [cell.x, cell.y, cell.seconds]), [
    [0,0,.04],[.5,0,.04],[1,0,.04],[0,.5,.04],[1,.5,.04],[2,.5,.04],[1.5,.5,.04],
  ]);
  approx(result.heatmap.cells.reduce((n, cell) => n + cell.seconds, 0), result.heatmap.seconds);
  approx(result.dwell.seconds, .16);
  assert.deepEqual(result.dwell.zones.flatMap(zone => zone.visits.map(visit => [visit.startFrame, visit.seconds, visit.left, visit.right])), [
    [0,.04,'WINDOW','ZONE_CHANGE'], [5,.04,'GAP','COVERAGE_OR_PROJECTION'], [2,.04,'ZONE_CHANGE','GAP'],
    [8,0,'COVERAGE_OR_PROJECTION','ZONE_CHANGE'], [10,.04,'ZONE_CHANGE','WINDOW'],
  ]);
  assert.deepEqual(result.transitions.edges, [{ from: 'A', to: 'B', count: 1 }]);
  assert.deepEqual([result.quality.eligiblePairs, result.quality.rawPairs, result.quality.rejectedRawPairs, result.quality.fragments], [7, 9, 2, 3]);
});

test('simulation reclassifies saved zone geometry while preserving trajectory and seeded operations', () => {
  const fixture = buildUnifiedStoreFixture();
  const configuration = demoStoreConfiguration();
  const baseline = simulationBehaviorInput(fixture, { revision: 0, configuration });
  configuration.zones.find(zone => zone.id === 'product-featured').bounds[3] = 1.9;
  const updated = simulationBehaviorInput(fixture, { revision: 1, configuration });
  assert.deepEqual(updated.tracks, baseline.tracks);
  assert.deepEqual(updated.capabilities.queue, baseline.capabilities.queue);
  const results = [baseline, updated].map(input => computeBehavior(input, { start: 0, end: 240, cellSize: 1 }));
  const featured = results.map(result => result.dwell.zones.find(zone => zone.id === 'product-featured'));
  assert.deepEqual(featured.map(zone => zone.validSamples), [225, 0]);
  assert.deepEqual(featured.map(zone => zone.observedSeconds), [205, 0]);
  assert.deepEqual(results.map(result => result.scope.layoutRevision), [0, 1]);
  assert.deepEqual(results[0].occupancy, results[1].occupancy);
  assert.equal(results[0].capabilities.footfall.arrivals, 35);
  assert.equal(results[0].capabilities.queue.checkoutArrivals, 23);
  fixture.scope.siteId = 'other';
  fixture.scope.floorId = 'other';
  assert.throws(() => simulationBehaviorInput(fixture, { revision: 1, configuration }), /incompatible/);
});

test('visit censoring identifies an earlier observation gap before a later projection reject', () => {
  const input = baseInput({ maxFrame: 6, frames: Array.from({ length: 6 }, (_, index) => ({ index, processed: true })), tracks: [{ id: 'a', points: [
    observed(1, [.2, .2]), { frame: 3, segment: 1, state: 'MISSING', mappingStatus: 'OUTSIDE_PUBLISHER_COVERAGE', position: null },
    observed(4, [.2, .2], 2), { frame: 5, segment: 2, state: 'TERMINATED', mappingStatus: 'NO_OBSERVATION', position: null },
  ] }] });
  const result = computeBehavior(input, { start: 0, end: 6, cellSize: .5 });
  assert.deepEqual(result.dwell.zones[0].visits.map(visit => [visit.left, visit.right]), [
    ['UNKNOWN', 'GAP'], ['COVERAGE_OR_PROJECTION', 'TERMINATED'],
  ]);
});

async function serve(context, root) {
  const temporary = mkdtempSync(path.join(tmpdir(), 'smartstore-ss04-'));
  context.after(() => rmSync(temporary, { recursive: true, force: true }));
  mkdirSync(path.join(temporary, 'assets'));
  writeFileSync(path.join(temporary, 'index.html'), '<!doctype html>');
  const server = createModernFrontendServer(root ?? temporary, temporary);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => stopModernFrontendServer(server));
  return (route, options) => fetch(`http://127.0.0.1:${server.address().port}${route}`, options);
}

test('behavior API validates scope, window and revision; persists saved reclassification', async context => {
  const send = await serve(context);
  const path = '/behavior/analytics.json?';
  const simulation = path + 'mode=SIMULATION&source=r11';
  const research = path + 'mode=RESEARCH&source=citic&camera=HallSeg';
  for (const query of ['&camera=HallSeg','&start=24&end=10','&end=241','&start=NaN','&cell=0','&zone=wrong','&mode=RESEARCH','&other=x']) {
    assert.equal((await send(simulation + query)).status, 400, query);
  }
  assert.equal((await send(research)).status, 503);
  assert.equal((await send(research + ',HallWide')).status, 400);
  assert.equal((await send(simulation, { headers: { Origin: 'https://example.org' } })).status, 403);
  const before = await send(simulation + '&layout=saved').then(response => response.json());
  const snapshot = await send('/store/configuration.json').then(response => response.json());
  snapshot.configuration.zones.find(zone => zone.id === 'product-featured').bounds[3] = 1.9;
  const saved = await send('/store/configuration.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot) });
  assert.equal(saved.status, 200);
  assert.equal((await send(simulation + '&layout=saved&revision=0')).status, 409);
  const after = await send(simulation + '&layout=saved&revision=1').then(response => response.json());
  const original = await send(simulation + '&layout=fixture').then(response => response.json());
  const samples = result => result.dwell.zones.find(zone => zone.id === 'product-featured').validSamples;
  assert.deepEqual([samples(before), samples(after), samples(original)], [225, 0, 225]);
  assert.equal(after.scope.layoutRevision, 1);
  assert.deepEqual(before.occupancy, after.occupancy);
});

test('sealed CITIC exact full-window and short-window analytics match independent hand calculations', {
  skip: !process.env.SMARTSTORE_SS04_DATA && 'set SMARTSTORE_SS04_DATA for real-data verification',
}, async context => {
  const send = await serve(context, process.env.SMARTSTORE_SS04_DATA);
  const base = '/behavior/analytics.json?mode=RESEARCH&source=citic&camera=';
  for (const [id, numerator, observed, mapped, pairs, heat, dwell, changes] of [
    ['HallSeg', 725, 795, 725, 714, 28.56, 28.36, 5], ['HallWide', 878, 974, 878, 862, 34.48, 34.36, 3],
  ]) {
    const a = await send(base + id).then(response => response.json());
    assert.deepEqual([a.scope.cameraId, a.occupancy.numerator, a.occupancy.denominator], [id, numerator, 750]);
    assert.deepEqual([a.quality.observed, a.quality.mapped, a.quality.eligiblePairs], [observed, mapped, pairs]);
    approx(a.heatmap.seconds, heat);
    approx(a.heatmap.cells.reduce((sum, cell) => sum + cell.seconds, 0), heat);
    approx(a.dwell.seconds, dwell);
    assert.equal(a.transitions.count, changes);
  }
  const trimmed = await send(base + 'HallSeg&start=259&end=264').then(response => response.json());
  assert.deepEqual(trimmed.occupancy.series.map(row => row.count), [2, 2, 2, 2, 2]);
  approx(trimmed.heatmap.seconds, .32);
  assert.deepEqual(trimmed.heatmap.cells.map(({ x, y, seconds }) => [x, y, seconds]), [[28.5,10,.16],[28,13.5,.16]]);
  assert.equal(trimmed.transitions.count, 0);
  const populated = trimmed.dwell.zones.filter(zone => zone.validSamples > 0);
  assert.deepEqual(populated.map(zone => [zone.id, zone.observedSeconds, zone.censoredVisits]), [['HA',.16,1],['OUT',.16,1]]);
});
