import { isProxy } from 'node:util/types';
import { temporalProjection } from './temporal_availability.mjs';
import { inventoryProjection, catalogProjection, channelProjection, intradayProjection, commercialProjection } from './inventory_ledger.mjs';
import {
  EVIDENCE_STATE_VERSION, assertSnapshotShape, createObservationEnvelope, evaluateEvidence, prepareEvidenceEvaluation,
  evidenceChecksum, evidenceId, immutableSnapshotCopy, isUnresolvedIdentifier, requireEvidence,
} from '../contracts/evidence_state.mjs';

const MAX_OBSERVATIONS = 1000;

// v1 remains a session of simultaneous claims. Public history shares conflict
// resolution but scopes claims to a single finalized product interval.
export function createRetailSession(scope, checkpoint = null) {
  return temporalProjection(scope, { compareClaims, conflictRecord, order, limit: MAX_OBSERVATIONS }, checkpoint);
}

export function createInventorySession(scope, checkpoint = null, parameters = {}) {
  return inventoryProjection(scope, { compareClaims, conflictRecord, order, limit: MAX_OBSERVATIONS }, checkpoint, parameters);
}

export function reduceInventorySignals(rows, asOf, selection) {
  const rules = { compareClaims, conflictRecord, order, limit: MAX_OBSERVATIONS };
  return selection === undefined ? channelProjection(rows, asOf, rules) : intradayProjection(rows, asOf, rules, selection);
}

export function reduceCommercialInventory(rows, knownAt, selection) {
  return commercialProjection(rows, knownAt, { compareClaims, conflictRecord, order, limit: MAX_OBSERVATIONS }, selection);
}

export function inventoryListing(scope, day, rows, history, seed) {
  return catalogProjection(scope, { compareClaims, conflictRecord, order, limit: MAX_OBSERVATIONS }, day, rows, history, seed);
}

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const compareTime = (a, b) => compare(a.eventTime, b.eventTime) || compare(a.ingestTime, b.ingestTime);
const order = (a, b) => compareTime(a, b) || compare(a.sourceId, b.sourceId) || compare(a.observationId, b.observationId);
const unique = values => [...new Set(values)].sort();
const different = values => new Set(values).size > 1;
const latestIngest = rows => rows.reduce((time, row) => time > row.ingestTime ? time : row.ingestTime, undefined);
const sameScope = (a, b) => a.storeId === b.storeId && a.sessionId === b.sessionId && a.mode === b.mode;

