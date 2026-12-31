import { assertEvidenceData, evidenceChecksum, evidenceId, freezeEvidence, requireEvidence } from '../contracts/evidence_state.mjs';
import { createRetailObservation, recoverRetailObservation, publicRetail } from '../contracts/retail_observation.mjs';

const version = 'availability-interval-1.0.0';
const observed = state => state === 'IN_STOCK' || state === 'OUT_OF_STOCK';
const fail = (ok, code) => requireEvidence(ok, code, 'Public research history is inconsistent.');
const output = (frame, events, reason = null) => Object.freeze({ frame, events: Object.freeze(events), reason });

function eventsFor(row, previous, next, refs, gap) {
  const { value, episodeId, duration, replayReference } = next;
  const types = [];
  if (gap || value === 'MISSING_DATA') types.push('DATA_GAP');
  if (value === 'UNKNOWN') types.push('STOCK_STATUS_UNKNOWN');
  if (value === 'HOLD_FOR_REVIEW') types.push('SOURCE_CONFLICT_HOLD_FOR_REVIEW');
  if (value === 'OUT_OF_STOCK') {
    types.push(duration === 1 ? 'STOCKOUT_STARTED' : 'STOCKOUT_CONTINUED');
    if (duration === 1 && next.episodesToday > 1 && !gap) types.push('REPEATED_STOCKOUT');
    if (duration === 3) types.push('PROLONGED_STOCKOUT');
  } else if (value === 'IN_STOCK' && previous?.value === 'OUT_OF_STOCK') {
    types.push('AVAILABILITY_RECOVERED');
  }
  if (row.payload.sale > 0 && !['IN_STOCK', 'NOT_OBSERVED'].includes(value)) types.push('SALES_WITHOUT_STOCK_CONFIRMATION');
  return types.map(eventType => Object.freeze({
    eventId: evidenceId('event', [version, eventType, refs, episodeId]), eventType,
    storeId: row.storeId, productId: row.productId, eventTime: row.eventTime,
    previousState: previous?.value ?? null, currentState: value,
    sourceReferences: refs, evidenceStatus: 'DIAGNOSTIC',
    uncertainty: next.leftCensored ? 'START_UNKNOWN' : 'HOURLY_PUBLISHER_LABEL',
    ruleVersion: version, reasonCode: eventType, replayReference,
    episodeId: eventType === 'AVAILABILITY_RECOVERED' ? previous.episodeId : episodeId,
  }));
}

function stateDigest(frame) {
  return evidenceChecksum([version, frame.stateVersion, frame.previousStateChecksum, frame.evidenceReferences,
    frame.value, frame.episodeId, frame.duration, frame.episodesToday, frame.leftCensored, frame.gap,
    frame.conflicts.map(c => c.conflictId)]);
}

function checkedCheckpoint(packet) {
  assertEvidenceData(packet);
  const { checksum, ...saved } = packet;
  fail(checksum === evidenceChecksum(saved) && saved.version === version &&
    saved.revision === publicRetail.revision, 'CHECKPOINT_MISMATCH');
  const { current, scope } = saved;
  if (current) {
    const claim = recoverRetailObservation(current.observation);
    fail(evidenceChecksum(claim) === evidenceChecksum(current.observation) &&
      claim.storeId === scope.storeId && claim.productId === scope.productId &&
      current.watermark === claim.tick && current.currentStateChecksum === stateDigest(current) &&
      current.snapshotId === 'snapshot:' + current.currentStateChecksum.slice(0, 32) &&
      current.evidenceReferences.includes(claim.observationId) && current.duration <= 16 &&
      current.stateVersion > 0 && current.duration >= 0 && current.episodesToday >= 0,
    'CHECKPOINT_MISMATCH');
  }
  return freezeEvidence(structuredClone(saved));
}

