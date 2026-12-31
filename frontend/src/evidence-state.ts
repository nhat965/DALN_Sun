import { z } from 'zod';

const count = z.number().int().nonnegative();
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/);
const reference = (kind: string) => z.string().regex(new RegExp('^' + kind + ':[a-f0-9]{32}$'));
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const path = z.string().regex(/^shelf\.[a-zA-Z0-9-]+\.stockStatus$/);
const release = z.enum(['CANDIDATE_OR_BLOCKED', 'HOLD_FOR_REVIEW', 'BLOCKED_PREFLIGHT']);
const state = z.enum(['CANDIDATE', 'HOLD_FOR_REVIEW']);
const reason = z.enum(['INVENTORY_RISK_CANDIDATE', 'SOURCE_CONFLICT_HOLD_FOR_REVIEW']);
const observedValue = z.enum(['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK']);
const policy = z.object({
  etaDays: count, dailyDemand: count, orderQuantity: count, stockoutDays: count,
  lostDemandUnits: count, orderedUnits: count, endingStock: count, endingPendingUnits: count,
});
const linked = z.object({
  decisionReference: reference('decision'), snapshotReference: reference('snapshot'),
  zoneId: id.nullable(), floorId: id.nullable(), sku: id.nullable(),
  state, evidenceStatus: state, simulationOnly: z.literal(true),
});
const priority = z.enum(['HIGH', 'REVIEW']);
const observationId = reference('observation');

