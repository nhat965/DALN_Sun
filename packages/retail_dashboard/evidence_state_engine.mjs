import { assertEvidenceData, evidenceChecksum, evidenceId, freezeEvidence, requireEvidence } from '../contracts/evidence_state.mjs';
import { buildDecisionReplenishment } from './decision_replenishment.mjs';
import { inventoryDecision, inventoryAnomalies } from './inventory_decision.mjs';
import { buildUnifiedStoreFixture } from './store_fixture.mjs';
import { makeTimeline, seek } from '../replay2d/core.mjs';
import { buildEvidenceStore, buildSyntheticObservations, syntheticSource } from './evidence_state_simulation.mjs';
import { reduceObservations, selectAction, verifySnapshot } from './evidence_state_reducer.mjs';

export {
  EVIDENCE_STATE_VERSION, EvidenceStateError, MODES, RELEASE_STATES,
  createObservationEnvelope, evaluateEvidence,
} from '../contracts/evidence_state.mjs';
export { reduceObservations, rollbackSnapshot, verifySnapshot, createRetailSession, createInventorySession, reduceInventorySignals, reduceCommercialInventory } from './evidence_state_reducer.mjs';

export { buildSyntheticObservations } from './evidence_state_simulation.mjs';

function replayId(snapshot) {
  return evidenceId('replay', { snapshotChecksum: snapshot.checksum, mode: snapshot.mode, version: snapshot.schemaVersion });
}

// A review can span shelves and change its anchor when late evidence arrives.
// Follow only linked records, keeping unrelated open reviews out of this decision.
function linkedReviews(records, statePath, support) {
  const byKey = new Map();
  for (const record of records) {
    const keys = [record.statePath, record.conflictId, ...record.observationIds];
    if (record.previousConflictId) keys.push(record.previousConflictId);
    for (const key of keys) {
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(record);
    }
  }
  const visited = new Set();
  // A reading on this shelf may also be disputed under a different anchor.
  // Start from every reading the decision cites, without adding other shelves by name.
  const pending = new Set([statePath, ...support]);
  for (const key of pending) {
    for (const record of byKey.get(key) ?? []) {
      if (visited.has(record)) continue;
      visited.add(record);
      pending.add(record.statePath).add(record.conflictId);
      if (record.previousConflictId) pending.add(record.previousConflictId);
      for (const id of record.observationIds) pending.add(id);
    }
  }
  return records.filter(record => visited.has(record));
}

export function buildOperationalBundle(snapshot) {
  verifySnapshot(snapshot);
  const action = selectAction(snapshot);
  if (!action) return freezeEvidence({ decision: null, alert: null, workItem: null });

  const { decisionId, reasonCode, state, statePath } = action;
  const hold = state === 'HOLD_FOR_REVIEW';
  const support = new Set(snapshot.observedState[statePath].sourceReferences);
  const conflicts = hold ? linkedReviews(snapshot.conflicts, statePath, support) : [];
  const involved = new Set(conflicts.flatMap(record => record.observationIds));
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
  return linkedWork(decision, location, replayId(snapshot));
}

// One alert and one work identity per decision. The research projection never
// enters selectAction, the operational queue, or the replenishment simulator.
function linkedWork(decision, location, replayReference) {
  const { decisionId, stateReference, state, evidenceStatus, reasonCode, priority } = decision;
  const links = {
    decisionReference: decisionId, snapshotReference: stateReference, ...location,
    state, evidenceStatus, simulationOnly: decision.mode === 'SIMULATION',
  };
  const alert = { alertId: evidenceId('alert', { decisionId }), ...links, lifecycle: 'OPEN', reasonCode };
  const workItem = {
    workItemId: evidenceId('work', { alertId: alert.alertId }), ...links,
    alertReference: alert.alertId, priority, ownerGroup: null, status: 'OPEN',
    replayReference,
  };
  return freezeEvidence({ decision, alert, workItem });
}

export function buildResearchBundle(frame, candidate) {
  return researchBundle(frame, candidate, null);
}

// Use the same decision -> alert -> work identity chain for each scoped shelf assessment.
export async function buildSpatialBundle(assessment) {
  const { spatialDecision } = await import('./spatial_decision.mjs');
  const { decision, explanation } = spatialDecision(assessment);
  if (!decision) return freezeEvidence({ decision, explanation, alert: null, workItem: null });
  const { storeId, floorId, zoneId, shelfId, compartmentId, sku, placementId, caseReference } = decision;
  const work = linkedWork(decision, { storeId, floorId, zoneId, shelfId, compartmentId, sku, placementId,
    caseReference }, assessment.state.replayReference);
  return freezeEvidence({ ...work, explanation });
}

