import { spatialInventoryBinding } from '../contracts/spatial_inventory.mjs';
import { buildSpatialExercise } from './inventory_spatial.mjs';
import { inventorySources, defaultStudy, openInventory, replayProduct, startOfWindow } from './inventory_store.mjs';
import { createRequire } from 'node:module';
import { weeklyReader } from './inventory_weekly_api.mjs';
import { capacityReader } from './inventory_capacity_simulation.mjs';
import { pickupReader } from './inventory_pickup_api.mjs';
import { inventoryViews } from './inventory_views.mjs';
import { alignmentReader } from './inventory_alignment.mjs';
import { balancePredictions } from './inventory_balance.mjs';
import { inventoryPredictions } from './inventory_predictions.mjs';
import { buildInventoryBundle } from './evidence_state_engine.mjs';
import { ledgerVersion, comparisonUnits, inventoryWindow } from './inventory_ledger.mjs';
import { bySKU, decorate, member, priority, shortage } from './inventory_queue.mjs';
import { queueViews } from './inventory_queue_view.mjs';
import { reviewSummary } from './inventory_decision.mjs';
import { inspectionReview } from './inventory_work_review.mjs';
import { inspectionAccess } from './inventory_inspection_access.mjs';
import { planningAvailability, simulateReplenishment } from './inventory_simulation.mjs';
import { reviewSimulation } from './inventory_simulation_review.mjs';
import { simulateWeeklyLedger } from './inventory_weekly_ledger.mjs';
import { deliveryProfile, simulateDeliveryCycle } from './inventory_cycle.mjs';
import { inventoryRevision, revisionFor, isDay, dayDistance, shiftDay } from '../contracts/inventory_observation.mjs';

export const inventoryBase = '/retail/inventory/v1/';
const version = 'inventory.api.1';
const product = ['store', 'date', 'sku', 'channel'];
const list = ['store', 'date', 'page', 'size', 'q', 'category', 'quality', 'status', 'order', 'risk', 'issue', 'budget', 'action', 'allocation', 'flow', 'gap', 'lastSeen'];
const rules = {
  readiness: [], stores: [], catalog: list, products: list, overview: ['store', 'date', 'budget'],
  'queue-comparison': ['store', 'date', 'budget'],
  'inspection-review': [...product, 'budget', 'review', 'snapshot', 'work'],
  'inspection-plan': ['store', 'date', 'budget', 'comparison'],
  history: [...product, 'from'], snapshot: product, ledger: product, evidence: product, anomalies: list,
  inspection: [...product, 'budget'], reconciliation: product, forecast: [...product, 'from'], decisions: product, 'work-queue': list,
  replay: [...product, 'from', 'review'], simulation: product, 'delivery-profile': product, 'spatial-binding': product,
  'simulation-review': [...product,'review'],
};
const allowedStatus = ['IN_STOCK', 'NEGATIVE_INVENTORY', 'UNKNOWN_INVENTORY', 'STALE_INVENTORY',
  'CONFLICTED_INVENTORY', 'OUT_OF_STOCK_OBSERVED', 'OUT_OF_STOCK_CANDIDATE', 'LOW_STOCK_CANDIDATE'];
const bad = () => { throw Object.assign(new Error('Query'), { code: 'INVALID_QUERY' }); };
const one = (value, list) => list.includes(value) ? value : bad();
const number = (value, limit) => /^[1-9][0-9]{0,4}$/.test(value) && Number(value) <= limit ? Number(value) : bad();
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(value) ? value : bad();

