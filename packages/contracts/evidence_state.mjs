import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isProxy } from 'node:util/types';
import Ajv2020 from 'ajv/dist/2020.js';

export const EVIDENCE_STATE_VERSION = '1.0.0';
const schema = name => JSON.parse(readFileSync(
  new URL('../../schemas/evidence-aware-' + name + '-' + EVIDENCE_STATE_VERSION + '.schema.json', import.meta.url),
  'utf8',
));
const observation = schema('observation');
export const MODES = Object.freeze(observation.$defs.mode.enum);
export const RELEASE_STATES = Object.freeze(observation.$defs.release.enum);

export class EvidenceStateError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'EvidenceStateError';
    this.code = code;
  }
}

export function requireEvidence(condition, code, message) {
  if (!condition) throw new EvidenceStateError(code, message);
}

// Do not invoke a getter, serialize an inherited field or normalize a non-JSON value into null.
export function assertEvidenceData(value, depth = 0) {
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'string' && value.length <= 256) return;
  if (Number.isFinite(value)) return;
  requireEvidence(!isProxy(value), 'INVALID_DATA', 'Evidence must contain only plain data.');
  const array = Array.isArray(value);
  const valid = value && typeof value === 'object' && depth < 12 &&
    (array ? Object.getPrototypeOf(value) === Array.prototype && value.length <= 10000
      : Object.getPrototypeOf(value) === Object.prototype);
  requireEvidence(valid, 'INVALID_DATA', 'Observation and snapshot fields must be bounded JSON values.');
  const keys = Reflect.ownKeys(value);
  requireEvidence(array ? keys.length === value.length + 1 : keys.length <= 1024,
    'INVALID_DATA', 'Observation or snapshot has invalid fields.');
  for (const key of keys) {
    if (array && key === 'length') continue;
    const field = Object.getOwnPropertyDescriptor(value, key);
    requireEvidence(typeof key === 'string' && field.enumerable && Object.hasOwn(field, 'value') &&
      !['__proto__', 'constructor', 'prototype'].includes(key) &&
      (!array || (/^(0|[1-9]\d*)$/.test(key) && Number(key) < value.length)),
    'INVALID_DATA', 'Observation or snapshot contains a non-data field.');
    assertEvidenceData(field.value, depth + 1);
  }
}

export function freezeEvidence(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeEvidence(child);
    Object.freeze(value);
  }
  return value;
}

// Use the digest's key order for verified copies. Canonical JSON represents
// both signed zeros as 0 and keeps array order. Bounds and plain properties
// are checked before walking either an observation or a snapshot.
const orderedKeys = value => Object.keys(value).sort();

function immutableCopy(value) {
  if (value === 0) return 0;
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return Object.freeze(value.map(immutableCopy));
  const copy = {};
  for (const key of orderedKeys(value)) copy[key] = immutableCopy(value[key]);
  return Object.freeze(copy);
}

export function evidenceChecksum(value) {
  const canonical = JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(orderedKeys(item).map(key => [key, item[key]]))
      : item);
  return createHash('sha256').update(canonical).digest('hex');
}

export const evidenceId = (kind, value) => kind + ':' + evidenceChecksum(value).slice(0, 32);

function utcInstant(input) {
  if (typeof input !== 'string') return null;
  const parts = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,3}))?(Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(input);
  if (!parts || parts[3] === '-00:00' || /^[+-]14:(?!00)/.test(parts[3])) return null;
  const local = parts[1] + '.' + (parts[2] ?? '').padEnd(3, '0');
  const time = Date.parse(local + 'Z');
  // Date.parse alone silently rolls February 30 or 24:00 into the next day.
  if (!Number.isFinite(time) || new Date(time).toISOString() !== local + 'Z') return null;
  return new Date(local + parts[3]).toISOString();
}

const ajv = new Ajv2020({
  strict: true, ownProperties: true, formats: { 'date-time': value => utcInstant(value) === value },
});
const validateObservation = ajv.compile(observation);
const validateSnapshot = ajv.compile(schema('state-snapshot'));

export function assertSnapshotShape(snapshot) {
  assertEvidenceData(snapshot);
  requireEvidence(validateSnapshot(snapshot), 'INVALID_SNAPSHOT', 'Snapshot schema or checksum field is invalid.');
}

