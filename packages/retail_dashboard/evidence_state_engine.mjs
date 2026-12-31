import { createHash } from 'node:crypto';

export const EVIDENCE_STATE_VERSION = '1.0.0';
export const RELEASE_STATES = Object.freeze(['CANDIDATE_OR_BLOCKED', 'BLOCKED_PREFLIGHT', 'HOLD_FOR_REVIEW']);
export const MODES = Object.freeze(['SIMULATION', 'RESEARCH', 'REAL_STORE']);

const REQUIRED = Object.freeze([
  'storeId', 'sessionId', 'sourceId', 'sourceType', 'sourceVersion', 'eventTime', 'ingestTime',
  'timezone', 'clockQuality', 'geometryVersion', 'calibrationVersion', 'lineage', 'freshness',
  'evidenceStatus', 'confidence', 'privacyClass', 'mode', 'releaseState', 'payload',
]);

const clone = value => structuredClone(value);
const deepFreeze = value => {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
};
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
};
const sha256 = value => createHash('sha256').update(typeof value === 'string' ? value : stable(value)).digest('hex');
const id = (prefix, value) => `${prefix}:${sha256(value).slice(0, 32)}`;
const asIso = (value, field) => {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new EvidenceStateError('INVALID_TIME', `${field} must be an ISO timestamp.`);
  return value;
};
const compareTime = (a, b) => String(a).localeCompare(String(b), 'en');
const compareObservation = (a, b) => compareTime(a.eventTime, b.eventTime)
  || compareTime(a.ingestTime, b.ingestTime)
  || String(a.sourceId).localeCompare(String(b.sourceId), 'en')
  || String(a.observationId).localeCompare(String(b.observationId), 'en');

export class EvidenceStateError extends Error {
  constructor(code, message, details = undefined) {
    super(message); this.name = 'EvidenceStateError'; this.code = code; this.details = details;
  }
}

function validateLineage(lineage) {
  if (!isObject(lineage) || typeof lineage.manifestId !== 'string' || typeof lineage.sourcePath !== 'string') {
    throw new EvidenceStateError('MISSING_LINEAGE', 'Observation lineage must include manifestId and sourcePath.');
  }
}

export function createObservationEnvelope(input) {
  if (!isObject(input)) throw new EvidenceStateError('INVALID_OBSERVATION', 'Observation must be an object.');
  const source = clone(input);
  for (const field of REQUIRED) {
    if (!Object.hasOwn(source, field) || source[field] === undefined || source[field] === null) {
      throw new EvidenceStateError(`MISSING_${field.toUpperCase()}`, `Observation is missing ${field}.`);
    }
  }
  for (const field of ['storeId', 'sessionId', 'sourceId', 'sourceType', 'sourceVersion', 'timezone', 'geometryVersion', 'calibrationVersion', 'privacyClass']) {
    if (typeof source[field] !== 'string' || source[field].length === 0) throw new EvidenceStateError('INVALID_OBSERVATION_FIELD', `${field} must be a non-empty string.`);
  }
  asIso(source.eventTime, 'eventTime');
  asIso(source.ingestTime, 'ingestTime');
  validateLineage(source.lineage);
  if (!MODES.includes(source.mode)) throw new EvidenceStateError('INVALID_MODE', `Unsupported mode ${source.mode}.`);
  if (!RELEASE_STATES.includes(source.releaseState)) throw new EvidenceStateError('INVALID_RELEASE_STATE', `Unsupported release state ${source.releaseState}.`);
  if (typeof source.confidence !== 'number' || source.confidence < 0 || source.confidence > 1) throw new EvidenceStateError('INVALID_CONFIDENCE', 'confidence must be between 0 and 1.');
  if (!isObject(source.freshness) || typeof source.freshness.status !== 'string') throw new EvidenceStateError('INVALID_FRESHNESS', 'freshness.status is required.');
  if (!isObject(source.clockQuality) || typeof source.clockQuality.status !== 'string') throw new EvidenceStateError('INVALID_CLOCK_QUALITY', 'clockQuality.status is required.');
  if (typeof source.evidenceStatus !== 'string') throw new EvidenceStateError('INVALID_EVIDENCE_STATUS', 'evidenceStatus is required.');
  if (!isObject(source.payload) || typeof source.payload.statePath !== 'string' || source.payload.statePath.length === 0) {
    throw new EvidenceStateError('INVALID_PAYLOAD', 'payload.statePath is required.');
  }
  if (Object.hasOwn(source, 'observationId') && typeof source.observationId !== 'string') throw new EvidenceStateError('INVALID_OBSERVATION_ID', 'observationId must be a string.');
  const canonical = { ...source };
  delete canonical.observationId;
  const observationId = id('observation', canonical);
  if (source.observationId && source.observationId !== observationId) throw new EvidenceStateError('OBSERVATION_ID_NOT_DETERMINISTIC', 'observationId does not match deterministic content.');
  return deepFreeze({ ...clone(source), observationId });
}