// Keep deterministic insertion order on the product's Node 20 baseline.
function groupRows(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

function conflictRecord(statePath, rows, reasonCode, freshnessStatuses, previous, createdAt) {
  // Keep parallel fields in the same observation order, including rejected stale claims.
  const observationIds = rows.map(row => row.observationId);
  const conflictId = evidenceId('conflict', { statePath, observationIds, reasonCode });
  return {
    conflictId, statePath, observationIds, ...(previous && { previousConflictId: previous.conflictId }),
    sourceIds: rows.map(row => row.sourceId),
    sourceVersions: rows.map(row => row.sourceVersion),
    values: rows.map(row => row.payload.value),
    eventTimes: rows.map(row => row.eventTime),
    evidenceStatuses: rows.map(row => row.evidenceStatus),
    freshnessStatuses,
    reasonCode, resolutionState: 'HOLD_FOR_REVIEW',
    createdAt,
    reviewReference: evidenceId('review', { conflictId }),
  };
}

function ticksDisagree(rows) {
  if (rows.every(row => row.tick === undefined)) return false;
  return rows.some((row, index) => {
    if (row.tick === undefined) return true;
    const prior = rows[index - 1];
    if (!prior) return false;
    return row.eventTime === prior.eventTime ? row.tick !== prior.tick : row.tick <= prior.tick;
  });
}

// An expired reading can stop blocking only when the same source refreshes the
// same claim. All historical rows remain available for conflict review and rollback.
function refreshKey(row) {
  const { sourceId, sourceVersion, sourceType, clockQuality, geometryVersion, calibrationVersion,
    lineage, payload, timezone } = row;
  return evidenceChecksum({ sourceId, sourceVersion, sourceType, clockQuality, geometryVersion,
    calibrationVersion, lineage, payload, timezone, maxAgeSeconds: row.freshness.maxAgeSeconds });
}

// One source and state path share a validity policy throughout this session.
// A conflicting limit disqualifies this stream even while its first reading is fresh.
function ageLimitMismatch(rows) {
  return different(rows.map(row => row.freshness.maxAgeSeconds).filter(limit => limit !== undefined));
}

function sessionGates(observations) {
  const watermark = latestIngest(observations);
  const gates = new Map();
  for (const rows of groupRows(observations, row => row.sourceId + ':' + row.payload.statePath).values()) {
    const mismatch = ageLimitMismatch(rows);
    for (const row of rows) {
      const gate = evaluateEvidence(row, watermark);
      gates.set(row.observationId, mismatch ? {
        ...gate, status: 'BLOCKED', expiredOnly: false, reasons: ['FRESHNESS_POLICY_MISMATCH', ...gate.reasons],
      } : gate);
    }
  }
  return { gates, watermark };
}

function compareClaims(rows, gates, late) {
  const reasons = [];
  const claims = rows.filter(row => ['FRESH', 'STALE'].includes(gates.get(row.observationId).freshness));
  if (different(claims.map(row => row.payload.value))) {
    reasons.push('SOURCE_VALUE_CONFLICT');
    if (different(claims.map(row => gates.get(row.observationId).freshness))) reasons.push('STALE_SOURCE_CONFLICT');
  }
  if (different(rows.map(row => row.sourceVersion))) reasons.push('SOURCE_VERSION_MISMATCH');
  if (different(rows.map(row => row.geometryVersion))) reasons.push('GEOMETRY_VERSION_MISMATCH');
  if (different(rows.map(row => row.calibrationVersion))) reasons.push('CALIBRATION_VERSION_MISMATCH');
  if (different(rows.map(row => row.clockQuality.status)) || different(rows.map(row => row.clockQuality.clockId)) ||
      different(rows.map(row => row.timezone)) || ticksDisagree(rows)) {
    reasons.push('CLOCK_MISMATCH');
  }
  if (['sku', 'floorId', 'zoneId'].some(key => different(rows.map(row => row.payload[key]).filter(Boolean)))) {
    reasons.push('OBJECT_MISMATCH');
  }
  if (rows.some(row => late.has(row.observationId))) reasons.push('OUT_OF_ORDER_OBSERVATION');
  if (rows.some(row => row.releaseState === 'HOLD_FOR_REVIEW')) reasons.push('SOURCE_HOLD_FOR_REVIEW');
  return reasons;
}

// A session has one floor, layout and clock domain. Local paths cannot hide a split
// scope. Calibration and adapter revisions are also compared for the same source.
function scopeConflicts(rows) {
  const checks = [
    ['GEOMETRY_VERSION_MISMATCH', row => row.geometryVersion],
    ['CLOCK_MISMATCH', row => [row.clockQuality.clockId, row.timezone, row.clockQuality.status].join('|')],
    ['OBJECT_MISMATCH', row => row.payload.floorId],
  ];
  const mismatches = [];
  if (different(rows.map(row => row.payload.statePath))) {
    if (ticksDisagree(rows)) mismatches.push(['CLOCK_MISMATCH', rows]);
    for (const [reason, read] of checks) {
      if (different(rows.map(read).filter(Boolean))) mismatches.push([reason, rows]);
    }
  }
  for (const [id, claims] of groupRows(rows, row => row.sourceId)) {
    if (isUnresolvedIdentifier(id)) continue;
    if (different(claims.map(row => row.sourceType))) mismatches.push(['SOURCE_TYPE_MISMATCH', claims]);
    if (!different(claims.map(row => row.payload.statePath))) continue;
    if (different(claims.map(row => row.sourceVersion))) mismatches.push(['SOURCE_VERSION_MISMATCH', claims]);
    if (different(claims.map(row => row.calibrationVersion))) mismatches.push(['CALIBRATION_VERSION_MISMATCH', claims]);
  }
  return mismatches;
}

function lateClaims(rejected) {
  return new Set(rejected.filter(row => row.reasonCode === 'OUT_OF_ORDER_OBSERVATION').map(row => row.observationId));
}

// Several channels can produce the same reason on a shelf. Creation and
// restoration must agree on the union of claims supporting that review.
function conflictClaims(observations, groups, gates, late) {
  const pending = new Map();
  const add = (path, rows, reason, coversPath = false) => {
    const key = path + ':' + reason;
    if (!pending.has(key)) pending.set(key, { path, reason, claims: new Set() });
    const record = pending.get(key);
    // Local comparisons include every reading on the path. Cross-shelf
    // checks can include just the affected source, even on the anchor shelf.
    if (coversPath) record.coversPath = true;
    for (const row of rows) record.claims.add(row);
  };
  for (const [reason, claims] of scopeConflicts(observations)) add(claims[0].payload.statePath, claims, reason);
  for (const [path, rows] of groups) {
    for (const reason of compareClaims(rows, gates, late)) add(path, rows, reason, true);
  }
  return pending;
}

// v1 offers one review or one modeled stock risk. There is no implicit close transition.
export function selectAction(snapshot) {
  if (snapshot.mode !== 'SIMULATION' || snapshot.evidenceSummary.reasons.some(reason =>
    reason === 'PRIVACY_UNREVIEWED' || reason === 'UNRESOLVED_IDENTIFIER')) return null;
  const held = snapshot.conflicts[0];
  let plan;
  if (held) {
    plan = { statePath: held.statePath, state: 'HOLD_FOR_REVIEW', reasonCode: 'SOURCE_CONFLICT_HOLD_FOR_REVIEW' };
  } else if (snapshot.evidenceSummary.status === 'CANDIDATE') {
    const statePath = Object.keys(snapshot.observedState).sort().find(path => {
      const entry = snapshot.observedState[path];
      if (entry.status !== 'OBSERVED' || !['LOW_STOCK', 'OUT_OF_STOCK'].includes(entry.value)) return false;
      const support = snapshot.observations.filter(row => entry.sourceReferences.includes(row.observationId));
      const stock = support.find(row => row.sourceType === 'INVENTORY');
      return stock && support.some(row => row.sourceType === 'CAMERA' && row.sourceId !== stock.sourceId) &&
        support.every(row => row.confidence > 0 && row.payload.statePath === path &&
          ['sku', 'zoneId', 'floorId'].every(key => row.payload[key] && row.payload[key] === stock.payload[key]));
    });
    if (statePath) plan = { statePath, state: 'CANDIDATE', reasonCode: 'INVENTORY_RISK_CANDIDATE' };
  }
  if (!plan) return null;
  return { ...plan, decisionId: evidenceId('decision', { snapshotId: snapshot.snapshotId, ...plan }) };
}

function identify(body) {
  const snapshotId = evidenceId('snapshot', body);
  const action = selectAction({ ...body, snapshotId });
  const decisionReferences = action ? [action.decisionId] : [];
  const identified = { ...body, snapshotId, decisionReferences };
  return { ...identified, checksum: evidenceChecksum(identified) };
}

function consistent(condition) {
  requireEvidence(condition, 'SNAPSHOT_PROJECTION_INVALID', 'Snapshot is inconsistent with its observation history.');
}

// A nonlate delivery includes every strictly earlier nonlate event. A late
// delivery also needs a strictly newer event from a previous batch. Only
// nonlate events can advance that frontier. Ties in event and ingest time
// cannot establish a prior delivery regardless of the source ID.
function earliestEvaluations(observations, late) {
  const first = new Map();
  const waiting = observations.filter(row => late.has(row.observationId));
  let cursor = 0;
  let watermark;
  for (const row of observations) {
    if (late.has(row.observationId)) continue;
    if (!watermark || row.ingestTime > watermark) watermark = row.ingestTime;
    first.set(row.observationId, watermark);
    while (cursor < waiting.length && compareTime(waiting[cursor], row) < 0) {
      const prior = waiting[cursor++];
      first.set(prior.observationId, prior.ingestTime > watermark ? prior.ingestTime : watermark);
    }
  }
  consistent(cursor === waiting.length);
  return first;
}

// Only readings whose ingestion can advance the session clock can date
// a review. A delayed observation is a possible witness after version 1.
function reviewClockSources(observations, late, first) {
  const ordinary = observations.filter(row => !late.has(row.observationId));
  const byPath = groupRows(ordinary, row => row.payload.statePath);
  const clocks = groupRows(observations.filter(row => row.ingestTime === first.get(row.observationId)),
    row => row.ingestTime);
  return (rows, { createdAt, statePath }, localClaims) => {
    const witnesses = clocks.get(createdAt) ?? [];
    if (!localClaims) return witnesses;
    // A missing local reading cannot supply this clock. A nonlate one
    // also bounds the events that could have preceded the review.
    const included = row => row.payload.statePath !== statePath || localClaims.has(row.observationId);
    const omitted = byPath.get(statePath)?.find(row => !included(row));
    if (!omitted) return witnesses.filter(included);
    const last = ordinary.findLast(row => included(row) && compareTime(row, omitted) <= 0 &&
      first.get(row.observationId) <= createdAt);
    const possible = row => late.has(row.observationId) ? compareTime(row, last) < 0 : compareTime(row, last) <= 0;
    consistent(last && rows.every(possible));
    return witnesses.filter(row => included(row) && possible(row));
  };
}

// Reviews use the same ingestion instant as the gates in the opening batch.
// Find the first expiry once per affected reading so later revisions can
// validate their recorded clock without repeatedly evaluating every source.
function reviewSchedule({ observations, observedState, stateVersion, conflicts }, gates, late, first) {
  const clockSources = reviewClockSources(observations, late, first);
  const times = unique(observations.map(row => row.ingestTime));
  const index = new Map(times.map((time, i) => [time, i]));
  // A recorded opening proves the session reached that instant. An
  // ingestion timestamp alone may belong to a later batch.
  const openings = new Set(conflicts.map(record => record.createdAt));
  const nextOpening = [];
  nextOpening[times.length] = times.length;
  for (let i = times.length - 1; i >= 0; i--) {
    nextOpening[i] = openings.has(times[i]) ? i : nextOpening[i + 1];
  }
  const expiry = new Map();
  function firstStale(row) {
    if (expiry.has(row.observationId)) return expiry.get(row.observationId);
    let low = index.get(row.ingestTime);
    let high = times.length - 1;
    if (low === high) return low;
    const evaluateAt = prepareEvidenceEvaluation(row);
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (evaluateAt(times[mid]).freshness === 'STALE') high = mid;
      else low = mid + 1;
    }
    expiry.set(row.observationId, low);
    return low;
  }

  const staleDue = new Map();
  let previousTime;
  let version = 1;
  const batch = new Set();
  return (rows, record, localClaims) => {
    const { createdAt, statePath, reasonCode } = record;
    const witnesses = clockSources(rows, record, localClaims);
    consistent(witnesses.length && (!previousTime || createdAt >= previousTime));
    const limits = [];
    for (const [i, row] of rows.entries()) {
      consistent(createdAt >= first.get(row.observationId));
      const current = gates.get(row.observationId).freshness;
      const limit = current === 'STALE' ? firstStale(row) : times.length;
      const atReview = current === 'STALE' && index.get(createdAt) < limit ? 'FRESH' : current;
      consistent(record.freshnessStatuses[i] === atReview);
      if (atReview === 'FRESH') limits.push(limit);
    }

    // A change of local membership always revises an open value dispute.
    // Until then, a proven mixed-freshness window requires a stale review.
    if (reasonCode === 'SOURCE_VALUE_CONFLICT' || reasonCode === 'STALE_SOURCE_CONFLICT') {
      consistent(!staleDue.has(statePath) || createdAt <= staleDue.get(statePath));
      staleDue.delete(statePath);
      if (reasonCode === 'SOURCE_VALUE_CONFLICT' && !record.freshnessStatuses.includes('STALE')) {
        const opening = nextOpening[Math.min(...limits)];
        if (opening < Math.max(...limits)) staleDue.set(statePath, times[opening]);
      }
    }
    if (record === conflicts.at(-1)) consistent(!staleDue.size);

    // Siblings can share a transition. Revisions and advancing clocks cannot.
    const needsPrior = version === 1 && (witnesses.every(row => late.has(row.observationId)) ||
      rows.some(row => late.has(row.observationId) || observedState[row.payload.statePath]?.retainedValue));
    if (needsPrior || batch.has(record.previousConflictId) || (previousTime && createdAt > previousTime)) {
      version++;
      batch.clear();
    }
    batch.add(record.conflictId);
    previousTime = createdAt;
    // A later clock can age an open dispute without creating another review.
    consistent(version + (createdAt < times.at(-1) ? 1 : 0) <= stateVersion);
  };
}

