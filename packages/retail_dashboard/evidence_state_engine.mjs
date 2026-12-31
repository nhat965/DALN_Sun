import { assertEvidenceData, evidenceChecksum, evidenceId, freezeEvidence, requireEvidence } from '../contracts/evidence_state.mjs';
import { makeTimeline, seek } from '../replay2d/core.mjs';
import { buildEvidenceStore, buildSyntheticObservations, simulateShelf, syntheticSource } from './evidence_state_simulation.mjs';
import { reduceObservations, selectAction, verifySnapshot } from './evidence_state_reducer.mjs';

export {
  EVIDENCE_STATE_VERSION, EvidenceStateError, MODES, RELEASE_STATES,
  createObservationEnvelope, evaluateEvidence,
} from '../contracts/evidence_state.mjs';
export { reduceObservations, rollbackSnapshot, verifySnapshot } from './evidence_state_reducer.mjs';

export { buildSyntheticObservations } from './evidence_state_simulation.mjs';

function replayId(snapshot) {
  return evidenceId('replay', { snapshotChecksum: snapshot.checksum, mode: snapshot.mode, version: snapshot.schemaVersion });
}

export function buildOperationalBundle(snapshot) {
  verifySnapshot(snapshot);
  const action = selectAction(snapshot);
  if (!action) return freezeEvidence({ decision: null, alert: null, workItem: null });

  const { decisionId, reasonCode, state, statePath } = action;
  const hold = state === 'HOLD_FOR_REVIEW';
  const conflicts = snapshot.conflicts.filter(record => record.statePath === statePath);
  const involved = new Set(conflicts.flatMap(record => record.observationIds));
  const support = new Set(snapshot.observedState[statePath].sourceReferences);
  const rows = snapshot.observations.filter(row => support.has(row.observationId) || involved.has(row.observationId));
  const unanimous = key => {
    const values = new Set(rows.map(row => row.payload[key]));
    return values.size === 1 ? rows[0].payload[key] ?? null : null;
  };
  const location = { floorId: unanimous('floorId'), zoneId: unanimous('zoneId'), sku: unanimous('sku') };
  const evidenceStatus = snapshot.evidenceSummary.status;
  const priority = hold ? 'REVIEW' : 'HIGH';
  const decision = {
    decisionId, reasonCode, priority, state, objectReference: statePath, ...location,
    stateReference: snapshot.snapshotId, snapshotChecksum: snapshot.checksum,
    evidenceReferences: rows.map(row => row.observationId),
    sourceManifestReferences: [...new Set(rows.map(row => row.lineage.manifestId))].sort(),
    reviewReferences: conflicts.map(record => record.reviewReference),
    confidence: hold ? 0 : Math.min(...rows.map(row => row.confidence)),
    evidenceStatus, releaseState: snapshot.releaseState, mode: snapshot.mode, createdEventTime: rows.at(-1).eventTime,
  };
  const links = {
    decisionReference: decisionId, snapshotReference: snapshot.snapshotId, ...location,
    state, evidenceStatus, simulationOnly: snapshot.mode === 'SIMULATION',
  };
  const alert = { alertId: evidenceId('alert', { decisionId }), ...links, lifecycle: 'OPEN', reasonCode };
  const workItem = {
    workItemId: evidenceId('work', { alertId: alert.alertId }), ...links,
    alertReference: alert.alertId, priority, ownerGroup: null, status: 'OPEN',
    replayReference: replayId(snapshot),
  };
  return freezeEvidence({ decision, alert, workItem });
}

const releaseLimitation = Object.freeze({
  realDataReplay: 'NOT_RUN', groundTruthRelease: 'BLOCKED', businessImpactRelease: 'CANDIDATE_OR_BLOCKED',
});