function parse(route, raw) {
  if (typeof raw !== 'string' || raw.length > 768) bad();
  const q = Object.create(null);
  for (const [k, v] of new URLSearchParams(raw)) {
    if (Object.hasOwn(q, k) || !['dataset', 'revision', 'model', 'index', ...rules[route]].includes(k)) bad();
    if (k === 'index' || k === 'snapshot' || k === 'comparison') { if (!/^[a-f0-9]{64}$/.test(v)) bad(); }
    else if (k === 'work') { if (!/^work:[a-f0-9]{32}$/.test(v)) bad(); }
    else if (k === 'model') { if (!/^[a-z0-9.]{1,48}$/.test(v)) bad(); }
    else identifier(v);
    q[k] = v;
  }
  if (route !== 'readiness') one(q.dataset, inventorySources);
  if (rules[route].includes('store')) {
    identifier(q.store);
    if (!isDay(q.date)) bad();
  }
  if (route === 'inspection-review') {
    one(q.dataset, ['set-c', 'set-d']);
    if (q.review !== '1' || !q.revision || !q.index || !q.budget) bad();
    const mark = [q.sku, q.channel, q.snapshot, q.work];
    if (mark.some(Boolean) && !mark.every(Boolean)) bad();
  } else if (rules[route].includes('sku')) identifier(q.sku);
  if (q.from && (!isDay(q.from) || q.from > q.date)) bad();
  if (q.review) one(q.review, ['0', '1']);
  if (q.status) one(q.status, allowedStatus);
  if (q.quality) one(q.quality, ['OBSERVED', 'MISSING', 'STALE', 'CONFLICT', 'UNVERIFIED_FLOW', 'LEDGER_ONLY', 'AVAILABILITY_ONLY', 'SALES_ONLY']);
  if (q.risk) one(q.risk, ['risk', 'zero', 'unknown', 'review', 'unassessed']);
  if (q.flow && (q.dataset !== 'set-c' || q.flow !== 'changed-without-sales')) bad();
  if (q.lastSeen && (q.dataset !== 'set-c' || q.flow || !isDay(q.lastSeen) || q.lastSeen >= q.date)) bad();
  if (q.gap && (q.dataset !== 'set-d' || !['no-prior', 'interrupted'].includes(q.gap))) bad();
  if (q.allocation) one(q.allocation, ['proposed', 'deferred', 'monitoring']);
  if (q.order) one(q.order, ['sku', 'priority', 'balance', 'sales']);
  if (q.budget) one(q.budget, ['5', '10', '20']);
  if (route === 'queue-comparison') one(q.dataset, ['set-c', 'set-d']);
  if (route === 'inspection-plan' && (q.dataset !== 'set-d' || !q.index || !q.revision || !q.comparison || !q.budget)) bad();
  if (route === 'simulation-review' && (!['set-c','set-d','test-shop'].includes(q.dataset) || !q.index ||
    !q.revision || !q.channel || q.review !== '1')) bad();
  if (q.size) number(q.size, 50);
  if (q.page) number(q.page, 10000);
  return q;
}

function allocation(row, budget) {
  if (!row.review) return null;
  return !row.review.due ? 'monitoring' : row.rank <= budget ? 'proposed' : 'deferred';
}

// Read the same unfiltered queue that drives the store list. Never re-rank the visible page.
function inspection(data, detail, budget) {
  const { state, decision, history, workItem } = detail;
  const row = data.products.find(r => r.productId === state.productId && r.channelId === state.channelId);
  if (!row || Boolean(row.review) !== Boolean(decision) || decision && (
    row.review.action !== decision.action || row.review.reasonCode !== decision.reasonCode ||
    row.review.priority !== decision.priority || row.review.due !== decision.due ||
    row.shortfallShare !== state.forecast.shortfallShare)) {
    throw Object.assign(new Error('Review state mismatch'), { code: 'STALE_SELECTION' });
  }
  const { due, monitoring } = data.counts;
  const scope = { version: 'inventory.inspection.1', store: state.storeId, date: state.businessDate,
    sku: state.productId, channel: state.channelId, snapshot: state.checksum, budget, due, monitoring };
  if (!decision) return { ...scope, review: null };
  const ahead = { higherPriority: 0, largerShare: 0, stableOrder: 0 };
  if (row.rank) for (let i = 0; i < row.rank - 1; i++) {
    const prior = data.products[i];
    if (priority(prior) < priority(row)) ahead.higherPriority++;
    else if (shortage(prior) > shortage(row)) ahead.largerShare++;
    else ahead.stableOrder++;
  }
  const position = allocation(row, budget);
  const peer = !row.rank || due <= budget ? null : data.products[position === 'proposed' ? budget : budget - 1];
  const reason = !peer ? null : priority(row) !== priority(peer) ? 'PRIORITY' :
    shortage(row) !== shortage(peer) ? 'SHORTFALL_SHARE' : 'STABLE_ORDER';
  const repeated = history.slice(0, -1).filter(h => h.action === decision.action && h.reasonCode === decision.reasonCode);
  return { ...scope, review: {
    decisionId: decision.decisionId, workItemId: workItem.workItemId, rule: decision.ranking.rule,
    selected: member(row), position, ahead, peer: peer && member(peer), reason,
    previous: { from: history[0].day, periods: history.length - 1, sameReason: repeated.length,
      last: repeated.at(-1)?.day ?? null },
  } };
}

