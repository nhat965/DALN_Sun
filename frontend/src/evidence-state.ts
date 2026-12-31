import { z } from 'zod';

const count = z.number().int().nonnegative();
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
const policy = z.strictObject({
  etaDays: count.max(30), dailyDemand: count.max(100), orderQuantity: count.positive().max(100), stockoutDays: count,
  lostDemandUnits: count, orderedUnits: count, endingStock: count, endingPendingUnits: count,
});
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
  scope: z.strictObject({
    storeId: id, floorId: id, fixtureRevision: id, layoutVersion: id, layoutRevision: count,
    placementRevision: id, clockId: id, start: count, end: count,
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
      eventTime: z.iso.datetime(), ingestTime: z.iso.datetime(),
    })),
    observationsApplied: z.array(observationId),
    observationsRejected: z.array(z.strictObject({ observationId, reasonCode: id })),
    geometrySummary: z.array(id), calibrationSummary: z.array(id), clockSummary: z.array(z.literal('SIMULATED')),
    conflicts: z.array(z.strictObject({
      conflictId: reference('conflict'), reasonCode: id, resolutionState: z.literal('HOLD_FOR_REVIEW'),
      reviewReference: reference('review'), sourceIds: z.array(id), values: z.array(observedValue.nullable()),
      previousConflictId: reference('conflict').optional(), statePath: path, observationIds: z.array(observationId),
      sourceVersions: z.array(id), eventTimes: z.array(z.iso.datetime()), createdAt: z.iso.datetime(),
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
    mode: z.literal('SIMULATION'), confidence: z.number().min(0).max(1), createdEventTime: z.iso.datetime(),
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
  if (scope.end <= scope.start || s.checksum !== r.snapshotChecksum || s.currentStateChecksum !== r.observedBeforeChecksum ||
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

// The public v1 facade models one closing tick. The internal reducer can keep
// many versions, but this view only receives the fixture's initial snapshot.
const modeledSource = {
  manifestId: 'synthetic-state-engine-v1', sourceVersion: '1.0.0',
  epoch: '2026-12-01T00:00:00.000Z', maxAgeSeconds: 60,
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
  if (s.lineage.length !== 2 || !camera || !stock || s.lineage[0].sourceId >= s.lineage[1].sourceId ||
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
  if (decision.floorId !== scope.floorId || !decision.zoneId || !decision.sku || paths.length !== 1 ||
      observedState[paths[0]].sourceReferences.length !== s.lineage.length) return false;
  if (held) return s.conflicts.length === 1 && !s.conflicts[0].previousConflictId &&
    s.conflicts[0].reasonCode === 'SOURCE_VALUE_CONFLICT' && observedState[paths[0]].value === undefined;
  return !stale && simulatedState.status === 'SIMULATION_ONLY' && Object.keys(simulatedState.projection).length === 1;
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
function consistentSupply(sim: EvidenceState['simulatedState']) {
  if (sim.status === 'WITHHELD') return true;
  const { baseline, candidate, horizonDays } = sim;
  const inbound = (row: z.infer<typeof policy>) =>
    row.endingStock + row.endingPendingUnits + row.dailyDemand * horizonDays - row.lostDemandUnits - row.orderedUnits;
  const original = inbound(baseline);
  if (candidate.etaDays >= baseline.etaDays || !Number.isSafeInteger(original) || original < 0 ||
      original !== inbound(candidate)) return false;
  return [baseline, candidate].every(row => {
    // SS-06 receives shipments on days 0..horizonDays-1. Any later inbound
    // is still pending, alongside only whole lots from orders in this run.
    const pendingOrders = row.endingPendingUnits - (row.etaDays >= horizonDays ? original : 0);
    return pendingOrders >= 0 && pendingOrders <= row.orderedUnits && pendingOrders % row.orderQuantity === 0 &&
      row.orderedUnits % row.orderQuantity === 0 && row.lostDemandUnits >= row.stockoutDays &&
      row.lostDemandUnits <= row.stockoutDays * row.dailyDemand;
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