// A retained value must have been observable before the hold. All strictly
// earlier, nonlate events were already present by this delivery. Equal times
// can span different batches, regardless of source ID or observation ID.
function couldHaveBeenObserved(row, observations, gates, late) {
  if (late.has(row.observationId)) return false;
  const prefix = observations.filter(other => !late.has(other.observationId) && compareTime(other, row) < 0);
  prefix.push(row);
  const gate = evaluateEvidence(row, latestIngest(prefix));
  if (!['CANDIDATE', 'DIAGNOSTIC'].includes(gate.status)) return false;
  const samePath = other => other.payload.statePath === row.payload.statePath;
  const local = prefix.filter(samePath);
  if (ageLimitMismatch(local.filter(other => other.sourceId === row.sourceId))) return false;
  // Aging can move a claim from fresh to stale. Both still participate in
  // value disagreements, while missing or unknown readings never do.
  return !compareClaims(local, gates, late).length &&
    !scopeConflicts(prefix).some(([, claims]) => claims.some(samePath));
}

// These reasons always cover the complete history of one path. Other
// reasons can merge claims from several paths and need not have the same IDs.
const pathReasons = new Set([
  'SOURCE_VALUE_CONFLICT', 'STALE_SOURCE_CONFLICT', 'OUT_OF_ORDER_OBSERVATION', 'SOURCE_HOLD_FOR_REVIEW',
]);