function gapType(row) {
  return !row.issues.includes('SALES_WITHOUT_INVENTORY_COVERAGE') ? null :
    row.ageDays === null ? 'no-prior' : 'interrupted';
}

function listing(data, q, route) {
  const budget = Number(q.budget ?? 10);
  const { counts, trend, categories, issues } = data;
  const capped = { budget, urgentAboveCapacity: Math.max(0, counts.urgent - budget), proposed: Math.min(budget, counts.due), deferred: Math.max(0, counts.due - budget) };
  // Work is ranked across the entire store-day. Filters can never promote a deferred item.
  const groups = new Map();
  // Only Set C has one daily closing row and explicit zero sales in this diagnostic.
  // This grouping does not affect the unfiltered rank or close any work.
  const salesGaps = q.dataset === 'set-d' ? { 'no-prior': 0, interrupted: 0 } : null;
  const noSaleChanges = q.dataset === 'set-c' ? { increases: 0, decreases: 0, proposed: 0 } : null;
  const stale = q.dataset === 'set-c' ? new Map() : null;
  const items = data.products.filter(r => {
    const position = allocation(r, budget);
    if (position) {
      const key = r.review.action;
      if (!groups.has(key)) groups.set(key, { action: key, proposed: 0, deferred: 0, monitoring: 0, total: 0 });
      const group = groups.get(key);
      group[position]++;
      group.total++;
    }
    if (salesGaps) {
      const gap = gapType(r);
      if (gap) salesGaps[gap]++;
      if (q.gap && gap !== q.gap) return false;
    }
    if (noSaleChanges) {
      // At this close we know only the last reported date. The date of a possible
      // future return and the last day in the full series do not enter this list.
      const lastSeen = r.sourceQuality === 'STALE' ? shiftDay(q.date, -r.ageDays) : null;
      if (lastSeen) {
        if (!stale.has(lastSeen)) stale.set(lastSeen, {
          lastSeen, ageDays: r.ageDays, outsideWindow: r.ageDays >= inventoryWindow,
          products: 0, due: 0, proposed: 0,
        });
        const group = stale.get(lastSeen);
        group.products++;
        if (r.review?.due) group.due++;
        if (position === 'proposed') group.proposed++;
      }
      const up = r.issues.includes('INVENTORY_INCREASE_UNEXPLAINED');
      const changed = r.sales === 0 && (up || r.issues.includes('INVENTORY_DROP_UNEXPLAINED'));
      if (changed) {
        noSaleChanges[up ? 'increases' : 'decreases']++;
        if (position === 'proposed') noSaleChanges.proposed++;
      }
      if (q.flow && !changed) return false;
      if (q.lastSeen && lastSeen !== q.lastSeen) return false;
    }
    if (q.action && r.review?.action !== q.action || q.allocation && position !== q.allocation) return false;
    if (route === 'anomalies' && !r.issues.length || route === 'work-queue' && !r.review) return false;
    if (q.q && !r.productId.toUpperCase().includes(q.q.toUpperCase())) return false;
    if (q.quality && r.sourceQuality !== q.quality || q.category && r.categoryId !== q.category ||
      q.status && r.inventoryStatus !== q.status || q.issue && !r.issues.includes(q.issue)) return false;
    if (q.risk === 'risk') return ['LOW_STOCK_CANDIDATE', 'OUT_OF_STOCK_CANDIDATE'].includes(r.inventoryStatus);
    if (q.risk === 'zero') return r.onHand === 0;
    if (q.risk === 'unassessed') return r.onHand > 0 && r.threshold === null;
    if (q.risk === 'unknown') return r.onHand === null;
    if (q.risk === 'review') return Boolean(r.review);
    return true;
  });
  if (q.order === 'sku') items.sort(bySKU);
  if (q.order === 'balance') items.sort((a, b) => (a.onHand ?? Infinity) - (b.onHand ?? Infinity) || bySKU(a, b));
  if (q.order === 'sales') items.sort((a, b) => (b.sales ?? -1) - (a.sales ?? -1) || bySKU(a, b));
  const page = Number(q.page ?? 1), size = Number(q.size ?? (route === 'overview' ? 6 : 15));
  const start = (page - 1) * size;
  const workGroups = [...groups.values()];
  const staleGroups = stale && [...stale.values()].sort((a, b) => b.products - a.products || b.ageDays - a.ageDays);
  return { store: q.store, date: q.date, counts, trend, categories, issues, workGroups, noSaleChanges, salesGaps, staleGroups, ...capped, page, size, total: items.length,
    items: items.slice(start, start + size) };
}

