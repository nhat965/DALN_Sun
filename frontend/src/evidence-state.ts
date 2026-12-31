import { z } from 'zod';

const count = z.number().int().nonnegative();
// The v1 envelope emits canonical UTC milliseconds. Date.parse alone
// truncates sub-millisecond delays, including those just past expiry.
const instant = z.iso.datetime({ precision: 3 });
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/)
  .refine(value => !/^(UNKNOWN|UNVERIFIED|UNAVAILABLE|MISSING|NONE|NULL|UNDEFINED|UNSET|TBD|N_A)$/i.test(value));
const reference = (kind: string) => z.string().regex(new RegExp('^' + kind + ':[a-f0-9]{32}$'));
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const path = z.string().regex(/^shelf\.[a-zA-Z0-9-]+\.stockStatus$/);
const release = z.enum(['CANDIDATE_OR_BLOCKED', 'HOLD_FOR_REVIEW', 'BLOCKED_PREFLIGHT']);
const state = z.enum(['CANDIDATE', 'HOLD_FOR_REVIEW']);
const reason = z.enum(['INVENTORY_RISK_CANDIDATE', 'SOURCE_CONFLICT_HOLD_FOR_REVIEW']);
const observedValue = z.enum(['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK']);
const freshness = z.enum(['FRESH', 'STALE', 'MISSING', 'UNKNOWN']);
const policyParameters = {
  etaDays: count.max(30), dailyDemand: count.max(100), orderQuantity: count.positive().max(100),
};
const policyMetrics = {
  stockoutDays: count, lostDemandUnits: count, orderedUnits: count, endingStock: count, endingPendingUnits: count,
};
const policy = z.strictObject({ ...policyParameters, ...policyMetrics });
const linked = z.strictObject({
  decisionReference: reference('decision'), snapshotReference: reference('snapshot'),
  zoneId: id.nullable(), floorId: id.nullable(), sku: id.nullable(),
  state, evidenceStatus: state, simulationOnly: z.literal(true),
});
const priority = z.enum(['HIGH', 'REVIEW']);
const observationId = reference('observation');
const modeledCalibration = (sourceId: string) => 'r12-nadir-v1-' + sourceId;

