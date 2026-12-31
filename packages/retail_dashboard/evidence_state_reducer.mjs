import { isProxy } from 'node:util/types';
import {
  EVIDENCE_STATE_VERSION, assertSnapshotShape, createObservationEnvelope, evaluateEvidence, prepareEvidenceEvaluation,
  evidenceChecksum, evidenceId, immutableSnapshotCopy, isUnresolvedIdentifier, requireEvidence,
} from '../contracts/evidence_state.mjs';

const MAX_OBSERVATIONS = 1000;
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

function conflictRecord(statePath, rows, reasonCode, freshnessStatuses, previous) {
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
    createdAt: latestIngest(rows),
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
  return gates;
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
  const add = (path, rows, reason) => {
    const key = path + ':' + reason;
    if (!pending.has(key)) pending.set(key, { path, reason, claims: new Set() });
    const { claims } = pending.get(key);
    for (const row of rows) claims.add(row);
  };
  for (const [reason, claims] of scopeConflicts(observations)) add(claims[0].payload.statePath, claims, reason);
  for (const [path, rows] of groups) {
    for (const reason of compareClaims(rows, gates, late)) add(path, rows, reason);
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

// Every recorded review used one of the session's ingestion instants. An unrelated
// shelf may already have advanced that time beyond the latest claim in the review.
// Find the first expired instant once per stale reading, using the canonical gate.
function reviewSchedule({ observations, observedState, stateVersion }, gates, late) {
  const times = unique(observations.map(row => row.ingestTime));
  const index = new Map(times.map((time, i) => [time, i]));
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

  // Later reviews cannot move the session clock back. Keep the earliest possible
  // time so simultaneous revisions can share it without inventing batch boundaries.
  let earliest = 0;
  let version = 1;
  const end = times.length - 1;
  let batchLatest = end;
  const batch = new Set();
  return (rows, record) => {
    const statuses = record.freshnessStatuses;
    let latest = end;
    for (const [i, row] of rows.entries()) {
      earliest = Math.max(earliest, index.get(row.ingestTime));
      const current = gates.get(row.observationId).freshness;
      if (current !== 'STALE') consistent(statuses[i] === current);
      else if (statuses[i] === 'FRESH') latest = Math.min(latest, firstStale(row) - 1);
      else {
        consistent(statuses[i] === 'STALE');
        earliest = Math.max(earliest, firstStale(row));
      }
    }
    consistent(earliest <= latest);

    // Pack the longest feasible prefix into each transition. Sibling reviews
    // may share a predecessor, but a revision cannot share its parent's batch.
    const needsPrior = version === 1 && rows.some(row =>
      late.has(row.observationId) || observedState[row.payload.statePath]?.retainedValue);
    if (needsPrior || batch.has(record.previousConflictId) || earliest > batchLatest) {
      version++;
      batch.clear();
      batchLatest = end;
    }
    batch.add(record.conflictId);
    batchLatest = Math.min(batchLatest, latest);
    // A later clock can age an open dispute without creating a new review.
    // If that clock cannot belong to this batch, it needs one more transition.
    consistent(version + (batchLatest < end ? 1 : 0) <= stateVersion);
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

function checkReviewHistory(snapshot, gates) {
  const byId = new Map(snapshot.observations.map(row => [row.observationId, row]));
  const seen = new Map();
  const latest = new Map();
  const late = lateClaims(snapshot.observationsRejected);
  const checkSchedule = reviewSchedule(snapshot, gates, late);
  for (const record of snapshot.conflicts) {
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
    checkSchedule(rows, record);
    const saved = new Map(rows.map((row, i) => [row.observationId, { freshness: record.freshnessStatuses[i] }]));
    const support = conflictClaims(rows, groupRows(rows, row => row.payload.statePath), saved, late);
    consistent(support.get(key)?.claims.size === rows.length);
    const expected = conflictRecord(record.statePath, rows, record.reasonCode, record.freshnessStatuses, previous);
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
function restoreRejections({ observations, observationsRejected, stateVersion }, gates) {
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
  const watermark = latestIngest(observations);
  for (const [id, records] of groupRows(observationsRejected, record => record.observationId)) {
    const row = rows.get(id);
    const late = records[0].reasonCode === 'OUT_OF_ORDER_OBSERVATION';
    if (late) consistent(compareTime(row, observations.at(-1)) < 0);
    const causes = records.slice(late ? 1 : 0).map(record => record.reasonCode)
      .filter(reason => reason !== 'DUPLICATE_OBSERVATION');
    if (!causes.length) continue;
    const current = gates.get(id);
    consistent(current.status === 'BLOCKED' && causes.at(-1) === current.reasons[0]);
    const startsWithDelivery = late || records[0].reasonCode === 'DUPLICATE_OBSERVATION';
    if (causes.length === 1 && !startsWithDelivery) continue;
    // A late claim arrived after at least one newer observation. The clock
    // could already have expired it before the first gate was evaluated.
    let earliest = row.ingestTime;
    if (late) {
      let prior = watermark;
      for (const other of observations) {
        if (compareTime(row, other) < 0 && other.ingestTime < prior) prior = other.ingestTime;
      }
      if (prior > earliest) earliest = prior;
    }
    const first = evaluateEvidence(row, earliest);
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
  const gates = sessionGates(body.observations);
  const rejections = restoreRejections(body, gates);
  checkReviewHistory(body, gates);
  const rebuilt = projectState(body.observations, gates, rejections, genesis ? null : body);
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
  const gates = sessionGates(observations);
  const snapshot = identify({
    ...projectState(observations, gates, rejected, previousSnapshot),
    stateVersion: (previousSnapshot?.stateVersion ?? 0) + 1,
    previousSnapshotChecksum: previousSnapshot?.checksum ?? null,
    previousStateChecksum: previousSnapshot?.currentStateChecksum ?? null,
  });
  return immutableSnapshotCopy(snapshot);
}

function projectState(observations, gates, rejected, previousSnapshot) {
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
    const next = conflictRecord(path, rows, reason, rows.map(row => gates.get(row.observationId).freshness), prior);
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
