import { pickupInstant, pickupSource } from '../dataset_manifest/inventory_pickup.mjs';
import { intradayName, isIntradaySelection } from '../dataset_manifest/inventory_nhi.mjs';
import { commercialId, isCommercialSelection } from '../dataset_manifest/inventory_commercial.mjs';
import { assertEvidenceData, evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check, dayDistance, directions, inventoryScope, isDay, movementKind,
  commercialDirections, isInventoryObservation, reportedStock, shiftDay } from '../contracts/inventory_observation.mjs';

export const ledgerVersion = 'inventory.ledger.1.1';
// A numerical residual is useful for reviewing the source. This assumption is never
// a conversion factor, a measured shortage or a count of missing stock movements.
const conditionalUnits = Object.freeze({ ...reportedStock, unitAssumption: 'ONE_FOR_ONE_UNVERIFIED' });
export const comparisonUnits = dataset => dataset === 'set-c' ? conditionalUnits : null;
const checkpointVersion = 'inventory.checkpoint.5';
// Keep hypothetical records out of deduplication, the knowledge clock, quality flags and lineage.
const hypothetical = row => row.valueStatus === 'SIMULATED' || row.valueStatus === 'INFERRED';
const verified = new WeakSet();
const components = Object.keys(directions);
const commercialComponents = Object.keys(commercialDirections);
const sum = values => values.reduce((a, b) => a + b, 0);
const mean = values => sum(values) / values.length;
const unique = values => [...new Set(values)].sort();
const clauses = entries => entries.map(([name, value]) => name + '=' + value).join('|');
export const verifiedInventory = state => verified.has(state);
export const inventoryWindow = 28;

function policyFor(scope, parameters) {
  assertEvidenceData(parameters);
  const { horizon = scope.cadenceDays === 7 ? 1 : 7, serviceLevel = 0.9, categoryId = scope.categoryId } = parameters;
  check(Object.keys(parameters).every(key => ['horizon', 'serviceLevel', 'categoryId'].includes(key)) &&
    categoryId === scope.categoryId && Number.isInteger(horizon) && horizon >= 1 && horizon <= 14 &&
    Number.isFinite(serviceLevel) && serviceLevel >= 0.5 && serviceLevel <= 0.99, 'INVENTORY_POLICY');
  return Object.freeze({ horizon, serviceLevel, categoryId, version: 'coverage-1',
    assumptions: 'REVIEW_HORIZON_AND_SERVICE_TARGET', unit: scope.timePrecision });
}

// Rolling realized sales are a comparator for inspection. They are censored by availability.
// Consecutive complete blocks only. Overlapping samples do not imply a calibrated probability.
function estimate(points, policy, onHand) {
  const sales = points.map(p => p.sales);
  const usable = sales.filter(n => n !== null);
  const velocity = usable.length ? mean(usable) : null;
  const blocks = [];
  for (let i = 0, run = 0; i < sales.length; i++) {
    run = sales[i] === null ? 0 : run + 1;
    if (run >= policy.horizon) blocks.push(sum(sales.slice(i + 1 - policy.horizon, i + 1)));
  }
  const supported = usable.length >= 14 && usable.length >= Math.ceil(points.length * 0.8) &&
    sales.at(-1) !== null && blocks.length >= 5;
  const threshold = supported ? blocks.toSorted((a, b) => a - b)[Math.ceil(blocks.length * policy.serviceLevel) - 1] : null;
  const eligible = supported && onHand !== null && onHand >= 0;
  const missing = eligible ? blocks.map(n => Math.max(0, n - onHand)) : [];
  const volume = eligible ? sum(blocks) : 0;
  return {
    modelVersion: 'observed-sales-window.1', target: 'OBSERVED_SALES', policy, periods: points.length,
    observations: usable.length, blocks: blocks.length, velocity, censoredPeriods: points.filter(p => p.out).length,
    salesEstimate: supported ? velocity * policy.horizon : null, threshold, riskProbability: null,
    historicalExceedance: eligible ? blocks.filter(n => n > onHand).length / blocks.length : null,
    expectedShortfall: eligible ? mean(missing) : null,
    shortfallShare: volume > 0 ? sum(missing) / volume : null,
    coveragePeriods: eligible && velocity > 0 ? onHand / velocity : null,
    status: supported ? 'ESTIMATED' : 'UNAVAILABLE',
  };
}