export const evidenceStateSchema = z.strictObject({
  schemaVersion: z.literal('1.0.0'), mode: z.literal('SIMULATION_ONLY'),
  // Only this fixed fixture is published by the simulation endpoint.
  // Keep these restrictions out of the multi-source session reducer.
  scope: z.strictObject({
    storeId: z.literal('r12-synthetic-store'), floorId: z.literal('floor-main'),
    fixtureRevision: z.literal('r11-graph-v1-seed-2026-front'), layoutVersion: z.literal('r11-graph-v1'),
    layoutRevision: z.literal(0), placementRevision: z.literal('r12-static-placements-v1'),
    clockId: z.literal('sim-clock-v1'), start: z.literal(0), end: z.literal(240),
  }),
  snapshot: z.strictObject({
    snapshotId: reference('snapshot'), checksum: hash, stateVersion: count.positive(), currentStateChecksum: hash,
    previousSnapshotChecksum: hash.nullable(), previousStateChecksum: hash.nullable(),
    storeId: id.nullable(), sessionId: id.nullable(), tick: count.optional(), releaseState: release,
    decisionReferences: z.array(reference('decision')).max(1),
    evidenceSummary: z.strictObject({
      status: z.enum(['BLOCKED', 'CANDIDATE', 'HOLD_FOR_REVIEW']), reasons: z.array(id),
    }),
    freshnessSummary: z.array(z.strictObject({
      observationId, sourceId: id, status: freshness,
    })),
    lineage: z.array(z.strictObject({
      observationId, sourceId: id, sourceType: z.enum(['INVENTORY', 'CAMERA']), manifestId: id, sourceVersion: id,
      eventTime: instant, ingestTime: instant,
    })),
    observationsApplied: z.array(observationId),
    observationsRejected: z.array(z.strictObject({ observationId, reasonCode: id })),
    geometrySummary: z.array(id), calibrationSummary: z.array(id), clockSummary: z.array(z.literal('SIMULATED')),
    conflicts: z.array(z.strictObject({
      conflictId: reference('conflict'), reasonCode: id, resolutionState: z.literal('HOLD_FOR_REVIEW'),
      reviewReference: reference('review'), sourceIds: z.array(id), values: z.array(observedValue.nullable()),
      previousConflictId: reference('conflict').optional(), statePath: path, observationIds: z.array(observationId),
      sourceVersions: z.array(id), eventTimes: z.array(instant), createdAt: instant,
      evidenceStatuses: z.array(z.literal('SYNTHETIC')), freshnessStatuses: z.array(freshness),
    })),
  }),
  observedState: z.record(path, z.strictObject({
    status: z.enum(['OBSERVED', 'HOLD_FOR_REVIEW']), value: observedValue.optional(),
    sourceReferences: z.array(observationId).nonempty(),
  })),
  simulatedState: z.discriminatedUnion('status', [
    z.strictObject({
      status: z.literal('SIMULATION_ONLY'), parentStateChecksum: hash, sku: id, unit: z.literal('items'),
      cutoffDate: z.iso.date(), horizonDays: count.positive().max(30), baseline: policy, candidate: policy,
      projection: z.record(path, z.strictObject({ status: z.literal('PROJECTED'), value: observedValue })),
    }),
    z.strictObject({ status: z.literal('WITHHELD'), parentStateChecksum: hash, reasonCode: id }),
  ]),
  decision: z.strictObject({
    decisionId: reference('decision'), stateReference: reference('snapshot'), snapshotChecksum: hash, objectReference: path,
    evidenceReferences: z.array(observationId).nonempty(), sourceManifestReferences: z.array(id).nonempty(),
    reviewReferences: z.array(reference('review')), reasonCode: reason, state, releaseState: release, priority,
    evidenceStatus: state, sku: id.nullable(), floorId: id.nullable(), zoneId: id.nullable(),
    mode: z.literal('SIMULATION'), confidence: z.number().min(0).max(1), createdEventTime: instant,
  }).nullable(),
  alert: linked.extend({ alertId: reference('alert'), lifecycle: z.literal('OPEN'), reasonCode: reason }).nullable(),
  workItem: linked.extend({
    workItemId: reference('work'), alertReference: reference('alert'), status: z.literal('OPEN'),
    priority, ownerGroup: z.null(), replayReference: reference('replay'),
  }).nullable(),
  replay: z.strictObject({
    replayId: reference('replay'), snapshotChecksum: hash, viewChecksum: hash, deterministic: z.literal(true), runs: z.literal(2),
    inputChecksum: hash, observedBeforeChecksum: hash, observedAfterChecksum: hash, simulatedChecksum: hash,
    decisionChecksum: hash, alertChecksum: hash, workQueueChecksum: hash, replayChecksum: hash,
    timeline: z.strictObject({ mode: z.literal('SYNTHETIC'), timeline_id: id, frames: z.array(count), index: count }).nullable(),
  }),
  releaseLimitation: z.strictObject({
    realDataReplay: z.literal('NOT_RUN'), groundTruthRelease: z.literal('BLOCKED'),
    businessImpactRelease: z.literal('CANDIDATE_OR_BLOCKED'),
  }),
}).refine(data => {
  const { scope, snapshot: s, replay: r, decision: d, alert, workItem: work, simulatedState: sim } = data;
  const status = s.evidenceSummary.status;
  if (s.checksum !== r.snapshotChecksum || s.currentStateChecksum !== r.observedBeforeChecksum ||
      r.observedBeforeChecksum !== r.observedAfterChecksum || r.simulatedChecksum === r.observedBeforeChecksum ||
      sim.parentStateChecksum !== s.currentStateChecksum ||
      (s.lineage.length > 0 && !s.evidenceSummary.reasons.includes('SYNTHETIC_ONLY'))) return false;
  if (s.lineage.length) {
    if (s.storeId !== scope.storeId || s.sessionId !== scope.fixtureRevision || s.tick !== scope.end ||
        !r.timeline || r.timeline.timeline_id !== scope.clockId || r.timeline.frames[r.timeline.index] !== s.tick ||
        r.timeline.frames.some((frame, i, frames) => i > 0 && frame <= frames[i - 1]) ||
        !s.clockSummary.length || !s.geometrySummary.includes(scope.layoutVersion) || !s.calibrationSummary.length ||
        s.freshnessSummary.length !== s.lineage.length || !s.lineage.every((row, i) =>
          row.observationId === s.freshnessSummary[i].observationId && row.sourceId === s.freshnessSummary[i].sourceId)) return false;
  }
  if (status === 'BLOCKED') return !d && !alert && !work && !s.conflicts.length && !s.decisionReferences.length &&
    s.releaseState === 'BLOCKED_PREFLIGHT' && sim.status === 'WITHHELD';
  if (!d || !alert || !work || !s.lineage.length || d.state !== status || d.evidenceStatus !== status ||
      d.createdEventTime !== s.lineage.at(-1)?.eventTime ||
      d.releaseState !== s.releaseState || d.stateReference !== s.snapshotId || d.snapshotChecksum !== s.checksum ||
      s.decisionReferences[0] !== d.decisionId || alert.reasonCode !== d.reasonCode ||
      work.alertReference !== alert.alertId || work.replayReference !== r.replayId || work.priority !== d.priority ||
      ![work, alert].every(row => row.decisionReference === d.decisionId && row.snapshotReference === s.snapshotId &&
        row.state === status && row.evidenceStatus === status && row.zoneId === d.zoneId && row.floorId === d.floorId && row.sku === d.sku)) return false;
  const entry = data.observedState[d.objectReference];
  if (!entry || !d.evidenceReferences.every(ref => s.lineage.some(row => row.observationId === ref &&
      d.sourceManifestReferences.includes(row.manifestId)) && entry.sourceReferences.includes(ref))) return false;
  if (status === 'HOLD_FOR_REVIEW') return s.conflicts.length > 0 && s.releaseState === status &&
    d.reasonCode === 'SOURCE_CONFLICT_HOLD_FOR_REVIEW' && entry.status === status && d.confidence === 0 && d.priority === 'REVIEW' &&
    s.conflicts.every(c => d.reviewReferences.includes(c.reviewReference) && c.sourceIds.length === c.values.length) &&
    sim.status === 'WITHHELD';
  const ids = new Set(s.lineage.map(row => row.observationId));
  const complete = (refs: string[]) => refs.length === 2 && new Set(refs).size === 2 && refs.every(ref => ids.has(ref));
  const camera = s.lineage.find(row => row.sourceType === 'CAMERA');
  if (sim.status !== 'SIMULATION_ONLY' || d.confidence <= 0 || d.priority !== 'HIGH' || s.observationsRejected.length) return false;
  const { baseline, candidate, horizonDays } = sim;
  const credible = (row: z.infer<typeof policy>) => row.stockoutDays <= horizonDays &&
    row.lostDemandUnits <= row.dailyDemand * horizonDays && row.orderedUnits <= row.orderQuantity * horizonDays;
  return credible(baseline) && credible(candidate) && candidate.etaDays === 0 &&
    baseline.orderQuantity === candidate.orderQuantity && baseline.dailyDemand === candidate.dailyDemand &&
    s.lineage.length === 2 && ids.size === 2 && new Set(s.lineage.map(row => row.sourceId)).size === 2 &&
    !!camera && s.lineage.some(row => row.sourceType === 'INVENTORY') && s.lineage[0].sourceVersion === s.lineage[1].sourceVersion &&
    s.calibrationSummary[0] === modeledCalibration(camera.sourceId) &&
    s.evidenceSummary.reasons.includes('INDEPENDENT_EVIDENCE_MISSING') &&
    s.evidenceSummary.reasons.every(value => ['SYNTHETIC_ONLY', 'INDEPENDENT_EVIDENCE_MISSING'].includes(value)) &&
    complete(s.observationsApplied) && complete(d.evidenceReferences) && complete(entry.sourceReferences) &&
    !s.conflicts.length && !d.reviewReferences.length && d.reasonCode === 'INVENTORY_RISK_CANDIDATE' &&
    s.releaseState === 'CANDIDATE_OR_BLOCKED' && d.floorId === scope.floorId && !!d.sku && !!d.zoneId &&
    s.geometrySummary.length === 1 && s.calibrationSummary.length === 1 &&
    s.freshnessSummary.every(row => row.status === 'FRESH' && s.observationsApplied.includes(row.observationId)) &&
    entry.status === 'OBSERVED' && entry.value === 'OUT_OF_STOCK' && sim.sku === d.sku &&
    sim.projection[d.objectReference]?.value === (candidate.endingStock ? 'IN_STOCK' : 'OUT_OF_STOCK');
}, 'Bằng chứng hoặc liên kết giữa các trạng thái chưa hợp lệ.');