function pathReviewOrder(records) {
  const local = records.filter(record => pathReasons.has(record.reasonCode));
  const latest = new Map();
  const sameClaims = (a, b) => a.statePath === b.statePath && a.observationIds.length === b.observationIds.length &&
    a.observationIds.every((id, i) => id === b.observationIds[i]);
  let next = 0;
  return (record, claims, index) => {
    if (record !== local[next]) return;
    const previous = latest.get(record.statePath);
    // Only expiry can add a local reason without adding an observation.
    if (record.reasonCode === 'STALE_SOURCE_CONFLICT') {
      consistent(previous?.reasonCode === 'SOURCE_VALUE_CONFLICT' && sameClaims(record, previous) &&
        previous.createdAt < record.createdAt);
      next++;
      return;
    }
    if (previous) {
      const ids = new Set(record.observationIds);
      consistent(ids.size > previous.observationIds.length && previous.observationIds.every(id => ids.has(id)));
    }
    latest.set(record.statePath, record);
    // Replay the resolver's order at opening time, even after both readings expire.
    for (const { reason } of claims.values()) {
      if (!pathReasons.has(reason)) continue;
      const sibling = local[next++];
      consistent(sibling?.reasonCode === reason && sibling.createdAt === record.createdAt && sameClaims(record, sibling));
      if (reason === 'STALE_SOURCE_CONFLICT') consistent(sibling === records[index + 1]);
    }
  };
}