export function immutableSnapshotCopy(snapshot) {
  assertSnapshotShape(snapshot);
  return immutableCopy(snapshot);
}

export function createObservationEnvelope(input) {
  // Reject unapproved modes and privacy classes before accessing the payload.
  requireEvidence(!isProxy(input), 'INVALID_DATA', 'Observation must contain only plain data.');
  const own = key => input && Object.getOwnPropertyDescriptor(input, key)?.value;
  const mode = own('mode');
  requireEvidence(MODES.includes(mode), 'INVALID_MODE', 'Observation mode is unsupported.');
  requireEvidence(own('privacyClass') === (mode === 'SIMULATION' ? 'SYNTHETIC' : 'RESEARCH_AGGREGATE'),
    'INVALID_PRIVACY_CLASS', 'Observation privacy class is required for this mode.');
  assertEvidenceData(input);
  const { observationId, ...fields } = input;
  requireEvidence(RELEASE_STATES.includes(fields.releaseState), 'INVALID_RELEASE_STATE', 'Observation release state is invalid.');
  requireEvidence(fields.payload?.statePath, 'INVALID_PAYLOAD', 'Observation payload.statePath is required.');
  fields.eventTime = utcInstant(fields.eventTime);
  fields.ingestTime = utcInstant(fields.ingestTime);
  requireEvidence(fields.eventTime && fields.ingestTime, 'INVALID_TIME', 'Observation needs valid timestamps with offsets.');
  const canonical = { schemaVersion: EVIDENCE_STATE_VERSION, ...fields };
  const result = { ...canonical, observationId: evidenceId('observation', canonical) };
  requireEvidence(validateObservation(result), 'INVALID_OBSERVATION', 'Observation does not match the aggregate v1 contract.');
  const { statePath, value } = result.payload;
  const missing = ['MISSING', 'UNKNOWN'].includes(result.freshness.status);
  const allowed = statePath.startsWith('shelf.') ? ['LOW_STOCK', 'IN_STOCK', 'OUT_OF_STOCK']
    : ['AVAILABLE', 'UNAVAILABLE', 'NEEDS_SERVICE'];
  requireEvidence((missing && value === null) || allowed.includes(value),
    'INVALID_PAYLOAD', 'Observation payload does not match the state path.');
  requireEvidence(!Object.hasOwn(input, 'observationId') || observationId === result.observationId,
    'OBSERVATION_ID_NOT_DETERMINISTIC', 'Observation ID does not match the canonical content.');
  // Copy only after validating plain data and all typed fields. Equivalent
  // duplicate deliveries must agree even before a snapshot goes over JSON.
  return immutableCopy(result);
}

export function isUnresolvedIdentifier(value) {
  return /^(UNKNOWN|UNVERIFIED|UNAVAILABLE|MISSING|NONE|NULL|UNDEFINED|UNSET|TBD|N_A)$/i.test(value);
}

// Canonical JSON decimals can be more precise than the millisecond clock.
// Compare them in a common unit so rounding never grants a grace period.
function decimalParts(seconds) {
  const [mantissa, exponent = '0'] = String(seconds).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return { units: BigInt(whole + fraction), places: fraction.length - Number(exponent) };
}

function declaredAgeExpired(age, limit, elapsedMs) {
  if (age >= limit) return age > limit || elapsedMs > 0;
  if (elapsedMs === 0) return false;
  if (Number.isInteger(age) && Number.isInteger(limit)) return elapsedMs / 1000 > limit - age;
  const start = decimalParts(age);
  const end = decimalParts(limit);
  const scale = Math.max(3, start.places, end.places);
  const factor = places => 10n ** BigInt(scale - places);
  return start.units * factor(start.places) + BigInt(elapsedMs) * factor(3) > end.units * factor(end.places);
}

export function evaluateEvidence(input, asOf = null) {
  return evaluateEnvelope(createObservationEnvelope(input), asOf);
}

// One defensive copy per observation. Every evaluation still checks its own
// watermark and runs the full gate against that immutable source.
export function prepareEvidenceEvaluation(input) {
  const row = createObservationEnvelope(input);
  return (asOf = null) => evaluateEnvelope(row, asOf);
}