// Compare only the days already known to this query. A one-for-one drop on a
// selling day neither establishes the units nor proves completeness of the flows.
export function salesAlignment(rows) {
  const { state } = rows.at(-1);
  if (['set-a','bhagwati'].includes(state.datasetId)) return null;
  let eligible = 0, exact = 0, larger = 0, smaller = 0, latest = null;
  const from = rows[0].state.businessDate;
  for (const { state: s } of rows) {
    const { ledger, knownSales: sales, knownReturns: returns } = s;
    if (sales === null || sales <= 0 || returns !== null || ledger.observedDelta === null ||
        !ledger.adjacent || ledger.status === 'HOLD_FOR_REVIEW' || ledger.partialAmounts) continue;
    eligible++;
    if (ledger.observedDelta === -sales) { exact++; continue; }
    if (-ledger.observedDelta > sales) larger++;
    else smaller++;
    latest = { day: s.businessDate, opening: ledger.previousOnHand, closing: s.onHand,
      sales, delta: ledger.observedDelta, snapshot: s.snapshotId };
  }
  return { version: 'inventory.sales-identity.1', evidence: 'DIAGNOSTIC', assumption: 'ONE_FOR_ONE',
    from, through: state.businessDate, eligible, exact, larger, smaller, latest };
}

// Return a compact, ordered reference to each source line without disclosing retrospective
// flags or the end of a still-effective stock interval. Only the evidence route pays for it.
function inventoryEvidence(reader, q) {
  const record = reader.product(q.store, q.sku, q.channel, q.date);
  const rows = [...replayProduct(reader, record, startOfWindow(record, q.date, reader.cadence), q.date)];
  const { state, rows: observations } = rows.at(-1);
  const periods = rows.map(({ state: s, rows: records }) => ({
    day: s.businessDate, stock: s.onHand, sales: s.knownSales, status: s.inventoryStatus,
    windowStart: s.windowStart, windowDigest: s.windowDigest, checksum: s.checksum,
    sources: records.map(r => ({
      observationId: r.observationId, sourceRecordReference: r.sourceRecordReference, kind: r.kind,
      availableAt: r.availableAt, effectiveFrom: r.effectiveFrom, checksum: r.checksum,
      valueStatus: r.valueStatus, quantity: r.quantity, quantityUnit: r.quantityUnit,
    })),
  }));
  return { observations, checksum: state.checksum, version: 'inventory.evidence.1',
    ...staleEvidence(reader, state),
    store: state.storeId, sku: state.productId, channel: state.channelId, date: state.businessDate,
    mode: 'AS_OF', windowDigest: state.windowDigest, periods, clock: 'PERIOD_CLOSE_ASSUMED',
    actualAvailabilityTimes: null, timezone: null,
    files: Object.fromEntries(rows.flatMap(r => r.rows.map(item => [item.sourceId, item.lineage.fileSha256]))) };
}

