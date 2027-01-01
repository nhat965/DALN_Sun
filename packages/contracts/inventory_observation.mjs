import { assertEvidenceData, evidenceChecksum, evidenceId } from './evidence_state.mjs';
import { isApparelRow } from '../dataset_manifest/inventory_apparel.mjs';
import { apparelSource, checkInventory, groceryInventory, reportedStock, sourceAdapter, inventoryFiles, inventoryScope, isInventoryScope, isDay, shiftDay } from './inventory_source.mjs';
import { isPickupSignal, pickupSource, pickupInstant } from '../dataset_manifest/inventory_pickup.mjs';
import { intradayName, isIntradayBalance } from '../dataset_manifest/inventory_nhi.mjs';
import { commercialId, isCommercialCell } from '../dataset_manifest/inventory_commercial.mjs';
import { isSourceRow } from '../dataset_manifest/inventory_reader.mjs';
export * from './inventory_source.mjs';
const code = s => typeof s === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(s);
export const observationVersion = 'inventory.observation.1';
export const directions = Object.freeze({
  Sales: -1, StockReceipt: 1, ReturnToStock: 1, TransferIn: 1, TransferOut: -1, Waste: -1, WriteOff: -1,
  StockAdjustment: 1,
});
// Reported shipments may include sales or transfers. There is no destination-level split.
export const commercialDirections = Object.freeze({
  StockReceipt: 1, Dispatch: -1, OtherInbound: 1, OtherOutbound: -1, StockAdjustment: 1,
});
const kinds = new Set([...Object.keys(directions), 'InventorySnapshot', 'AvailableToSell', 'Reserved', 'InTransit',
  'Return', 'ReplenishmentOrder', 'ShelfAvailability', 'Availability', 'Promotion', 'InventoryAudit', 'NetUnits', 'ChannelAvailability']);
const valid = new WeakSet();
function envelope(scope, input, file) {
  const { kind, quantity, businessDate, line, sourceId, effectiveFrom = businessDate,
    availableAt = businessDate, ingestTime = availableAt, quantityUnit = 'selling-unit', shelfId = null,
    flags = [], status = quantity === null ? 'MISSING' : 'OBSERVED' } = input;
  const timed = scope.timePrecision === 'SECOND';
  const count = scope.datasetId === intradayName;
  const regional = scope.datasetId === commercialId;
  const apparel = scope.datasetId === apparelSource.id;
  const eventTime = timed ? input.eventTime : businessDate;
  const scale = scope.datasetId === 'test-shop' && kind === 'Sales' ? 10 : 1;
  checkInventory((kinds.has(kind) || (regional && kind === 'Dispatch')) &&
    isDay(businessDate) && isDay(effectiveFrom) && effectiveFrom <= businessDate &&
    (count ? timed && kind === 'InventorySnapshot' && pickupInstant(eventTime) &&
      pickupInstant(availableAt) && availableAt >= eventTime && ingestTime === availableAt &&
      businessDate === new Date(Date.parse(eventTime)+8*3600000).toISOString().slice(0, 10) :
      timed ? kind === 'ChannelAvailability' && pickupInstant(eventTime) && eventTime.slice(0, 10) === businessDate &&
      availableAt === eventTime && ingestTime === eventTime : kind !== 'ChannelAvailability' && isDay(availableAt) &&
      isDay(ingestTime) && availableAt >= businessDate && ingestTime >= availableAt) &&
    ['OBSERVED', 'UNVERIFIED', 'MISSING', 'NOT_APPLICABLE', 'INFERRED', 'SIMULATED'].includes(status) &&
    (quantity === null ? ['MISSING', 'NOT_APPLICABLE'].includes(status) :
      typeof quantity === 'number' && Number.isSafeInteger(quantity * scale) && !['MISSING', 'NOT_APPLICABLE'].includes(status)) &&
    (!Object.hasOwn(regional ? commercialDirections : directions, kind) || kind === 'StockAdjustment' || quantity === null || quantity >= 0) &&
    (!['Promotion', 'ShelfAvailability', 'Availability', 'ChannelAvailability'].includes(kind) || [0, 1, null].includes(quantity)) &&
    Number.isSafeInteger(line) && line > 0 && code(quantityUnit) && (shelfId === null || code(shelfId)) &&
    (kind !== 'ShelfAvailability' || shelfId !== null) &&
    Array.isArray(flags) && flags.every(code) && (file ? (regional ? line >= 2 && line <= file.rows + file.blankRows + 1 :
      scope.datasetId === groceryInventory.id || apparel ? line >= 2 && line <= file.rows + 1 : line <= file.rows) : code(sourceId)));
  const qualityFlags = regional ? ['FINAL_VINTAGE', 'KNOWLEDGE_DATE_OF_VERIFICATION', 'AGGREGATE_MASS', ...flags] :
    count ? ['ARCHIVE_TIME_PROXY', 'DISCRETE_POLLING', 'TAIPEI_CALENDAR_ASSUMED', 'REPORTED_REMAINING'] :
    timed ? ['CHANNEL_ONLY', 'DISCRETE_POLLING', 'EVENT_AVAILABILITY_ASSUMED', 'UTC_CALENDAR'] :
    [...new Set(['CLOCK_UNKNOWN', 'PERIOD_CLOSE_ASSUMED', ...flags])].sort();
  const sourceRecordReference = sourceId + '#' + line;
  const statePath = scope.namespace + ':' + kind + (shelfId ? ':' + shelfId : '');
  const evidenceClass = file ? 'PUBLIC_RESEARCH_DATA' : 'SYNTHETIC';
  const lineage = Object.freeze({ manifestId: scope.datasetId, evidenceClass, fileSha256: file?.sha256 ?? null,
    row: line, adapter: regional ? 'cgc-primary.1' : count ? 'tw-nhi.1' : timed ? pickupSource.contract.adapter : apparel ? apparelSource.contract.adapter : scope.datasetId === groceryInventory.id ? 'grocery.1' : sourceAdapter(scope.datasetId), provenance: file ? 'real' : 'synthetic' });
  // Identity excludes the value so contradictory reuse of one record cannot become a second movement.
  const observationId = evidenceId('obs', [observationVersion, statePath, sourceRecordReference, eventTime]);
  const checksum = evidenceChecksum([observationId, lineage.fileSha256, scope.categoryId, effectiveFrom,
    availableAt, ingestTime, quantity, quantityUnit, status, qualityFlags, ...(apparel ? [input.sizes] : []),
    ...(regional ? [input.period, input.corroboration] : [])]);
  const row = Object.freeze({
    ...scope, schemaVersion: observationVersion, observationId, kind, sourceId, sourceRecordReference,
    ...(apparel ? { sizes: input.sizes } : {}),
    ...(regional ? { period: input.period, corroboration: input.corroboration } : {}),
    sourceVersion: scope.sourceRevision, businessDate, eventTime, availableAt, ingestTime,
    effectiveFrom: timed ? eventTime : effectiveFrom, effectiveTo: null, timezone: timed ? 'UTC' : null, shelfId, zoneId: null, quantity, quantityUnit,
    inventoryType: kind === 'InventorySnapshot' ?
      (regional ? 'REGIONAL_REPORTED_MASS' : count ? 'REPORTED_REMAINING' : scope.datasetId === 'test-shop' ? 'STORE_LEDGER_BALANCE' : 'STORE_ON_HAND') : null, confidence: null,
    valueStatus: status, freshness: Object.freeze(regional ? { status: 'UNVERIFIED', basis: 'ARCHIVE_ONLY' } :
      { status: 'FRESH', basis: timed ? 'OBSERVATION_INSTANT' : 'BUSINESS_PERIOD' }),
    evidenceStatus: 'DIAGNOSTIC', qualityFlags: Object.freeze(qualityFlags), lineage, checksum,
    clockQuality: Object.freeze({ status: 'UNVERIFIED', clockId: scope.datasetId }),
    mode: 'RESEARCH', releaseState: 'BLOCKED_PREFLIGHT',
    payload: Object.freeze({ statePath, ...(regional ? { sku: null, commodity: scope.productId } :
      { sku: scope.productId }), value: quantity }),
  });
  valid.add(row);
  return row;
}