export type EvidenceState = z.infer<typeof evidenceStateSchema>;
type ShelfProjection = Extract<EvidenceState['simulatedState'], { status: 'SIMULATION_ONLY' }>;

// Use the same inputs for the read-only cross-check and the workspace link.
export function shelfComparisonControls({ sku, candidate }: ShelfProjection) {
  return {
    sku, layout: 'fixture', objective: 'stockout', etaDays: String(candidate.etaDays),
    dailyDemand: String(candidate.dailyDemand), orderQuantity: String(candidate.orderQuantity),
  };
}

// Read only the public SS-06 summary. The decision workspace owns the daily trace.
const forecastCutoff = z.object({
  date: z.iso.date(), clockId: id, anchorSeconds: count, timeZone: z.literal('Asia/Ho_Chi_Minh'),
});
const shipment = z.object({ etaDate: z.iso.date(), units: count.positive() });
const forecastSource = z.literal('SYNTHETIC_DAILY_POS_AND_ETA');
const forecastIdentity = {
  target: z.literal('OBSERVED_SYNTHETIC_UNITS_SOLD_PROXY'),
  method: z.literal('TRAILING_3_DAY_MOVING_AVERAGE'),
};
const { storeId, floorId, layoutVersion, clockId, start, end } = evidenceStateSchema.shape.scope.shape;
// Retail and SS-06 expose both the store ledger window and the modeled
// spatial window. Each must agree with the registered frame, even if both
// responses repeat the same wrong coordinate reference.
const shelfWindow = z.object({
  ...evidenceStateSchema.shape.scope.shape, mode: z.literal('SIMULATION'), classification: z.literal('synthetic'),
  coordinateRef: z.literal('r11-floor-metres'), currency: z.literal('VND'),
  quantityUnit: z.literal('items'), coverage: z.literal('COMPLETE_FIXTURE_WINDOW'), timeUnit: z.literal('elapsed-second'),
  timebase: z.object({ numerator: z.literal(1), denominator: z.literal(1) }),
});
const shelfScopes = { scope: shelfWindow, behaviorScope: shelfWindow };