export function buildInventoryBundle(state, binding, intradayScore) {
  const decision = inventoryDecision(state, binding, intradayScore);
  const anomalies = inventoryAnomalies(state, binding);
  const work = decision ? linkedWork(decision, { floorId: decision.floorId, zoneId: decision.zoneId, sku: decision.sku,
    ...(decision.commodity && { locationId: decision.locationId, commodity: decision.commodity }),
    caseReference: decision.caseReference, due: decision.due, nextReview: decision.nextReview,
    ...(binding ? { bindingId: binding.bindingId, shelfId: decision.shelfId } : {}) },
    state.replayReference) : { decision: null, alert: null, workItem: null };
  return freezeEvidence({ ...work, anomalies });
}

// Train-origin work is a separate replay projection. Keep the original
// public eval-only contract, event ids and operational queue unchanged.
export function buildAllocationBundle(frame, candidate, assignment) {
  assertEvidenceData(assignment);
  requireEvidence(assignment?.policyVersion === 'allocation-2.0.0' &&
    ['P0', 'P1', 'P2', 'P3'].includes(assignment.policy) &&
    /^[a-f0-9]{64}$/.test(assignment.protocolSha256) &&
    /^lgbm-\d\d-[a-f0-9]{16}$/.test(assignment.modelVersion) &&
    assignment.reasonCode === 'ISSUED' && assignment.budget === 10 &&
    Number.isInteger(assignment.used) && assignment.used > 0 && assignment.used <= assignment.budget &&
    assignment.before + 1 === assignment.used && assignment.remaining === assignment.budget - assignment.used &&
    Array.isArray(assignment.schedule) && assignment.schedule.length === candidate.hour - 5 &&
    assignment.schedule.every((x, i, a) => Number.isInteger(x) && x >= (a[i-1] ?? 0) && x <= 10) &&
    assignment.schedule.at(-1) >= assignment.used &&
    Number.isFinite(assignment.floor) && assignment.floor >= Math.fround(candidate.threshold) &&
    Math.fround(candidate.score) >= assignment.floor,
  'INVALID_ALLOCATION', 'Expected an admitted public research candidate.');
  return researchBundle(frame, candidate, assignment);
}

