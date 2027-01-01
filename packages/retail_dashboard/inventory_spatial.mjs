import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check, fixtureInventoryObservation, inventoryScope, shiftDay } from '../contracts/inventory_observation.mjs';
import { spatialInventoryBinding } from '../contracts/spatial_inventory.mjs';
import { createInventorySession, buildInventoryBundle } from './evidence_state_engine.mjs';
import { buildEvidenceStore, buildSyntheticObservations, syntheticSource } from './evidence_state_simulation.mjs';
import { simulateReplenishment } from './inventory_simulation.mjs';
import { buildStoreDisplayGeometry } from './r14_store_geometry.mjs';
import { demoStoreConfiguration } from './store_camera_registration.mjs';

// R12 elapsed seconds are not sales days. Collapse the single exercise to its labeled close.
// The subsequent daily scenario has an explicit assumed rate unrelated to the speed of the demo.
export function buildSpatialExercise(inspect = false) {
  const store = buildEvidenceStore();
  const { context, fixture, command } = store;
  const { scope } = context;
  const { inventory, receipts } = fixture.commerce;
  const { shelves } = demoStoreConfiguration();
  const geometry = buildStoreDisplayGeometry(fixture);
  const camera = buildSyntheticObservations({}, store).find(r => r.sourceType === 'CAMERA');
  check(camera && camera.tick === scope.endSeconds && camera.clockQuality.clockId === scope.clockId &&
    camera.payload.value === 'OUT_OF_STOCK' && camera.freshness.status === 'FRESH' &&
    context.geometry.cameras.some(c => c.id === camera.sourceId && c.calibrationRef === camera.calibrationVersion));
  const day = syntheticSource.epoch.slice(0, 10);
  const authority = {
    datasetId: 'synthetic', sourceRevision: 'fixture-1', channelId: '-', storeId: scope.storeId,
    geometryVersion: scope.layoutVersion, floorId: scope.floorId, clockId: scope.clockId,
    calibrationVersion: evidenceChecksum(context.geometry.cameras), coordinateFrame: context.geometry.scope.coordinateFrame,
    mappingVersion: syntheticSource.placementRevision, sessionId: syntheticSource.fixtureRevision,
    sourceAuthority: syntheticSource.manifestId, authorizationStatus: 'AUTHORIZED_SIMULATION',
  };
  const registry = { ...authority, status: 'SYNTHETIC_ONLY', shelves: shelves.map(s => {
    check(geometry.furnishings.some(g => g.id === s.id && g.zoneId === s.zoneId &&
      evidenceChecksum(g.bounds) === evidenceChecksum(s.bounds)));
    return { shelfId: s.id, zoneId: s.zoneId, compartments: ['display'] };
  }) };
  const products = command.products.map((product, i) => {
    const { sku, zoneId, name } = product;
    const shelf = shelves.find(s => s.sku === sku && s.zoneId === zoneId);
    check(shelf && context.placements.some(p => p.sku === sku && p.zoneId === zoneId &&
      p.fromSeconds === scope.startSeconds && p.toSeconds === scope.endSeconds));
    const placement = { ...authority, shelfId: shelf.id, compartmentId: 'display', zoneId, productId: sku,
      placementId: 'display-' + sku, effectiveFrom: day, effectiveTo: shiftDay(day, 1), availableAt: day,
      confidence: null, evidenceStatus: 'SYNTHETIC_GEOMETRY' };
    const partition = inventoryScope({ datasetId: 'synthetic', productId: sku, storeId: scope.storeId });
    const { openingUnits, receivedUnits } = inventory.find(r => r.sku === sku);
    const timeline = receipts.flatMap((receipt, index) => receipt.items.filter(item => item.sku === sku)
      .map(item => ({ seconds: receipt.seconds, sold: item.quantity, line: index + 1 })));
    const sold = timeline.reduce((sum, item) => sum + item.sold, 0);
    check(sold === product.unitsSold && openingUnits + receivedUnits - sold === product.endingStock);
    const observe = (kind, quantity, line, sourceId, extra) =>
      fixtureInventoryObservation(partition, { kind, quantity, line, sourceId, businessDate: day, ...extra });
    const rows = [observe('InventorySnapshot', product.endingStock, i + 1, 'r12-close'),
      observe('StockReceipt', receivedUnits, i + 1, 'r12-received'),
      ...timeline.map(r => observe('Sales', r.sold, r.line, 'r12-receipts'))];
    const signals = [];
    // Optional test of a conflicting inspection, separate from the fixture's modeled camera.
    const modeled = camera.payload.sku === sku;
    if (modeled || (inspect && shelf.id === 'essentials-shelf')) {
      if (modeled) check(camera.payload.statePath === 'shelf.' + shelf.id + '.stockStatus' &&
        camera.payload.zoneId === zoneId && camera.storeId === scope.storeId && camera.geometryVersion === scope.layoutVersion);
      const observation = observe('ShelfAvailability', 0, i + 1, modeled ? camera.sourceId : 'assumed-shelf-check',
        { quantityUnit: 'flag', shelfId: shelf.id, flags: [modeled ? 'MODELED_CAMERA' : 'ASSUMED_EMPTY'] });
      signals.push({ observation, scope: placement });
      rows.push(observation);
    }
    const state = createInventorySession(partition).step(day, rows);
    const binding = spatialInventoryBinding(state, registry, [placement], signals);
    check(binding.status === 'BOUND_SYNTHETIC');
    const work = buildInventoryBundle(state, binding);
    const options = simulateReplenishment({ state, history: [] },
      { days: 7, policy: 'fixed', dailyDemand: 1, quantity: 6, leadTime: 1, scenarios: ['S0', 'S3'] });
    return { sku, name, zoneId, openingUnits, receivedUnits, sold, timeline, binding,
      snapshotId: state.snapshotId, onHand: state.onHand, inventoryStatus: state.inventoryStatus,
      signal: signals[0]?.observation.sourceId ?? null, ...work,
      scenario: { status: options.status, checksum: options.outputChecksum, snapshotChecksum: state.checksum,
        config: options.configuration, runs: options.scenarios.map(r => ({ id: r.id,
          lead: r.openingOrder.lead, endingStock: r.firstSample.endingStock, unmet: r.firstSample.lostDemandUnits })) } };
  });
  return freezeEvidence({ context, geometry, products, inspect, source: syntheticSource.manifestId,
    evidence: 'SYNTHETIC_GEOMETRY', mode: 'SIMULATION', release: 'SIMULATION_ONLY', physicalValidation: 'NOT_EVALUATED' });
}
