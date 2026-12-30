import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';
import { buildUnifiedStoreFixture } from '../packages/retail_dashboard/store_fixture.mjs';
import { buildSyntheticStoreProjection } from '../packages/retail_dashboard/store_projection.mjs';
import { buildOperationalVerticalSlice, replayOperationalVerticalSlice, sha256,
  validateOperationalVerticalSlice } from '../packages/retail_dashboard/operational_vertical_slice.mjs';

test('the effective placement binds one product zone to the snapshot, alert and work item', () => {
  const fixture = buildUnifiedStoreFixture();
  const { observed, decision, alert, workQueue } = buildOperationalVerticalSlice();
  const { zone } = observed;
  // SS-05 reports the balance at the closing boundary of the full placement interval.
  assert.equal(observed.eventTime, fixture.scope.endSeconds);
  assert.deepEqual(observed.lineage.balanceWindow, [fixture.scope.startSeconds, fixture.scope.endSeconds]);
  const matches = fixture.placements.filter(row => row.sku === decision.objectReference &&
    row.fromSeconds === fixture.scope.startSeconds && row.toSeconds === observed.eventTime);
  assert.equal(matches.length, 1);
  const original = fixture.layout.zones.find(row => row.id === matches[0].zoneId);
  assert.equal(original.kind, 'product');
  assert.equal(zone.zoneId, original.id);
  assert.equal(zone.label, original.label);
  assert.deepEqual(zone.vertices, original.vertices);
  assert.equal(zone.geometryVersion, fixture.scope.layoutVersion);
  assert.equal(zone.calibrationVersion, observed.lineage.calibrationVersion);
  assert.equal(observed.lineage.geometrySource, 'store_fixture.mjs#buildUnifiedStoreFixture');
  assert.equal(observed.lineage.calibrationSource, 'store_projection.mjs#buildSyntheticStoreProjection');
  assert.equal(observed.lineage.replaySource, 'operational_vertical_slice.mjs#buildReplay');
  const projection = buildSyntheticStoreProjection(fixture.layout);
  assert.deepEqual(zone.calibrationRefs, projection.cameras.map(camera => camera.calibrationRef));
  assert.equal(zone.coordinateFrame, projection.scope.coordinateFrame);
  assert.equal(zone.storeId, fixture.scope.storeId);
  assert.equal(zone.sessionId, observed.sessionId);
  assert.equal(alert.zoneId, zone.zoneId);
  assert.equal(workQueue.items[0].zoneId, zone.zoneId);
  assert.equal(workQueue.items[0].stateSnapshotId, observed.snapshotId);
  assert.equal(workQueue.items[0].alertId, alert.alertId);
});

test('zone geometry is immutable, bound to replay input and isolated from the derived copy', () => {
  const slice = replayOperationalVerticalSlice();
  const { observed, simulated, replay, input } = slice;
  assert.deepEqual(replayOperationalVerticalSlice(), slice);
  assert.equal(input.zoneChecksum, sha256(observed.zone));
  assert.equal(replay.inputChecksum, sha256(input));
  assert.equal(replay.outputChecksum, replay.repeatOutputChecksum);
  assert.equal(replay.observedStateChecksumBefore, replay.observedStateChecksumAfter);
  assert.deepEqual(observed.zone, simulated.zone);
  assert.notEqual(observed.zone.vertices, simulated.zone.vertices);
  assert.throws(() => { observed.zone.vertices[0][0] = 90; }, TypeError);
  simulated.zone.vertices[0][0] = 90;
  assert.equal(sha256(observed), replay.observedStateChecksumBefore);
  assert.throws(() => validateOperationalVerticalSlice(slice), /ZONE_TRACEABILITY/);
});

test('reject cross-scope zones, substituted placement or calibration and physical claims', () => {
  const base = buildOperationalVerticalSlice();
  for (const mutate of [
    s => { delete s.observed.zone; },
    s => { s.alert.zoneId = null; },
    s => { s.workQueue.items[0].zoneId = 'other'; },
    s => { s.workQueue.items[0].storeId = 'other'; },
    s => { s.decision.objectReference = 'other'; },
    s => { s.observed.zone.calibrationRefs.reverse(); },
    s => { s.observed.lineage.geometryVersion = 'other'; },
    s => { s.simulated.calibrationVersion = 'other'; },
    s => { s.simulated.lineage.sessionId = 'other'; },
    s => { s.observed.zone.sessionId = 'other'; },
    s => { s.observed.zone.physicalScaleVerified = true; },
    s => { s.simulated.zone.physicalClockVerified = true; },
    s => { s.input.zoneChecksum = sha256('other'); },
  ]) {
    const mutated = structuredClone(base);
    mutate(mutated);
    assert.throws(() => validateOperationalVerticalSlice(mutated), /ZONE_TRACEABILITY/);
  }
});

test('missing source has no location and a conflicting source stays on review hold', () => {
  const absent = replayOperationalVerticalSlice({ sourceStatus: 'UNAVAILABLE' });
  assert.equal(absent.observed, null);
  assert.equal(absent.alert, null);
  assert.deepEqual(absent.workQueue.items, []);
  const conflict = replayOperationalVerticalSlice({ conflict: true });
  assert.equal(conflict.alert.currentStatus, 'HOLD_FOR_REVIEW');
  assert.equal(conflict.workQueue.items[0].status, 'HOLD_FOR_REVIEW');
  assert.equal(conflict.workQueue.items[0].zoneId, conflict.observed.zone.zoneId);
});

test('HTTP simulation returns only the target zone projection and no physical verification', async t => {
  const server = createRetailProductServer(process.cwd());
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(url + '/retail/operational-vertical-slice.json');
  assert.equal(response.status, 200);
  const slice = validateOperationalVerticalSlice(await response.json());
  const zone = slice.observed.zone;
  assert.equal(zone.simulationOnly, true);
  assert.equal(zone.provenance, 'synthetic');
  assert.equal(zone.physicalScaleVerified, false);
  assert.equal(zone.physicalClockVerified, false);
  assert.equal(slice.dashboard.simulationResult, 'SIMULATION_ONLY');
  assert.doesNotMatch(JSON.stringify(zone), /receipt|journey|customer|sales|transaction|inventory|cameraParameters/iu);
});