// An empty period has no source, date or SKU fields in its claim set. Derive the
// immutable empty value through the same reducer, separately for each input schema.
const emptyPeriods = new Map();
function readClaims(scope, day, supplied, rules, knownAt) {
  check(isDay(day) && (scope.timePrecision === 'SECOND' ? pickupInstant(knownAt) : isDay(knownAt)) &&
    Array.isArray(supplied) && supplied.length <= rules.limit);
  if (!supplied.length && emptyPeriods.has(scope.datasetId)) return emptyPeriods.get(scope.datasetId);
  const byId = new Map(), revisions = new Map(), reasons = [];
  for (const row of supplied) {
    check(isInventoryObservation(row) && row.namespace === scope.namespace && row.datasetId === scope.datasetId &&
      row.sourceRevision === scope.sourceRevision && row.categoryId === scope.categoryId && row.businessDate === day, 'SCOPE_MISMATCH');
    if (hypothetical(row) || row.availableAt > knownAt || row.ingestTime > knownAt) continue;
    const prior = byId.get(row.observationId);
    if (prior && prior.checksum !== row.checksum) {
      reasons.push('OBSERVATION_ID_COLLISION');
      if (!revisions.has(row.observationId)) revisions.set(row.observationId, new Set([prior.checksum]));
      revisions.get(row.observationId).add(row.checksum);
      if (prior.checksum < row.checksum) continue;
    }
    byId.set(row.observationId, row);
  }
  const rows = [...byId.values()].sort(rules.order);
  const regional = scope.datasetId === commercialId;
  const fields = regional ? commercialComponents : components;
  const byKind = new Map(), incomplete = new Set(), badUnits = [];
  for (const r of rows) {
    // A missing transaction fragment invalidates the total, not separately observed movements.
    // Predicted or simulated records never displace an observed value.
    if (r.valueStatus !== 'OBSERVED') {
      if (['MISSING', 'UNVERIFIED'].includes(r.valueStatus)) {
        if (r.kind === 'NetUnits') { incomplete.add('Sales'); incomplete.add('Return'); }
        else if (fields.includes(r.kind) || r.kind === 'Return') incomplete.add(r.kind);
      }
      continue;
    }
    const flag = ['Availability', 'Promotion', 'ShelfAvailability', 'ChannelAvailability'].includes(r.kind);
    const reported = scope.datasetId === 'set-c' && r.kind === 'InventorySnapshot';
    if (r.quantityUnit !== (flag ? 'flag' : reported ? reportedStock.stockUnit :
      regional ? 'tonne' : scope.datasetId === intradayName ? 'mask' : 'selling-unit')) {
      badUnits.push(r);
      continue;
    }
    if (!byKind.has(r.kind)) byKind.set(r.kind, []);
    byKind.get(r.kind).push(r);
  }
  const conflicts = [...revisions.keys()].sort().map(id => ({
    reasonCode: 'OBSERVATION_ID_COLLISION', observationId: id, checksums: [...revisions.get(id)].sort(),
    reviewReference: 'review:' + id, resolutionState: 'HOLD_FOR_REVIEW',
  }));
  function hold(group, issue) {
    reasons.push(issue);
    conflicts.push(rules.conflictRecord(group[0].payload.statePath, group, issue,
      group.map(r => r.freshness.status), null, knownAt));
  }
  for (const row of badUnits) hold([row], 'UNIT_MISMATCH');
  const observed = kind => {
    const group = byKind.get(kind) ?? [];
    if (group.length < 2) return group[0]?.quantity ?? null;
    const gates = new Map(group.map(r => [r.observationId, { freshness: r.freshness.status }]));
    const issues = rules.compareClaims(group, gates, new Set());
    if (kind === 'InventorySnapshot' && group.some(r => r.qualityFlags.includes('INTERVAL_INCLUSIVE'))) {
      issues.push('OVERLAPPING_STOCK_INTERVAL');
    }
    for (const issue of issues) hold(group, issue);
    return issues.length ? null : group[0].quantity;
  };
  const unitScale = scope.datasetId === 'test-shop' ? 10 : 1;
  const partialAmounts = {};
  const aggregate = kind => {
    const group = byKind.get(kind);
    if (!group) return null;
    const scaled = sum(group.map(r => r.quantity * unitScale));
    check(Number.isSafeInteger(scaled), 'QUANTITY_OVERFLOW');
    const value = scaled / unitScale;
    if (incomplete.has(kind)) {
      partialAmounts[kind] = value;
      return null;
    }
    return value;
  };
  const stock = observed('InventorySnapshot'), available = observed('AvailableToSell');
  const reserved = observed('Reserved'), inTransit = observed('InTransit'), availability = observed('Availability');
  const flows = Object.fromEntries(fields.map(k => [k, aggregate(k)]));
  // Two publishers claiming the same sales stream are not additive without an explicit disjointness rule.
  for (const kind of [...fields, 'Return']) {
    const group = byKind.get(kind);
    if (group && new Set(group.map(r => r.sourceId)).size > 1) hold(group, 'AMBIGUOUS_FLOW_SOURCES');
  }
  const flags = unique(rows.flatMap(row => row.qualityFlags));
  if (incomplete.size && !flags.includes('RETURN_NET_AMBIGUOUS') && !flags.includes('NEGATIVE_NET_SALE')) flags.push('INCOMPLETE_FLOW');
  if (reasons.length) for (const name of fields) flows[name] = null;
  const channelFlag = scope.timePrecision === 'SECOND' ? observed('ChannelAvailability') : null;
  const claims = { rows, conflicts, reasons: unique(reasons), stock, available, reserved, inTransit, availability, channelFlag,
    returns: aggregate('Return'), flows, unitScale, partialAmounts: reasons.length ? {} : partialAmounts, flags };
  if (!supplied.length) emptyPeriods.set(scope.datasetId, freezeEvidence(claims));
  return claims;
}

