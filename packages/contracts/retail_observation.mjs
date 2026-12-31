import Ajv2020 from 'ajv/dist/2020.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isProxy } from 'node:util/types';
import { assertEvidenceData, freezeEvidence, requireEvidence } from './evidence_state.mjs';

const readJson = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
export const publicRetail = freezeEvidence(readJson('../../datasets/manifests/freshretailnet-50k.json'));
const schema = readJson('../../schemas/retail-hour-1.0.0.schema.json');
const validate = new Ajv2020({ strict: true, ownProperties: true }).compile(schema);
const received = new WeakSet();
const [train, evaluation] = publicRetail.files;
const epoch = Date.parse(train.start + 'T00:00:00Z');
export const dates = Object.freeze(Array.from({ length: train.days + evaluation.days },
  (_, i) => new Date(epoch + 86400000 * i).toISOString().slice(0, 10)));
export const hourVersion = schema.properties.schemaVersion.const;
const provenance = freezeEvidence({
  mode: 'RESEARCH', privacyClass: 'RESEARCH_AGGREGATE', sourceVersion: publicRetail.revision,
  schemaVersion: hourVersion,
});
const clockQuality = Object.freeze({ status: 'UNVERIFIED', clockId: 'DATASET_BUSINESS_HOUR' });
const gates = Object.freeze({ privacyReviewed: false, independentEvidencePresent: false,
  geometryAuthorized: false, calibrationKnown: false });
const times = Array.from({ length: dates.length * 24 + 1 }, (_, i) =>
  new Date(epoch + 3600000 * i).toISOString().slice(0, 16));

// UTC arithmetic is only a locale-independent calendar index. The wire clock
// deliberately carries no offset or physical synchronization claim.
export function publicHour(ordinal, storeId, productId, day, hour, stock, sale) {
  const early = day < train.days;
  const meta = early ? train : evaluation;
  return { ...provenance, split: meta.split, row: ordinal * meta.days + day - (early ? 0 : train.days),
    storeId, productId, date: dates[day], hour, stock, sale };
}

export function createRetailObservation(input) {
  if (received.has(input)) return input;
  requireEvidence(input && !isProxy(input) && Object.getOwnPropertyDescriptor(input, 'mode')?.value === 'RESEARCH' &&
    Object.getOwnPropertyDescriptor(input, 'privacyClass')?.value === 'RESEARCH_AGGREGATE',
  'INVALID_PUBLIC_MODE', 'Only public aggregate research inputs are accepted.');
  assertEvidenceData(input);
  requireEvidence(validate(input), 'INVALID_PUBLIC_HOUR', 'Invalid public research aggregate.');
  const { storeId, productId, split, row, date, hour, stock, sale, delayMinutes = 0 } = input;
  const meta = split === 'train' ? train : evaluation;
  const day = (split === 'train' ? 0 : train.days) + row % meta.days;
  requireEvidence(row < meta.rows && dates[day] === date, 'INVALID_PUBLIC_LINEAGE', 'Split and hour do not match.');
  const tick = day * 24 + hour;
  const effectiveTo = times[tick + 1];
  const ingestTime = delayMinutes === 0 ? effectiveTo :
    new Date(epoch + (tick + 1) * 3600000 + delayMinutes * 60000).toISOString().slice(0, 16);
  const observed = hour >= publicRetail.clock.window[0] && hour < publicRetail.clock.window[1];
  const value = !observed ? 'NOT_OBSERVED' : stock === null ? (sale === null ? 'MISSING_DATA' : 'UNKNOWN')
    : publicRetail.status[stock];
  const quality = !observed ? 'OUTSIDE_STUDY_WINDOW' : stock === null ? value :
    sale === null ? 'MISSING_SALE' : stock === 1 && sale > 0 ? 'SALE_DURING_OUT_LABEL' : 'PUBLISHER_LABEL';
  const path = 'product.' + productId + '.availability';
  const identity = [hourVersion, publicRetail.revision, storeId, productId, split, row, date, hour, stock, sale, delayMinutes];
  // A validated tuple of primitives has no object keys to sort. Freeze the
  // three new records once rather than walking immutable constants every hour.
  const hash = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  const result = Object.freeze({
    ...provenance, observationId: 'observation:' + hash.slice(0, 32),
    storeId, productId, sessionId: publicRetail.manifestId, sourceId: publicRetail.dataset,
    sourceType: 'INVENTORY', tick, eventTime: times[tick], ingestTime, timezone: null, clockQuality,
    effectiveFrom: times[tick], effectiveTo, geometryVersion: null, calibrationVersion: null,
    lineage: Object.freeze({ dataset: publicRetail.dataset, manifestId: publicRetail.manifestId, split, row, date, hour,
      sourceReference: split + ':' + row + ':' + hour, sourceValue: stock,
      ingestionSequence: ((split === 'train' ? 0 : train.rows) + row) * 24 + hour,
      transform: publicRetail.transform, evidenceClass: publicRetail.evidenceClass, gates }),
    evidenceStatus: 'DIAGNOSTIC', confidence: null, releaseState: 'BLOCKED_PREFLIGHT',
    freshness: Object.freeze({ status: delayMinutes >= 60 ? 'STALE' : !observed ? 'NOT_OBSERVED' :
      stock === null ? 'UNKNOWN' : 'FRESH', ageMinutes: delayMinutes }),
    payload: Object.freeze({ statePath: path, sku: String(productId), value, sale, quality }),
  });
  received.add(result);
  return result;
}

export function recoverRetailObservation(row) {
  assertEvidenceData(row);
  const { split, date, hour, row: index, sourceValue } = row.lineage;
  const recovered = createRetailObservation({ ...provenance, storeId: row.storeId, productId: row.productId,
    split, row: index, date, hour, stock: sourceValue, sale: row.payload.sale, delayMinutes: row.freshness.ageMinutes });
  requireEvidence(recovered.observationId === row.observationId, 'INVALID_PUBLIC_LINEAGE', 'Observation mismatch.');
  return recovered;
}
