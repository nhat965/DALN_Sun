import { evidenceChecksum, freezeEvidence, requireEvidence } from '../contracts/evidence_state.mjs';
import { buildDecisionReplenishment } from './decision_replenishment.mjs';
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
  const matches = rows.filter(predicate);
  validate(matches.length === 1);
  return matches[0];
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
    context.quality.spatialCoverage === 'MODELED_IDEAL_VIEW' && context.quality.physicalPilot === 'NOT_CONNECTED');

  const alerts = command.alerts.filter(row => row.kind === 'stock');
  if (!alerts.length) return null;
  // This adapter only knows the single aggregate stock alert in the pinned fixture.
  const alert = only(alerts, () => true);
  const { sku, zoneId } = alert;
  validate(alert.id === 'stock-' + sku && alert.endingStock === 0);
  const placement = only(context.placements, row => row.sku === sku);
  validate(placement.zoneId === zoneId && placement.fromSeconds === scope.startSeconds &&
    placement.toSeconds === scope.endSeconds);
  const shelf = only(model.shelves, row => row.sku === sku);
  const zone = only(model.zones, row => row.id === zoneId);
  const footprint = only(context.layout.zones, row => row.id === zoneId);
  const [x0, y0, x1, y1] = zone.bounds;
  validate(shelf.zoneId === zoneId && zone.kind === 'product' && footprint.kind === zone.kind &&
    evidenceChecksum(footprint.vertices) === evidenceChecksum([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]));

  // Check against the immutable synthetic projection. Modeled coverage is not a detection.
  const projection = buildSyntheticStoreProjection({ zones: context.layout.zones });
  validate(evidenceChecksum(projection) === evidenceChecksum(context.geometry));
  const camera = only(projection.cameras, row =>
    row.zoneCoverage.some(coverage => coverage.zoneId === zoneId && coverage.fraction === 1));
  const registry = only(model.cameras, row => row.id === camera.id);
  validate(camera.calibrationRef === registry.calibrationRef);
  return { alert, shelf, camera, scope };
}

export function buildSyntheticObservations({ conflict = false, stale = false } = {}, store = buildEvidenceStore()) {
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

function policyResult({ parameters, metrics }) {
  const { etaDays, dailyDemand, orderQuantity } = parameters;
  const { stockoutDays, lostDemandUnits, orderedUnits, endingStock, endingPendingUnits } = metrics;
  return { etaDays, dailyDemand, orderQuantity, stockoutDays, lostDemandUnits, orderedUnits, endingStock, endingPendingUnits };
}

export function simulateShelf(snapshot, decision) {
  const parentStateChecksum = snapshot.currentStateChecksum;
  if (decision?.state !== 'CANDIDATE') {
    return { status: 'WITHHELD', reasonCode: decision?.reasonCode ?? 'INSUFFICIENT_EVIDENCE', parentStateChecksum };
  }
  // The comparison always uses a fresh, local fixture. No caller-supplied commerce rows are accepted.
  const fixture = buildUnifiedStoreFixture();
  validate(snapshot.mode === 'SIMULATION' && snapshot.storeId === fixture.scope.storeId &&
    snapshot.sessionId === syntheticSource.fixtureRevision && decision.stateReference === snapshot.snapshotId &&
    decision.snapshotChecksum === snapshot.checksum && decision.floorId === fixture.scope.floorId &&
    snapshot.observedState[decision.objectReference]?.value === 'OUT_OF_STOCK');
  const model = buildDecisionReplenishment(fixture, { sku: decision.sku, etaDays: syntheticSource.scenario.etaDays });
  validate(model.status === 'AVAILABLE' && model.source.provenance === 'synthetic' &&
    model.initialOnHandUnits === 0 && model.cutoff.clockId === syntheticSource.clockId &&
    model.cutoff.anchorSeconds === snapshot.tick && model.cutoff.timeZone === 'Asia/Ho_Chi_Minh');
  const baseline = policyResult(model.baseline);
  const candidate = policyResult(model.candidate);
  const projection = structuredClone(snapshot.observedState);
  projection[decision.objectReference] = {
    status: 'PROJECTED', value: candidate.endingStock > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK',
  };
  return {
    status: 'SIMULATION_ONLY', parentStateChecksum, sku: decision.sku, unit: model.unit,
    cutoffDate: model.cutoff.date, horizonDays: model.horizonDays, baseline, candidate, projection,
  };
}
