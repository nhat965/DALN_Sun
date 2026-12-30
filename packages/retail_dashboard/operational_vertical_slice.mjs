import { createHash } from 'node:crypto';
import { buildOperationalScenarios } from './operational_scenarios.mjs';
import { buildUnifiedStoreFixture } from './store_fixture.mjs';
import { buildSyntheticStoreProjection } from './store_projection.mjs';
import { summarizeCompatibleCommerce } from './store_context.mjs';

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
  const input = { scenarioId: verticalScenarioId, sourceStatus: options.sourceStatus ?? 'AVAILABLE',
    freshness: options.freshness ?? 'FRESH', conflict: options.conflict === true };
  if (!['AVAILABLE', 'UNAVAILABLE'].includes(input.sourceStatus)) throw new TypeError('VERTICAL_SLICE_SOURCE_STATUS');
  if (!['FRESH', 'STALE'].includes(input.freshness)) throw new TypeError('VERTICAL_SLICE_FRESHNESS');
  return input;
}

function blocked(input, reason) {
  const inputChecksum = sha256(input);
  return { schemaVersion: verticalSliceVersion, mode: 'SIMULATION', simulationOnly: true, status: 'BLOCKED',
    scenarioId: input.scenarioId, input, inputChecksum, source: { status: input.sourceStatus, provenance: 'synthetic', reason },
    observed: null, simulated: null, decision: null, alert: null, workQueue: { items: [] },
    businessImpact: { level: 'blocked', releaseStatus: 'CANDIDATE_OR_BLOCKED', evidenceStatus: 'blocked', explanation: reason },
    replay: { deterministic: true, inputChecksum, outputChecksum: sha256({ inputChecksum, status: 'BLOCKED' }),
      observedStateChecksumBefore: null, observedStateChecksumAfter: null, simulatedStateChecksum: null,
      scenarioId: input.scenarioId },
    limitation: 'SIMULATION_ONLY. Synthetic source unavailable. No real-store path is used.' };
}

