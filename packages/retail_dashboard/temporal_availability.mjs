import { createHash } from 'node:crypto';
import { assertEvidenceData, evidenceChecksum, evidenceId, freezeEvidence, requireEvidence } from '../contracts/evidence_state.mjs';
import { createRetailObservation, recoverRetailObservation, publicRetail } from '../contracts/retail_observation.mjs';

const version = 'availability-interval-1.0.0';
const observed = state => state === 'IN_STOCK' || state === 'OUT_OF_STOCK';
const [open, close] = publicRetail.clock.window;
// Prefix count of expected observations in [0, tick). Hours outside the
// publisher's window do not hide a dropped close or create an artificial gap.
const slotsBefore = tick => Math.floor(tick / 24) * (close - open) + Math.max(0, Math.min(tick % 24, close) - open);
const fail = (ok, code) => requireEvidence(ok, code, 'Public research history is inconsistent.');
const output = (frame, events, reason = null) => Object.freeze({ frame, events: Object.freeze(events), reason });

export function availabilityEvents(next, previous) {
  const { observation: row, evidenceReferences: refs, gap, value, episodeId, duration, replayReference } = next;
  const types = [];
  if (gap || value === 'MISSING_DATA') types.push('DATA_GAP');
  if (value === 'UNKNOWN') types.push('STOCK_STATUS_UNKNOWN');
  if (value === 'HOLD_FOR_REVIEW') types.push('SOURCE_CONFLICT_HOLD_FOR_REVIEW');
  if (value === 'OUT_OF_STOCK') {
    types.push(duration === 1 ? 'STOCKOUT_STARTED' : 'STOCKOUT_CONTINUED');
    if (duration === 1 && next.episodesToday > 1 && previous?.value === 'IN_STOCK') types.push('REPEATED_STOCKOUT');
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
  // Only ordered scalar fields and arrays of IDs. Byte-identical to the v1
  // canonical digest without its general-purpose object-key traversal.
  const tuple = [version, frame.stateVersion, frame.previousStateChecksum, frame.evidenceReferences,
    frame.value, frame.episodeId, frame.duration, frame.episodesToday, frame.leftCensored, frame.gap,
    frame.conflicts.map(c => c.conflictId)];
  return createHash('sha256').update(JSON.stringify(tuple)).digest('hex');
}

const replayFor = row => [publicRetail.manifestId, row.storeId, row.productId, row.lineage.date, row.lineage.hour].join(':');
const matches = (a, b) => evidenceChecksum(a) === evidenceChecksum(b);
const valid = ok => fail(ok, 'CHECKPOINT_MISMATCH');
const exact = (value, keys) => valid(value && !Array.isArray(value) && typeof value === 'object' &&
  keys.length === Object.keys(value).length && keys.every(k => Object.hasOwn(value, k)));

function checkCurrent(current, scope, rules) {
  const many = current.evidenceReferences?.length > 1;
  exact(current, ['observation', 'watermark', 'stateVersion', 'previousStateChecksum', 'currentStateChecksum',
    'evidenceReferences', 'conflicts', 'value', 'gap', 'duration', 'episodesToday', 'leftCensored',
    'episodeId', 'replayReference', 'snapshotId', ...(many ? ['additionalClaims'] : [])]);
  const claims = [current.observation, ...(many ? current.additionalClaims : [])];
  valid(claims.length <= rules.limit && many === (claims.length > 1));
  const group = claims.map(recoverRetailObservation);
  const row = group[0];
  const refs = group.map(c => c.observationId);
  valid(matches(group, claims) && new Set(refs).size === refs.length && matches(refs, current.evidenceReferences));
  valid(group.every((c, i) => c.storeId === scope.storeId && c.productId === scope.productId &&
    c.tick === current.watermark && (!i || rules.order(group[i - 1], c) <= 0)));
  const conflicts = disputes(group, rules);
  const expected = conflicts.length ? 'HOLD_FOR_REVIEW' : row.freshness.status === 'STALE' ? 'UNKNOWN' : row.payload.value;
  valid(matches(conflicts, current.conflicts) && current.value === expected &&
    current.replayReference === replayFor(row) && current.currentStateChecksum === stateDigest(current) &&
    current.snapshotId === 'snapshot:' + current.currentStateChecksum.slice(0, 32));
  const { stateVersion, previousStateChecksum, duration, episodesToday, leftCensored, episodeId, gap } = current;
  valid(Number.isInteger(stateVersion) && stateVersion > 0 && stateVersion <= row.tick + 1 &&
    (stateVersion === 1 ? previousStateChecksum === null : typeof previousStateChecksum === 'string' &&
      /^[a-f0-9]{64}$/.test(previousStateChecksum)));
  const activeSlots = Math.max(0, Math.min(16, row.lineage.hour - 5));
  valid(Number.isInteger(episodesToday) && episodesToday >= 0 &&
    episodesToday <= Math.min(stateVersion, Math.ceil(activeSlots / 2)) &&
    typeof leftCensored === 'boolean' && typeof gap === 'boolean' &&
    (!gap || stateVersion > 1 && slotsBefore(row.tick) > 0 && stateVersion <= row.tick));
  if (expected === 'OUT_OF_STOCK') {
    valid(Number.isInteger(duration) && duration > 0 && duration <= Math.min(activeSlots, stateVersion) &&
      episodesToday > 0 && typeof episodeId === 'string' && /^episode:[a-f0-9]{32}$/.test(episodeId) &&
      (!gap || duration === 1) && (leftCensored || !gap && activeSlots > duration && stateVersion > duration));
    if (duration === 1) valid(episodeId === evidenceId('episode', [version, row.storeId, row.productId, row.tick, refs]));
  } else valid(episodeId === null && !leftCensored && duration === 0);
}

function checkedCheckpoint(packet, rules) {
  assertEvidenceData(packet);
  exact(packet, ['checksum', 'version', 'revision', 'scope', 'current']);
  const { checksum, ...saved } = packet;
  valid(checksum === evidenceChecksum(saved) && saved.version === version && saved.revision === publicRetail.revision);
  const { current, scope } = saved;
  exact(scope, ['storeId', 'productId']);
  if (current !== null) {
    try { checkCurrent(current, scope, rules); }
    catch { valid(false); }
  }
  return freezeEvidence(structuredClone(saved));
}

function disputes(group, { compareClaims, conflictRecord }) {
  if (group.length === 1) return [];
  const row = group[0];
  const gates = new Map(group.map(r => [r.observationId, { freshness: r.freshness.status }]));
  const reasons = compareClaims(group, gates, new Set());
  if (!reasons.length && group.some(r => r.payload.sale !== row.payload.sale || r.payload.value !== row.payload.value)) {
    reasons.push('SOURCE_VALUE_CONFLICT');
  }
  return reasons.map(reason => freezeEvidence(conflictRecord(row.payload.statePath, group, reason,
    group.map(r => r.freshness.status), null, group.at(-1).ingestTime)));
}

// Called only by the evidence reducer. Its comparator and review vocabulary are shared.
// A store/product watermark finalizes one business-hour bucket, not a whole session.
export function temporalProjection(scope, rules, checkpoint) {
  const { order, limit } = rules;
  const partition = Object.freeze({ storeId: scope.storeId, productId: scope.productId });
  fail(Number.isInteger(partition.storeId) && partition.storeId >= 0 && partition.storeId < 898 &&
    Number.isInteger(partition.productId) && partition.productId >= 0 && partition.productId < 865, 'SCOPE_MISMATCH');
  const restored = checkpoint === null ? null : checkedCheckpoint(checkpoint, rules);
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
    const gap = Boolean(current && current.watermark + 1 < row.tick &&
      slotsBefore(row.tick) > slotsBefore(current.watermark + 1));
    const adjacent = !gap && priorHour && active && previous.tick + 1 === row.tick ? current : null;
    const prior = adjacent && observed(adjacent.value) ? adjacent : null;
    const refs = Object.freeze(group.map(r => r.observationId));
    const conflicts = disputes(group, rules);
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
      replayReference: replayFor(row),
    };
    // Recompute the complete conflict record during restore. Common single
    // claims retain their original shape and checkpoint checksum.
    if (group.length > 1) frame.additionalClaims = Object.freeze(group.slice(1));
    frame.currentStateChecksum = stateDigest(frame);
    frame.snapshotId = 'snapshot:' + frame.currentStateChecksum.slice(0, 32);
    current = Object.freeze(frame);
    return output(current, availabilityEvents(current, prior));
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
      const saved = checkedCheckpoint(previous, rules);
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