const balanceContext = z.object({
  scope: shelfWindow.pick({
    mode: true, classification: true, quantityUnit: true, coverage: true, timeUnit: true, timebase: true,
  }),
  compatibility: z.object({ status: z.literal('AVAILABLE'), mismatches: z.array(z.string()).length(0) }),
  sources: z.object({ inventory: z.literal('R12_SYNTHETIC_WINDOW_BALANCE') }),
});
const shelfContext = balanceContext.extend({
  ...shelfScopes,
  metricVersion: z.literal('1.0.0'),
  sources: balanceContext.shape.sources.extend({
    behavior: z.literal('R11_SEEDED_JOURNEYS'), pos: z.literal('R12_SYNTHETIC_POS'),
    placement: shelfWindow.shape.placementRevision, forecast: forecastSource,
  }),
  behavior: z.object({
    status: z.literal('AVAILABLE'), metricVersion: z.literal('1.0.0'),
    coverage: z.object({ processedSamples: count, expectedSamples: count }),
  }),
}).refine(({ scope, behavior: { coverage } }) =>
  coverage.processedSamples === coverage.expectedSamples && coverage.expectedSamples === scope.end - scope.start);

export function retailWindowChecks(raw: unknown) {
  return {
    balanceWindowValid: balanceContext.safeParse(raw).success,
    shelfWindowValid: shelfContext.safeParse(raw).success,
  };
}

const scheduleArm = z.object({
  parameters: z.object({ ...policyParameters, etaDate: z.iso.date() }),
  metrics: z.object({ ...policyMetrics, ordersPlaced: count, demandUnits: count, fulfilledUnits: count }),
});
const range = z.tuple([count, count]);
const delta = z.object({ absolute: z.number().int(), relative: z.number().nullable() });
export const shelfDecisionSchema = z.object({
  schemaVersion: z.literal(1), metricVersion: z.literal('1.0.0'), kind: z.literal('inventory'),
  status: z.literal('AVAILABLE'), mode: z.literal('SIMULATION'), provenance: z.literal('synthetic'),
  evaluation: z.literal('DETERMINISTIC_SYNTHETIC'), unit: z.literal('items'), demandUnit: z.literal('items/day'),
  units: z.object({ primary: z.literal('items'), horizon: z.literal('business-day') }),
  constraints: z.object({
    status: z.literal('SATISFIED'), sourceRevision: id,
    ranges: z.object({ etaDays: range, orderQuantity: range, dailyDemand: range }),
  }),
  source: z.object({
    kind: forecastSource, provenance: z.literal('synthetic'), cutoff: forecastCutoff,
    scope: z.object({
      mode: z.literal('SIMULATION'), classification: z.literal('SIMULATED_DATA'),
      storeId, floorId, layoutVersion, clockId, startSeconds: start, endSeconds: end,
    }),
  }),
  ...shelfScopes,
  id: z.literal('ss06-inventory'),
  objective: z.object({
    id: z.literal('stockout'), metric: z.literal('stockoutDays'), direction: z.literal('min'),
    ranking: z.literal('PRIMARY_METRIC_ONLY_WITH_TRADE_OFFS'),
  }),
  selected: z.object({ sku: id, zone: id }), sku: id, initialOnHandUnits: z.literal(0),
  cutoff: forecastCutoff, scheduledInbound: shipment, expiryDateExclusive: z.iso.date(),
  forecastProxy: z.object({ ...forecastIdentity, dailyUnits: count }),
  horizonDays: count.positive(), leadTimeDays: count.positive(), reorderPoint: count,
  baseline: scheduleArm, candidate: scheduleArm,
  comparison: z.object({
    stockoutDays: delta, lostDemandUnits: delta, orderedUnits: delta, endingStock: delta, endingPendingUnits: delta,
    ordersPlaced: delta, demandUnits: delta, fulfilledUnits: delta,
  }),
  recommendation: z.object({
    id: z.literal('inventory-stockout'), category: z.literal('inventory'),
    objectiveResult: z.enum(['UNCHANGED', 'CANDIDATE_IMPROVES_OBJECTIVE', 'BASELINE_BETTER_ON_OBJECTIVE']),
    severity: z.enum(['HIGH', 'INFORMATIONAL']),
    humanReview: z.literal(true), availability: z.literal('AVAILABLE'),
    evidence: z.object({ metric: z.literal('stockoutDays'), baselineValue: count, candidateValue: count }),
  }),
  unavailable: z.object({ realImpact: z.literal('NOT_EVALUATED'), financialOptimization: z.literal('NOT_EVALUATED') }),
});