export const evidenceStateSchema = z.object({
  schemaVersion: z.literal('1.0.0'), mode: z.literal('SIMULATION_ONLY'),
  scope: z.object({
    storeId: id, floorId: id, fixtureRevision: id, layoutVersion: id, layoutRevision: count,
    placementRevision: id, clockId: id, start: count, end: count,
  }),
  snapshot: z.object({
    snapshotId: reference('snapshot'), checksum: hash, stateVersion: count.positive(), currentStateChecksum: hash,
    storeId: id.nullable(), sessionId: id.nullable(), tick: count.optional(), releaseState: release,
    decisionReferences: z.array(reference('decision')).max(1),
    evidenceSummary: z.object({
      status: z.enum(['BLOCKED', 'CANDIDATE', 'HOLD_FOR_REVIEW']), reasons: z.array(id),
    }),
    freshnessSummary: z.array(z.object({
      observationId, sourceId: id, status: z.enum(['FRESH', 'STALE', 'MISSING', 'UNKNOWN']),
    })),
    lineage: z.array(z.object({
      observationId, sourceId: id, sourceType: z.enum(['INVENTORY', 'CAMERA']), manifestId: id, sourceVersion: id,
    })),
    observationsApplied: z.array(observationId),
    geometrySummary: z.array(id), calibrationSummary: z.array(id), clockSummary: z.array(z.literal('SIMULATED')),
    conflicts: z.array(z.object({
      conflictId: reference('conflict'), reasonCode: id, resolutionState: z.literal('HOLD_FOR_REVIEW'),
      reviewReference: reference('review'), sourceIds: z.array(id), values: z.array(observedValue.nullable()),
    })),
  }),
  observedState: z.record(path, z.object({
    status: z.enum(['OBSERVED', 'HOLD_FOR_REVIEW']), value: observedValue.optional(),
    sourceReferences: z.array(observationId).nonempty(),
  })),
  simulatedState: z.discriminatedUnion('status', [
    z.object({
      status: z.literal('SIMULATION_ONLY'), parentStateChecksum: hash, sku: id, unit: z.literal('items'),
      cutoffDate: z.iso.date(), horizonDays: count.positive(), baseline: policy, candidate: policy,
      projection: z.record(path, z.object({ status: z.literal('PROJECTED'), value: observedValue })),
    }),
    z.object({ status: z.literal('WITHHELD'), parentStateChecksum: hash, reasonCode: id }),
  ]),
  decision: z.object({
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
  replay: z.object({
    replayId: reference('replay'), snapshotChecksum: hash, deterministic: z.literal(true), runs: z.literal(2),
    inputChecksum: hash, observedBeforeChecksum: hash, observedAfterChecksum: hash, simulatedChecksum: hash,
    decisionChecksum: hash, alertChecksum: hash, workQueueChecksum: hash, replayChecksum: hash,
    timeline: z.object({ mode: z.literal('SYNTHETIC'), timeline_id: id, frames: z.array(count), index: count }).nullable(),
  }),
  releaseLimitation: z.object({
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
        !s.clockSummary.length || !s.geometrySummary.includes(scope.layoutVersion) || !s.calibrationSummary.length ||
        s.freshnessSummary.length !== s.lineage.length || !s.lineage.every((row, i) =>
          row.observationId === s.freshnessSummary[i].observationId && row.sourceId === s.freshnessSummary[i].sourceId)) return false;
  }
  if (status === 'BLOCKED') return !d && !alert && !work && !s.conflicts.length && !s.decisionReferences.length &&
    s.releaseState === 'BLOCKED_PREFLIGHT' && sim.status === 'WITHHELD';
  if (!d || !alert || !work || !s.lineage.length || d.state !== status || d.evidenceStatus !== status ||
      d.releaseState !== s.releaseState || d.stateReference !== s.snapshotId || d.snapshotChecksum !== s.checksum ||
      s.decisionReferences[0] !== d.decisionId || alert.reasonCode !== d.reasonCode ||
      work.alertReference !== alert.alertId || work.replayReference !== r.replayId || work.priority !== d.priority ||
      ![work, alert].every(row => row.decisionReference === d.decisionId && row.snapshotReference === s.snapshotId &&
        row.state === status && row.evidenceStatus === status && row.zoneId === d.zoneId && row.floorId === d.floorId && row.sku === d.sku)) return false;
  const entry = data.observedState[d.objectReference];
  if (!entry || !d.evidenceReferences.every(ref => s.lineage.some(row => row.observationId === ref &&
      d.sourceManifestReferences.includes(row.manifestId)) && entry.sourceReferences.includes(ref))) return false;
  if (status === 'HOLD_FOR_REVIEW') return s.conflicts.length > 0 && s.releaseState === status &&
    d.reasonCode === 'SOURCE_CONFLICT_HOLD_FOR_REVIEW' && entry.status === status && d.confidence === 0 &&
    s.conflicts.every(c => d.reviewReferences.includes(c.reviewReference) && c.sourceIds.length === c.values.length) &&
    sim.status === 'WITHHELD';
  const ids = new Set(s.lineage.map(row => row.observationId));
  const complete = (refs: string[]) => refs.length === 2 && new Set(refs).size === 2 && refs.every(ref => ids.has(ref));
  const camera = s.lineage.find(row => row.sourceType === 'CAMERA');
  return s.lineage.length === 2 && ids.size === 2 && new Set(s.lineage.map(row => row.sourceId)).size === 2 &&
    !!camera && s.lineage.some(row => row.sourceType === 'INVENTORY') && s.lineage[0].sourceVersion === s.lineage[1].sourceVersion &&
    s.calibrationSummary[0] === 'r12-nadir-v1-' + camera.sourceId &&
    s.evidenceSummary.reasons.includes('INDEPENDENT_EVIDENCE_MISSING') &&
    s.evidenceSummary.reasons.every(value => ['SYNTHETIC_ONLY', 'INDEPENDENT_EVIDENCE_MISSING'].includes(value)) &&
    complete(s.observationsApplied) && complete(d.evidenceReferences) && complete(entry.sourceReferences) &&
    !s.conflicts.length && !d.reviewReferences.length && d.reasonCode === 'INVENTORY_RISK_CANDIDATE' &&
    s.releaseState === 'CANDIDATE_OR_BLOCKED' && d.floorId === scope.floorId && !!d.sku && !!d.zoneId &&
    s.geometrySummary.length === 1 && s.calibrationSummary.length === 1 &&
    s.freshnessSummary.every(row => row.status === 'FRESH' && s.observationsApplied.includes(row.observationId)) &&
    entry.status === 'OBSERVED' && entry.value === 'OUT_OF_STOCK' && sim.status === 'SIMULATION_ONLY' &&
    sim.sku === d.sku && !!sim.projection[d.objectReference];
}, 'Bằng chứng hoặc liên kết giữa các trạng thái chưa hợp lệ.');

export type EvidenceState = z.infer<typeof evidenceStateSchema>;