// Called only by the evidence reducer. Its comparator and review vocabulary are shared.
// A store/product watermark finalizes one business-hour bucket, not a whole session.
export function temporalProjection(scope, { compareClaims, conflictRecord, order, limit }, checkpoint) {
  const partition = Object.freeze({ storeId: scope.storeId, productId: scope.productId });
  const restored = checkpoint ? checkedCheckpoint(checkpoint) : null;
  fail(!restored || evidenceChecksum(restored.scope) === evidenceChecksum(partition), 'SCOPE_MISMATCH');
  let current = restored?.current ?? null;

  function commit(group) {
    const row = group[0];
    if (current && row.tick <= current.watermark) {
      if (row.tick === current.watermark && group.every(item => current.evidenceReferences.includes(item.observationId))) {
        return output(current, [], 'DUPLICATE_OBSERVATION');
      }
      // Finalized intervals never change on arrival. Revise from an earlier checkpoint.
      return output(current, [], 'LATE_REPLAY_REQUIRED');
    }
    const previous = current?.observation;
    const active = row.lineage.hour >= 6 && row.lineage.hour < 22;
    const sameDay = previous?.lineage.date === row.lineage.date;
    const priorHour = sameDay && previous.lineage.hour >= 6 && previous.lineage.hour < 22;
    const gap = Boolean(current && active && (priorHour ? current.watermark + 1 < row.tick :
      row.lineage.hour > 6 || row.tick - current.watermark > 24));
    const adjacent = !gap && priorHour && active && previous.tick + 1 === row.tick ? current : null;
    const prior = adjacent && observed(adjacent.value) ? adjacent : null;
    const refs = Object.freeze(group.map(r => r.observationId));
    const conflicts = [];
    if (group.length > 1) {
      const gates = new Map(group.map(r => [r.observationId, { freshness: r.freshness.status }]));
      const reasons = compareClaims(group, gates, new Set());
      // Different publisher values for the same source key include reported sales.
      if (!reasons.length && group.some(r => r.payload.sale !== row.payload.sale || r.payload.value !== row.payload.value)) {
        reasons.push('SOURCE_VALUE_CONFLICT');
      }
      for (const reason of reasons) {
        conflicts.push(freezeEvidence(conflictRecord(row.payload.statePath, group, reason,
          group.map(r => r.freshness.status), null, group.at(-1).ingestTime)));
      }
    }
    const value = conflicts.length ? 'HOLD_FOR_REVIEW' :
      row.freshness.status === 'STALE' ? 'UNKNOWN' : row.payload.value;
    const outage = value === 'OUT_OF_STOCK';
    const continuing = outage && prior?.value === 'OUT_OF_STOCK';
    const episodeId = !outage ? null : continuing ? prior.episodeId :
      evidenceId('episode', [version, row.storeId, row.productId, row.tick, refs]);
    const frame = {
      stateVersion: (current?.stateVersion ?? 0) + 1, previousStateChecksum: current?.currentStateChecksum ?? null,
      watermark: row.tick, observation: row, evidenceReferences: refs, conflicts: Object.freeze(conflicts),
      value, gap, duration: outage ? (continuing ? prior.duration + 1 : 1) : 0,
      episodesToday: (sameDay ? current.episodesToday : 0) + Number(outage && !continuing),
      leftCensored: Boolean(outage && (continuing ? prior.leftCensored : !prior)), episodeId,
      replayReference: [publicRetail.manifestId, row.storeId, row.productId, row.lineage.date, row.lineage.hour].join(':'),
    };
    frame.currentStateChecksum = stateDigest(frame);
    frame.snapshotId = 'snapshot:' + frame.currentStateChecksum.slice(0, 32);
    current = Object.freeze(frame);
    return output(current, eventsFor(row, prior, current, refs, gap));
  }

  function canonical(input) {
    const row = createRetailObservation(input);
    fail(row.storeId === partition.storeId && row.productId === partition.productId, 'SCOPE_MISMATCH');
    return row;
  }

  return Object.freeze({
    append: input => commit([canonical(input)]),
    batch(input) {
      fail(Array.isArray(input) && input.length > 0 && input.length <= limit, 'SESSION_LIMIT');
      assertEvidenceData(input);
      const sorted = input.map(canonical).sort(order);
      const output = [];
      for (let i = 0; i < sorted.length;) {
        const start = i;
        while (i < sorted.length && sorted[i].tick === sorted[start].tick) i++;
        const group = new Map(sorted.slice(start, i).map(r => [r.observationId, r]));
        output.push(commit([...group.values()]));
      }
      return Object.freeze(output);
    },
    checkpoint() {
      const saved = { version, revision: publicRetail.revision, scope: partition, current };
      return Object.freeze({ ...saved, checksum: evidenceChecksum(saved) });
    },
    rollback(previous) {
      const saved = checkedCheckpoint(previous);
      fail(current && evidenceChecksum(saved.scope) === evidenceChecksum(partition) &&
        current.stateVersion === (saved.current?.stateVersion ?? 0) + 1 &&
        current.previousStateChecksum === (saved.current?.currentStateChecksum ?? null), 'NOT_PREDECESSOR');
      current = saved.current;
      return current;
    },
    // Historical snapshots are immutable. Only report a live value for its own finalized slot.
    asOf(tick) {
      return current && tick === current.watermark ? current : null;
    },
  });
}
