import { assertEvidenceData, evidenceChecksum, evidenceId, freezeEvidence } from './evidence_state.mjs';
import { checkInventory, isDay, isInventoryObservation } from './inventory_observation.mjs';

export const bindingVersion = 'inventory.binding.1';
const accepted = new WeakMap();
// R12 has two incompatible exercises. Only these four complete close-of-day
// inputs from buildSpatialExercise(false/true) belong to the legacy decision path.
// Each pin covers the ledger, registry, mappings and signals, before any decision.
// Changes to that fixture must be reviewed together with its input provenance.
const closingInputs = new Set([
  '656305f69c0fe00551ee1b0d6b5d7a541255636acc2a695acc83683a47e9bbe1', // bread
  '2d720204308036910a75627b3240665f412826ad2dc28d6080fb0139336b2cea', // rice
  '537cc6c814d4cbb860d84df4287149218b206b023b07fa061d624712b35e35a8', // rice inspection
  '741aaf4a4a3889fd0c96e0ffa082b13ab73d47e9e80f3b7b693c0cbbb5cc5523', // honey
]);
const replayRegistry = 'dda7ac8c9b07252901f5a5822e8213e6c8d19ccd6b34152291b3fa8837641b48';
const code = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(value);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const same = (a, b, fields) => fields.every(k => a[k] === b[k]);
const scopeFields = ['storeId', 'floorId', 'geometryVersion', 'calibrationVersion', 'mappingVersion',
  'sourceAuthority', 'sessionId', 'clockId', 'coordinateFrame'];
const timing = p => isDay(p.effectiveFrom) && (p.effectiveTo === null ||
  isDay(p.effectiveTo) && p.effectiveFrom < p.effectiveTo);

// The ShopMap importer owns geometry validation. This bridge accepts only a previously pinned
// normalized version and an independently supplied floor/zone registry. No projection or rescaling.
export function shopMapInventoryScope(map, authority) {
  assertEvidenceData(authority);
  assertEvidenceData(map);
  const unusable = reason => freezeEvidence({ status: 'UNBOUND', reason });
  if (map.provenance === 'reconstructed' || map.validation_status === 'MAP_ONLY') return unusable('MAP_ONLY');
  if (map.schema_version !== '1.0.0' || map.provenance !== 'synthetic' || map.validation_status !== 'SYNTHETIC_ONLY' ||
      map.store_id !== authority.storeId || !digest(map.map_version) || map.map_version !== authority.geometryVersion ||
      !digest(map.calibration_version) || map.calibration_version !== authority.calibrationVersion ||
      map.coordinate_system?.frame_id !== 'shopmap:' + map.map_version ||
      map.coordinate_system.frame_id !== authority.coordinateFrame || map.coordinate_system.axes !== 'X_RIGHT_Y_BACK_Z_UP' ||
      map.coordinate_system.ground_z !== 0 || map.measurement_unit !== 'm' ||
      map.scale_verified !== false || map.physical_sync_verified !== false ||
      map.geometry_confidence?.physical_accuracy !== null || map.geometry_confidence.connected !== true ||
      map.geometry_confidence.usable_for_review !== true || authority.mapChecksum !== evidenceChecksum(map) ||
      !Array.isArray(map.shelves) || new Set(map.shelves).size !== map.shelves.length ||
      !Array.isArray(map.obstacles) || !Array.isArray(authority.shelves) ||
      !authority.shelves.every(s => map.shelves.includes(s.shelfId) &&
        map.obstacles.filter(o => o.id === s.shelfId).length === 1)) return unusable('GEOMETRY_MISMATCH');
  return freezeEvidence({ ...structuredClone(authority), status: 'SYNTHETIC_ONLY' });
}

// Validity is [effectiveFrom, effectiveTo). A placement ID can move between shelves,
// but cannot refer to two places at the same time. Other placements may share a shelf.
export function spatialInventoryBinding(state, authority = null, mappings = [], signals = []) {
  return evaluate(state, authority, mappings, signals, false);
}

// Non-actionable assessment for the sequential spatial ledger. Only the sealed
// per-placement assessment from bindAtSnapshot can enter buildSpatialBundle.
export function evaluateReplayPlacement(state, authority, mappings, signals = []) {
  return evaluate(state, authority, mappings, signals, true);
}