function checkReviewHistory(snapshot, gates, late, first) {
  const byId = new Map(snapshot.observations.map(row => [row.observationId, row]));
  const seen = new Map();
  const latest = new Map();
  const checkSchedule = reviewSchedule(snapshot, gates, late, first);
  const checkPathOrder = pathReviewOrder(snapshot.conflicts);
  for (const [index, record] of snapshot.conflicts.entries()) {
    const rows = record.observationIds.map(id => byId.get(id));
    const previous = seen.get(record.previousConflictId);
    const key = record.statePath + ':' + record.reasonCode;
    consistent(!seen.has(record.conflictId) && rows.length > 0 && rows.length === record.freshnessStatuses.length &&
      rows.every((row, index) => row && (!index || order(rows[index - 1], row) < 0)) &&
      rows.some(row => row.payload.statePath === record.statePath));
    if (latest.has(key)) consistent(previous === latest.get(key));
    if (record.previousConflictId) {
      consistent(previous?.reasonCode === record.reasonCode && (previous.statePath === record.statePath ||
        previous.observationIds.some(id => record.observationIds.includes(id))));
    } else if (seen.size) {
      // A late claim can move the anchor. An earlier review wholly contained
      // in this one cannot be an unrelated sibling from the same transition.
      const ids = new Set(record.observationIds);
      for (const prior of seen.values()) {
        if (prior.reasonCode === record.reasonCode) consistent(!prior.observationIds.every(id => ids.has(id)));
      }
    }
    const saved = new Map(rows.map((row, i) => [row.observationId, { freshness: record.freshnessStatuses[i] }]));
    const claims = conflictClaims(rows, groupRows(rows, row => row.payload.statePath), saved, late);
    const support = claims.get(key);
    consistent(support?.claims.size === rows.length);
    checkPathOrder(record, claims, index);
    checkSchedule(rows, record, support.coversPath ? saved : null);
    const expected = conflictRecord(record.statePath, rows, record.reasonCode, record.freshnessStatuses, previous, record.createdAt);
    consistent(evidenceChecksum(record) === evidenceChecksum(expected));
    seen.set(record.conflictId, record);
    latest.set(key, record);
  }
  for (const [path, entry] of Object.entries(snapshot.observedState)) {
    if (entry.retainedValue) consistent(snapshot.stateVersion > 1 && entry.sourceReferences.some(id => {
      const row = byId.get(id);
      return row?.payload.statePath === path && row.payload.value === entry.retainedValue &&
        couldHaveBeenObserved(row, snapshot.observations, gates, late);
    }));
  }
}

// Each transition records sorted late or duplicate deliveries, then the
// primary blockers in strict observation order. Count only forced boundaries,
// since the log omits ordinary deliveries and batches with no rejections.
function checkRejectionOrder(records, rows, stateVersion, immediate) {
  let batch = 1;
  let deliveries = 0;
  let checkingGates = false;
  let prior;
  const due = new Set();
  let inseparable = 0;
  for (const record of records) {
    const { observationId, reasonCode } = record;
    const row = rows.get(observationId);
    const late = reasonCode === 'OUT_OF_ORDER_OBSERVATION';
    const delivery = late || reasonCode === 'DUPLICATE_OBSERVATION';
    const sequence = prior ? order(prior, row) : -1;
    const split = delivery ? checkingGates || sequence > 0 : checkingGates && sequence >= 0;
    if (split) consistent(!due.size);
    // Before the first mandatory rejection, a duplicate also implies an
    // original delivery in this batch. A late marker already counts it.
    const cost = delivery ? (immediate.has(record) && !late ? 2 : 1) : 0;
    if (split || (late && batch === 1) || deliveries + cost > MAX_OBSERVATIONS) {
      batch++;
      consistent(batch <= stateVersion);
      // Move the entire pending group together when filling a new batch.
      deliveries = inseparable;
    }
    if (delivery) {
      if (immediate.has(record)) due.add(observationId);
      if (due.size) inseparable += cost;
      deliveries += cost;
      consistent(deliveries <= MAX_OBSERVATIONS);
    } else if (due.delete(observationId) && !due.size) {
      inseparable = 0;
    }
    checkingGates = !delivery;
    prior = row;
  }
}