// Irregular UTC signals are not business periods. Resolve simultaneous claims in the same
// reducer, but never carry the last flag forward as a verified physical balance.
export function channelProjection(rows, at, rules) {
  check(Array.isArray(rows) && rows.length <= rules.limit && pickupInstant(at) && at <= pickupSource.snapshot);
  for (const r of rows) check(isInventoryObservation(r) && r.datasetId === pickupSource.id &&
    r.namespace === rows[0].namespace && r.kind === 'ChannelAvailability', 'SCOPE_MISMATCH');
  const visible = rows.filter(r => r.eventTime <= at && r.ingestTime <= at && r.availableAt <= at).sort(rules.order);
  const signal = visible.at(-1);
  if (!signal) return null;
  const { businessDate, eventTime, namespace, storeId, productId, datasetId, sourceRevision, channelId } = signal;
  const claims = readClaims(signal, businessDate, visible.filter(r => r.eventTime === eventTime), rules, at);
  const held = claims.reasons.length > 0;
  const status = held ? 'HOLD_FOR_REVIEW' : claims.channelFlag === 1 ? 'PICKUP_OPENED' : 'PICKUP_CLOSED';
  const snapshot = { datasetId, sourceRevision, storeId, productId, channelId, namespace, businessDate,
    timePrecision: 'SECOND', timezone: 'UTC', knownAt: at, eventTime, ageSeconds: (Date.parse(at) - Date.parse(eventTime))/1000,
    stateVersion: ledgerVersion, mode: 'RESEARCH', evidenceStatus: 'DIAGNOSTIC', evidenceClass: 'PUBLIC_RESEARCH_DATA',
    releaseState: 'BLOCKED_PREFLIGHT', sourceQuality: 'CHANNEL_ONLY', lastSignal: status,
    inventoryStatus: 'UNKNOWN_INVENTORY', onHand: null, knownSales: null, shelfAvailable: null,
    currentAvailability: eventTime === at && !held ? Boolean(claims.channelFlag) : null,
    qualityFlags: claims.flags, evidenceReferences: claims.rows.map(r => r.observationId),
    issues: held ? ['CONFLICTING_INVENTORY_SOURCES'] : status === 'PICKUP_CLOSED' ? ['PICKUP_CLOSED'] : [],
    conflicts: claims.conflicts, conflictReasons: claims.reasons, conflictStatus: held ? 'HOLD_FOR_REVIEW' : 'NONE',
    replayReference: [namespace, at].join('|') };
  return sealInventory(snapshot);
}

