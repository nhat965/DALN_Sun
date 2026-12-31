import { isDeepStrictEqual } from 'node:util';
import { isProxy } from 'node:util/types';
import { evidenceChecksum, freezeEvidence, requireEvidence } from '../contracts/evidence_state.mjs';
import { buildRetailCommandData } from './retail_command_data.mjs';
import { demoStoreConfiguration } from './store_camera_registration.mjs';
import { buildStoreContext } from './store_context.mjs';
import { buildUnifiedStoreFixture } from './store_fixture.mjs';
import { buildSyntheticStoreProjection } from './store_projection.mjs';

// Machine-readable source manifest for the existing R11/R12 modeled store.
// This epoch labels elapsed ticks only. SS-06 uses its own business calendar.
export const syntheticSource = freezeEvidence({
  manifestId: 'synthetic-state-engine-v1',
  generator: 'packages/retail_dashboard/store_fixture.mjs',
  fixtureRevision: 'r11-graph-v1-seed-2026-front',
  placementRevision: 'r12-static-placements-v1',
  clockId: 'sim-clock-v1', epoch: '2026-12-01T00:00:00.000Z', maxAgeSeconds: 60,
  startSeconds: 0, endSeconds: 240,
  provenance: 'SYNTHETIC', independentEvidence: false,
  scenario: { contract: 'SS06', etaDays: 0 },
});

export function buildEvidenceStore() {
  const fixture = buildUnifiedStoreFixture();
  const context = buildStoreContext(fixture);
  return { fixture, context, command: buildRetailCommandData(fixture, context) };
}

function validate(condition) {
  requireEvidence(condition, 'INCOMPATIBLE_SIMULATION', 'The synthetic store scope or evidence is incompatible.');
}

function only(rows, predicate) {
  validate(Array.isArray(rows));
  const matches = rows.filter(predicate);
  validate(matches.length === 1);
  return matches[0];
}

function checkShelfLocation({ layout, placements }, floor, zone, sku, scope) {
  const placement = only(placements, row => row?.sku === sku);
  validate(placement.zoneId === zone.id && placement.fromSeconds === scope.startSeconds &&
    placement.toSeconds === scope.endSeconds);
  validate(layout?.coordinateUnit === floor.unit && isDeepStrictEqual(layout.bounds, floor.bounds));
  const footprint = only(layout.zones, row => row?.id === zone.id);
  const [x0, y0, x1, y1] = zone.bounds;
  validate(footprint.kind === zone.kind &&
    isDeepStrictEqual(footprint.vertices, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]));
}

// The dashboard publishes a flattened coverage summary. Match it by camera
// and zone so a missing row or a second full-coverage claim cannot be hidden.
function qualifyCoverage(context, model, zoneId) {
  const projection = buildSyntheticStoreProjection({ zones: context.layout.zones });
  validate(projection.scope.unit === model.floor.unit &&
    isDeepStrictEqual(projection.floor.bounds, model.floor.bounds) &&
    isDeepStrictEqual(projection, context.geometry) && Array.isArray(context.cameraZones));
  const summaries = context.cameraZones.filter(row => row?.zoneId === zoneId);
  validate(summaries.length === projection.cameras.length);
  for (const camera of projection.cameras) {
    const reported = only(summaries, row => row.cameraId === camera.id);
    const coverage = only(camera.zoneCoverage, row => row.zoneId === zoneId);
    validate(reported.coveredAreaSquareMetres === coverage.areaSquareMetres &&
      reported.coverageRatio === coverage.fraction);
  }
  const camera = only(projection.cameras, row =>
    row.zoneCoverage.some(coverage => coverage.zoneId === zoneId && coverage.fraction === 1));
  const registry = only(model.cameras, row => row.id === camera.id);
  validate(camera.calibrationRef === registry.calibrationRef);
  return camera;
}