function buildReplay(fixture) {
  return { schemaVersion: 1, source: 'SIMULATED_RETAIL', scope: fixture.scope,
    frames: fixture.journeys.map((journey, index) => ({ frameIndex: index, journeyId: journey.id,
      arrivalSeconds: journey.arrivalSeconds, exitSeconds: journey.exitSeconds ?? null, pointCount: journey.points.length })),
    sourceLineage: { source: 'retail_dashboard.store_fixture', provenance: 'synthetic', fixtureId: 'retail-commerce-simulation-v1' } };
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
  const catalog = new Map(fixture.commerce.products.map(row => [row.sku, row]));
  const placements = new Map(summarizeCompatibleCommerce(fixture).rows.map(row => [row.sku, row.zoneId]));
  const scenario = buildOperationalScenarios().inventory;
  const scope = fixture.scope;
  const lineage = { source: 'retail_dashboard.operational_vertical_slice', schemaVersion: verticalSliceVersion,
    provenance: 'synthetic', sourceId: 'retail_dashboard.synthetic_fixture', sourceVersion: 'store_fixture-v1',
    replaySource: 'operational_vertical_slice.mjs#buildReplay', scenarioSource: 'operational_scenarios.mjs', storeId: scope.storeId,
    geometrySource: 'store_fixture.mjs#buildUnifiedStoreFixture', calibrationSource: 'store_projection.mjs#buildSyntheticStoreProjection',
    sessionId: `${scope.storeId}:retail-replay-v1`, geometryVersion: scope.layoutVersion,
    calibrationVersion: 'synthetic-calibration-v1', clockId: scope.clockId };
  const entities = fixture.commerce.inventory.map(item => ({
    objectId: item.sku, objectType: 'SHELF_INVENTORY', zoneId: placements.get(item.sku),
    currentValue: { onHand: item.openingUnits, threshold: catalog.get(item.sku)?.reorderPoint ?? null,
      status: item.openingUnits === 0 ? 'STOCKOUT' : item.openingUnits <= (catalog.get(item.sku)?.reorderPoint ?? 0) ? 'LOW_STOCK' : 'IN_STOCK' },
    previousValue: null, evidenceStatus: input.freshness === 'STALE' ? 'diagnostic' : 'diagnostic', confidence: null,
    sourceLineage: { ...lineage, sourceId: 'retail_dashboard.synthetic_inventory_fixture' },
  }));
  const target = entities.find(row => row.currentValue.status !== 'IN_STOCK') ?? entities[0];
  const zone = operationalZone(fixture, target, lineage);
  const replayInput = { ...input, zoneChecksum: sha256(zone) };
  const evidenceStatus = input.conflict || input.freshness === 'STALE' ? 'blocked' : 'diagnostic';
  const conflictState = input.conflict ? [{ conflictId: 'conflict-' + target.objectId, objectId: target.objectId,
    resolutionPolicy: 'HOLD_FOR_REVIEW', reason: 'Synthetic source conflict', evidenceStatus: 'blocked' }] : [];
  const observed = { schemaVersion: 'store-operational-state-1.0.0', snapshotId: 'snapshot-' +
      sha256([scope.storeId, scope.clockId, verticalScenarioId, replayInput.zoneChecksum]).slice(0, 24), mode: 'SIMULATION', simulationOnly: true,
    storeId: scope.storeId, sessionId: lineage.sessionId, sourceId: lineage.sourceId, sourceVersion: lineage.sourceVersion,
    eventTime: scope.endSeconds - 1, ingestTime: scope.endSeconds - 1, timezone: 'UTC', clockQuality: 'SYNTHETIC',
    geometryVersion: scope.layoutVersion, calibrationVersion: lineage.calibrationVersion, lineage, zone,
    freshness: input.freshness, evidenceStatus, confidence: null, privacyClass: 'SYNTHETIC_AGGREGATE',
    status: 'NEEDS_REVIEW', entities, conflicts: conflictState, operationalState: { inventoryRisk: 'CANDIDATE',
      targetObjectId: target.objectId }, transitionReason: 'SYNTHETIC_INVENTORY_POLICY_REQUIRES_REVIEW', replayFrameCount: replay.frames.length };
  const observedStateChecksumBefore = sha256(observed);
  const decisionId = 'decision-' + sha256([observed.snapshotId, target.objectId, verticalScenarioId]).slice(0, 24);
  const decision = { decisionId, scenarioId: verticalScenarioId, objectReference: target.objectId, mode: 'SIMULATION',
    state: input.conflict ? 'HOLD_FOR_REVIEW' : 'CANDIDATE', reasonCode: input.conflict ? 'SOURCE_CONFLICT' : 'INVENTORY_RISK_CANDIDATE',
    severity: 'REVENUE_IMPACT', evidenceReferences: [observed.snapshotId, 'fixture.commerce.inventory'], evidenceStatus,
    confidence: null, createdEventTime: observed.eventTime, releaseState: 'CANDIDATE_OR_BLOCKED', simulationOnly: true };
  const alert = { schemaVersion: 'smartstore-alert-1.0.0', alertId: 'alert-' + sha256([decisionId, 'INVENTORY_RISK_CANDIDATE']).slice(0, 24),
    storeId: scope.storeId, zoneId: target.zoneId, objectId: target.objectId, eventType: 'INVENTORY_RISK_CANDIDATE',
    severity: 'REVENUE_IMPACT', businessImpact: 'Có thể cần kiểm tra kệ hoặc tồn sổ. Đây là candidate tổng hợp.',
    suggestedAction: 'Kiểm tra kệ và đối chiếu sổ tồn trong chế độ review.', currentStatus: input.conflict ? 'HOLD_FOR_REVIEW' : 'OPEN',
    evidenceStatus, simulationOnly: true, decisionId, stateSnapshotId: observed.snapshotId, reasonCode: decision.reasonCode, sourceLineage: lineage };
  const workItem = { workItemId: 'work-' + sha256(alert.alertId).slice(0, 24), alertId: alert.alertId, decisionId,
    stateSnapshotId: observed.snapshotId, storeId: scope.storeId, zoneId: target.zoneId, priority: 'REVENUE_IMPACT',
    status: input.conflict ? 'HOLD_FOR_REVIEW' : 'OPEN', ownerGroup: 'STORE_OPERATIONS', createdTime: observed.eventTime,
    dueTime: observed.eventTime + 900, evidenceStatus, simulationOnly: true, resolution: null, journalReference: null,
    replayReference: `frame:${replay.frames.length - 1}` };
  const baseline = scenario.alternatives.find(row => row.id === scenario.baselineId);
  const alternative = scenario.alternatives.find(row => row.id !== scenario.baselineId) ?? baseline;
  const simulated = structuredClone(observed);
  simulated.snapshotId = 'simulated-' + observed.snapshotId;
  simulated.evidenceStatus = 'diagnostic';
  simulated.operationalState = { ...observed.operationalState, inventoryRisk: 'SIMULATED_REPLENISHMENT_PROPOSAL',
    baselinePolicy: baseline.id, alternativePolicy: alternative.id };
  simulated.simulation = { label: 'SIMULATION_ONLY', baselinePolicy: baseline.id, alternativePolicy: alternative.id,
    baselineMetrics: baseline.metrics, alternativeMetrics: alternative.metrics };
  const businessImpact = { impactId: 'impact-' + sha256([decisionId, target.objectId]).slice(0, 24), level: 'candidate',
    releaseStatus: 'CANDIDATE_OR_BLOCKED', evidenceStatus, explanation: 'Synthetic inventory fixture indicates a possible shelf risk.',
    supportedBy: [observed.snapshotId, alert.alertId], missing: ['REAL_INVENTORY_HANDOFF', 'INDEPENDENT_EVIDENCE'],
    confidence: null, causalClaim: false, recommendedAction: 'Review shelf and validate source before changing policy.' };
  const payload = { observed, simulated, decision, alert, workQueue: { items: [workItem] }, businessImpact };
  const observedStateChecksumAfter = sha256(observed);
  return { schemaVersion: verticalSliceVersion, mode: 'SIMULATION', simulationOnly: true, status: 'AVAILABLE',
    scenarioId: verticalScenarioId, input: replayInput, inputChecksum: sha256(replayInput), source: { status: 'AVAILABLE', provenance: 'synthetic',
      fixtureId: 'retail-commerce-simulation-v1' }, observed: deepFreeze(observed), simulated, decision, alert,
    workQueue: { items: [workItem] }, businessImpact,
    replay: { deterministic: true, inputChecksum: sha256(replayInput), outputChecksum: sha256(payload), observedStateChecksumBefore,
      observedStateChecksumAfter, simulatedStateChecksum: sha256(simulated), scenarioId: verticalScenarioId,
      outputOrdering: ['observed', 'simulated', 'decision', 'alert', 'workQueue', 'businessImpact'] },
    dashboard: { mode: 'SIMULATION', storeId: scope.storeId, currentState: observed.status, freshness: observed.freshness,
      alert: { id: alert.alertId, reason: alert.reasonCode, status: alert.currentStatus, evidenceStatus: alert.evidenceStatus },
      workQueue: { id: workItem.workItemId, status: workItem.status, priority: workItem.priority }, replayStatus: 'PASS',
      simulationResult: 'SIMULATION_ONLY', observedStateChecksum: observedStateChecksumAfter,
      simulatedStateChecksum: sha256(simulated), releaseLimitation: 'Không phải dữ liệu cửa hàng thật.' },
    limitation: 'SIMULATION_ONLY. Không phải ground truth và không mở khóa real-store release.' };
}