// A source row carries two clocks. A repeat publication does not reset the source clock.
// An absent facility stays unknown even when the preceding update reported a quantity.
export function intradayProjection(rows, at, rules, selection) {
  check(isIntradaySelection(selection) && selection.asOf === at && pickupInstant(at) &&
    Array.isArray(rows) && rows.length <= rules.limit, 'SCOPE_MISMATCH');
  const { scope, date, instant, previousInstant, maxAge, sourceFile, publication, fresh } = selection;
  const byTime = new Map();
  for (const r of rows) {
    check(isInventoryObservation(r) && r.datasetId === intradayName && r.namespace === scope.namespace &&
      r.kind === 'InventorySnapshot' && r.quantityUnit === 'mask', 'SCOPE_MISMATCH');
    if (r.eventTime > instant || r.availableAt > at || r.ingestTime > at || hypothetical(r)) continue;
    if (!byTime.has(r.eventTime)) byTime.set(r.eventTime, []);
    byTime.get(r.eventTime).push(r);
  }
  // Only the exact prefix certified by the reader may establish a missing row. Duplicates
  // may be replayed and late/future observations are not part of the known evidence.
  check(byTime.size === selection.rows.length && selection.rows.every(sample => {
    const claims = byTime.get(sample.instant);
    return claims?.every(r => r.lineage.fileSha256 === sample.file.sha256 && r.lineage.row === sample.line &&
      r.quantity === sample.quantity && r.availableAt === sample.published);
  }), 'SCOPE_MISMATCH');
  const read = time => readClaims(scope, date, byTime.get(time) ?? [], rules, at);
  const current = read(instant);
  const lastTime = [...byTime.keys()].sort().at(-1);
  const last = read(lastTime);
  const ageSeconds = (Date.parse(at)-Date.parse(lastTime))/1000;
  const stale = ageSeconds > maxAge;
  const held = current.reasons.length > 0;
  const onHand = held || stale ? null : current.stock;
  const prior = previousInstant ? read(previousInstant) : null;
  const adjacent = fresh && prior?.stock != null && current.stock != null && !held && !stale;
  const ledger = reconcile(prior && { onHand: prior.stock }, current, adjacent, onHand);
  if (!fresh && !held && !stale && current.stock !== null) ledger.status = 'REPEATED_PUBLICATION';
  const inventoryStatus = held ? 'CONFLICTED_INVENTORY' : stale ? 'STALE_INVENTORY' :
    onHand === null ? 'UNKNOWN_INVENTORY' : onHand === 0 ? 'OUT_OF_STOCK_OBSERVED' : 'IN_STOCK';
  const issues = held ? ['CONFLICTING_INVENTORY_SOURCES'] : stale ? ['STALE_INVENTORY'] :
    onHand === null ? ['FACILITY_REPORT_MISSING'] : [];
  const supporting = [...(prior?.rows ?? []), ...last.rows, ...current.rows];
  return sealInventory({ ...scope, stateVersion: ledgerVersion, businessDate: date, eventTime: instant, knownAt: at,
    timezone: 'UTC', businessTimezone: 'Asia/Taipei', sourceQuality: held ? 'CONFLICT' : stale ? 'STALE' :
      current.stock === null ? 'MISSING' : 'REPORTED_REMAINING', ageSeconds, maxAgeSeconds: maxAge,
    lastObservation: lastTime, lastReported: last.stock, firstPublishedAt: last.rows[0].availableAt,
    publication, publicationFileSha256: sourceFile.sha256, repeatedPublication: !fresh, inventoryStatus,
    onHand, quantityUnit: 'mask', knownSales: null, knownReceipts: null, shelfAvailable: null, ledger,
    evidenceReferences: unique(supporting.map(r => r.observationId)), qualityFlags: unique(last.flags),
    issues, conflicts: current.conflicts, conflictReasons: current.reasons, conflictStatus: held ? 'HOLD_FOR_REVIEW' : 'NONE',
    mode: 'RESEARCH', evidenceClass: 'PUBLIC_RESEARCH_DATA', evidenceStatus: 'DIAGNOSTIC',
    releaseState: 'BLOCKED_PREFLIGHT', replayReference: [scope.namespace, date, at, publication].join('|') });
}

function sealInventory(snapshot) {
  const checksum = evidenceChecksum(snapshot);
  const state = freezeEvidence({ ...snapshot, checksum, snapshotId: 'snapshot:' + checksum.slice(0, 32) });
  verified.add(state);
  return state;
}

function reconcile(previous, claims, adjacent, onHand, signs = directions) {
  const { flows } = claims;
  const fields = signs === commercialDirections ? commercialComponents : components;
  const prior = previous?.onHand ?? null;
  const delta = onHand !== null && prior !== null && adjacent ? onHand - prior : null;
  const missingFlows = fields.filter(k => flows[k] === null);
  const { partialAmounts, unitScale } = claims;
  const entries = fields.filter(k => flows[k] !== null || Object.hasOwn(partialAmounts, k));
  const scaledNet = entries.length && !claims.reasons.length ?
    sum(entries.map(k => (flows[k] ?? partialAmounts[k]) * unitScale * signs[k])) : null;
  const scaledResidual = scaledNet !== null && delta !== null ? delta * unitScale - scaledNet : null;
  check([delta, scaledNet, scaledResidual].every(n => n === null || Number.isSafeInteger(n)), 'QUANTITY_OVERFLOW');
  const net = scaledNet === null ? null : scaledNet / unitScale;
  const residual = scaledResidual === null ? null : scaledResidual / unitScale;
  const status = claims.reasons.length ? 'HOLD_FOR_REVIEW' :
    delta === null ? 'NO_ADJACENT_BALANCE' : residual === null ? 'NO_KNOWN_FLOW' :
    missingFlows.length ? 'PARTIAL' : residual === 0 ? 'BALANCED' : 'MISMATCH';
  return { flows, missingFlows, ...(Object.keys(partialAmounts).length ? { partialAmounts } : {}),
    knownNetFlow: net, observedDelta: delta, unexplainedNetFlow: residual,
    status, previousOnHand: prior, adjacent, returnsToStockVerified: flows.ReturnToStock != null };
}