function researchBundle(frame, candidate, assignment) {
  const row = frame.observation;
  requireEvidence(row.mode === 'RESEARCH' && row.privacyClass === 'RESEARCH_AGGREGATE' &&
    row.lineage.evidenceClass === 'PUBLIC_RESEARCH_DATA' && row.releaseState === 'BLOCKED_PREFLIGHT' &&
    row.evidenceStatus === 'DIAGNOSTIC' && row.freshness.status === 'FRESH' &&
    frame.value === 'IN_STOCK' && !frame.conflicts.length && row.lineage.split === (assignment ? 'train' : 'eval') &&
    row.storeId === candidate.store && row.productId === candidate.product &&
    row.lineage.date === candidate.date && row.lineage.hour === candidate.hour &&
    candidate.horizon === 3 && candidate.hour + candidate.horizon <= 21 &&
    /^[0-9a-f]{64}$/.test(candidate.modelSha256) && Number.isFinite(candidate.score) &&
    Number.isFinite(candidate.threshold) && candidate.threshold > 0 && candidate.threshold <= 1 &&
    Math.fround(candidate.score) >= Math.fround(candidate.threshold) && candidate.score <= 1,
  'INVALID_RISK_ORIGIN', 'A research forecast needs a matching, available publisher observation.');
  const { modelSha256, threshold, score, horizon } = candidate;
  const eventType = 'STOCKOUT_RISK_CANDIDATE';
  const ruleVersion = assignment?.policyVersion ?? 'public-risk-1.0.0';
  const key = [eventType, ruleVersion, row.observationId, horizon, modelSha256];
  if (assignment) key.push(assignment.policy, assignment.protocolSha256, assignment.modelVersion);
  const eventId = evidenceId('event', key);
  const replayReference = assignment
    ? [frame.replayReference, assignment.policy, assignment.modelVersion].join(':') : frame.replayReference;
  const event = {
    eventId, eventType, storeId: row.storeId, productId: row.productId, eventTime: row.effectiveTo,
    previousState: frame.value, currentState: frame.value, sourceReferences: frame.evidenceReferences,
    evidenceStatus: 'DIAGNOSTIC', uncertainty: 'MODEL_ESTIMATE', ruleVersion,
    reasonCode: 'STOCKOUT_RISK_ABOVE_THRESHOLD', replayReference,
  };
  const location = { storeId: row.storeId, sku: row.payload.sku, queue: 'RESEARCH_ONLY', executable: false };
  const decision = {
    decisionId: evidenceId('decision', { eventId }), event, ...location,
    reasonCode: event.reasonCode, priority: score >= 0.5 ? 'HIGH' : 'REVIEW',
    state: 'DIAGNOSTIC', objectReference: row.payload.statePath, stateReference: frame.snapshotId,
    snapshotChecksum: frame.currentStateChecksum, evidenceReferences: frame.evidenceReferences,
    sourceManifestReferences: [row.lineage.manifestId], sourceReference: row.lineage.sourceReference,
    confidence: null, evidenceStatus: row.evidenceStatus, releaseState: row.releaseState,
    mode: row.mode, createdEventTime: row.effectiveTo, modelSha256, score, threshold, horizon,
    recommendation: 'REVIEW_PRODUCT_AVAILABILITY', expiresAfterHour: candidate.hour + horizon,
    expiryRule: 'FIRST_OUT_LABEL_OR_HORIZON', expectedLead: null,
  };
  if (assignment) decision.allocation = assignment;
  return linkedWork(decision, location, replayReference);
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

function requireProjection(condition) {
  requireEvidence(condition, 'INCOMPATIBLE_SIMULATION', 'The comparison is incompatible with the synthetic snapshot.');
}

function policyResult({ parameters, metrics }) {
  const { etaDays, dailyDemand, orderQuantity } = parameters;
  const { stockoutDays, lostDemandUnits, orderedUnits, endingStock, endingPendingUnits } = metrics;
  return { etaDays, dailyDemand, orderQuantity, stockoutDays, lostDemandUnits, orderedUnits, endingStock, endingPendingUnits };
}

// Only replayOnce can supply this snapshot and its canonical decision.
function simulateShelf(snapshot, decision) {
  const parentStateChecksum = snapshot.currentStateChecksum;
  if (decision?.state !== 'CANDIDATE') {
    return { status: 'WITHHELD', reasonCode: decision?.reasonCode ?? 'INSUFFICIENT_EVIDENCE', parentStateChecksum };
  }
  // The comparison always uses a fresh, local fixture. No caller-supplied commerce rows are accepted.
  const fixture = buildUnifiedStoreFixture();
  requireProjection(snapshot.mode === 'SIMULATION' && snapshot.storeId === fixture.scope.storeId &&
    snapshot.evidenceSummary.status === 'CANDIDATE' && snapshot.decisionReferences[0] === decision.decisionId &&
    snapshot.tick === syntheticSource.endSeconds && snapshot.observations.every(row =>
      row.lineage.manifestId === syntheticSource.manifestId && row.clockQuality.clockId === syntheticSource.clockId &&
      Date.parse(row.eventTime) === Date.parse(syntheticSource.epoch) + snapshot.tick * 1000) &&
    snapshot.sessionId === syntheticSource.fixtureRevision && decision.stateReference === snapshot.snapshotId &&
    decision.snapshotChecksum === snapshot.checksum && decision.floorId === fixture.scope.floorId &&
    snapshot.observedState[decision.objectReference]?.value === 'OUT_OF_STOCK');
  const model = buildDecisionReplenishment(fixture, { sku: decision.sku, etaDays: syntheticSource.scenario.etaDays });
  requireProjection(model.status === 'AVAILABLE' && model.source.provenance === 'synthetic' &&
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
  const { storeId, floorId, layoutVersion, clockId, startSeconds, endSeconds } = store.context.scope;
  const view = {
    schemaVersion: snapshot.schemaVersion, mode: 'SIMULATION_ONLY', snapshot: snapshotView(snapshot),
    scope: {
      storeId, floorId, layoutVersion, clockId, start: startSeconds, end: endSeconds,
      fixtureRevision: syntheticSource.fixtureRevision, placementRevision: syntheticSource.placementRevision,
      layoutRevision: 0,
    },
  };
  const components = {
    replayId: replayId(snapshot), timeline, snapshotChecksum: snapshot.checksum, viewChecksum: evidenceChecksum(view), inputChecksum,
    observedBeforeChecksum, observedAfterChecksum, simulatedChecksum: evidenceChecksum(simulatedState),
    decisionChecksum: evidenceChecksum(decision), alertChecksum: evidenceChecksum(alert),
    workQueueChecksum: evidenceChecksum(workItem),
  };
  const replay = { ...components, replayChecksum: evidenceChecksum({ ...components, releaseLimitation }) };
  return { ...view, observedState: snapshot.observedState, decision, alert, workItem, simulatedState, replay };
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
  return freezeEvidence({
    ...first, replay: { ...first.replay, deterministic: true, runs: 2 }, releaseLimitation,
  });
}

export function verifySyntheticReplay(bundle, options = {}) {
  assertEvidenceData(bundle);
  const rebuilt = buildSyntheticOperationalBundle(options);
  requireEvidence(evidenceChecksum(bundle) === evidenceChecksum(rebuilt),
    'REPLAY_RECEIPT_INVALID', 'Public state or replay receipt differs from the pinned synthetic input.');
  return true;
}