// The fixture supplies an aggregate at the window boundary, not one frame per forecast day.
function replayTimeline(snapshot) {
  if (!snapshot.observations.length) return null;
  const entries = snapshot.observations.map(row => ({
    timeline_id: row.clockQuality.clockId, frame: row.tick,
    scope: { storeId: row.storeId, sessionId: row.sessionId, geometryVersion: row.geometryVersion,
      calibrationVersion: row.calibrationVersion, floorId: row.payload.floorId },
  }));
  return seek(makeTimeline('SYNTHETIC', entries), snapshot.tick);
}

function replayOnce(options, store) {
  const observations = buildSyntheticObservations(options, store);
  const snapshot = reduceObservations(observations);
  const timeline = replayTimeline(snapshot);
  const inputChecksum = evidenceChecksum({ source: syntheticSource, observations: snapshot.observations });
  const observedBeforeChecksum = evidenceChecksum(snapshot.observedState);
  const { decision, alert, workItem } = buildOperationalBundle(snapshot);
  const simulatedState = simulateShelf(snapshot, decision);
  const observedAfterChecksum = evidenceChecksum(snapshot.observedState);
  requireEvidence(observedBeforeChecksum === observedAfterChecksum && observedBeforeChecksum === snapshot.currentStateChecksum,
    'OBSERVED_MUTATION', 'Simulation changed observed state.');
  const components = {
    replayId: replayId(snapshot), timeline, snapshotChecksum: snapshot.checksum, inputChecksum,
    observedBeforeChecksum, observedAfterChecksum, simulatedChecksum: evidenceChecksum(simulatedState),
    decisionChecksum: evidenceChecksum(decision), alertChecksum: evidenceChecksum(alert),
    workQueueChecksum: evidenceChecksum(workItem),
  };
  const replay = { ...components, replayChecksum: evidenceChecksum({ ...components, releaseLimitation }) };
  return { snapshot, decision, alert, workItem, simulatedState, replay };
}

function snapshotView(snapshot) {
  const {
    snapshotId, stateVersion, storeId, sessionId, tick, releaseState, observationsApplied, observationsRejected,
    evidenceSummary, freshnessSummary, clockSummary, geometrySummary, calibrationSummary, conflicts, lineage,
    previousSnapshotChecksum, previousStateChecksum, currentStateChecksum, decisionReferences, checksum,
  } = snapshot;
  return {
    snapshotId, stateVersion, storeId, sessionId, ...(tick !== undefined && { tick }), releaseState,
    observationsApplied, observationsRejected, evidenceSummary, freshnessSummary, clockSummary, geometrySummary,
    calibrationSummary, conflicts, lineage, previousSnapshotChecksum, previousStateChecksum, currentStateChecksum,
    decisionReferences, checksum,
  };
}

export function buildSyntheticOperationalBundle(options = {}, store = buildEvidenceStore()) {
  const first = replayOnce(options, store);
  const second = replayOnce(options, store);
  requireEvidence(evidenceChecksum(first.replay) === evidenceChecksum(second.replay),
    'REPLAY_MISMATCH', 'Replay outputs disagree. No result released.');
  const { snapshot, decision, alert, workItem, simulatedState, replay } = first;
  const { storeId, floorId, layoutVersion, clockId, startSeconds, endSeconds } = store.context.scope;
  return freezeEvidence({
    schemaVersion: snapshot.schemaVersion, mode: 'SIMULATION_ONLY', snapshot: snapshotView(snapshot),
    scope: {
      storeId, floorId, layoutVersion, clockId, start: startSeconds, end: endSeconds,
      fixtureRevision: syntheticSource.fixtureRevision, placementRevision: syntheticSource.placementRevision,
      layoutRevision: 0,
    },
    observedState: snapshot.observedState, simulatedState, decision, alert, workItem,
    replay: { ...replay, deterministic: true, runs: 2 }, releaseLimitation,
  });
}

export function verifySyntheticReplay(bundle, options = {}) {
  assertEvidenceData(bundle);
  const rebuilt = buildSyntheticOperationalBundle(options);
  requireEvidence(evidenceChecksum(bundle) === evidenceChecksum(rebuilt),
    'REPLAY_RECEIPT_INVALID', 'Public state or replay receipt differs from the pinned synthetic input.');
  return true;
}