// A regional close and two measured movements exercise the same partial ledger.
// Unknown movements stay null even when the residual falls within the display precision.
export function commercialProjection(rows, at, rules, selection) {
  check(isCommercialSelection(selection) && at === selection.knownAt &&
    Array.isArray(rows) && rows.length <= rules.limit, 'SCOPE_MISMATCH');
  const { scope, period, cells, prior, combined, stepTonnes } = selection;
  const current = [], opening = [], covered = new Set();
  for (const row of rows) {
    check(isInventoryObservation(row) && row.namespace === scope.namespace && row.availableAt === at &&
      row.ingestTime === at && !hypothetical(row), 'SCOPE_MISMATCH');
    const sample = cells.find(c => c.line === row.lineage.row);
    check(sample && row.sourceId === sample.file.name && row.lineage.fileSha256 === sample.file.sha256 &&
      row.businessDate === sample.period.day && row.period.week === sample.period.week &&
      row.kind === sample.kind && row.quantity === sample.quantity &&
      row.corroboration.sha256 === sample.corroboration.sha256 && row.corroboration.cell === sample.corroboration.cell,
    'SCOPE_MISMATCH');
    covered.add(sample);
    (row.businessDate === period.day ? current : opening).push(row);
  }
  check(covered.size === cells.length, 'INCOMPLETE_EVIDENCE');
  const claims = readClaims(scope, period.day, current, rules, at);
  const prev = prior ? readClaims(scope, prior.day, opening, rules, at) : null;
  const reference = [...(prev?.rows ?? []), ...claims.rows];
  const reasons = combined ? [] : [...period.issues];
  const disagrees = group => group.flags.some(f => f === 'ARCHIVE_VALUE_CONFLICT' || f === 'ARCHIVE_CELL_MISSING');
  if (disagrees(claims) || claims.reasons.length) reasons.push('ARCHIVE_VALUE_CONFLICT');
  const held = reasons.length > 0;
  const openingUsable = !!prior && !prior.issues.length && !prev.reasons.length && !disagrees(prev) &&
    prev.stock !== null && shiftDay(prior.day,1) === period.start;
  const priorBalance = openingUsable ? prev.stock : null;
  const onHand = held ? null : claims.stock;
  const adjacent = !held && openingUsable && onHand !== null;
  const accepted = held ? { ...claims, reasons, flows: Object.fromEntries(commercialComponents.map(k => [k, null])) } : claims;
  const previous = { onHand: priorBalance };
  const ledger = reconcile(previous, accepted, adjacent, onHand, commercialDirections);
  const residual = ledger.unexplainedNetFlow;
  const bound = stepTonnes * 4 / 2; // two closes, one receipt, one dispatch
  const comparison = held ? 'HOLD_FOR_REVIEW' : !prior ? 'NO_OPENING' :
    !openingUsable ? 'OPENING_UNVERIFIED' : residual === null ? 'INSUFFICIENT' :
      residual === 0 ? 'EXACT' : Math.abs(residual) <= bound ? 'WITHIN_ROUNDING' : 'OUTSIDE_ROUNDING';
  const issues = held ? ['CONFLICTING_INVENTORY_SOURCES'] :
    comparison === 'OPENING_UNVERIFIED' || comparison === 'INSUFFICIENT' ? ['INCOMPLETE_FLOW'] :
      comparison !== 'OUTSIDE_ROUNDING' ? [] :
        [residual > 0 ? 'INVENTORY_INCREASE_UNEXPLAINED' : 'INVENTORY_DROP_UNEXPLAINED'];
  const conflicts = reasons.map(reasonCode => ({
    reasonCode, resolutionState: 'HOLD_FOR_REVIEW',
    reviewReference: 'review:' + evidenceChecksum([scope.namespace, period.week, reasonCode]),
  }));
  return sealInventory({ ...scope, stateVersion: ledgerVersion, businessDate: period.day, knownAt: at,
    period, openingPeriod: prior, combined, onHand, quantityUnit: 'tonne',
    calendarSha256: selection.calendarSha256, protocol: selection.protocol,
    ...(combined && { deferral: selection.deferral }),
    knownReceipts: ledger.flows.StockReceipt, knownDispatch: ledger.flows.Dispatch, knownSales: null,
    lastObservation: onHand === null ? null : period.day, ledger, comparison, stepTonnes, roundingBound: bound,
    sourceQuality: held ? 'CONFLICT' : 'PUBLISHED_AGGREGATE',
    inventoryStatus: held ? 'CONFLICTED_INVENTORY' : onHand === null ? 'UNKNOWN_INVENTORY' :
      onHand === 0 ? 'REPORTED_ROUNDED_ZERO' : 'REPORTED_AGGREGATE',
    issues, conflictStatus: held ? 'HOLD_FOR_REVIEW' : 'NONE', conflictReasons: reasons, conflicts,
    sourceCoverage: { current: claims.rows.length, opening: openingUsable, quantities: reference.length },
    qualityFlags: unique([...reference.flatMap(r => r.qualityFlags), ...(combined ? ['COMBINED_WINDOW'] : [])]),
    evidenceReferences: reference.map(r => r.observationId), windowDigest: evidenceChecksum(reference.map(r => r.checksum)),
    evidenceStatus: 'DIAGNOSTIC', evidenceClass: 'PUBLIC_RESEARCH_DATA', releaseState: 'BLOCKED_PREFLIGHT',
    mode: 'RESEARCH', replayReference: [scope.namespace, period.week, combined ? 'combined' : 'weekly', at].join('|') });
}