function deliveryDays(etaDate: string, cutoff: string) {
  return (Date.parse(etaDate) - Date.parse(cutoff)) / 86_400_000;
}

type ShelfSchedule = z.infer<typeof shelfDecisionSchema>;

// The workspace displays the supplied verdict and differences. A matching
// pair of replay totals alone does not guarantee the same recommendation.
function consistentConclusion({ baseline, candidate, comparison, recommendation }: ShelfSchedule) {
  const a = baseline.metrics;
  const b = candidate.metrics;
  const change = b.stockoutDays - a.stockoutDays;
  const outcome = change === 0 ? 'UNCHANGED' : change < 0 ? 'CANDIDATE_IMPROVES_OBJECTIVE' : 'BASELINE_BETTER_ON_OBJECTIVE';
  if (recommendation.objectiveResult !== outcome ||
      recommendation.severity !== (a.lostDemandUnits ? 'HIGH' : 'INFORMATIONAL')) return false;
  return (Object.keys(comparison) as (keyof typeof comparison)[]).every(key => {
    const difference = b[key] - a[key];
    return comparison[key].absolute === difference &&
      comparison[key].relative === (a[key] === 0 ? null : difference / a[key]);
  });
}

export function matchShelfSchedule(state: EvidenceState, result: ShelfSchedule): Schedule | null {
  const { simulatedState: sim, decision, scope } = state;
  if (sim.status !== 'SIMULATION_ONLY' || decision?.state !== 'CANDIDATE') return null;
  const { scheduledInbound, leadTimeDays, reorderPoint } = result;
  const schedule = { units: scheduledInbound.units, leadTimeDays, reorderPoint };
  const { evidence } = result.recommendation;
  const matches = (key: 'baseline' | 'candidate') => {
    const { parameters, metrics } = result[key];
    const summary = { ...parameters, ...metrics };
    const { ranges } = result.constraints;
    const inRange = (Object.keys(ranges) as (keyof typeof ranges)[]).every(field => {
      const [min, max] = ranges[field];
      return min <= parameters[field] && parameters[field] <= max;
    });
    return inRange && metrics.demandUnits === parameters.dailyDemand * sim.horizonDays &&
      metrics.fulfilledUnits === metrics.demandUnits - metrics.lostDemandUnits &&
      metrics.ordersPlaced * parameters.orderQuantity === metrics.orderedUnits &&
      (Object.keys(sim[key]) as (keyof typeof sim.baseline)[]).every(field => sim[key][field] === summary[field]);
  };
  if (result.sku !== sim.sku || result.selected.sku !== sim.sku || result.selected.zone !== decision.zoneId ||
      result.constraints.sourceRevision !== scope.fixtureRevision || result.horizonDays !== sim.horizonDays ||
      deliveryDays(result.expiryDateExclusive, sim.cutoffDate) !== sim.horizonDays ||
      result.forecastProxy.dailyUnits !== sim.baseline.dailyDemand || !consistentConclusion(result) ||
      ![result.cutoff, result.source.cutoff].every(cutoff => cutoff.date === sim.cutoffDate &&
        cutoff.clockId === scope.clockId && cutoff.anchorSeconds === scope.end) ||
      result.baseline.parameters.etaDate !== scheduledInbound.etaDate ||
      deliveryDays(scheduledInbound.etaDate, sim.cutoffDate) !== sim.baseline.etaDays ||
      result.candidate.parameters.etaDate !== sim.cutoffDate ||
      evidence.baselineValue !== sim.baseline.stockoutDays || evidence.candidateValue !== sim.candidate.stockoutDays ||
      !matches('baseline') || !matches('candidate') || !consistentSupply(sim, schedule)) return null;
  return schedule;
}

// The public v1 facade models one closing tick. The internal reducer can keep
// many versions, but this view only receives the fixture's initial snapshot.
const modeledSource = {
  manifestId: 'synthetic-state-engine-v1', sourceVersion: '1.0.0',
  epoch: '2026-12-01T00:00:00.000Z', maxAgeSeconds: 60,
  // The producer checks the active placement and full coverage of this zone.
  // Changing the camera together with its calibration label is insufficient.
  zoneId: 'product-low', sku: 'VN-MAT-01', statePath: 'shelf.specialty-shelf.stockStatus',
  stockId: 'modeled-stock', cameraId: 'synthetic-camera-b', confidence: 0.5,
};