export function evaluateEvidence(observation) {
  const obs = createObservationEnvelope(observation);
  const gates = isObject(obs.lineage.gates) ? obs.lineage.gates : {};
  const reasons = [];
  if (obs.freshness.status === 'STALE') reasons.push('SOURCE_STALE');
  if (obs.freshness.status === 'MISSING') reasons.push('SOURCE_MISSING');
  if (obs.clockQuality.status !== 'VERIFIED') reasons.push('CLOCK_UNVERIFIED');
  if (gates.geometryAuthorized !== true) reasons.push('GEOMETRY_UNAUTHORIZED');
  if (gates.calibrationKnown !== true) reasons.push('CALIBRATION_UNKNOWN');
  if (gates.independentEvidencePresent !== true) reasons.push('INDEPENDENT_EVIDENCE_MISSING');
  if (obs.mode === 'SIMULATION' || obs.privacyClass === 'SYNTHETIC') reasons.push('SYNTHETIC_ONLY');
  if (obs.mode === 'RESEARCH') reasons.push('RESEARCH_ONLY');
  const status = reasons.includes('SOURCE_MISSING') || reasons.includes('SOURCE_STALE') ? 'BLOCKED' :
    reasons.includes('SYNTHETIC_ONLY') || reasons.includes('RESEARCH_ONLY') || reasons.length ? 'CANDIDATE' : 'VERIFIED';
  return Object.freeze({ status, reasons: Object.freeze(reasons), releaseState: status === 'VERIFIED' ? 'CANDIDATE_OR_BLOCKED' : 'CANDIDATE_OR_BLOCKED', evidenceStatus: obs.evidenceStatus });
}

function conflictRecord(statePath, observations, reasonCode) {
  return {
    conflictId: id('conflict', { statePath, observations: observations.map(item => item.observationId), reasonCode }),
    statePath,
    sourceIds: observations.map(item => item.sourceId).sort(),
    sourceVersions: observations.map(item => item.sourceVersion).sort(),
    values: observations.map(item => clone(item.payload.value)),
    eventTimes: observations.map(item => item.eventTime).sort(),
    evidenceStatuses: observations.map(item => item.evidenceStatus).sort(),
    reasonCode,
    resolutionState: 'HOLD_FOR_REVIEW',
    createdAt: observations.map(item => item.eventTime).sort()[0],
    reviewReference: `review:${id('conflict', { statePath, observations: observations.map(item => item.observationId) }).slice(9)}`,
  };
}