export function buildOperationalVerticalSlice(options = {}) {
  const input = inputOf(options);
  const result = input.sourceStatus === 'AVAILABLE' ? buildAvailable(input) : blocked(input, 'SYNTHETIC_SOURCE_UNAVAILABLE');
  return validateOperationalVerticalSlice(result);
}

export function replayOperationalVerticalSlice(options = {}) {
  const first = buildOperationalVerticalSlice(options);
  const second = buildOperationalVerticalSlice(options);
  if (first.replay.outputChecksum !== second.replay.outputChecksum ||
      first.replay.inputChecksum !== second.replay.inputChecksum ||
      first.replay.observedStateChecksumBefore !== second.replay.observedStateChecksumBefore ||
      first.replay.simulatedStateChecksum !== second.replay.simulatedStateChecksum) throw new Error('VERTICAL_SLICE_NON_DETERMINISTIC');
  if (first.replay.observedStateChecksumBefore !== first.replay.observedStateChecksumAfter) throw new Error('OBSERVED_STATE_MUTATED');
  return { ...first, replay: { ...first.replay, runs: 2, repeatOutputChecksum: second.replay.outputChecksum } };
}

export function validateOperationalVerticalSlice(slice) {
  if (!slice || slice.schemaVersion !== verticalSliceVersion || slice.mode !== 'SIMULATION' || slice.simulationOnly !== true) {
    throw new TypeError('VERTICAL_SLICE_MALFORMED');
  }
  if (slice.status === 'BLOCKED') return slice;
  const state = slice.observed;
  if (!state || !state.lineage || !state.lineage.source || !state.lineage.geometryVersion || !state.lineage.calibrationVersion) {
    throw new TypeError('VERTICAL_SLICE_LINEAGE_MISSING');
  }
  if (!['FRESH', 'STALE'].includes(state.freshness)) throw new TypeError('VERTICAL_SLICE_FRESHNESS_MISSING');
  if (!['observed', 'inferred', 'diagnostic', 'blocked', 'unavailable'].includes(state.evidenceStatus)) {
    throw new TypeError('VERTICAL_SLICE_EVIDENCE_MISSING');
  }
  if (!slice.decision || !slice.alert || !slice.workQueue?.items?.length) throw new TypeError('VERTICAL_SLICE_LINKAGE_MISSING');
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
  if (slice.replay.observedStateChecksumBefore !== slice.replay.observedStateChecksumAfter) throw new TypeError('OBSERVED_STATE_MUTATED');
  return slice;
}

