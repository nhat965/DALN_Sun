import { readFileSync } from 'node:fs';
import { assertEvidenceData, evidenceChecksum, evidenceId, freezeEvidence, requireEvidence } from './evidence_state.mjs';

const manifest = name => freezeEvidence(JSON.parse(readFileSync(new URL('../../configs/research/' + name, import.meta.url))));
export const dailyInventory = manifest('retail-stock-daily-v1.json');
export const weeklyInventory = manifest('inventory-weekly-v1.json');
export const inventoryRevision = dailyInventory.revision;
export const inventoryFiles = Object.freeze(Object.fromEntries(
  [...dailyInventory.files, ...weeklyInventory.files].map(f => [f.name, f])));
export const observationVersion = 'inventory.observation.1';
export const directions = Object.freeze({
  Sales: -1, StockReceipt: 1, ReturnToStock: 1, TransferIn: 1, TransferOut: -1, Waste: -1, WriteOff: -1,
  StockAdjustment: 1,
});
const kinds = new Set([...Object.keys(directions), 'InventorySnapshot', 'AvailableToSell', 'Reserved', 'InTransit',
  'Return', 'ReplenishmentOrder', 'ShelfAvailability', 'Availability', 'Promotion', 'InventoryAudit', 'NetUnits']);
const valid = new WeakSet();
export const checkInventory = (ok, code = 'INVALID_INVENTORY') =>
  requireEvidence(ok, code, 'Invalid inventory evidence or incompatible scope.');
const code = s => typeof s === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(s);
export const isDay = s => typeof s === 'string' && /^(?:19|20)\d\d-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
// UTC arithmetic is a date index. No offset, real arrival instant or store clock is inferred.
export const shiftDay = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
export const dayDistance = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;

export function inventoryScope(input) {
  assertEvidenceData(input);
  const { datasetId, storeId, productId, channelId = '-', locationId = 'STORE', categoryId = '-' } = input;
  checkInventory(['set-c', 'set-d', 'set-a', 'synthetic'].includes(datasetId) &&
    [storeId, productId, channelId, locationId, categoryId].every(code));
  const synthetic = datasetId === 'synthetic';
  const sourceRevision = synthetic ? 'fixture-1' : inventoryRevision;
  const timePrecision = datasetId === 'set-a' ? 'WEEK' : 'DAY';
  const namespace = [datasetId, sourceRevision, storeId, productId, channelId, locationId].join(':');
  return Object.freeze({ datasetId, sourceRevision, storeId, productId, channelId, locationId, categoryId,
    namespace, timePrecision, cadenceDays: timePrecision === 'WEEK' ? 7 : 1 });
}

function envelope(scope, input, file) {
  const { kind, quantity, businessDate, line, sourceId, effectiveFrom = businessDate,
    availableAt = businessDate, ingestTime = availableAt, quantityUnit = 'selling-unit', shelfId = null,
    flags = [], status = quantity === null ? 'MISSING' : 'OBSERVED' } = input;
  checkInventory(kinds.has(kind) && isDay(businessDate) && isDay(effectiveFrom) && effectiveFrom <= businessDate &&
    isDay(availableAt) && isDay(ingestTime) && availableAt >= businessDate && ingestTime >= availableAt &&
    ['OBSERVED', 'UNVERIFIED', 'MISSING', 'NOT_APPLICABLE', 'INFERRED', 'SIMULATED'].includes(status) &&
    (quantity === null ? ['MISSING', 'NOT_APPLICABLE'].includes(status) :
      Number.isSafeInteger(quantity) && !['MISSING', 'NOT_APPLICABLE'].includes(status)) &&
    (!Object.hasOwn(directions, kind) || kind === 'StockAdjustment' || quantity === null || quantity >= 0) &&
    (!['Promotion', 'ShelfAvailability', 'Availability'].includes(kind) || [0, 1, null].includes(quantity)) &&
    Number.isSafeInteger(line) && line > 0 && code(quantityUnit) && (shelfId === null || code(shelfId)) &&
    (kind !== 'ShelfAvailability' || shelfId !== null) &&
    Array.isArray(flags) && flags.every(code) && (file ? line <= file.rows : code(sourceId)));
  const qualityFlags = [...new Set(['CLOCK_UNKNOWN', 'PERIOD_CLOSE_ASSUMED', ...flags])].sort();
  const sourceRecordReference = sourceId + '#' + line;
  const statePath = scope.namespace + ':' + kind + (shelfId ? ':' + shelfId : '');
  const evidenceClass = file ? 'PUBLIC_RESEARCH_DATA' : 'SYNTHETIC';
  const lineage = Object.freeze({ manifestId: scope.datasetId, evidenceClass, fileSha256: file?.sha256 ?? null,
    row: line, adapter: 'lemebase.1', provenance: file ? 'real' : 'synthetic' });
  // Identity excludes the value so contradictory reuse of one record cannot become a second movement.
  const observationId = evidenceId('obs', [observationVersion, statePath, sourceRecordReference, businessDate]);
  const checksum = evidenceChecksum([observationId, lineage.fileSha256, scope.categoryId, effectiveFrom,
    availableAt, ingestTime, quantity, quantityUnit, status, qualityFlags]);
  const row = Object.freeze({
    ...scope, schemaVersion: observationVersion, observationId, kind, sourceId, sourceRecordReference,
    sourceVersion: scope.sourceRevision, businessDate, eventTime: businessDate, availableAt, ingestTime,
    effectiveFrom, effectiveTo: null, timezone: null, shelfId, zoneId: null, quantity, quantityUnit,
    inventoryType: kind === 'InventorySnapshot' ? 'STORE_ON_HAND' : null, confidence: null,
    valueStatus: status, freshness: Object.freeze({ status: 'FRESH', basis: 'BUSINESS_PERIOD' }),
    evidenceStatus: 'DIAGNOSTIC', qualityFlags: Object.freeze(qualityFlags), lineage, checksum,
    clockQuality: Object.freeze({ status: 'UNVERIFIED', clockId: scope.datasetId }),
    mode: 'RESEARCH', releaseState: 'BLOCKED_PREFLIGHT',
    payload: Object.freeze({ statePath, sku: scope.productId, value: quantity }),
  });
  valid.add(row);
  return row;
}