export function reduceObservations(input, previousSnapshot = null) {
  if (!Array.isArray(input)) throw new EvidenceStateError('INVALID_OBSERVATIONS', 'Observations must be an array.');
  const observations = input.map(createObservationEnvelope).sort(compareObservation);
  const applied = [];
  const rejected = [];
  const conflicts = [];
  const byPath = new Map();
  const byId = new Map();
  for (const observation of observations) {
    const evidence = evaluateEvidence(observation);
    const priorById = byId.get(observation.observationId);
    if (priorById) {
      if (stable(priorById) !== stable(observation)) conflicts.push(conflictRecord(observation.payload.statePath, [priorById, observation], 'DUPLICATE_OBSERVATION_CONFLICT'));
      else rejected.push({ observationId: observation.observationId, reasonCode: 'DUPLICATE_OBSERVATION' });
      continue;
    }
    byId.set(observation.observationId, observation);
    if (evidence.status === 'BLOCKED') {
      rejected.push({ observationId: observation.observationId, reasonCode: evidence.reasons.join('|') });
      continue;
    }
    const rows = byPath.get(observation.payload.statePath) ?? [];
    rows.push(observation); byPath.set(observation.payload.statePath, rows); applied.push(observation.observationId);
  }
  const observedState = {};
  for (const [statePath, rows] of byPath.entries()) {
    const values = rows.map(row => stable(row.payload.value));
    const unique = [...new Set(values)];
    const metadataChecks = [
      ['SOURCE_VERSION_MISMATCH', rows.map(row => row.sourceVersion)],
      ['GEOMETRY_VERSION_MISMATCH', rows.map(row => row.geometryVersion)],
      ['CALIBRATION_VERSION_MISMATCH', rows.map(row => row.calibrationVersion)],
      ['CLOCK_MISMATCH', rows.map(row => row.clockQuality.status)],
    ];
    const metadataConflict = metadataChecks.find(([, valuesForCheck]) => new Set(valuesForCheck).size > 1);
    if (unique.length > 1 || metadataConflict) {
      conflicts.push(conflictRecord(statePath, rows, unique.length > 1 ? 'SOURCE_VALUE_CONFLICT' : metadataConflict[0]));
      observedState[statePath] = Object.freeze({ status: 'HOLD_FOR_REVIEW', values: rows.map(row => clone(row.payload.value)), sourceReferences: rows.map(row => row.observationId) });
      continue;
    }
    const winner = rows.at(-1);
    observedState[statePath] = Object.freeze({ status: 'OBSERVED', value: clone(winner.payload.value), sourceReferences: rows.map(row => row.observationId), sourceId: winner.sourceId, evidenceStatus: winner.evidenceStatus });
  }
  const evidenceRows = observations.map(evaluateEvidence);
  const hasConflict = conflicts.length > 0;
  const snapshotBody = {
    schemaVersion: EVIDENCE_STATE_VERSION,
    storeId: observations[0]?.storeId ?? previousSnapshot?.storeId ?? null,
    sessionId: observations[0]?.sessionId ?? previousSnapshot?.sessionId ?? null,
    mode: observations[0]?.mode ?? previousSnapshot?.mode ?? 'SIMULATION',
    releaseState: hasConflict ? 'HOLD_FOR_REVIEW' : 'CANDIDATE_OR_BLOCKED',
    observedState,
    observationsApplied: [...applied].sort(),
    observationsRejected: rejected,
    conflicts,
    evidenceSummary: { status: hasConflict ? 'HOLD_FOR_REVIEW' : 'CANDIDATE', reasons: [...new Set(evidenceRows.flatMap(row => row.reasons))].sort() },
    freshnessSummary: observations.map(row => ({ sourceId: row.sourceId, status: row.freshness.status })).sort((a, b) => a.sourceId.localeCompare(b.sourceId)),
    geometrySummary: [...new Set(observations.map(row => row.geometryVersion))].sort(),
    calibrationSummary: [...new Set(observations.map(row => row.calibrationVersion))].sort(),
    lineage: observations.map(row => ({ observationId: row.observationId, sourceId: row.sourceId, manifestId: row.lineage.manifestId, sourcePath: row.lineage.sourcePath, eventTime: row.eventTime })),
  };
  const currentStateChecksum = sha256(snapshotBody.observedState);
  const previousStateChecksum = previousSnapshot?.currentStateChecksum ?? null;
  const snapshotId = id('snapshot', { ...snapshotBody, previousStateChecksum });
  return deepFreeze({ ...clone(snapshotBody), snapshotId, stateVersion: (previousSnapshot?.stateVersion ?? 0) + 1, previousStateChecksum, currentStateChecksum, decisionReferences: [], checksum: sha256({ ...snapshotBody, snapshotId, previousStateChecksum, currentStateChecksum }) });
}

export function rollbackSnapshot(snapshot, previousSnapshot = null) {
  if (!snapshot || snapshot.currentStateChecksum !== sha256(snapshot.observedState)) throw new EvidenceStateError('SNAPSHOT_CHECKSUM_INVALID', 'Cannot rollback an invalid snapshot checksum.');
  if (!previousSnapshot) return null;
  if (snapshot.previousStateChecksum !== previousSnapshot.currentStateChecksum) throw new EvidenceStateError('ROLLBACK_CHAIN_INVALID', 'Previous snapshot checksum does not match rollback chain.');
  return clone(previousSnapshot);
}

