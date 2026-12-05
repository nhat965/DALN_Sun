import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildUnifiedStoreFixture } from '../../packages/retail_dashboard/store_fixture.mjs';
import { readScenarioDetail } from '../scenario-detail.mjs';
import { createPlayback } from '../src/playback/clock.ts';
import { frameAtTime, researchFrameTimes } from '../src/playback/research.ts';
import { queueState } from '../src/playback/scenarioTime.ts';
import { heatmapForWindow, normalizeTrajectories, trajectoryPosition, visibleTrail } from '../src/playback/trajectories.ts';

function scheduler() {
  const pending = new Map();
  let id = 0;
  return {
    request: callback => (pending.set(++id, callback), id),
    cancel: key => pending.delete(key),
    tick: time => { const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(run => run(time)); },
    get count() { return pending.size; },
  };
}

test('playback uses one loop, publishes smooth time, clamps and restarts', () => {
  const raf = scheduler();
  const clock = createPlayback({ sourceKey: 'simulation', start: 10, end: 12 }, raf);
  const times = [];
  const unsubscribe = clock.subscribe(value => times.push(value));
  clock.play();
  clock.play();
  assert.equal(raf.count, 1);
  clock.setSpeed(4);
  raf.tick(0);
  raf.tick(50);
  raf.tick(100);
  assert.ok(Math.abs(clock.getTime() - 10.4) < 1e-9);
  assert.equal(times.length, 2);
  assert.equal(clock.getSnapshot().speed, 4);
  clock.seek(11.9);
  raf.tick(200);
  raf.tick(300);
  assert.deepEqual(clock.getSnapshot(), { time: 12, speed: 4, playing: false });
  assert.equal(raf.count, 0);
  clock.seek(99);
  assert.equal(clock.getTime(), 12);
  clock.restart();
  assert.equal(clock.getTime(), 10);
  unsubscribe();
});

test('research steps over irregular recorded PTS with no synthetic frames', () => {
  const times = researchFrameTimes({
    frames: [{ index: 0, ticks: 400 }, { index: 1, ticks: 406 }, { index: 3, ticks: 425 }],
    timebase: { numerator: 1, denominator: 100 },
  });
  assert.deepEqual(times, [0, 0.06, 0.25]);
  assert.equal(frameAtTime(times, 0.12), 1);
  assert.equal(frameAtTime(times, -1), -1);
  const clock = createPlayback({ sourceKey: 'site03', start: 0, end: 0.25, timestamps: times }, scheduler());
  clock.seek(0.12);
  clock.step(-1);
  assert.equal(clock.getTime(), 0.06);
  clock.step();
  assert.equal(clock.getTime(), 0.25);
  assert.deepEqual(researchFrameTimes({frames:[{index: 0, ticks: 1},{index: 1, ticks: 1}],
    timebase: { numerator: 1, denominator: 100 }}), []);
});

test('trajectories use scope-local indices, stop at the last waypoint and do not cross invalid observations', () => {
  const scope = { mode: 'SIMULATION', classification: 'SIMULATED_DATA', storeId: 'fixture', floorId: 'floor',
    layoutVersion: 'a', clockId: 'clock', startSeconds: 0, endSeconds: 7 };
  const sounds = [[0, 0, 0], [3, 3, 0], [7, 3, 0]];
  const invalid = [[0, 0, 0], [3, NaN, NaN], [7, 3, 0]];
  const traces = normalizeTrajectories([sounds, invalid], scope);
  assert.equal(traces.length, 1);
  assert.equal(traces[0].id, 'fixture-path-1');
  assert.equal(traces[0].lifecycle.endExclusive, 7);
  assert.deepEqual(trajectoryPosition(sounds, 1.5), [1.5, 0]);
  assert.equal(trajectoryPosition(sounds, 7), undefined);
  assert.equal(trajectoryPosition(invalid, 4), undefined);
  assert.deepEqual(visibleTrail(sounds, 2, 1), [{from:[1,0],to:[2,0],alpha:1}]);
  assert.deepEqual(visibleTrail(invalid, 5, 4), []);
});

test('ranged spatial time is partitioned at cell and polygon crossings', () => {
  const paths = [[[0,0,0.5],[4,4,0.5],[6,4,0.5]]];
  const heat = heatmapForWindow(paths, { start: 0.25, end: 2.25 });
  assert.deepEqual(heat.cells.map(row => row.personSeconds), [0.75, 1, 0.25]);
  const zone = [[0.5,0],[2.5,0],[2.5,1],[0.5,1]];
  const limited = heatmapForWindow(paths, { start: 0.25, end: 2.25 }, { polygon: zone });
  assert.deepEqual(limited.cells.map(row => row.personSeconds), [0.5, 1, 0.25]);
  assert.deepEqual(heatmapForWindow(paths, { start: 2, end: 2 }).cells, []);
});

test('queue state follows only the recorded arrival, service and exit times', () => {
  const events = [
    {arrivalSeconds: 1, startSeconds: 2, endSeconds: 4, counterId: 1, status:'COMPLETED'},
    {arrivalSeconds: 3, startSeconds: null, endSeconds: null, counterId: null, status:'WAITING'},
  ];
  assert.deepEqual(queueState(events, 0), []);
  assert.deepEqual(queueState(events, 1).map(row => row.phase), ['arriving']);
  assert.deepEqual(queueState(events, 2).map(row => row.phase), ['serving']);
  assert.deepEqual(queueState(events, 4).map(row => row.phase), ['completed', 'waiting']);
});

test('paired layout and queue replay preserve the accepted synthetic scenario populations and cutoff totals', () => {
  const store = buildUnifiedStoreFixture();
  const layout = readScenarioDetail(store, 'kind=layout&placement=rear');
  const checkout = readScenarioDetail(store, 'kind=checkout&counters=2');
  const cutoff = checkout.scope.endSeconds - checkout.scope.startSeconds;
  for (const branch of ['baseline', 'alternative']) {
    const layoutRun = layout[branch];
    assert.equal(normalizeTrajectories(layoutRun.paths, layout.scope).length, layoutRun.metrics.arrivals);
    const queueRun = checkout[branch];
    const states = queueState(queueRun.events, cutoff);
    assert.equal(states.length, queueRun.metrics.arrivalCount);
    assert.equal(states.filter(row => row.phase === 'waiting').length, queueRun.metrics.waitingAtHorizon);
    assert.equal(states.filter(row => row.phase === 'serving').length, queueRun.metrics.inServiceAtHorizon);
    assert.equal(states.filter(row => row.phase === 'completed').length, queueRun.metrics.completedCount);
  }
});