function consistentWindow({ scope, snapshot: s, replay, observedState, simulatedState, decision }: EvidenceState) {
  if (s.stateVersion !== 1 || s.previousStateChecksum !== null || s.previousSnapshotChecksum !== null) return false;
  const paths = Object.keys(observedState);
  if (simulatedState.status === 'WITHHELD' &&
      simulatedState.reasonCode !== (decision?.reasonCode ?? 'INSUFFICIENT_EVIDENCE')) return false;
  if (!s.lineage.length) return !decision && !paths.length && !replay.timeline && !s.storeId && !s.sessionId &&
    s.tick === undefined && !s.clockSummary.length && !s.geometrySummary.length && !s.calibrationSummary.length &&
    s.evidenceSummary.reasons.length === 1 && s.evidenceSummary.reasons[0] === 'SOURCE_MISSING';

  const camera = s.lineage.find(row => row.sourceType === 'CAMERA');
  const stock = s.lineage.find(row => row.sourceType === 'INVENTORY');
  if (s.lineage.length !== 2 || camera?.sourceId !== modeledSource.cameraId || stock?.sourceId !== modeledSource.stockId ||
      s.lineage[0].sourceId >= s.lineage[1].sourceId ||
      s.clockSummary.length !== 1 || s.geometrySummary.length !== 1 || s.calibrationSummary.length !== 1 ||
      s.calibrationSummary[0] !== modeledCalibration(camera.sourceId) ||
      replay.timeline?.frames.length !== 1 || replay.timeline.index !== 0) return false;

  const event = Date.parse(modeledSource.epoch) + scope.end * 1000;
  const elapsed = Date.parse(stock.ingestTime) - event;
  if (elapsed < 0 || stock.ingestTime !== camera.ingestTime || s.lineage.some(row =>
    row.sourceVersion !== modeledSource.sourceVersion || row.manifestId !== modeledSource.manifestId ||
    Date.parse(row.eventTime) !== event)) return false;
  const stale = elapsed > modeledSource.maxAgeSeconds * 1000;
  const held = decision?.state === 'HOLD_FOR_REVIEW';
  const reasons = new Set(['INDEPENDENT_EVIDENCE_MISSING', 'SYNTHETIC_ONLY']);
  if (stale) reasons.add('SOURCE_STALE');
  if (held) reasons.add('SOURCE_VALUE_CONFLICT');
  if (s.evidenceSummary.reasons.length !== reasons.size || ![...reasons].every(r => s.evidenceSummary.reasons.includes(r)) ||
      !s.freshnessSummary.every(row => row.status === (stale ? 'STALE' : 'FRESH'))) return false;
  if (!decision) return stale && !paths.length;
  if (decision.floorId !== scope.floorId || decision.zoneId !== modeledSource.zoneId ||
      decision.sku !== modeledSource.sku || decision.objectReference !== modeledSource.statePath ||
      paths.length !== 1 || observedState[paths[0]].sourceReferences.length !== s.lineage.length) return false;
  if (held) return s.conflicts.length === 1 && !s.conflicts[0].previousConflictId &&
    s.conflicts[0].reasonCode === 'SOURCE_VALUE_CONFLICT' && observedState[paths[0]].value === undefined;
  return !stale && decision.confidence === modeledSource.confidence &&
    simulatedState.status === 'SIMULATION_ONLY' && Object.keys(simulatedState.projection).length === 1;
}