// A separate, dated proof even if the last reported balance lies outside all 28
// periods. Do not add its quantity to the current observations or change the state ID.
function priorBalance(reader, state) {
  const day = state.lastObservation;
  if (!day) return null;
  const record = reader.product(state.storeId, state.productId, state.channelId, day);
  const point = replayProduct(reader, record, day, day).next().value;
  const source = point.rows.find(r => r.kind === 'InventorySnapshot');
  if (day >= state.businessDate || point.state.onHand === null || point.state.namespace !== state.namespace ||
      !source || source.quantity !== point.state.onHand || source.availableAt !== day ||
      state.ageDays !== dayDistance(day, state.businessDate)) throw new Error('Unverified last balance');
  return { day, stock: point.state.onHand, snapshot: point.state.checksum,
    sourceRecordReference: source.sourceRecordReference, observationId: source.observationId,
    checksum: source.checksum, fileSha256: source.lineage.fileSha256 };
}

function staleEvidence(reader, state) {
  if (state.inventoryStatus !== 'STALE_INVENTORY') return {};
  const prior = priorBalance(reader, state);
  if (!prior || state.onHand !== null || !state.issues.includes('STALE_INVENTORY')) throw new Error('Invalid age evidence');
  return { stale: { version: 'inventory.age.1', imputed: false, snapshot: state.checksum,
    outsideWindow: prior.day < state.windowStart, ageDays: state.ageDays, prior } };
}

function gapEvidence(reader, { state, observations }) {
  if (state.datasetId !== 'set-d') return;
  const kind = gapType(state);
  if (!kind) return;
  const prior = priorBalance(reader, state);
  // Same strict support as inventory-gap-balance-v1. Mixed sales/returns are not comparable.
  const clean = state.knownSales > 0 && observations.every(r =>
    r.kind === 'Promotion' || r.kind === 'Sales' && r.quantity > 0 && r.valueStatus === 'OBSERVED');
  const equal = clean && state.ageDays === 1 && prior?.stock > 0 ? prior.stock === state.knownSales : null;
  return { version: 'inventory.gap-review.1', kind, prior, equal, snapshot: state.checksum,
    status: 'DIAGNOSTIC', imputed: false };
}

export function inventoryHistory(reader, q) {
  const record = reader.product(q.store, q.sku, q.channel, q.date);
  const width = reader.cadence;
  const defaultFirst = shiftDay(q.date, -27 * width);
  const first = q.from ?? (record.first > defaultFirst ? record.first : defaultFirst);
  const length = dayDistance(first, q.date) / width;
  if (!Number.isInteger(length) || length < 0 || length > 179) bad();
  const rows = [...replayProduct(reader, record, first < record.first ? record.first : first, q.date)];
  const { state, rows: observations } = rows.at(-1);
  const work = buildInventoryBundle(state);
  const history = rows.map(({ state: s }) => {
    const summary = reviewSummary(s);
    return {
      day: s.businessDate, stock: s.onHand, sales: s.knownSales, returns: s.knownReturns, status: s.inventoryStatus,
      delta: s.ledger.observedDelta, residual: s.ledger.unexplainedNetFlow, issues: s.issues, availability: s.availabilityFlag,
      forecast: s.forecast.salesEstimate, threshold: s.forecast.threshold, action: summary?.action ?? null,
      reasonCode: summary?.reasonCode ?? null,
    };
  });
  const result = { state, history, alignment: salesAlignment(rows), observations, ...work, first: record.first, asOf: q.date, mode: 'AS_OF' };
  if (q.review === '1') {
    const horizon = state.forecast.policy.horizon;
    const next = shiftDay(q.date, width), end = shiftDay(q.date, horizon * width);
    const last = end > reader.summary.last ? reader.summary.last : end;
    const outcomes = next > last ? [] : [...replayProduct(reader, record, next, last)].map(({ state: s }) =>
      ({ day: s.businessDate, stock: s.onHand, sales: s.knownSales, availability: s.availabilityFlag }));
    const complete = outcomes.length === horizon && outcomes.every(r => r.sales !== null);
    result.mode = 'POST_REVIEW';
    result.review = { outcomes, realizedSales: complete ? outcomes.reduce((v, r) => v + r.sales, 0) : null,
      auditFlag: rows.at(-1).audit, horizon, complete };
  }
  return result;
}