// A published purchase is evidence of an order/entry only. There is no confirmed delivery timestamp.
export function apparelObservation(row) {
  checkInventory(isApparelRow(row), 'UNVERIFIED_RECORD');
  const scope = inventoryScope({ datasetId: apparelSource.id, storeId: apparelSource.contract.scope, productId: row.sku });
  const file = apparelSource.files[row.source];
  const quantity = row.sizes.reduce((n, v) => n + v, 0);
  const order = row.source === 0;
  const kind = order ? 'ReplenishmentOrder' : quantity < 0 ? 'NetUnits' : 'Sales';
  const flags = ['NO_BALANCE_SERIES'];
  if (order) flags.push('RECEIPT_UNCONFIRMED');
  if (quantity < 0) flags.push('NEGATIVE_NET_SALE');
  if (row.copies > 1) flags.push('REPEATED_MOVEMENT_CANDIDATE');
  return envelope(scope, { kind, quantity, line: row.line, sourceId: file.name, businessDate: row.day,
    sizes: row.sizes, flags, status: quantity < 0 || row.copies > 1 ? 'UNVERIFIED' : 'OBSERVED' }, file);
}

// A channel edge conveys a flag at one UTC instant, never a product quantity or a shelf reading.
export function pickupObservation(signal) {
  checkInventory(isPickupSignal(signal), 'UNVERIFIED_RECORD');
  const { store: storeId, sku: productId, instant, line, available } = signal;
  const { id: datasetId, revision: sourceRevision, files } = pickupSource;
  const scope = { datasetId, sourceRevision, storeId, productId, channelId: 'PICKUP', locationId: 'CHANNEL',
    timePrecision: 'SECOND', categoryId: '-', namespace: [datasetId, sourceRevision, storeId, productId, 'PICKUP'].join(':') };
  return envelope(scope, { kind: 'ChannelAvailability', quantity: available, quantityUnit: 'flag', line,
    sourceId: files[0].name, businessDate: instant.slice(0, 10), eventTime: instant,
    availableAt: instant, ingestTime: instant }, files[0]);
}