// A delivery is either a new observation or a duplicate. A later expiry or
// policy mismatch can reject an earlier delivery without receiving it again.
function restoreRejections({ observations, observationsRejected, stateVersion }, { gates, watermark }, earliest) {
  if (!observationsRejected.length) return [];
  const rows = new Map(observations.map(row => [row.observationId, row]));
  const duplicates = observationsRejected.filter(record => record.reasonCode === 'DUPLICATE_OBSERVATION');
  consistent(Math.ceil((rows.size + duplicates.length) / MAX_OBSERVATIONS) <= stateVersion);
  consistent(observationsRejected.every(record => rows.has(record.observationId)));
  // The first batch has no late deliveries. Recompute all gate rejections.
  if (stateVersion === 1) {
    return duplicates.sort((a, b) => order(rows.get(a.observationId), rows.get(b.observationId)));
  }

  const immediate = new Set();
  for (const [id, records] of groupRows(observationsRejected, record => record.observationId)) {
    const row = rows.get(id);
    const late = records[0].reasonCode === 'OUT_OF_ORDER_OBSERVATION';
    const causes = records.slice(late ? 1 : 0).map(record => record.reasonCode)
      .filter(reason => reason !== 'DUPLICATE_OBSERVATION');
    if (!causes.length) continue;
    const current = gates.get(id);
    consistent(current.status === 'BLOCKED' && causes.at(-1) === current.reasons[0]);
    const startsWithDelivery = late || records[0].reasonCode === 'DUPLICATE_OBSERVATION';
    if (causes.length === 1 && !startsWithDelivery) continue;
    const first = evaluateEvidence(row, earliest.get(id));
    if (startsWithDelivery && first.status === 'BLOCKED') immediate.add(records[0]);
    if (causes.length === 1) continue;
    // Only the primary blocker is recorded, once. A watermark can expire
    // the source and a changed age policy can then block the whole stream.
    const possible = new Set([first, evaluateEvidence(row, watermark), current]
      .filter(gate => gate.status === 'BLOCKED').map(gate => gate.reasons[0]));
    const recorded = [...possible].filter(reason => causes.includes(reason));
    consistent(recorded.length === causes.length && recorded.every((reason, i) => reason === causes[i]));
  }
  checkRejectionOrder(observationsRejected, rows, stateVersion, immediate);
  return [...observationsRejected];
}

export function verifySnapshot(snapshot) {
  assertSnapshotShape(snapshot);
  const { checksum, snapshotId, decisionReferences, ...body } = snapshot;
  const expected = identify(body);
  const genesis = snapshot.stateVersion === 1;
  requireEvidence(checksum === expected.checksum && snapshotId === expected.snapshotId &&
    evidenceChecksum(decisionReferences) === evidenceChecksum(expected.decisionReferences) &&
    body.currentStateChecksum === evidenceChecksum(body.observedState) &&
    genesis === (body.previousSnapshotChecksum === null) && genesis === (body.previousStateChecksum === null),
  'SNAPSHOT_CHECKSUM_INVALID', 'Snapshot checksum or chain is invalid.');
  for (const [index, row] of body.observations.entries()) {
    requireEvidence(sameScope(row, body) && (!index || order(body.observations[index - 1], row) < 0),
      'INVALID_OBSERVATION_HISTORY', 'Invalid observation history.');
  }
  // Reuse the canonical reducer to check the present projection after a JSON round trip.
  // Preserve recorded duplicate/late arrivals and prior holds, never a supplied action.
  const session = sessionGates(body.observations);
  const late = lateClaims(body.observationsRejected);
  const earliest = earliestEvaluations(body.observations, late);
  const rejections = restoreRejections(body, session, earliest);
  checkReviewHistory(body, session.gates, late, earliest);
  const rebuilt = projectState(body.observations, session, rejections, genesis ? null : body);
  const { stateVersion, previousSnapshotChecksum, previousStateChecksum, ...projection } = body;
  consistent(evidenceChecksum(projection) === evidenceChecksum(rebuilt));
}

