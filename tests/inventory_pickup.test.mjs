import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { openPickup } from '../packages/dataset_manifest/inventory_pickup.mjs';
import { pickupObservation } from '../packages/contracts/inventory_observation.mjs';
import { reduceInventorySignals } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';

const replay = inventoryBase + 'pickup-replay.json';
const opening = '2026-11-17T13:45:22Z';
const key = { dataset: 'restockcheck', store: 'R032', sku: 'MK1E4LL/A', at: opening };
const q = extra => new URLSearchParams({ ...key, ...extra }).toString();
test('pickup identifiers, times and channel cannot be confused with quantities or another source', t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  for (const args of [{ dataset: 'set-c' }, { store: 'STR-001' }, { sku: '../file' }, { hour: '13' },
    { at: '2026-11-31T13:45:22Z' }, { at: '2026-11-17T13:45:22+07:00' }, { move: 'next', review: '1' }]) {
    assert.equal(api.query(replay, q(args)).status, 400);
  }
  assert.equal(api.query(inventoryBase + 'simulation.json', q({}), {}).status, 400);
  assert.throws(() => pickupObservation({ instant: opening, available: 1 }), { code: 'UNVERIFIED_RECORD' });
});

test('real pickup prefix, late seek, right censoring and store separation use the shared decision path', {
  skip: existsSync(join(defaultStudy(), 'restockcheck.json')) ? false : 'External RestockCheck study required',
}, t => {
  const api = createInventoryQuery();
  const db = openPickup(defaultStudy());
  t.after(() => { api.close(); db.close(); });
  const read = extra => {
    const response = api.query(replay, q(extra));
    assert.equal(response.status, 200);
    return response.body.data;
  };
  const first = read({});
  assert.equal(first.state.onHand, null);
  assert.equal(first.state.knownSales, null);
  assert.equal(first.state.currentAvailability, true);
  assert.equal(first.state.inventoryStatus, 'UNKNOWN_INVENTORY');
  assert.equal(first.observations.length, 1);
  assert.equal(first.observations[0].effectiveTo, null);
  assert.equal(first.review, undefined);
  assert(!JSON.stringify(first).includes('13:45:49'));
  assert.equal(read({ at: '2026-11-17T13:45:23Z' }).state.currentAvailability, null);
  const end = read({ move: 'next' });
  assert.equal(end.state.currentAvailability, false);
  assert.equal(end.state.eventTime, '2026-11-17T13:45:49Z');
  assert.equal(end.decision.action, 'VERIFY_PICKUP_CHANNEL');
  assert.equal(end.workItem.ownerGroup, null);
  assert.equal(end.alert.alertId, end.workItem.alertReference);
  const later = read({ at: '2026-11-17T13:45:50Z' });
  assert.equal(later.state.currentAvailability, null);
  assert.equal(later.decision.signalTime, end.state.eventTime);
  assert.equal(later.decision.nextReview, later.asOf);
  assert.equal(later.decision.createdEventTime, later.asOf);
  assert.equal(later.decision.caseReference, end.decision.caseReference);
  assert.notEqual(later.decision.decisionId, end.decision.decisionId);
  assert.notEqual(later.workItem.workItemId, end.workItem.workItemId);
  assert.equal(later.workItem.snapshotReference, later.state.snapshotId);
  assert.equal(read({ at: end.asOf, move: 'previous' }).state.checksum, first.state.checksum);
  const reviewed = read({ review: '1' });
  assert.deepEqual(reviewed.state, first.state);
  assert.equal(reviewed.review.seconds, 27);
  assert.equal(reviewed.review.allClosed, 810);
  assert.equal(read({ store: 'R645', sku: 'MK2M4CH/A', at: db.snapshot, review: '1' }).review.rightCensored, true);
  const signals = db.select({ ...key, at: end.asOf }).rows.map(pickupObservation);
  const other = db.select({ ...key, store: 'R095', at: end.asOf }).rows.map(pickupObservation);
  assert.deepEqual(reduceInventorySignals([...signals.toReversed(), signals[0]], opening), first.state);
  assert.throws(() => reduceInventorySignals([...signals, ...other], end.asOf), { code: 'SCOPE_MISMATCH' });
  assert.equal(api.query(replay, q({ index: 'a'.repeat(64) })).status, 409);
});