// The source time and the mirror publication are distinct. Neither is the physical count time.
export function intradayObservation(sample) {
  checkInventory(isIntradayBalance(sample), 'UNVERIFIED_RECORD');
  const { line, quantity, instant, published, scope, file } = sample;
  const localDate = new Date(Date.parse(instant)+8*3600000).toISOString().slice(0, 10);
  return envelope(scope, { kind: 'InventorySnapshot', quantity, quantityUnit: 'mask', line,
    sourceId: file.name, businessDate: localDate, eventTime: instant, availableAt: published, ingestTime: published }, file);
}

// Test and scenario inputs cannot mint a public record or overwrite an observed snapshot.
export function fixtureInventoryObservation(scope, input) {
  assertEvidenceData(input);
  const partition = inventoryScope(scope);
  checkInventory(partition.datasetId === 'synthetic');
  return envelope(partition, { sourceId: 'fixture', ...input }, null);
}

export function isInventoryObservation(row) { return valid.has(row); }

// The weekly workbook checks the annual export. It never adds a second receipt.
export function commercialObservation(sample) {
  checkInventory(isCommercialCell(sample), 'UNVERIFIED_RECORD');
  const { scope, kind, line, file, period, quantity, knownAt, corroboration } = sample;
  const flags = [...period.issues];
  if (quantity !== corroboration.quantity) flags.push('ARCHIVE_VALUE_CONFLICT');
  if (corroboration.quantity === null) flags.push('ARCHIVE_CELL_MISSING');
  return envelope(scope, { kind, line, quantity, period, corroboration, sourceId: file.name,
    businessDate: period.day, effectiveFrom: kind === 'InventorySnapshot' ? period.day : period.start,
    availableAt: knownAt, ingestTime: knownAt, flags, quantityUnit: 'tonne',
    status: quantity === null ? 'MISSING' : period.deferred || period.csvDay !== period.day ||
      period.stop !== period.day || quantity !== corroboration.quantity ? 'UNVERIFIED' : 'OBSERVED' }, file);
}

export function movementKind({ units, returnFlag }) {
  if (returnFlag === 1 && units < 0) return 'Return';
  return units < 0 || returnFlag === 1 || (returnFlag === -1 && units !== 0) ? 'NetUnits' : 'Sales';
}

// Input is one indexed partition and one business period. Each source line remains independently traceable.
// End dates are used for coverage only. Future boundaries never enter a model, observation ID or wire payload.
export function adaptPeriod(scope, day, lines, spans = []) {
  checkInventory(isInventoryScope(scope) && scope.locationId === 'STORE', 'SCOPE_MISMATCH');
  const id = scope.datasetId;
  checkInventory(id !== apparelSource.id, 'SCOPE_MISMATCH');
  checkInventory(isDay(day) && lines.length + spans.length <= 300);
  const rows = [];
  const grocery = id === groceryInventory.id;
  function emit(record, kind, quantity, extra = {}) {
    checkInventory(id === 'synthetic' || isSourceRow(record, id), 'UNVERIFIED_RECORD');
    const sourceId = grocery ? groceryInventory.file.name + '/Sales Data' : id === 'set-d' ? (kind === 'InventorySnapshot' ? 'set-d/stock.parquet' : 'set-d/sales.parquet') :
      id === 'set-a' ? 'set-a/weekly.parquet' : id === 'test-shop' ? 'test-shop/history.parquet' : 'set-c/daily.parquet';
    checkInventory(record.store === scope.storeId && record.sku === scope.productId &&
      record.channel === scope.channelId && record.category === scope.categoryId, 'SCOPE_MISMATCH');
    rows.push(envelope(scope, { kind, quantity, businessDate: day, line: record.line,
      sourceId: id === 'synthetic' ? 'fixture' : sourceId, ...extra },
    id === 'synthetic' ? null : grocery ? groceryInventory.file : inventoryFiles[sourceId]));
  }
  for (const line of lines) {
    checkInventory(line.day === day);
    const { units } = line;
    if (grocery) {
      emit(line, 'Sales', units, { flags: ['NO_BALANCE_SERIES'] });
      continue;
    }
    if (id === 'test-shop') {
      const flags = ['SHIFTED_CALENDAR', 'LEDGER_MAY_CARRY_FORWARD'];
      emit(line, 'InventorySnapshot', line.stock, { flags });
      emit(line, 'Sales', units, { effectiveFrom: shiftDay(day, -6), flags: ['SHIFTED_CALENDAR'] });
      continue;
    }
    if (id === 'set-c') emit(line, 'InventorySnapshot', line.stock, {
      quantityUnit: reportedStock.stockUnit, flags: ['STOCK_UNIT_UNVERIFIED'],
    });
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
    checkInventory((id === 'set-d' || id === 'synthetic') && span.start <= day && span.end >= day);
    emit(span, 'InventorySnapshot', span.stock, { effectiveFrom: span.start, flags: ['INTERVAL_INCLUSIVE'] });
  }
  return rows;
}