function evaluateEnvelope(row, asOf) {
  const watermark = asOf === null ? row.ingestTime : utcInstant(asOf);
  requireEvidence(watermark && watermark >= row.ingestTime, 'INVALID_WATERMARK', 'Evaluation cannot precede ingestion.');
  const { gates } = row.lineage;
  const { ageSeconds, maxAgeSeconds } = row.freshness;
  const ingestMs = Date.parse(row.ingestTime);
  const latencyMs = ingestMs - Date.parse(row.eventTime);
  const elapsedMs = Date.parse(watermark) - ingestMs;
  let freshness = row.freshness.status;
  if (freshness === 'FRESH') {
    if (ageSeconds === null || maxAgeSeconds === undefined) freshness = 'UNKNOWN';
    else if ((latencyMs + elapsedMs) / 1000 > maxAgeSeconds ||
      declaredAgeExpired(ageSeconds, maxAgeSeconds, elapsedMs)) freshness = 'STALE';
  }
  const synthetic = row.mode === 'SIMULATION';
  const blockers = [];
  if (freshness !== 'FRESH') blockers.push('SOURCE_' + freshness);
  if (latencyMs < 0) blockers.push('CLOCK_INVERTED');
  if (!gates.privacyReviewed) blockers.push('PRIVACY_UNREVIEWED');
  if ([row.storeId, row.sessionId, row.sourceId, row.sourceVersion, row.lineage.manifestId,
    row.lineage.sourceReference, row.clockQuality.clockId, row.payload.statePath.split('.')[1],
    row.payload.sku, row.payload.floorId, row.payload.zoneId].some(value => value && isUnresolvedIdentifier(value))) {
    blockers.push('UNRESOLVED_IDENTIFIER');
  }
  if (!gates.geometryAuthorized || isUnresolvedIdentifier(row.geometryVersion)) blockers.push('GEOMETRY_UNAUTHORIZED');
  if (!gates.calibrationKnown || isUnresolvedIdentifier(row.calibrationVersion)) blockers.push('CALIBRATION_UNKNOWN');
  if (isUnresolvedIdentifier(row.clockQuality.clockId) || row.clockQuality.status !== (synthetic ? 'SIMULATED' : 'VERIFIED')) {
    blockers.push('CLOCK_UNVERIFIED');
  }
  if (['UNKNOWN', 'BLOCKED'].includes(row.evidenceStatus)) blockers.push('EVIDENCE_' + row.evidenceStatus);
  if (row.releaseState === 'BLOCKED_PREFLIGHT') blockers.push('BLOCKED_PREFLIGHT');
  const hold = row.releaseState === 'HOLD_FOR_REVIEW';
  const reasons = [...blockers, synthetic ? 'SYNTHETIC_ONLY' : 'RESEARCH_ONLY',
    gates.independentEvidencePresent ? 'INDEPENDENT_EVIDENCE_UNVERIFIED' : 'INDEPENDENT_EVIDENCE_MISSING'];
  if (hold) reasons.push('SOURCE_HOLD_FOR_REVIEW');
  const status = blockers.length ? 'BLOCKED' : hold ? 'HOLD_FOR_REVIEW' : synthetic ? 'CANDIDATE' : 'DIAGNOSTIC';
  return freezeEvidence({
    status, reasons, freshness, evidenceStatus: row.evidenceStatus,
    releaseState: hold ? 'HOLD_FOR_REVIEW' : blockers.length ? 'BLOCKED_PREFLIGHT' : row.releaseState,
    privacyReviewed: gates.privacyReviewed === true,
    clockVerified: !synthetic && !blockers.includes('CLOCK_UNVERIFIED') && latencyMs >= 0,
    expiredOnly: blockers.length === 1 && blockers[0] === 'SOURCE_STALE' && !hold,
    geometryAuthorized: !blockers.includes('GEOMETRY_UNAUTHORIZED'),
    calibrationKnown: !blockers.includes('CALIBRATION_UNKNOWN'),
    // v1 has no independent proof verifier. A publisher assertion is only a claim.
    independentEvidencePresent: false,
  });
}