function qualifyShelf({ context, command, fixture }) {
  const { scope } = context;
  const model = demoStoreConfiguration();
  validate(scope.mode === 'SIMULATION' && scope.classification === 'SIMULATED_DATA' &&
    model.mode === scope.mode && model.classification === 'synthetic' &&
    model.store.id === scope.storeId && model.floor.id === scope.floorId &&
    model.floor.layoutVersion === scope.layoutVersion && scope.clockId === syntheticSource.clockId &&
    scope.startSeconds === syntheticSource.startSeconds && scope.endSeconds === syntheticSource.endSeconds &&
    evidenceChecksum(scope) === evidenceChecksum(command.scope) &&
    evidenceChecksum(scope) === evidenceChecksum(fixture.scope));
  validate(command.schemaVersion === 1 && context.schemaVersion === 1 &&
    context.quality.spatialCoverage === 'MODELED_IDEAL_VIEW' && context.quality.physicalPilot === 'NOT_CONNECTED' &&
    context.quality.physicalSync === 'UNVERIFIED' && context.quality.realBusinessClaims === 'NOT_EVALUATED');

  const alerts = command.alerts.filter(row => row.kind === 'stock');
  if (!alerts.length) return null;
  // This adapter only knows the single aggregate stock alert in the pinned fixture.
  const alert = only(alerts, () => true);
  const { sku, zoneId } = alert;
  validate(alert.id === 'stock-' + sku && alert.endingStock === 0);
  // The alert is derived from these two aggregate views of the same fixture.
  // Neither a duplicate balance nor a contrary quantity can justify a forecast.
  for (const rows of [command.products, context.metrics?.skuRows]) {
    const product = only(rows, row => row?.sku === sku);
    validate(product.zoneId === zoneId && product.endingStock === alert.endingStock);
  }
  const shelf = only(model.shelves, row => row.sku === sku);
  const zone = only(model.zones, row => row.id === zoneId);
  validate(shelf.zoneId === zoneId && zone.kind === 'product');
  for (const source of [fixture, context]) checkShelfLocation(source, model.floor, zone, sku, scope);
  const camera = qualifyCoverage(context, model, zoneId);
  return { alert, shelf, camera, scope };
}

export function buildSyntheticObservations(options = {}, store = buildEvidenceStore()) {
  validate(options && !isProxy(options) && Object.getPrototypeOf(options) === Object.prototype &&
    Reflect.ownKeys(options).every(key => key === 'conflict' || key === 'stale'));
  const flag = key => {
    const field = Object.getOwnPropertyDescriptor(options, key);
    if (!field) return false;
    validate(field.enumerable && typeof field.value === 'boolean');
    return field.value;
  };
  const conflict = flag('conflict');
  const stale = flag('stale');
  const source = qualifyShelf(store);
  if (!source) return [];
  const { alert, camera, scope, shelf } = source;
  const event = Date.parse(syntheticSource.epoch) + scope.endSeconds * 1000;
  const ageSeconds = stale ? 999 : 1;
  const base = {
    storeId: scope.storeId, sessionId: syntheticSource.fixtureRevision, sourceVersion: '1.0.0',
    tick: scope.endSeconds, eventTime: new Date(event).toISOString(),
    ingestTime: new Date(event + ageSeconds * 1000).toISOString(), timezone: 'Asia/Ho_Chi_Minh',
    clockQuality: { status: 'SIMULATED', clockId: scope.clockId },
    geometryVersion: scope.layoutVersion, calibrationVersion: camera.calibrationRef,
    freshness: { status: stale ? 'STALE' : 'FRESH', ageSeconds, maxAgeSeconds: syntheticSource.maxAgeSeconds },
    evidenceStatus: 'SYNTHETIC', confidence: 0.5, privacyClass: 'SYNTHETIC', mode: 'SIMULATION',
    releaseState: 'CANDIDATE_OR_BLOCKED',
  };
  const payload = {
    statePath: 'shelf.' + shelf.id + '.stockStatus', sku: shelf.sku, floorId: scope.floorId, zoneId: shelf.zoneId,
  };
  const lineage = (sourcePath, sourceReference) => ({
    manifestId: syntheticSource.manifestId, sourcePath, sourceReference,
    gates: { privacyReviewed: true, geometryAuthorized: true, calibrationKnown: true, independentEvidencePresent: false },
  });
  return [
    { ...structuredClone(base), sourceId: 'modeled-stock', sourceType: 'INVENTORY',
      lineage: lineage('packages/retail_dashboard/retail_command_data.mjs', alert.id),
      payload: { ...payload, value: 'OUT_OF_STOCK' } },
    // This modeled signal shares the fixture assumption. It is never independent camera proof.
    { ...base, sourceId: camera.id, sourceType: 'CAMERA',
      lineage: lineage('packages/retail_dashboard/evidence_state_simulation.mjs', camera.id),
      payload: { ...payload, value: conflict ? 'IN_STOCK' : 'OUT_OF_STOCK' } },
  ];
}