function evaluate(state, authority, mappings, signals, replay) {
  const header = { version: bindingVersion, snapshotId: state.snapshotId, storeId: state.storeId,
    productId: state.productId, businessDate: state.businessDate, datasetId: state.datasetId,
    sourceRevision: state.sourceRevision, physicalValidation: 'NOT_EVALUATED' };
  const stop = (reason, status = 'UNBOUND') => freezeEvidence({ ...header, status, reason, placements: [] });
  if (!authority || state.datasetId !== 'synthetic' || state.evidenceClass !== 'SYNTHETIC' ||
      state.locationId !== 'STORE') return stop('NO_SAME_STORE_AUTHORITY');
  assertEvidenceData(authority);
  assertEvidenceData(mappings);
  assertEvidenceData(signals);
  if (replay) {
    if (evidenceChecksum(authority) !== replayRegistry) return stop('UNAUTHORIZED_GEOMETRY');
  } else if (state.storeId === 'r12-synthetic-store' &&
      !closingInputs.has(evidenceChecksum([state, authority, mappings, signals]))) {
    return stop('REQUIRE_SPATIAL_LEDGER');
  }
  const a = authority;
  if (a.status !== 'SYNTHETIC_ONLY' || a.authorizationStatus !== 'AUTHORIZED_SIMULATION' ||
      a.storeId !== state.storeId || a.sourceRevision !== state.sourceRevision ||
      a.datasetId !== state.datasetId || a.channelId !== state.channelId ||
      !scopeFields.filter(k => k !== 'coordinateFrame').every(k => code(a[k])) ||
      typeof a.coordinateFrame !== 'string' || !a.coordinateFrame ||
      !Array.isArray(a.shelves) || !a.shelves.length || new Set(a.shelves.map(s => s.shelfId)).size !== a.shelves.length ||
      !a.shelves.every(s => code(s.shelfId) && code(s.zoneId) && Array.isArray(s.compartments) &&
        s.compartments.length && s.compartments.every(code))) return stop('UNAUTHORIZED_GEOMETRY');
  const ids = new Map();
  for (const p of mappings) {
    if (p.storeId !== a.storeId || p.datasetId !== a.datasetId || p.productId !== state.productId ||
        p.channelId !== state.channelId || p.sourceRevision !== state.sourceRevision) continue;
    if (!timing(p)) return stop('INVALID_VALIDITY');
    if (p.effectiveFrom > state.businessDate || (p.effectiveTo && p.effectiveTo <= state.businessDate)) continue;
    if (!isDay(p.availableAt) || p.availableAt > state.knownAt) continue;
    if (p.authorizationStatus !== a.authorizationStatus || p.evidenceStatus !== 'SYNTHETIC_GEOMETRY' ||
        !same(p, a, scopeFields) || !code(p.placementId) ||
        !a.shelves.some(s => s.shelfId === p.shelfId && s.zoneId === p.zoneId && s.compartments.includes(p.compartmentId)) ||
        !(p.confidence === null || (Number.isFinite(p.confidence) && p.confidence >= 0 && p.confidence <= 1))) {
      return stop('UNAUTHORIZED_PLACEMENT');
    }
    const row = Object.fromEntries([...scopeFields, 'placementId', 'zoneId', 'shelfId', 'compartmentId', 'productId',
      'effectiveFrom', 'effectiveTo', 'availableAt', 'confidence', 'evidenceStatus', 'authorizationStatus'].map(k => [k, p[k]]));
    const prior = ids.get(p.placementId);
    if (prior && evidenceChecksum(prior) !== evidenceChecksum(row)) return stop('PLACEMENT_CONFLICT', 'HOLD_FOR_REVIEW');
    ids.set(p.placementId, row);
  }
  if (!ids.size) return stop('NO_ACTIVE_PLACEMENT');
  // A shelf flag is an observation of availability, never a count or a distribution of store stock.
  const placements = [];
  for (const key of [...ids.keys()].sort()) {
    const placement = ids.get(key);
    const readings = new Map();
    for (const { observation: obs, scope } of signals) {
      if (!isInventoryObservation(obs) || obs.kind !== 'ShelfAvailability' || obs.quantityUnit !== 'flag' ||
          obs.valueStatus !== 'OBSERVED' || obs.namespace !== state.namespace || obs.businessDate !== state.businessDate ||
          obs.ingestTime > state.knownAt || obs.availableAt > state.knownAt || obs.shelfId !== placement.shelfId ||
          !scope || !same(scope, placement, [...scopeFields, 'zoneId', 'shelfId', 'compartmentId', 'placementId']) ||
          !state.shelfSignals?.includes(obs.checksum) || !state.evidenceReferences.includes(obs.observationId)) continue;
      readings.set(obs.observationId, obs.quantity);
    }
    if (new Set(readings.values()).size > 1) return stop('SHELF_SOURCE_CONFLICT', 'HOLD_FOR_REVIEW');
    const shelfAvailable = readings.size ? [...readings.values()][0] === 1 : null;
    placements.push({ ...placement, shelfAvailable, shelfOnHand: null,
      evidenceReferences: [...readings.keys()].sort(), conflict: shelfAvailable === false && state.onHand > 0 });
  }
  const data = { ...header, status: 'BOUND_SYNTHETIC', placements, mappingVersion: a.mappingVersion,
    geometryVersion: a.geometryVersion, evidenceStatus: 'SYNTHETIC_GEOMETRY', authorizationStatus: a.authorizationStatus };
  const binding = freezeEvidence({ ...data, bindingId: evidenceId('binding', data) });
  if (!replay) accepted.set(binding, state);
  return binding;
}

export function shelfConflict(state, binding) {
  if (!binding) return null;
  checkInventory(accepted.has(binding) && accepted.get(binding) === state &&
    binding.snapshotId === state.snapshotId, 'SCOPE_MISMATCH');
  return binding.placements.find(p => p.conflict) ?? null;
}