// The route describes a single boundary tick. Every visible reading must be
// accounted for once, including both expired sources in a held comparison.
function consistentSources({ snapshot, decision }: EvidenceState) {
  const { lineage, observationsApplied, observationsRejected, freshnessSummary, conflicts } = snapshot;
  const ids = new Set(lineage.map(row => row.observationId));
  const applied = new Set(observationsApplied);
  const rejected = new Map(observationsRejected.map(row => [row.observationId, row.reasonCode]));
  if (ids.size !== lineage.length || freshnessSummary.length !== ids.size ||
      applied.size !== observationsApplied.length || rejected.size !== observationsRejected.length ||
      applied.size + rejected.size !== ids.size) return false;
  for (const [index, row] of lineage.entries()) {
    const id = row.observationId;
    const status = freshnessSummary[index].status;
    if (Date.parse(row.ingestTime) < Date.parse(row.eventTime) || applied.has(id) === rejected.has(id) ||
        (status === 'FRESH' ? !applied.has(id) : rejected.get(id) !== 'SOURCE_' + status)) return false;
  }
  if (!decision) return !conflicts.length;
  if (decision.evidenceReferences.length !== ids.size || new Set(decision.evidenceReferences).size !== ids.size) return false;
  const manifests = new Set(lineage.map(row => row.manifestId));
  if (decision.sourceManifestReferences.length !== manifests.size ||
      decision.reviewReferences.length !== conflicts.length) return false;
  return conflicts.every(c => {
    const fields = [c.observationIds, c.sourceIds, c.sourceVersions, c.eventTimes, c.values,
      c.freshnessStatuses, c.evidenceStatuses];
    // The stock alert reports zero. Only the modeled camera can disagree.
    return c.statePath === decision.objectReference && fields.every(field => field.length === ids.size) &&
      c.createdAt === lineage.map(row => row.ingestTime).sort().at(-1) &&
      snapshot.evidenceSummary.reasons.includes(c.reasonCode) &&
      lineage.every((row, i) => c.observationIds[i] === row.observationId && c.sourceIds[i] === row.sourceId &&
        c.values[i] === (row.sourceType === 'INVENTORY' ? 'OUT_OF_STOCK' : 'IN_STOCK') &&
        c.sourceVersions[i] === row.sourceVersion && c.eventTimes[i] === row.eventTime &&
        c.freshnessStatuses[i] === freshnessSummary[i].status && decision.evidenceReferences.includes(row.observationId));
  });
}

// Both policies start at zero on the same shelf and change only the ETA.
// Closing + pending + fulfilled - new orders recovers the original inbound units.
type Schedule = { units: number; leadTimeDays: number; reorderPoint: number };

function consistentSupply(sim: EvidenceState['simulatedState'], schedule?: Schedule) {
  if (sim.status === 'WITHHELD') return true;
  const { baseline, candidate, horizonDays } = sim;
  const inbound = (row: z.infer<typeof policy>) =>
    row.endingStock + row.endingPendingUnits + row.dailyDemand * horizonDays - row.lostDemandUnits - row.orderedUnits;
  const original = inbound(baseline);
  if (candidate.etaDays >= baseline.etaDays || !Number.isSafeInteger(original) || original <= 0 ||
      original !== inbound(candidate) || (schedule && original !== schedule.units)) return false;
  // A new order cannot arrive on its order day. The catalog supplies the
  // exact lead time once the overview has matched the selected SKU.
  const lead = schedule?.leadTimeDays ?? 1;
  if (lead > horizonDays) return false;
  return [baseline, candidate].every(row => {
    // SS-06 receives shipments on days 0..horizonDays-1. Any later inbound
    // is still pending, alongside only whole lots from orders in this run.
    const pendingOrders = row.endingPendingUnits - (row.etaDays >= horizonDays ? original : 0);
    const receivedOrders = row.orderedUnits - pendingOrders;
    if (pendingOrders < 0 || receivedOrders < 0 || pendingOrders % row.orderQuantity ||
        row.orderedUnits % row.orderQuantity || receivedOrders > (horizonDays - lead) * row.orderQuantity) return false;
    if (schedule) {
      // Receipts only move units from pending to on hand. After the last
      // order, their sum cannot exceed the trigger plus a single lot.
      const position = row.endingStock + row.endingPendingUnits;
      if (pendingOrders > lead * row.orderQuantity ||
          (row.orderedUnits > 0 && position > schedule.reorderPoint + row.orderQuantity) ||
          (position <= schedule.reorderPoint && !pendingOrders)) return false;
    }

    // Starting empty, only the original shipment can serve the first lead
    // days. Unmet demand is lost. Additional orders can only reduce losses.
    const demand = row.dailyDemand;
    const lossWithoutOrders = (days: number) => Math.max(Math.min(days, row.etaDays) * demand, days * demand - original);
    const loss = lossWithoutOrders(horizonDays);
    const avoided = loss - row.lostDemandUnits;
    if (avoided < 0 || avoided > receivedOrders) return false;
    // When the inbound alone exceeds the trigger, no order is placed
    // until the first shipment arrives and some demand has been met.
    const firstOrder = schedule && original > schedule.reorderPoint ? row.etaDays : 0;
    const firstReceipt = Math.min(horizonDays, firstOrder + lead);
    const initialLoss = lossWithoutOrders(firstReceipt);
    const laterLoss = row.lostDemandUnits - initialLoss;
    const laterDays = row.stockoutDays - (demand ? Math.ceil(initialLoss / demand) : 0);
    return laterDays >= 0 && laterDays <= horizonDays - firstReceipt && laterLoss >= laterDays && laterLoss <= laterDays * demand;
  });
}

