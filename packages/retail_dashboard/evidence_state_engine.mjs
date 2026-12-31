import { evidenceChecksum as sha256, evidenceId as id, freezeEvidence as deepFreeze } from '../contracts/evidence_state.mjs';
import { reduceObservations, selectAction, verifySnapshot } from './evidence_state_reducer.mjs';

export {
  EVIDENCE_STATE_VERSION, EvidenceStateError, MODES, RELEASE_STATES,
  createObservationEnvelope, evaluateEvidence,
} from '../contracts/evidence_state.mjs';
export { reduceObservations, rollbackSnapshot, verifySnapshot } from './evidence_state_reducer.mjs';

const clone = value => structuredClone(value);

export function buildOperationalBundle(snapshot, { decisionReason = 'INVENTORY_RISK_CANDIDATE', priority = 'HIGH' } = {}) {
  verifySnapshot(snapshot);
  const action = selectAction(snapshot);
  if (!action) return deepFreeze({ decision: null, alert: null, workItem: null });
  const hold = snapshot.releaseState === 'HOLD_FOR_REVIEW' || snapshot.conflicts.length > 0;
  const state = hold ? 'HOLD_FOR_REVIEW' : 'CANDIDATE';
  const { decisionId } = action;
  const decision = { decisionId, reasonCode: hold ? 'SOURCE_CONFLICT_HOLD_FOR_REVIEW' : decisionReason, priority, objectReference: action.statePath, stateReference: snapshot.snapshotId, evidenceReferences: snapshot.lineage.map(item => item.observationId), sourceManifestReferences: [...new Set(snapshot.lineage.map(item => item.manifestId))].sort(), confidence: hold ? 0 : 0.5, evidenceStatus: snapshot.evidenceSummary.status, releaseState: snapshot.releaseState, mode: snapshot.mode, state, createdEventTime: snapshot.lineage[0]?.eventTime ?? null };
  const alert = { alertId: id('alert', { decisionId }), decisionReference: decisionId, snapshotReference: snapshot.snapshotId, lifecycle: 'OPEN', reasonCode: decision.reasonCode, evidenceStatus: decision.evidenceStatus, simulationOnly: snapshot.mode === 'SIMULATION', state };
  const workItem = { workItemId: id('work', { alertId: alert.alertId }), alertReference: alert.alertId, decisionReference: decisionId, snapshotReference: snapshot.snapshotId, priority, ownerGroup: null, status: 'OPEN', evidenceStatus: decision.evidenceStatus, simulationOnly: snapshot.mode === 'SIMULATION', replayReference: `replay:${snapshot.checksum}` };
  return deepFreeze({ decision, alert, workItem });
}

export function buildSyntheticObservations({ conflict = false, stale = false } = {}) {
  const base = { storeId: 'r12-synthetic-store', sessionId: 'state-engine-sim-v1', sourceVersion: '1.0.0', eventTime: '2026-12-01T00:00:42.000Z', ingestTime: '2026-12-01T00:00:43.000Z', timezone: 'Asia/Bangkok', clockQuality: { status: 'SIMULATED', clockId: 'sim-clock-v1' }, geometryVersion: 'r11-graph-v1', calibrationVersion: 'sim-calibration-v1', lineage: { manifestId: 'synthetic-state-engine-v1', sourcePath: 'packages/retail_dashboard/evidence_state_engine.mjs', gates: { privacyReviewed: true, geometryAuthorized: true, calibrationKnown: true, independentEvidencePresent: false } }, freshness: { status: stale ? 'STALE' : 'FRESH', ageSeconds: stale ? 999 : 1, maxAgeSeconds: 60 }, evidenceStatus: 'SYNTHETIC', confidence: 0.5, privacyClass: 'SYNTHETIC', mode: 'SIMULATION', releaseState: 'CANDIDATE_OR_BLOCKED' };
  return [
    { ...base, sourceId: 'inventory-sim-v1', sourceType: 'INVENTORY', payload: { statePath: 'shelf.product-essentials.stockStatus', value: 'LOW_STOCK', sku: 'VN-GAO-01', floorId: 'floor-main', zoneId: 'product-essentials' } },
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
  const { observations: history, ...publicSnapshot } = snapshot;
  return deepFreeze({ mode: 'SIMULATION_ONLY', snapshot: publicSnapshot, ...operational, replay, observedState: clone(snapshot.observedState), simulatedState: clone(snapshot.observedState), releaseLimitation: { realDataReplay: 'NOT_RUN', groundTruthRelease: 'BLOCKED', businessImpactRelease: 'CANDIDATE_OR_BLOCKED' } });
}