const output = (status, body) => ({ status, body: { version, ...body } });
const failure = (status, code) => output(status, { status: 'UNAVAILABLE', code });

export function createInventoryQuery(root = defaultStudy(), diagnostics = null, listingReaders = 1) {
  if (![1, 2].includes(listingReaders)) throw new RangeError('Invalid inventory reader count');
  const readers = new Map(), cache = new Map();
  const predictions = inventoryPredictions(root);
  const balance = balancePredictions(root);
  const views = inventoryViews(root);
  const queues = queueViews(root);
  const inspections = inspectionAccess(root);
  const alignment = alignmentReader(root);
  const pickup = pickupReader(root);
  const weekly = weeklyReader(root);
  const capacity = capacityReader(root);
  let policy, shelf, apparel, intraday, commercial;
  let hits = 0, misses = 0;
  function source(dataset) {
    const current = readers.get(dataset);
    if (current?.unchanged()) return current;
    if (current) {
      current.close();
      readers.delete(dataset);
      cache.clear();
    }
    const reader = openInventory(dataset, root, listingReaders);
    readers.set(dataset, reader);
    return reader;
  }
  function query(path, raw = '', body = null) {
    if (!path.startsWith(inventoryBase) || !path.endsWith('.json')) return failure(404, 'NOT_FOUND');
    const route = path.slice(inventoryBase.length, -5);
    try {
      if (route === 'commercial-catalog' || route === 'commercial-replay') {
        commercial ??= createRequire(import.meta.url)('./inventory_commercial_api.mjs').commercialReader(root);
        return output(200, commercial.query(route, raw));
      }
      if (route === 'intraday-catalog' || route === 'intraday-replay') {
        intraday ??= createRequire(import.meta.url)('./inventory_intraday_api.mjs').intradayReader(root);
        return output(200, intraday.query(route, raw));
      }
      if (route === 'apparel-catalog' || route === 'apparel-replay') {
        apparel ??= createRequire(import.meta.url)('./inventory_apparel.mjs').apparelReader(root);
        return output(200, apparel.query(route, raw));
      }
      if (route === 'shelf-catalog' || route === 'shelf-annotation') {
        shelf ??= createRequire(import.meta.url)('./inventory_shelf_api.mjs').shelfReader(root);
        return output(200, shelf.query(route, raw));
      }
      if (route === 'pickup-catalog' || route === 'pickup-replay') return output(200, pickup.query(route, raw));
      if (route === 'spatial-exercise') {
        if (raw !== 'inspect=0' && raw !== 'inspect=1') bad();
        return output(200, buildSpatialExercise(raw === 'inspect=1'));
      }
      if (['policy-catalog', 'allocation', 'policy-comparison'].includes(route)) {
        policy ??= createRequire(import.meta.url)('./inventory_policy_api.mjs').createPolicyReader(root);
        return output(200, policy.query(route, raw));
      }
      if (!Object.hasOwn(rules, route)) return failure(404, 'NOT_FOUND');
      const q = parse(route, raw);
      if (route === 'readiness') {
        const sources = inventorySources.map(dataset => {
          try {
            const reader = source(dataset);
            return { dataset, revision: revisionFor(dataset), available: true, index: reader.sha256, ...reader.summary };
          } catch { return { dataset, revision: revisionFor(dataset), available: false }; }
        });
        return output(200, { sources, revision: inventoryRevision, model: ledgerVersion });
      }
      const reader = source(q.dataset);
      const revision = revisionFor(q.dataset);
      if (q.revision && q.revision !== revision || q.model && q.model !== ledgerVersion ||
          q.index && q.index !== reader.sha256) return failure(409, 'STALE_SELECTION');
      const units = comparisonUnits(q.dataset);
      const metadata = { ...(units && { comparisonUnits: units }), dataset: q.dataset, revision, index: reader.sha256, model: ledgerVersion,
        evidence: 'PUBLIC_RESEARCH_DATA', release: 'RESEARCH_ONLY', precision: reader.cadence === 1 ? 'DAY' : 'WEEK' };
      const ok = data => output(200, { ...metadata, data });
      if (route === 'queue-comparison') return ok(queues.compare(reader, q));
      if (route === 'inspection-plan') return ok(inspections.plan(reader, q));
      if (route === 'stores') return ok({ ...reader.summary, index: reader.sha256, revision, stores: reader.stores });
      if (rules[route].includes('page') || route === 'overview' || route === 'inspection' || route === 'inspection-review') {
        const review = route === 'inspection' && inventoryHistory(reader, q);
        const key = [reader.sha256, ledgerVersion, q.store, q.date].join('|');
        let data = cache.get(key);
        if (data) hits++;
        else {
          misses++;
          if (route === 'inspection-review') {
            const result = inspections.proposed(reader, q);
            if (result) return ok(result);
          }
          data = decorate(views.read(reader, q.store, q.date));
          if (cache.size >= 6 / listingReaders) cache.delete(cache.keys().next().value);
          cache.set(key, data);
        }
        if (route === 'inspection-review') return ok(inspectionReview(reader, data, q));
        if (review) return ok(inspection(data, review, Number(q.budget ?? 10)));
        return ok(listing(data, q, route));
      }
      if (route === 'evidence') return ok(inventoryEvidence(reader, q));
      if (route === 'simulation-review') {
        const origin = inventoryHistory(reader, { ...q, review:'0' });
        if (reader.dataset === 'test-shop') {
          if (body?.scenario?.mode === 'WEEKLY_CAPACITY') {
            return ok(capacity.simulate(reader,origin.state,predictions,body,true));
          }
          return ok(simulateWeeklyLedger(reader,origin.state,predictions,body,true));
        }
        if (body?.scenario?.forecastInput) origin.predictions = predictions.read(reader, q, q.date);
        return ok(reviewSimulation(reader,origin,body));
      }
      const detail = inventoryHistory(reader, q);
      const { state } = detail;
      if (['replay', 'history', 'reconciliation', 'decisions'].includes(route)) {
        Object.assign(detail, staleEvidence(reader, state));
      }
      if (['replay', 'history', 'reconciliation'].includes(route)) {
        const gap = gapEvidence(reader, detail);
        if (gap) {
          detail.gap = gap;
          if (detail.review) {
            const { outcomes, horizon } = detail.review;
            const next = outcomes.find(r => r.stock !== null);
            detail.review.coverage = { horizon, observedDays: outcomes.length,
              truncated: outcomes.length < horizon, first: next ? { day: next.day, stock: next.stock } : null };
          }
        }
      }
      if (detail.alignment && ['history', 'replay', 'reconciliation'].includes(route)) {
        const comparison = alignment.read(reader, detail);
        if (comparison) detail.alignment.comparison = comparison;
        const calendar = alignment.calendar(reader, detail);
        if (calendar) detail.alignment.calendar = calendar;
      }
      if (route === 'replay') {
        const fullHistory = detail.history.length >= state.forecast.periods ? detail :
          inventoryHistory(reader, { ...q, from: undefined, review: '0' });
        detail.dailyPlanning = planningAvailability(fullHistory);
      }
      if (route === 'delivery-profile') return ok(deliveryProfile(reader, state));
      if (route === 'simulation') {
        if (body?.mode === 'WEEKLY_LEDGER' || body?.mode === 'WEEKLY_CAPACITY') {
          if (q.dataset !== 'test-shop' || !q.index || !q.revision || !q.channel) bad();
          if (body.mode === 'WEEKLY_CAPACITY') return ok(capacity.simulate(reader,state,predictions,body,false));
          return ok(simulateWeeklyLedger(reader,state,predictions,body,false));
        }
        if (body?.mode === 'CYCLE') return ok(simulateDeliveryCycle(reader, state, body));
        if (body?.mode === 'VN2') return ok(weekly.simulate(reader, state, body));
        if (body?.forecastInput) detail.predictions = predictions.read(reader, q, q.date);
        return ok(simulateReplenishment(detail, body));
      }
      if (route === 'spatial-binding') return ok(spatialInventoryBinding(state));
      if (route === 'ledger' || route === 'reconciliation') return ok({ snapshotId: state.snapshotId, ...state.ledger,
        ...(route === 'reconciliation' && { alignment: detail.alignment, ...(detail.gap && { gap: detail.gap }),
          ...(detail.stale && { stale: detail.stale }) }) });
      if (route === 'snapshot') return ok(state);
      if (route === 'decisions') return ok({ decision: detail.decision, alert: detail.alert, workItem: detail.workItem,
        ...(detail.stale && { stale: detail.stale }) });
      if (['forecast', 'replay', 'history'].includes(route)) {
        detail.predictions = predictions.read(reader, q, detail.history[0].day);
        if (state.datasetId === 'set-d') detail.balanceRisk = balance.read(reader, state);
      }
      return ok(detail);
    } catch (error) {
      const { code } = error;
      if (code === 'STALE_SELECTION') return failure(409, code);
      if (['INVALID_QUERY', 'DATE_OUT_OF_RANGE', 'INVALID_SCENARIO', 'CHANNEL_REQUIRED'].includes(code)) return failure(400, code);
      if (['STORE_NOT_FOUND', 'PRODUCT_NOT_FOUND', 'REGION_NOT_FOUND'].includes(code)) return failure(404, code);
      if (['BLOCKED_EVIDENCE', 'NO_SALES_HISTORY'].includes(code)) return failure(422, code);
      // Optional local diagnostic for offline drivers. Error details never enter the HTTP response.
      diagnostics?.(route, error);
      return failure(503, 'INDEX_NOT_READY');
    }
  }
  return { query, stats: () => ({ hits, misses, cacheEntries: cache.size }),
    close() {
      inspections.close(); queues.close(); alignment.close(); intraday?.close(); commercial?.close(); apparel?.close(); shelf?.close(); policy?.close();
      pickup.close(); weekly.close(); capacity.close(); predictions.close(); balance.close(); views.close();
      for (const r of readers.values()) r.close();
      readers.clear(); cache.clear();
    } };
}

export async function serveInventory(api, request, response, path, raw) {
  const send = ({ status, body }) => {
    if (response.destroyed) return;
    const text = JSON.stringify(body);
    if (Buffer.byteLength(text) > 512 * 1024) return send(failure(413, 'RESPONSE_LIMIT'));
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(text);
  };
  if (!api) return send(failure(503, 'INVENTORY_DISABLED'));
  const simulation = path === inventoryBase + 'simulation.json' || path === inventoryBase + 'simulation-review.json';
  if (request.method !== (simulation ? 'POST' : 'GET')) return send(failure(405, 'METHOD_NOT_ALLOWED'));
  let input = null;
  if (simulation) {
    if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers['content-type'] ?? '')) {
      return send(failure(415, 'JSON_REQUIRED'));
    }
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 8192) return send(failure(413, 'BODY_LIMIT'));
        chunks.push(chunk);
      }
      input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch { return send(failure(400, 'INVALID_BODY')); }
  }
  if (!response.destroyed) send(await api.query(path, raw, input, () => response.destroyed, onClose => {
    response.once('close', onClose);
    return () => response.off('close', onClose);
  }));
}
