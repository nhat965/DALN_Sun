import { evidenceChecksum as sha256, evidenceId as id, freezeEvidence as deepFreeze } from '../contracts/evidence_state.mjs';
import { reduceObservations, selectAction, verifySnapshot } from './evidence_state_reducer.mjs';

export {
  EVIDENCE_STATE_VERSION, EvidenceStateError, MODES, RELEASE_STATES,
  createObservationEnvelope, evaluateEvidence,
} from '../contracts/evidence_state.mjs';
export { reduceObservations, rollbackSnapshot, verifySnapshot } from './evidence_state_reducer.mjs';

import { buildSyntheticObservations } from './evidence_state_simulation.mjs';
export { buildSyntheticObservations } from './evidence_state_simulation.mjs';

function replayId(snapshot) {
  return id('replay', { snapshotChecksum: snapshot.checksum, mode: snapshot.mode, version: snapshot.schemaVersion });
}

export function buildOperationalBundle(snapshot) {
  verifySnapshot(snapshot);
  const action = selectAction(snapshot);
  if (!action) return deepFreeze({ decision: null, alert: null, workItem: null });

  const { decisionId, reasonCode, state, statePath } = action;
  const hold = state === 'HOLD_FOR_REVIEW';
  const conflicts = snapshot.conflicts.filter(record => record.statePath === statePath);
  const involved = new Set(conflicts.flatMap(record => record.observationIds));
  const rows = snapshot.observations.filter(row => row.payload.statePath === statePath || involved.has(row.observationId));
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
  const alert = { alertId: id('alert', { decisionId }), ...links, lifecycle: 'OPEN', reasonCode };
  const workItem = {
    workItemId: id('work', { alertId: alert.alertId }), ...links,
    alertReference: alert.alertId, priority, ownerGroup: null, status: 'OPEN',
    replayReference: replayId(snapshot),
  };
  return deepFreeze({ decision, alert, workItem });
}

export function buildSyntheticOperationalBundle(options = {}, store) {
  const observations = buildSyntheticObservations(options, store);
  const snapshot = reduceObservations(observations);
  const operational = buildOperationalBundle(snapshot);
  const first = reduceObservations(observations);
  const second = reduceObservations(observations);
  const replay = { inputChecksum: sha256(observations), observedBeforeChecksum: first.currentStateChecksum, observedAfterChecksum: first.currentStateChecksum, simulatedChecksum: second.currentStateChecksum, decisionChecksum: sha256(operational.decision), alertChecksum: sha256(operational.alert), workQueueChecksum: sha256(operational.workItem), replayChecksum: sha256({ first, second, operational }), deterministic: first.checksum === second.checksum };
  const { observations: history, ...publicSnapshot } = snapshot;
  return deepFreeze({ mode: 'SIMULATION_ONLY', snapshot: publicSnapshot, ...operational, replay, observedState: structuredClone(snapshot.observedState), simulatedState: structuredClone(snapshot.observedState), releaseLimitation: { realDataReplay: 'NOT_RUN', groundTruthRelease: 'BLOCKED', businessImpactRelease: 'CANDIDATE_OR_BLOCKED' } });
}