// Simulate loss of a feed on a verified snapshot, without minting a substitute observation.
export function commercialSensitivity(state) {
  check(verifiedInventory(state) && state.datasetId === commercialId && state.ledger.adjacent &&
    state.ledger.status === 'PARTIAL' && state.conflictStatus === 'NONE' &&
    [state.knownReceipts, state.knownDispatch, state.ledger.unexplainedNetFlow].every(Number.isSafeInteger),
  'BLOCKED_EVIDENCE');
  const { flows, previousOnHand, observedDelta } = state.ledger;
  const masked = kind => reconcile({ onHand: previousOnHand }, {
    flows: { ...flows, [kind]: null }, reasons: [], unitScale: 1, partialAmounts: {},
  }, true, state.onHand, commercialDirections);
  const inputs = { version: 'inventory.commercial.mask.1', observedSnapshotChecksum: state.checksum,
    replayReference: state.replayReference, mode: 'SIMULATION', seed: null, model: ledgerVersion, stochastic: false,
    status: 'SIMULATION_ONLY', realOrders: false, quantityUnit: 'tonne', evidence: 'REPORTED_AGGREGATE_ONLY',
    configuration: { omit: ['StockReceipt','Dispatch'], oneAtATime: true },
    comparisonReference: state.snapshotId, assumptions: ['REMOVE_ONE_OBSERVED_FLOW', 'KEEP_BOTH_BALANCES'] };
  const output = { deltaOnly: observedDelta, withoutReceipt: masked('StockReceipt'), withoutDispatch: masked('Dispatch') };
  const inputChecksum = evidenceChecksum(inputs);
  return freezeEvidence({ ...inputs, inputChecksum, ...output, outputChecksum: evidenceChecksum([inputChecksum,output]) });
}

function anomalies(onHand, claims, ledger, points, forecast, stale, tracksInventory) {
  const issues = [];
  if (claims.reasons.length) issues.push('CONFLICTING_INVENTORY_SOURCES');
  if (claims.reasons.includes('OVERLAPPING_STOCK_INTERVAL')) issues.push('OVERLAPPING_STOCK_INTERVAL');
  if (claims.flags.includes('RETURN_NET_AMBIGUOUS')) issues.push('RETURN_NET_AMBIGUOUS');
  for (const flag of ['NEGATIVE_NET_SALE', 'REPEATED_MOVEMENT_CANDIDATE']) {
    if (claims.flags.includes(flag)) issues.push(flag);
  }
  if (claims.flags.includes('INCOMPLETE_FLOW')) issues.push('INCOMPLETE_FLOW');
  if (stale) issues.push('STALE_INVENTORY');
  if (onHand !== null && onHand < 0) issues.push('NEGATIVE_INVENTORY');
  // One verified positive line proves a sale occurred, even if the full quantity is unknown.
  const sold = (claims.flows.Sales ?? claims.partialAmounts.Sales) > 0;
  if (sold && onHand === 0) issues.push('ZERO_ON_HAND_WITH_SALES');
  if (tracksInventory && sold && onHand === null && claims.availability === null && !claims.reasons.length) {
    issues.push('SALES_WITHOUT_INVENTORY_COVERAGE');
  }
  if (ledger.unexplainedNetFlow < 0) issues.push('INVENTORY_DROP_UNEXPLAINED');
  if (ledger.unexplainedNetFlow > 0) issues.push('INVENTORY_INCREASE_UNEXPLAINED');
  if (points.filter((p, i) => p.out && i && points[i - 1].positive).length >= 2) issues.push('REPEATED_STOCKOUT');
  if (onHand > 0 && forecast.observations === inventoryWindow && points.every(p => p.positive)) {
    if (forecast.velocity * inventoryWindow <= 1) issues.push('SLOW_MOVING_PRODUCT_CANDIDATE');
    if (forecast.velocity > 0 && forecast.coveragePeriods > 2 * inventoryWindow) issues.push('EXCESS_INVENTORY_CANDIDATE');
  }
  return issues;
}

function pointDigest(day, claims) {
  return evidenceChecksum([day, claims.rows.map(r => r.checksum), claims.reasons, claims.conflicts]);
}

