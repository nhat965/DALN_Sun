import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { fixtureInventoryObservation } from '../packages/contracts/inventory_observation.mjs';
import { spatialInventoryBinding as bind, shopMapInventoryScope } from '../packages/contracts/spatial_inventory.mjs';
import { createInventorySession, buildInventoryBundle } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import * as guarded from '../packages/retail_dashboard/spatial_scope.mjs';

const scope = { datasetId: 'synthetic', storeId: 'shop', productId: 'SKU' };
const day = '2026-01-01';
const common = { ...scope, floorId: 'F', channelId: '-', sourceRevision: 'fixture-1',
  geometryVersion: 'G', mappingVersion: 'map1', authorizationStatus: 'AUTHORIZED_SIMULATION',
  coordinateFrame: 'F1', sessionId: 'fixture', calibrationVersion: 'cal-1', clockId: 'clock1', sourceAuthority: 'fixture' };
const authority = { ...common, status: 'SYNTHETIC_ONLY',
  shelves: ['a', 'b'].map(shelfId => ({ shelfId, zoneId: 'food', compartments: ['main'] })) };
const first = { ...common, zoneId: 'food', shelfId: 'a', compartmentId: 'main', placementId: 'one', confidence: null,
  evidenceStatus: 'SYNTHETIC_GEOMETRY', availableAt: day, effectiveFrom: day, effectiveTo: null };
const second = { ...first, shelfId: 'b', placementId: 'two' };
const row = (kind, quantity, extra = {}) => fixtureInventoryObservation(scope,
  { kind, quantity, line: 1, businessDate: day, ...extra });