const forecast = z.object({
  status: z.literal('AVAILABLE'), source: forecastSource, unit: z.literal('items/day'),
  ...forecastIdentity, cutoff: forecastCutoff,
  horizonDays: count.positive(), predictedDailyUnits: count, forecastTotalUnits: count,
  replenishment: z.object({
    status: z.literal('AVAILABLE'), sku: id, onHandUnits: z.literal(0),
    scheduledInbound: shipment,
    assumptions: z.object({
      startDate: z.iso.date(), timeZone: z.literal('Asia/Ho_Chi_Minh'), unit: z.literal('items'),
      horizonDays: count.positive(), leadTimeDays: count.positive(), orderQuantity: count.positive(), reorderPoint: count,
      ordering: z.literal('RECEIVE_THEN_DEMAND_THEN_REORDER'), unmetDemand: z.literal('LOST'),
    }),
  }),
});

// The existing retail context carries the SS-06 inputs. Match the business
// date separately from the elapsed simulation clock, without a second model.
export function matchesShelfForecast({ scope, simulatedState: sim }: EvidenceState,
  catalog?: { sku: string; forecast?: unknown }[], schedule?: Schedule) {
  if (sim.status !== 'SIMULATION_ONLY') return false;
  const rows = catalog?.filter(item => item.sku === sim.sku);
  if (rows?.length !== 1) return false;
  const parsed = forecast.safeParse(rows[0].forecast);
  if (!parsed.success) return false;
  const { cutoff, horizonDays, predictedDailyUnits, forecastTotalUnits, replenishment } = parsed.data;
  const { assumptions, scheduledInbound } = replenishment;
  if (schedule && (schedule.units !== scheduledInbound.units || schedule.leadTimeDays !== assumptions.leadTimeDays ||
      schedule.reorderPoint !== assumptions.reorderPoint)) return false;
  return replenishment.sku === sim.sku && cutoff.clockId === scope.clockId && cutoff.anchorSeconds === scope.end &&
    cutoff.date === sim.cutoffDate && assumptions.startDate === cutoff.date && assumptions.horizonDays === horizonDays &&
    horizonDays === sim.horizonDays && predictedDailyUnits === sim.baseline.dailyDemand &&
    forecastTotalUnits === predictedDailyUnits * horizonDays && assumptions.orderQuantity === sim.baseline.orderQuantity &&
    deliveryDays(scheduledInbound.etaDate, cutoff.date) === sim.baseline.etaDays && consistentSupply(sim, {
      units: scheduledInbound.units, leadTimeDays: assumptions.leadTimeDays, reorderPoint: assumptions.reorderPoint,
    });
}

// Match the server's ordinal JSON key order. Public integrity does not establish source authenticity.
async function digest(value: unknown) {
  const canonical = JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

// The browser can verify these links from public fields. Only the server
// has the full envelopes needed to verify the input and snapshot digests.
async function consistentIdentifiers({ snapshot, schemaVersion, replay, decision, alert, workItem }: EvidenceState) {
  const bindings: [string, string, unknown][] = [
    [replay.replayId, 'replay', { snapshotChecksum: snapshot.checksum, mode: 'SIMULATION', version: schemaVersion }],
  ];
  if (decision && alert && workItem) {
    const { decisionId, objectReference: statePath, state, reasonCode } = decision;
    bindings.push(
      [decisionId, 'decision', { snapshotId: snapshot.snapshotId, statePath, state, reasonCode }],
      [alert.alertId, 'alert', { decisionId }],
      [workItem.workItemId, 'work', { alertId: alert.alertId }],
    );
  }
  for (const { conflictId, reviewReference, statePath, observationIds, reasonCode } of snapshot.conflicts) {
    bindings.push([conflictId, 'conflict', { statePath, observationIds, reasonCode }],
      [reviewReference, 'review', { conflictId }]);
  }
  const valid = await Promise.all(bindings.map(async ([id, kind, seed]) =>
    id === kind + ':' + (await digest(seed)).slice(0, 32)));
  return valid.every(Boolean);
}

export async function verifyEvidenceView(data: EvidenceState) {
  const { replay, releaseLimitation, schemaVersion, mode, scope, snapshot } = data;
  const { deterministic, runs, replayChecksum, ...components } = replay;
  const checks = [
    [replay.viewChecksum, { schemaVersion, mode, scope, snapshot }],
    [replay.observedAfterChecksum, data.observedState],
    [replay.simulatedChecksum, data.simulatedState],
    [replay.decisionChecksum, data.decision],
    [replay.alertChecksum, data.alert],
    [replay.workQueueChecksum, data.workItem],
    [replayChecksum, { ...components, releaseLimitation }],
  ] as const;
  const valid = await Promise.all(checks.map(async ([expected, value]) => await digest(value) === expected));
  if (!deterministic || runs !== 2 || !valid.every(Boolean) ||
      !consistentWindow(data) || !consistentSources(data) || !consistentSupply(data.simulatedState) ||
      !await consistentIdentifiers(data)) {
    throw new Error('Bằng chứng và kết quả phát lại không khớp.');
  }
  return data;
}