function project(scope, policy, claims, day, recent, knownAt, seed, compact = false) {
  const previous = recent.at(-1);
  const adjacent = Boolean(previous && dayDistance(previous.day, day) === scope.cadenceDays);
  const held = claims.reasons.length > 0;
  const onHand = held ? null : claims.stock;
  const sales = held ? null : claims.flows.Sales;
  const point = {
    day, onHand, sales, out: onHand === 0 || (!held && claims.availability === 0), positive: onHand > 0,
    // A listing never creates a state, checkpoint or provenance digest.
    digest: compact ? null : pointDigest(day, claims),
    lastStockDay: onHand !== null ? day : previous?.lastStockDay ?? seed ?? null,
  };
  const days = scope.cadenceDays * inventoryWindow;
  const window = !recent.length || dayDistance(recent[0].day, day) < days ? recent :
    recent.filter(p => dayDistance(p.day, day) < days);
  const points = [...window, point];
  const ageDays = point.lastStockDay ? dayDistance(point.lastStockDay, day) : null;
  const stale = !held && ageDays !== null && ageDays >= scope.cadenceDays && scope.datasetId !== 'set-d';
  const ledger = reconcile(previous, claims, adjacent, onHand);
  const forecast = estimate(points, policy, onHand);
  const units = comparisonUnits(scope.datasetId);
  if (units) {
    ledger.comparisonUnits = units;
    forecast.comparisonUnits = units;
  }
  const apparel = scope.datasetId === 'apparel';
  const issues = anomalies(onHand, claims, ledger, points, forecast, stale, scope.datasetId !== 'bhagwati' && !apparel);
  const stablePeriods = points.length >= 7 && onHand > 0 &&
    points.slice(-7).every(p => p.onHand === onHand && p.sales === 0);
  const inventoryStatus = held ? 'CONFLICTED_INVENTORY' : stale ? 'STALE_INVENTORY' :
    onHand === null ? (claims.availability === 0 ? 'OUT_OF_STOCK_CANDIDATE' : 'UNKNOWN_INVENTORY') :
    onHand < 0 ? 'NEGATIVE_INVENTORY' : onHand === 0 ? 'OUT_OF_STOCK_OBSERVED' :
    forecast.threshold !== null && onHand <= forecast.threshold ? 'LOW_STOCK_CANDIDATE' : 'IN_STOCK';
  const sourceQuality = held ? 'CONFLICT' : stale ? 'STALE' : scope.datasetId === 'bhagwati' ? 'SALES_ONLY' : apparel ? 'MOVEMENTS_ONLY' :
    onHand === null ? (claims.availability !== null ? 'AVAILABILITY_ONLY' : 'MISSING') :
    claims.flags.some(flag => ['INCOMPLETE_FLOW', 'RETURN_NET_AMBIGUOUS'].includes(flag)) ? 'UNVERIFIED_FLOW' :
      scope.datasetId === 'test-shop' ? 'LEDGER_ONLY' : 'OBSERVED';
  if (compact) return { ...(units && { comparisonUnits: units }), productId: scope.productId, channelId: scope.channelId, categoryId: scope.categoryId,
    inventoryStatus, sourceQuality, onHand, sales, issues, threshold: forecast.threshold, velocity: forecast.velocity,
    expectedShortfall: forecast.expectedShortfall, shortfallShare: forecast.shortfallShare,
    coveragePeriods: forecast.coveragePeriods, ageDays, stablePeriods, businessDate: day, cadenceDays: scope.cadenceDays };
  const refs = claims.rows.map(r => r.observationId);
  const shelfSignals = claims.rows.filter(r => r.kind === 'ShelfAvailability').map(r => r.checksum);
  const orders = apparel && claims.rows.filter(r => r.kind === 'ReplenishmentOrder');
  const snapshot = {
    ...(apparel ? { reportedPurchases: !held && orders.length && orders.every(r => r.valueStatus === 'OBSERVED') ?
      sum(orders.map(r => r.quantity)) : null, physicalReceiptConfirmed: false } : {}),
    ...(shelfSignals.length ? { shelfSignals } : {}),
    ...scope, stateVersion: ledgerVersion, businessDate: day, knownAt, onHand,
    availableToSell: held ? null : claims.available, reserved: held ? null : claims.reserved,
    inTransit: held ? null : claims.inTransit, availabilityFlag: held ? null : claims.availability,
    knownSales: sales, knownReturns: held ? null : claims.returns, knownReceipts: held ? null : claims.flows.StockReceipt,
    knownAdjustments: held ? null : claims.flows.StockAdjustment, ledger, lastObservation: point.lastStockDay, ageDays,
    sourceCoverage: { balances: points.filter(p => p.onHand !== null).length, periods: points.length,
      sales: forecast.observations, completeFlows: components.length - ledger.missingFlows.length },
    sourceQuality, qualityFlags: claims.flags, inventoryStatus, forecast, issues, stablePeriods,
    conflicts: claims.conflicts, conflictReasons: claims.reasons, conflictStatus: held ? 'HOLD_FOR_REVIEW' : 'NONE',
    evidenceReferences: refs, evidenceStatus: 'DIAGNOSTIC', mode: scope.datasetId === 'synthetic' ? 'SIMULATION' : 'RESEARCH', releaseState: 'BLOCKED_PREFLIGHT',
    evidenceClass: scope.datasetId === 'synthetic' ? 'SYNTHETIC' : 'PUBLIC_RESEARCH_DATA',
    windowDigest: evidenceChecksum(points.map(p => p.digest)), windowStart: points[0].day,
    replayReference: [scope.namespace, day, knownAt, clauses(Object.entries(policy))].join('/'),
  };
  return { state: sealInventory(snapshot), points };
}