const snapshot = row('InventorySnapshot', 6);
const shelf = value => row('ShelfAvailability', value, { shelfId: 'a', quantityUnit: 'flag' });
const project = (...rows) => createInventorySession(scope).step(day, [snapshot, ...rows]);
test('same-store gate, exclusive ends, one product in many places without splitting the balance', () => {
  const state = project();
  const result = mappings => bind(state, authority, mappings);
  const active = result([second, first, first]);
  assert.deepEqual(result([first, second]), active);
  assert.equal(active.placements.length, 2);
  assert.ok(active.placements.every(p => p.shelfOnHand === null && p.shelfAvailable === null && !('onHand' in p)));
  assert.equal(state.onHand, 6);
  assert.equal(result([first, { ...second, placementId: first.placementId }]).status, 'HOLD_FOR_REVIEW');
  assert.equal(result([{ ...first, effectiveFrom: '2025-12-01', effectiveTo: day },
    { ...second, placementId: 'one' }]).placements[0].shelfId, 'b');
  for (const [field, value] of Object.entries({ storeId: 'other', productId: 'other', sessionId: 'old',
    datasetId: 'set-d', geometryVersion: 'old', mappingVersion: 'old', clockId: 'old', zoneId: 'cashier',
    calibrationVersion: 'other', coordinateFrame: 'other', sourceAuthority: 'unknown', authorizationStatus: 'PENDING',
    availableAt: '2026-01-02', effectiveFrom: '2026-01-02', compartmentId: 'counter' })) {
    assert.equal(result([{ ...first, [field]: value }]).status, 'UNBOUND', field);
  }
  assert.equal(bind({ ...state, datasetId: 'set-c' }, authority, [first]).status, 'UNBOUND');
  assert.equal(bind(state, { ...authority, status: 'MAP_ONLY' }, [first]).status, 'UNBOUND');
});
test('an empty shelf needs the same evidence, session and shelf. No work for a substituted signal', () => {
  const empty = shelf(0);
  const state = project(empty);
  const result = (obs, scope = first, s = state) => bind(s, authority, [first], [{ observation: obs, scope }]);
  assert.equal(result(empty, second).placements[0].conflict, false);
  assert.equal(result(empty, first, project(shelf(1))).placements[0].conflict, false);
  const binding = result(empty);
  const work = buildInventoryBundle(state, binding);
  assert.equal(work.anomalies[0].anomalyType, 'SHELF_STOCK_CONFLICT');
  assert.equal(work.decision.state, 'HOLD_FOR_REVIEW');
  assert.equal(work.workItem.shelfId, 'a');
  assert.equal(work.alert.simulationOnly, true);
  assert.equal(buildInventoryBundle(state).decision, null);
  assert.throws(() => buildInventoryBundle(state, structuredClone(binding)), { code: 'SCOPE_MISMATCH' });
  assert.throws(() => buildInventoryBundle(project(), binding), { code: 'SCOPE_MISMATCH' });
  const evaluate = s => guarded.spatialInventoryBinding(s, authority, [first], [{ observation: empty, scope: first }]);
  const authorized = evaluate(state);
  assert.deepEqual(guarded.buildInventoryBundle(state, authorized), work);
  const swapped = evaluate({ ...state, snapshotId: project().snapshotId });
  assert.throws(() => buildInventoryBundle(project(), swapped), { code: 'SCOPE_MISMATCH' });
  assert.throws(() => buildInventoryBundle(project(empty), authorized), { code: 'SCOPE_MISMATCH' });
  assert.throws(() => guarded.buildInventoryBundle(project(empty), authorized), { code: 'SCOPE_MISMATCH' });
});
test('ShopMap version handshake never authorizes reconstructed or mismatched maps', () => {
  const map = { schema_version: '1.0.0', provenance: 'synthetic', store_id: 'shop', map_version: 'a'.repeat(64),
    calibration_version: 'b'.repeat(64), validation_status: 'SYNTHETIC_ONLY', scale_verified: false,
    physical_sync_verified: false, measurement_unit: 'm', geometry_confidence: {
      connected: true, usable_for_review: true, physical_accuracy: null },
    coordinate_system: { frame_id: 'shopmap:' + 'a'.repeat(64), ground_z: 0, axes: 'X_RIGHT_Y_BACK_Z_UP' },
    shelves: ['a', 'b'], obstacles: [{ id: 'a' }, { id: 'b' }] };
  const a = { ...authority, coordinateFrame: map.coordinate_system.frame_id, geometryVersion: map.map_version,
    calibrationVersion: map.calibration_version, mapChecksum: evidenceChecksum(map) };
  assert.equal(shopMapInventoryScope(map, a).status, 'SYNTHETIC_ONLY');
  for (const change of [{ measurement_unit: 'cm' }, { physical_sync_verified: true }, { provenance: 'reconstructed' },
    { validation_status: 'MAP_ONLY' }, { store_id: '3' }, { shelves: ['a'] }, { calibration_version: 'c'.repeat(64) }]) {
    const other = { ...map, ...change };
    assert.equal(shopMapInventoryScope(other, { ...a, mapChecksum: evidenceChecksum(other) }).status, 'UNBOUND');
  }
  assert.equal(shopMapInventoryScope(map, { ...a, mapChecksum: '0'.repeat(64) }).status, 'UNBOUND');
});
test('R12 exercise uses fixture receipts, no query can attach a public product', t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const query = q => api.query(inventoryBase + 'spatial-exercise.json', q);
  assert.equal(query('inspect=1&dataset=set-c').status, 400);
  const base = query('inspect=0').body;
  assert.equal(base.release, 'SIMULATION_ONLY');
  assert.deepEqual(base.products.map(p => p.onHand), [2, 2, 0]);
  assert.ok(base.products.every(p => p.openingUnits + p.receivedUnits - p.sold === p.onHand));
  const conflict = query('inspect=1').body;
  assert.equal(conflict.products[1].decision.action, 'CHECK_SHELF_AVAILABILITY');
  assert.equal(conflict.products[1].workItem.shelfId, 'essentials-shelf');
  assert.equal(base.products[1].workItem, null);
  assert.deepEqual(base, query('inspect=0').body);
});