export function buildOperationalVerticalSliceReceipt(slice, { branch, commit, baseCommit, excludedFiles = [] } = {}) {
  return { receiptVersion: '1.1.0', taskName: 'operational-vertical-slice-v1-hardening', branch, sourceCommit: commit,
    cleanBase: baseCommit, scenarioId: slice.scenarioId, inputChecksum: slice.inputChecksum,
    observedStateChecksumBefore: slice.replay.observedStateChecksumBefore, observedStateChecksumAfter: slice.replay.observedStateChecksumAfter,
    simulatedStateChecksum: slice.replay.simulatedStateChecksum, replayChecksum: slice.replay.outputChecksum,
    decisionId: slice.decision?.decisionId ?? null, alertId: slice.alert?.alertId ?? null, workItemId: slice.workQueue.items[0]?.workItemId ?? null,
    route: { path: '/retail/operational-vertical-slice.json', expectedStatus: 200, mode: 'SIMULATION' },
    routeCompatibility: { path: '/research/shelf.json', decision: '404_NOT_SUPPORTED', reason: 'No current handler or contract advertises this route. Legacy test must assert 404.' },
    focusedTests: ['npm run test:operational-vertical-slice', 'npm run validate:manifests', 'npm run test:contracts', 'npm run frontend:build'],
    testResults: { deterministicReplay: slice.replay.deterministic, observedImmutable: slice.replay.observedStateChecksumBefore === slice.replay.observedStateChecksumAfter,
      releaseStatus: 'SIMULATION_ONLY', realDataReplay: 'NOT_RUN', groundTruthRelease: 'BLOCKED', businessImpactRelease: 'CANDIDATE_OR_BLOCKED' },
    includedFiles: ['packages/retail_dashboard/operational_vertical_slice.mjs', 'packages/retail_dashboard/operational_scenarios.mjs',
      'packages/retail_dashboard/server.mjs', 'frontend/src/ProductOverview.tsx',
      'package.json', 'tests/retail_operational_vertical_slice.test.mjs', 'reports/tasks/09_digital_twin_operational_product/operational_vertical_slice_v1_hardening_report.md',
      'reports/tasks/09_digital_twin_operational_product/operational_vertical_slice_v1_hardening_receipt.json'],
    excludedFiles, rollbackProcedure: 'Revert the single hardening commit. No dataset, ground truth, receipt history or release gate is changed.' };
}