// The historical part of a listing needs only the sufficient statistics used by the shared
// projection. No identity, claim or decision can be created from a compact listing.
export function catalogProjection(scope, rules, day, rows, history, seed) {
  const recent = [];
  for (const period of history) {
    const { lines, spans } = period;
    const sales = lines.length ? lines.filter(r => movementKind(r) === 'Sales') : lines;
    const onHand = spans.length === 1 ? spans[0].stock : lines[0]?.stock ?? null;
    if (onHand !== null) seed = period.day;
    recent.push({ day: period.day, onHand, sales: spans.length <= 1 && sales.length && !lines.some(r => movementKind(r) === 'NetUnits') ?
      sum(sales.map(r => r.units)) : null, positive: onHand > 0, lastStockDay: seed,
      out: onHand === 0 || lines[0]?.available === 0 });
  }
  return project(scope, policyFor(scope, {}), readClaims(scope, day, rows, rules, day), day, recent, day, seed, true);
}

// Called by the shared evidence reducer. A checkpoint is an integrity check on a trusted local prefix,
// not authentication of an external input. Older late data require replay from an earlier prefix.
export function inventoryProjection(input, rules, saved, parameters = {}) {
  const scope = inventoryScope(input);
  const policy = policyFor(scope, parameters);
  let current = null, recent = [], seed = null;
  if (saved !== null) {
    assertEvidenceData(saved);
    const { checksum, ...doc } = saved;
    check(doc.version === checkpointVersion && doc.current?.stateVersion === ledgerVersion && evidenceChecksum(doc) === checksum &&
      evidenceChecksum(doc.policy) === evidenceChecksum(policy) && evidenceChecksum(doc.scope) === evidenceChecksum(scope) &&
      Array.isArray(doc.recent) && doc.recent.length <= inventoryWindow, 'CHECKPOINT_MISMATCH');
    const { checksum: stateHash, snapshotId, ...body } = doc.current;
    check(stateHash === evidenceChecksum(body) && snapshotId === 'snapshot:' + stateHash.slice(0, 32) &&
      body.namespace === scope.namespace && body.businessDate === doc.recent.at(-1)?.day &&
      body.windowDigest === evidenceChecksum(doc.recent.map(p => p.digest)), 'CHECKPOINT_MISMATCH');
    current = freezeEvidence(structuredClone(doc.current));
    recent = freezeEvidence(structuredClone(doc.recent));
    verified.add(current);
  }

  function step(day, rows, knownAt = day) {
    check(isDay(day) && isDay(knownAt) && knownAt >= day && (!seed || day > seed));
    if (current && (day < current.businessDate || knownAt < current.knownAt)) check(false, 'LATE_REPLAY_REQUIRED');
    const claims = readClaims(scope, day, rows, rules, knownAt);
    if (current && day === current.businessDate) {
      check(recent.at(-1).digest === pointDigest(day, claims) &&
        knownAt === current.knownAt, 'LATE_REPLAY_REQUIRED');
      return current;
    }
    if (current) {
      const gap = dayDistance(current.businessDate, day) / scope.cadenceDays;
      check(Number.isInteger(gap), 'CLOCK_MISMATCH');
      // Emit bounded missing periods, never expand open-ended stock spans.
      for (let offset = Math.min(inventoryWindow, gap - 1); offset >= 1; offset--) {
        const missing = shiftDay(day, -offset * scope.cadenceDays);
        const row = project(scope, policy, readClaims(scope, missing, [], rules, missing), missing, recent, missing);
        recent = row.points;
      }
    }
    const result = project(scope, policy, claims, day, recent, knownAt, seed);
    current = result.state;
    recent = result.points;
    return current;
  }
  return Object.freeze({
    step,
    seedBalanceDate(day) {
      check(current === null && seed === null && isDay(day));
      seed = day;
    },
    batch(rows, asOf, knownAt = asOf) {
      check(Array.isArray(rows) && rows.length <= rules.limit && isDay(asOf) && isDay(knownAt) && asOf <= knownAt);
      const groups = new Map();
      for (const row of rows) {
        check(isInventoryObservation(row) && row.namespace === scope.namespace, 'SCOPE_MISMATCH');
        if (hypothetical(row) || row.businessDate > asOf || row.ingestTime > knownAt || row.availableAt > knownAt) continue;
        if (!groups.has(row.businessDate)) groups.set(row.businessDate, []);
        groups.get(row.businessDate).push(row);
      }
      if (!groups.has(asOf)) groups.set(asOf, []);
      return [...groups.keys()].sort().map(day => step(day, groups.get(day), knownAt));
    },
    asOf: day => current?.businessDate === day ? current : null,
    checkpoint() {
      check(current !== null, 'MISSING_SNAPSHOT');
      const doc = { version: checkpointVersion, scope, policy, current, recent };
      return freezeEvidence({ ...doc, checksum: evidenceChecksum(doc) });
    },
  });
}