export function reduceObservations(input, previousSnapshot = null) {
  requireEvidence(!isProxy(input) && Array.isArray(input) && Object.getPrototypeOf(input) === Array.prototype &&
    input.length <= MAX_OBSERVATIONS && Reflect.ownKeys(input).length === input.length + 1,
  'INVALID_OBSERVATIONS', 'Expected a bounded, dense observation array.');
  if (previousSnapshot !== null) verifySnapshot(previousSnapshot);
  // Reading through an iterator or getter could invoke code before the privacy gate.
  const incoming = [];
  for (let i = 0; i < input.length; i++) {
    const field = Object.getOwnPropertyDescriptor(input, i);
    requireEvidence(field?.enumerable && Object.hasOwn(field, 'value'),
      'INVALID_OBSERVATIONS', 'Each observation must be a data entry.');
    incoming.push(createObservationEnvelope(field.value));
  }
  return transition(incoming.sort(order), previousSnapshot);
}

function transition(incoming, previousSnapshot) {
  // Read verified historical rows in place. Append only to fresh arrays.
  // The final snapshot copy detaches all nested data before freezing it.
  const previous = previousSnapshot?.observations ?? [];
  const scope = previous[0] ?? incoming[0];
  requireEvidence(incoming.every(row => sameScope(row, scope)), 'SCOPE_MISMATCH', 'Store, session and mode must match.');

  // Once a batch is committed its event watermark is immutable. Late inputs need review.
  const history = new Map(previous.map(row => [row.observationId, row]));
  const rejected = [...(previousSnapshot?.observationsRejected ?? [])];
  for (const row of incoming) {
    const { observationId } = row;
    if (history.has(observationId)) {
      rejected.push({ observationId, reasonCode: 'DUPLICATE_OBSERVATION' });
      continue;
    }
    history.set(observationId, row);
    if (previous.length && compareTime(row, previous.at(-1)) < 0) {
      rejected.push({ observationId, reasonCode: 'OUT_OF_ORDER_OBSERVATION' });
    }
  }
  requireEvidence(history.size <= MAX_OBSERVATIONS, 'SESSION_LIMIT', 'Session exceeds the v1 observation bound.');
  const observations = [...history.values()].sort(order);
  // All sources age together on the last known ingestion instant, independent of wall time.
  const session = sessionGates(observations);
  const snapshot = identify({
    ...projectState(observations, session, rejected, previousSnapshot),
    stateVersion: (previousSnapshot?.stateVersion ?? 0) + 1,
    previousSnapshotChecksum: previousSnapshot?.checksum ?? null,
    previousStateChecksum: previousSnapshot?.currentStateChecksum ?? null,
  });
  return immutableSnapshotCopy(snapshot);
}

