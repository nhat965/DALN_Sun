import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { buildOperationalScenarios } from './operational_scenarios.mjs';
import { buildUnifiedStoreFixture } from './store_fixture.mjs';
import { buildSyntheticStoreProjection } from './store_projection.mjs';
import { readRetailSales } from './retail_sales.mjs';

export const verticalSliceVersion = 'smartstore-operational-vertical-slice-1.0.0';
export const verticalScenarioId = 'inventory-policy-v1';

function stable(value) {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

export function sha256(value) {
  return createHash('sha256').update(typeof value === 'string' ? value : stable(value)).digest('hex');
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

function inputOf(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      Object.keys(options).some(key => !['sourceStatus', 'freshness', 'conflict', 'scenarioId',
        'zoneChecksum', 'balanceChecksum', 'policyChecksum'].includes(key)) ||
      ('scenarioId' in options && options.scenarioId !== verticalScenarioId)) {
    throw new TypeError('VERTICAL_SLICE_MALFORMED');
  }
  const { sourceStatus = 'AVAILABLE', freshness = 'FRESH', conflict = false } = options;
  if (!['AVAILABLE', 'UNAVAILABLE'].includes(sourceStatus)) throw new TypeError('VERTICAL_SLICE_SOURCE_STATUS');
  if (!['FRESH', 'STALE'].includes(freshness)) throw new TypeError('VERTICAL_SLICE_FRESHNESS');
  if (typeof conflict !== 'boolean') throw new TypeError('VERTICAL_SLICE_CONFLICT');
  return { scenarioId: verticalScenarioId, sourceStatus, freshness, conflict };
}

function blocked(input, reason) {
  const inputChecksum = sha256(input);
  return { schemaVersion: verticalSliceVersion, mode: 'SIMULATION', simulationOnly: true, status: 'BLOCKED',
    scenarioId: input.scenarioId, input, inputChecksum, source: { status: input.sourceStatus, provenance: 'synthetic', reason },
    observed: null, simulated: null, decision: null, alert: null, workQueue: { items: [] },
    businessImpact: { level: 'blocked', releaseStatus: 'CANDIDATE_OR_BLOCKED', evidenceStatus: 'blocked', explanation: reason },
    replay: { deterministic: false, runs: 1, inputChecksum, outputChecksum: sha256({ inputChecksum, status: 'BLOCKED', reason }),
      observedStateChecksumBefore: null, observedStateChecksumAfter: null, simulatedStateChecksum: null,
      scenarioId: input.scenarioId },
    limitation: 'SIMULATION_ONLY. Chưa đủ bằng chứng để mở việc kiểm tra kệ.' };
}

// SS-05 supplies one closing balance. Journey frames and the policy's separate daily clock
// cannot establish inventory at an earlier instant.
function buildReplay(fixture) {
  const { startSeconds: start, endSeconds: end } = fixture.scope;
  const { inventory } = readRetailSales(fixture, { start, end });
  if (inventory.status !== 'AVAILABLE' || inventory.throughSeconds !== end) return null;
  const placements = new Map(fixture.placements.map(row => [row.sku, row.zoneId]));
  const balance = inventory.rows.map(row => ({
    objectId: row.sku, objectType: 'SHELF_INVENTORY', zoneId: placements.get(row.sku),
    currentValue: { onHand: row.onHandUnits, threshold: null, status: row.status },
  })).sort((a, b) => a.objectId < b.objectId ? -1 : a.objectId > b.objectId ? 1 : 0);
  return { frameIndex: 0, startSeconds: start, throughSeconds: end, balance };
}

// The catalog has no location field. Only the same fixture's effective placement can locate a SKU.
function operationalZone(fixture, target, lineage) {
  const { scope, layout } = fixture;
  const projection = buildSyntheticStoreProjection(layout);
  const location = layout.zones.find(zone => zone.id === target.zoneId && zone.kind === 'product');
  if (!location || projection.scope.siteId !== scope.storeId || projection.scope.floorId !== scope.floorId ||
      projection.scope.layoutVersion !== scope.layoutVersion || projection.scope.unit !== layout.coordinateUnit) {
    throw new TypeError('VERTICAL_SLICE_ZONE_SCOPE');
  }
  return {
    zoneId: location.id, label: location.label, vertices: structuredClone(location.vertices),
    storeId: scope.storeId, floorId: scope.floorId, sessionId: lineage.sessionId,
    geometryVersion: scope.layoutVersion, calibrationVersion: lineage.calibrationVersion,
    calibrationRefs: projection.cameras.map(camera => camera.calibrationRef),
    coordinateFrame: projection.scope.coordinateFrame, coordinateUnit: projection.scope.unit,
    provenance: 'synthetic', simulationOnly: true, physicalScaleVerified: false, physicalClockVerified: false,
  };
}

function buildAvailable(input) {
  const fixture = buildUnifiedStoreFixture();
  const replay = buildReplay(fixture);
  if (!replay) return blocked(input, 'INVENTORY_BALANCE_UNAVAILABLE');
  const scenario = buildOperationalScenarios().inventory;
  const scope = fixture.scope;
  const lineage = { source: 'retail_dashboard.operational_vertical_slice', schemaVersion: verticalSliceVersion,
    provenance: 'synthetic', sourceId: 'retail_dashboard.synthetic_fixture', sourceVersion: 'store_fixture-v1',
    replaySource: 'operational_vertical_slice.mjs#buildReplay', scenarioSource: 'operational_scenarios.mjs', storeId: scope.storeId,
    balanceSource: 'retail_sales.mjs#readRetailSales', balanceWindow: [replay.startSeconds, replay.throughSeconds],
    geometrySource: 'store_fixture.mjs#buildUnifiedStoreFixture', calibrationSource: 'store_projection.mjs#buildSyntheticStoreProjection',
    sessionId: `${scope.storeId}:retail-replay-v1`, geometryVersion: scope.layoutVersion,
    calibrationVersion: 'synthetic-calibration-v1', clockId: scope.clockId };
  const hold = input.conflict || input.freshness === 'STALE';
  const evidenceStatus = hold ? 'blocked' : 'diagnostic';
  const reasonCode = input.conflict ? 'SOURCE_CONFLICT' : hold ? 'STALE_SOURCE' : 'INVENTORY_RISK_CANDIDATE';
  const entities = replay.balance.map(row => ({
    ...row, previousValue: null, evidenceStatus, confidence: null,
    sourceLineage: { ...lineage, sourceId: 'R12_SYNTHETIC_WINDOW_BALANCE' },
  }));
  const target = entities.find(row => row.currentValue.status === 'STOCKOUT') ??
    entities.find(row => row.currentValue.status === 'LOW_STOCK');
  if (!target) return blocked(input, 'NO_INVENTORY_RISK_CANDIDATE');
  const zone = operationalZone(fixture, target, lineage);
  const replayInput = { ...input, zoneChecksum: sha256(zone), balanceChecksum: sha256(replay),
    policyChecksum: sha256(scenario) };
  const conflictState = input.conflict ? [{ conflictId: 'conflict-' + target.objectId, objectId: target.objectId,
    resolutionPolicy: 'HOLD_FOR_REVIEW', reason: 'Synthetic source conflict', evidenceStatus: 'blocked' }] : [];
  const observed = { schemaVersion: 'store-operational-state-1.0.0', snapshotId: 'snapshot-' +
      sha256([lineage, input, replayInput.balanceChecksum, replayInput.zoneChecksum]).slice(0, 24),
    mode: 'SIMULATION', simulationOnly: true,
    storeId: scope.storeId, sessionId: lineage.sessionId, sourceId: lineage.sourceId, sourceVersion: lineage.sourceVersion,
    eventTime: replay.throughSeconds, ingestTime: replay.throughSeconds, timezone: 'UTC', clockQuality: 'SYNTHETIC',
    geometryVersion: scope.layoutVersion, calibrationVersion: lineage.calibrationVersion, lineage, zone,
    freshness: input.freshness, evidenceStatus, confidence: null, privacyClass: 'SYNTHETIC_AGGREGATE',
    status: 'NEEDS_REVIEW', entities, conflicts: conflictState, operationalState: {
      inventoryRisk: hold ? 'HOLD_FOR_REVIEW' : 'CANDIDATE', targetObjectId: target.objectId },
    transitionReason: reasonCode, replayFrameCount: 1 };
  const observedStateChecksumBefore = sha256(observed);
  const decisionId = 'decision-' + sha256([observed.snapshotId, target.objectId, verticalScenarioId]).slice(0, 24);
  const decision = { decisionId, scenarioId: verticalScenarioId, objectReference: target.objectId, mode: 'SIMULATION',
    state: observed.operationalState.inventoryRisk, reasonCode, severity: 'REVENUE_IMPACT',
    evidenceReferences: [observed.snapshotId, replayInput.balanceChecksum, replayInput.zoneChecksum], evidenceStatus,
    basis: { source: target.sourceLineage.sourceId, throughSeconds: replay.throughSeconds,
      status: target.currentValue.status, onHand: target.currentValue.onHand },
    confidence: null, createdEventTime: observed.eventTime, releaseState: 'CANDIDATE_OR_BLOCKED', simulationOnly: true };
  const action = input.conflict ? 'Đối chiếu nguồn đang xung đột trước khi xử lý.' :
    hold ? 'Chờ nguồn cập nhật trước khi xử lý.' : 'Kiểm tra kệ và đối chiếu số dư mô phỏng.';
  const alert = { schemaVersion: 'smartstore-alert-1.0.0', alertId: 'alert-' + sha256([decisionId, reasonCode]).slice(0, 24),
    storeId: scope.storeId, zoneId: target.zoneId, objectId: target.objectId, eventType: 'INVENTORY_RISK_CANDIDATE',
    severity: decision.severity, businessImpact: 'Chưa xác minh tác động kinh doanh.',
    suggestedAction: action, currentStatus: hold ? 'HOLD_FOR_REVIEW' : 'OPEN',
    evidenceStatus, simulationOnly: true, decisionId, stateSnapshotId: observed.snapshotId, reasonCode, sourceLineage: lineage };
  const workItem = { workItemId: 'work-' + sha256(alert.alertId).slice(0, 24), alertId: alert.alertId, decisionId,
    stateSnapshotId: observed.snapshotId, storeId: scope.storeId, zoneId: target.zoneId, priority: decision.severity,
    status: alert.currentStatus, ownerGroup: 'STORE_OPERATIONS', createdTime: observed.eventTime,
    dueTime: observed.eventTime + 900, evidenceStatus, simulationOnly: true, resolution: null, journalReference: null,
    replayReference: `frame:${replay.frameIndex}` };
  const simulated = structuredClone(observed);
  simulated.snapshotId = 'simulated-' + observed.snapshotId;
  simulated.simulation = { label: 'SIMULATION_ONLY', policyOnly: true };
  if (!hold) {
    const baseline = scenario.alternatives.find(row => row.id === scenario.baselineId);
    const alternative = scenario.alternatives.find(row => row.id !== scenario.baselineId);
    if (!baseline || !alternative) throw new TypeError('VERTICAL_SLICE_POLICY_MISSING');
    simulated.operationalState = { ...observed.operationalState, inventoryRisk: 'SIMULATED_REPLENISHMENT_PROPOSAL',
      baselinePolicy: baseline.id, alternativePolicy: alternative.id };
    Object.assign(simulated.simulation, { baselinePolicy: baseline.id, alternativePolicy: alternative.id,
      baselineMetrics: baseline.metrics, alternativeMetrics: alternative.metrics });
  }
  const businessImpact = { impactId: 'impact-' + sha256([decisionId, target.objectId]).slice(0, 24),
    level: hold ? 'blocked' : 'candidate', releaseStatus: 'CANDIDATE_OR_BLOCKED', evidenceStatus, explanation: action,
    supportedBy: [observed.snapshotId, alert.alertId], missing: ['REAL_INVENTORY_HANDOFF', 'INDEPENDENT_EVIDENCE'],
    confidence: null, causalClaim: false, recommendedAction: action };
  const payload = { observed, simulated, decision, alert, workQueue: { items: [workItem] }, businessImpact };
  const observedStateChecksumAfter = sha256(observed);
  return { schemaVersion: verticalSliceVersion, mode: 'SIMULATION', simulationOnly: true, status: 'AVAILABLE',
    scenarioId: verticalScenarioId, input: replayInput, inputChecksum: sha256(replayInput), source: { status: 'AVAILABLE', provenance: 'synthetic',
      fixtureId: 'retail-commerce-simulation-v1' }, observed: deepFreeze(observed), simulated, decision, alert,
    workQueue: { items: [workItem] }, businessImpact,
    replay: { deterministic: false, runs: 1, inputChecksum: sha256(replayInput), outputChecksum: sha256(payload),
      observedStateChecksumBefore, observedStateChecksumAfter, simulatedStateChecksum: sha256(simulated),
      scenarioId: verticalScenarioId, frameIndex: replay.frameIndex, eventTime: replay.throughSeconds,
      outputOrdering: Object.keys(payload) },
    dashboard: { mode: 'SIMULATION', storeId: scope.storeId, currentState: observed.status, freshness: observed.freshness,
      alert: { id: alert.alertId, reason: alert.reasonCode, status: alert.currentStatus, evidenceStatus: alert.evidenceStatus },
      workQueue: { id: workItem.workItemId, status: workItem.status, priority: workItem.priority }, replayStatus: 'NOT_RUN',
      simulationResult: 'SIMULATION_ONLY', observedStateChecksum: observedStateChecksumAfter,
      simulatedStateChecksum: sha256(simulated), releaseLimitation: 'Không phải dữ liệu cửa hàng thật.' },
    limitation: 'SIMULATION_ONLY. Thử nghiệm chính sách dùng lịch riêng. Chưa xác minh tác động tại cửa hàng.' };
}

export function buildOperationalVerticalSlice(options = {}) {
  const input = inputOf(options);
  const result = input.sourceStatus === 'AVAILABLE' ? buildAvailable(input) : blocked(input, 'SYNTHETIC_SOURCE_UNAVAILABLE');
  for (const key of ['zoneChecksum', 'balanceChecksum', 'policyChecksum']) {
    if (key in options && options[key] !== result.input[key]) throw new TypeError('VERTICAL_SLICE_INPUT_DRIFT');
  }
  return checkContract(result);
}

export function replayOperationalVerticalSlice(options = {}) {
  const first = buildOperationalVerticalSlice(options);
  const second = buildOperationalVerticalSlice(options);
  if (!isDeepStrictEqual(first, second)) throw new Error('VERTICAL_SLICE_NON_DETERMINISTIC');
  return { ...first, ...(first.dashboard && { dashboard: { ...first.dashboard, replayStatus: 'PASS' } }),
    replay: { ...first.replay, deterministic: true, runs: 2, repeatOutputChecksum: second.replay.outputChecksum } };
}

// Re-derive externally supplied JSON from the pinned synthetic input. Matching
// self-reported hashes alone cannot prove the alert, status or release boundary.
export function validateOperationalVerticalSlice(slice) {
  checkContract(slice);
  const expected = slice.replay.runs === 2 ? replayOperationalVerticalSlice(slice.input) :
    buildOperationalVerticalSlice(slice.input);
  if (!isDeepStrictEqual(slice, expected)) throw new TypeError('VERTICAL_SLICE_EVIDENCE_MISMATCH');
  return expected;
}

function checkContract(slice) {
  if (!slice || slice.schemaVersion !== verticalSliceVersion || slice.mode !== 'SIMULATION' || slice.simulationOnly !== true) {
    throw new TypeError('VERTICAL_SLICE_MALFORMED');
  }
  if (!slice.input || !slice.replay || !['BLOCKED', 'AVAILABLE'].includes(slice.status)) {
    throw new TypeError('VERTICAL_SLICE_MALFORMED');
  }
  if (slice.status === 'BLOCKED') {
    if (slice.observed !== null || slice.simulated !== null || slice.alert !== null || slice.decision !== null ||
        !Array.isArray(slice.workQueue?.items) || slice.workQueue.items.length) {
      throw new TypeError('VERTICAL_SLICE_BLOCKED_PAYLOAD');
    }
    return slice;
  }
  const state = slice.observed;
  if (!state || !state.lineage || !state.lineage.source || !state.lineage.geometryVersion || !state.lineage.calibrationVersion) {
    throw new TypeError('VERTICAL_SLICE_LINEAGE_MISSING');
  }
  if (!['FRESH', 'STALE'].includes(state.freshness)) throw new TypeError('VERTICAL_SLICE_FRESHNESS_MISSING');
  if (!['observed', 'inferred', 'diagnostic', 'blocked', 'unavailable'].includes(state.evidenceStatus)) {
    throw new TypeError('VERTICAL_SLICE_EVIDENCE_MISSING');
  }
  if (!slice.decision || !slice.alert || !Array.isArray(slice.workQueue?.items) ||
      slice.workQueue.items.length !== 1 || !slice.workQueue.items[0] || !Array.isArray(state.entities)) {
    throw new TypeError('VERTICAL_SLICE_LINKAGE_MISSING');
  }
  if (slice.alert.decisionId !== slice.decision.decisionId || slice.alert.stateSnapshotId !== state.snapshotId ||
      slice.workQueue.items[0].alertId !== slice.alert.alertId || slice.workQueue.items[0].replayReference === undefined) {
    throw new TypeError('VERTICAL_SLICE_TRACEABILITY');
  }
  const { zone, operationalState } = state;
  const targets = state.entities?.filter(entity => entity.objectId === operationalState?.targetObjectId);
  const sameScope = snapshot => snapshot && ['storeId', 'sessionId', 'geometryVersion', 'calibrationVersion']
    .every(key => zone?.[key] === snapshot[key] && zone?.[key] === snapshot.lineage?.[key]);
  if (!zone?.zoneId || zone.provenance !== 'synthetic' || zone.simulationOnly !== true ||
      zone.physicalScaleVerified !== false || zone.physicalClockVerified !== false ||
      !sameScope(state) || !sameScope(slice.simulated) ||
      targets?.length !== 1 || targets[0].zoneId !== zone.zoneId || slice.alert.objectId !== targets[0].objectId ||
      slice.decision.objectReference !== targets[0].objectId || slice.alert.storeId !== zone.storeId ||
      slice.workQueue.items[0].storeId !== zone.storeId || slice.alert.zoneId !== zone.zoneId ||
      slice.workQueue.items[0].zoneId !== zone.zoneId ||
      !slice.simulated?.zone || sha256(zone) !== slice.input?.zoneChecksum ||
      sha256(slice.simulated.zone) !== slice.input.zoneChecksum || sha256(slice.input) !== slice.inputChecksum ||
      slice.replay?.inputChecksum !== slice.inputChecksum) throw new TypeError('VERTICAL_SLICE_ZONE_TRACEABILITY');
  const work = slice.workQueue.items[0];
  if (work.stateSnapshotId !== state.snapshotId || work.decisionId !== slice.decision.decisionId ||
      work.replayReference !== `frame:${slice.replay.frameIndex}` || slice.replay.eventTime !== state.eventTime ||
      work.createdTime !== state.eventTime || work.dueTime < work.createdTime) throw new TypeError('VERTICAL_SLICE_TRACEABILITY');
  if (slice.replay.observedStateChecksumBefore !== slice.replay.observedStateChecksumAfter ||
      sha256(state) !== slice.replay.observedStateChecksumBefore) throw new TypeError('OBSERVED_STATE_MUTATED');
  if (sha256(slice.simulated) !== slice.replay.simulatedStateChecksum ||
      slice.replay.simulatedStateChecksum === slice.replay.observedStateChecksumAfter) {
    throw new TypeError('VERTICAL_SLICE_SIMULATION_MISMATCH');
  }
  return slice;
}

export function buildOperationalVerticalSliceReceipt(candidate, {
  branch, commit, baseCommit, includedFiles = [], excludedFiles = [],
} = {}) {
  const verified = validateOperationalVerticalSlice(candidate);
  const slice = verified.replay.runs === 2 ? verified : replayOperationalVerticalSlice(verified.input);
  if (slice.replay.outputChecksum !== candidate.replay.outputChecksum) throw new Error('VERTICAL_SLICE_NON_DETERMINISTIC');
  return { receiptVersion: '1.1.0', taskName: 'operational-vertical-slice-v1', branch, sourceCommit: commit,
    status: slice.status, evidenceStatus: slice.observed?.evidenceStatus ?? 'blocked', replayRuns: slice.replay.runs,
    zoneChecksum: slice.input.zoneChecksum ?? null, balanceChecksum: slice.input.balanceChecksum ?? null,
    policyChecksum: slice.input.policyChecksum ?? null,
    cleanBase: baseCommit, scenarioId: slice.scenarioId, inputChecksum: slice.inputChecksum,
    observedStateChecksumBefore: slice.replay.observedStateChecksumBefore, observedStateChecksumAfter: slice.replay.observedStateChecksumAfter,
    simulatedStateChecksum: slice.replay.simulatedStateChecksum, replayChecksum: slice.replay.outputChecksum,
    decisionId: slice.decision?.decisionId ?? null, alertId: slice.alert?.alertId ?? null, workItemId: slice.workQueue.items[0]?.workItemId ?? null,
    route: { path: '/retail/operational-vertical-slice.json', expectedStatus: 200, mode: 'SIMULATION' },
    routeCompatibility: { path: '/research/shelf.json', decision: '404_NOT_SUPPORTED', reason: 'No current handler or contract advertises this route. Legacy test must assert 404.' },
    focusedTests: ['npm run test:operational-vertical-slice', 'npm run validate:manifests', 'npm run test:contracts', 'npm run frontend:build'],
    testResults: { deterministicReplay: slice.replay.deterministic,
      observedImmutable: slice.observed !== null && slice.replay.observedStateChecksumBefore === slice.replay.observedStateChecksumAfter,
      releaseStatus: 'SIMULATION_ONLY', realDataReplay: 'NOT_RUN', groundTruthRelease: 'BLOCKED', businessImpactRelease: 'CANDIDATE_OR_BLOCKED' },
    includedFiles: [...includedFiles], excludedFiles: [...excludedFiles],
    rollbackProcedure: 'Revert the reviewed delta to its recorded parent and keep historical evidence unchanged.' };
}