// Test and scenario inputs cannot mint a public record or overwrite an observed snapshot.
export function fixtureInventoryObservation(scope, input) {
  assertEvidenceData(input);
  const partition = inventoryScope(scope);
  checkInventory(partition.datasetId === 'synthetic');
  return envelope(partition, { sourceId: 'fixture', ...input }, null);
}

export function isInventoryObservation(row) { return valid.has(row); }

export function movementKind({ units, returnFlag }) {
  if (returnFlag === 1 && units < 0) return 'Return';
  return units < 0 || returnFlag === 1 || (returnFlag === -1 && units !== 0) ? 'NetUnits' : 'Sales';
}

// Input is one indexed partition and one business period. Each source line remains independently traceable.
// End dates are used for coverage only. Future boundaries never enter a model, observation ID or wire payload.
export function adaptPeriod(scope, day, lines, spans = []) {
  const id = scope.datasetId;
  checkInventory(id !== 'synthetic' && isDay(day) && lines.length + spans.length <= 300);
  const rows = [];
  function emit(record, kind, quantity, extra = {}) {
    const sourceId = id === 'set-d' ? (kind === 'InventorySnapshot' ? 'set-d/stock.parquet' : 'set-d/sales.parquet') :
      id === 'set-a' ? 'set-a/weekly.parquet' : 'set-c/daily.parquet';
    checkInventory(record.store === scope.storeId && record.sku === scope.productId &&
      record.channel === scope.channelId && record.category === scope.categoryId, 'SCOPE_MISMATCH');
    rows.push(envelope(scope, { kind, quantity, businessDate: day, line: record.line, sourceId, ...extra },
      inventoryFiles[sourceId]));
  }
  for (const line of lines) {
    checkInventory(line.day === day);
    const { units } = line;
    if (id === 'set-c') emit(line, 'InventorySnapshot', line.stock);
    if (id === 'set-a') {
      emit(line, 'Availability', line.available, { quantityUnit: 'flag', effectiveFrom: shiftDay(day, -6) });
    }
    const movement = movementKind(line);
    if (movement === 'Return') {
      emit(line, 'Return', -units, { flags: ['RESTOCK_UNKNOWN'] });
    } else if (movement === 'NetUnits') {
      emit(line, 'NetUnits', units, { status: 'UNVERIFIED', flags: ['RETURN_NET_AMBIGUOUS'] });
    } else {
      emit(line, 'Sales', units, id === 'set-a' ? { effectiveFrom: shiftDay(day, -6) } : {});
    }
    if (line.promotion === 1) emit(line, 'Promotion', 1, { quantityUnit: 'flag' });
    // Audit labels have no publication timestamp. Only the retrospective evaluator reads them.
  }
  for (const span of spans) {
    checkInventory(id === 'set-d' && span.start <= day && span.end >= day);
    emit(span, 'InventorySnapshot', span.stock, { effectiveFrom: span.start, flags: ['INTERVAL_INCLUSIVE'] });
  }
  return rows;
}