function projectState(observations, { gates, watermark }, rejected, previousSnapshot) {
  const scope = observations[0];
  const late = lateClaims(rejected);
  const applied = [];
  const groups = groupRows(observations, row => row.payload.statePath);
  for (const row of observations) {
    const { observationId } = row;
    const gate = gates.get(observationId);
    if (gate.status === 'BLOCKED') {
      if (!rejected.some(record => record.observationId === observationId && record.reasonCode === gate.reasons[0])) {
        rejected.push({ observationId, reasonCode: gate.reasons[0] });
      }
    } else if (!late.has(observationId)) {
      applied.push(observationId);
    }
  }

  const observedState = {};
  const conflicts = [...(previousSnapshot?.conflicts ?? [])];
  const reviewed = new Set(conflicts.map(record => record.conflictId));
  const accepted = new Set(applied);
  const heldPaths = new Set(conflicts.map(record => record.statePath));
  const pending = conflictClaims(observations, groups, gates, late);
  for (const { path, reason, claims } of pending.values()) {
    for (const row of claims) heldPaths.add(row.payload.statePath);
    // An earlier, late event can change the first path of a cross-shelf disagreement.
    // Follow overlapping claims only in the previous version, never sibling records.
    const ids = new Set([...claims].map(row => row.observationId));
    const history = previousSnapshot?.conflicts ?? [];
    const prior = history.findLast(record => record.statePath === path && record.reasonCode === reason) ??
      history.findLast(record => record.reasonCode === reason && record.observationIds.some(id => ids.has(id)));
    const rows = [...claims].sort(order);
    const next = conflictRecord(path, rows, reason, rows.map(row => gates.get(row.observationId).freshness), prior, watermark);
    // When a cross-shelf review moves, its original shelf can once again
    // have exactly its earlier local claims. Keep that review open only once.
    if (!reviewed.has(next.conflictId)) conflicts.push(next);
  }
  for (const [path, rows] of groups) {
    const refs = rows.map(row => row.observationId);
    if (heldPaths.has(path)) {
      const prior = previousSnapshot?.observedState[path];
      const retainedValue = prior?.value ?? prior?.retainedValue;
      observedState[path] = { status: 'HOLD_FOR_REVIEW', sourceReferences: refs, ...(retainedValue && { retainedValue }) };
    } else {
      const eligible = rows.filter(row => accepted.has(row.observationId));
      // All eligible claims agree at this point. A rejected claim never supplies the value.
      if (eligible.length) observedState[path] = {
        status: 'OBSERVED', value: eligible[0].payload.value, sourceReferences: eligible.map(row => row.observationId),
      };
    }
  }

  const refreshed = new Map();
  for (const row of observations) {
    if (accepted.has(row.observationId)) refreshed.set(refreshKey(row), row);
  }
  const evidence = observations.flatMap(row => {
    const gate = gates.get(row.observationId);
    const current = gate.expiredOnly && refreshed.get(refreshKey(row));
    return current && current.eventTime > row.eventTime ? [] : [gate];
  });
  const blocked = !applied.length || evidence.some(gate => gate.status === 'BLOCKED');
  const status = conflicts.length ? 'HOLD_FOR_REVIEW' : blocked ? 'BLOCKED'
    : scope.mode === 'RESEARCH' ? 'DIAGNOSTIC' : 'CANDIDATE';
  const reasons = unique([...evidence.flatMap(gate => gate.reasons), ...conflicts.map(record => record.reasonCode)]);
  if (evidence.length < observations.length) reasons.push('HISTORICAL_SOURCE_STALE');
  if (!observations.length) reasons.push('SOURCE_MISSING');
  const ticks = observations.flatMap(row => row.tick === undefined ? [] : [row.tick]);
  return {
    schemaVersion: EVIDENCE_STATE_VERSION, storeId: scope?.storeId ?? null, sessionId: scope?.sessionId ?? null,
    mode: scope?.mode ?? 'SIMULATION', ...(ticks.length > 0 && { tick: Math.max(...ticks) }),
    currentStateChecksum: evidenceChecksum(observedState),
    releaseState: conflicts.length ? 'HOLD_FOR_REVIEW' : blocked ? 'BLOCKED_PREFLIGHT' : 'CANDIDATE_OR_BLOCKED',
    observations, observationsApplied: applied, observationsRejected: rejected, observedState, conflicts,
    evidenceSummary: { status, reasons },
    freshnessSummary: observations.map(({ observationId, sourceId }) =>
      ({ observationId, sourceId, status: gates.get(observationId).freshness })),
    geometrySummary: unique(observations.map(row => row.geometryVersion)),
    calibrationSummary: unique(observations.map(row => row.calibrationVersion)),
    clockSummary: unique(observations.map(row => row.clockQuality.status)),
    lineage: observations.map(({ observationId, sourceId, sourceType, sourceVersion, lineage, eventTime, ingestTime }) =>
      ({ observationId, sourceId, sourceType, sourceVersion, manifestId: lineage.manifestId, eventTime, ingestTime })),
  };
}

export function rollbackSnapshot(snapshot, previousSnapshot = null) {
  verifySnapshot(snapshot);
  if (previousSnapshot === null && snapshot.stateVersion === 1) return null;
  requireEvidence(previousSnapshot !== null, 'ROLLBACK_CHAIN_INVALID', 'A predecessor is required for rollback.');
  verifySnapshot(previousSnapshot);
  requireEvidence(snapshot.previousStateChecksum === previousSnapshot.currentStateChecksum &&
    snapshot.previousSnapshotChecksum === previousSnapshot.checksum && snapshot.stateVersion === previousSnapshot.stateVersion + 1 &&
    (!previousSnapshot.observations.length || sameScope(snapshot, previousSnapshot)),
  'ROLLBACK_CHAIN_INVALID', 'Previous snapshot does not match the rollback chain.');
  // Both snapshots are available here. Rebuild the batch, including repeated
  // deliveries, to prove that the retained observations and review log came from it.
  const previousIds = new Set(previousSnapshot.observations.map(row => row.observationId));
  const rows = new Map(snapshot.observations.map(row => [row.observationId, row]));
  const batch = snapshot.observations.filter(row => !previousIds.has(row.observationId));
  for (const record of snapshot.observationsRejected.slice(previousSnapshot.observationsRejected.length)) {
    if (record.reasonCode === 'DUPLICATE_OBSERVATION') batch.push(rows.get(record.observationId));
  }
  requireEvidence(batch.length <= MAX_OBSERVATIONS && previousSnapshot.observations.every(row => rows.has(row.observationId)) &&
    transition(batch.sort(order), previousSnapshot).checksum === snapshot.checksum,
  'ROLLBACK_CHAIN_INVALID', 'Snapshot transition does not match the recorded predecessor.');
  return immutableSnapshotCopy(previousSnapshot);
}