export function buildOperationalBundle(snapshot, { decisionReason = 'INVENTORY_RISK_CANDIDATE', priority = 'HIGH' } = {}) {
  const hold = snapshot.releaseState === 'HOLD_FOR_REVIEW' || snapshot.conflicts.length > 0;
  const state = hold ? 'HOLD_FOR_REVIEW' : 'CANDIDATE';
  const decisionId = id('decision', { snapshotId: snapshot.snapshotId, decisionReason, state });
  const decision = { decisionId, reasonCode: hold ? 'SOURCE_CONFLICT_HOLD_FOR_REVIEW' : decisionReason, priority, objectReference: Object.keys(snapshot.observedState)[0] ?? null, stateReference: snapshot.snapshotId, evidenceReferences: snapshot.lineage.map(item => item.observationId), sourceManifestReferences: [...new Set(snapshot.lineage.map(item => item.manifestId))].sort(), confidence: hold ? 0 : 0.5, evidenceStatus: snapshot.evidenceSummary.status, releaseState: 'CANDIDATE_OR_BLOCKED', mode: snapshot.mode, state, createdEventTime: snapshot.lineage[0]?.eventTime ?? null };
  const alert = { alertId: id('alert', { decisionId }), decisionReference: decisionId, snapshotReference: snapshot.snapshotId, lifecycle: 'OPEN', reasonCode: decision.reasonCode, evidenceStatus: decision.evidenceStatus, simulationOnly: snapshot.mode === 'SIMULATION', state };
  const workItem = { workItemId: id('work', { alertId: alert.alertId }), alertReference: alert.alertId, decisionReference: decisionId, snapshotReference: snapshot.snapshotId, priority, ownerGroup: null, status: 'OPEN', evidenceStatus: decision.evidenceStatus, simulationOnly: snapshot.mode === 'SIMULATION', replayReference: `replay:${snapshot.checksum}` };
  return deepFreeze({ decision, alert, workItem });
}

export function buildSyntheticObservations({ conflict = false, stale = false } = {}) {
  const base = { storeId: 'r12-synthetic-store', sessionId: 'state-engine-sim-v1', sourceVersion: '1.0.0', eventTime: '2026-12-01T00:00:42.000Z', ingestTime: '2026-12-01T00:00:43.000Z', timezone: 'Asia/Bangkok', clockQuality: { status: 'UNVERIFIED', reason: 'synthetic fixture clock' }, geometryVersion: 'r11-graph-v1', calibrationVersion: 'sim-calibration-v1', lineage: { manifestId: 'synthetic-state-engine-v1', sourcePath: 'fixtures/evidence-aware-state-engine.json', gates: { geometryAuthorized: true, calibrationKnown: true, independentEvidencePresent: false } }, freshness: { status: stale ? 'STALE' : 'FRESH', ageSeconds: stale ? 999 : 0 }, evidenceStatus: 'SYNTHETIC', confidence: 0.5, privacyClass: 'SYNTHETIC', mode: 'SIMULATION', releaseState: 'CANDIDATE_OR_BLOCKED' };
  return [
    { ...base, sourceId: 'inventory-sim-v1', sourceType: 'INVENTORY', payload: { statePath: 'shelf.product-essentials.stockStatus', value: 'LOW_STOCK', sku: 'VN-GAO-01' } },
    { ...base, sourceId: 'camera-sim-v1', sourceType: 'CAMERA', payload: { statePath: 'shelf.product-essentials.stockStatus', value: conflict ? 'IN_STOCK' : 'LOW_STOCK', zoneId: 'product-essentials' } },
  ];
}

export function buildSyntheticOperationalBundle(options = {}) {
  const observations = buildSyntheticObservations(options);
  const snapshot = reduceObservations(observations);
  const operational = buildOperationalBundle(snapshot);
  const first = reduceObservations(observations);
  const second = reduceObservations(observations);
  const replay = { inputChecksum: sha256(observations), observedBeforeChecksum: first.currentStateChecksum, observedAfterChecksum: first.currentStateChecksum, simulatedChecksum: second.currentStateChecksum, decisionChecksum: sha256(operational.decision), alertChecksum: sha256(operational.alert), workQueueChecksum: sha256(operational.workItem), replayChecksum: sha256({ first, second, operational }), deterministic: first.checksum === second.checksum };
  return deepFreeze({ mode: 'SIMULATION_ONLY', snapshot, ...operational, replay, observedState: clone(snapshot.observedState), simulatedState: clone(snapshot.observedState), releaseLimitation: { realDataReplay: 'NOT_RUN', groundTruthRelease: 'BLOCKED', businessImpactRelease: 'CANDIDATE_OR_BLOCKED' } });
}
