// Conditional flow feasibility. Only this simulation uses a purchase date as an assumed arrival.
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { apparelObservation, apparelSource as source, checkInventory as check, inventoryScope,
  isDay, shiftDay } from '../contracts/inventory_observation.mjs';
import { openApparel } from '../dataset_manifest/inventory_apparel.mjs';
import { buildInventoryBundle, createInventorySession } from './evidence_state_engine.mjs';
import { verifiedInventory } from './inventory_ledger.mjs';

const { sizes, scope: store } = source.contract;
const blank = () => sizes.map(() => 0);
const sum = values => values.reduce((a,b) => a+b, 0);
const configuration = freezeEvidence([
  { id: 'same', delay: 0 }, { id: 'day1', delay: 1 }, { id: 'day3', delay: 3 }, { id: 'day7', delay: 7 },
  { id: 'all', delay: 0, includeRepeated: true }, { id: 'credit', delay: 0, creditReversals: true },
]);

// Pure calculation on size vectors, no scale factors, inventory observations or event creation.
// At every close opening >= cumulative issues - cumulative assumed additions. The largest
// positive prefix deficit is necessary and sufficient under exactly these assumptions.
export function conditionalOpening(rows, cutoff, rule) {
  const { delay, includeRepeated = false, creditReversals = false } = rule;
  check(Array.isArray(rows) && rows.length <= 64 && isDay(cutoff) && [0,1,3,7].includes(delay) &&
    typeof includeRepeated === 'boolean' && typeof creditReversals === 'boolean');
  const days = new Map(), purchases = new Set();
  let repeated = 0, pending = 0, received = 0, credits = 0, sales = 0;
  for (const row of rows) {
    const { businessDate, sizes: vector, kind } = row;
    check(isDay(businessDate) && businessDate <= cutoff && Array.isArray(vector) && vector.length === sizes.length &&
      vector.every(n => Number.isInteger(n) && Math.abs(n) <= 100) &&
      (kind === 'NetUnits' ? Math.max(...vector) <= 0 && sum(vector) < 0 :
        ['Sales', 'ReplenishmentOrder'].includes(kind) && Math.min(...vector) >= 0));
    const order = kind === 'ReplenishmentOrder';
    const effective = order ? shiftDay(businessDate, delay) : businessDate;
    if (order) {
      const identity = [businessDate, ...vector].join('/');
      if (purchases.has(identity) && !includeRepeated) { repeated += sum(vector); continue; }
      purchases.add(identity);
      if (effective > cutoff) { pending += sum(vector); continue; }
      received += sum(vector);
    } else if (kind === 'NetUnits') {
      if (!creditReversals) continue;
      credits -= sum(vector);
    } else sales += sum(vector);
    if (!days.has(effective)) days.set(effective, blank());
    const changes = days.get(effective);
    vector.forEach((v,i) => { changes[i] += order ? -v : v; });
  }
  const cumulative = blank(), minimum = blank(), bindingDay = sizes.map(() => null);
  let pooled = 0;
  for (const day of [...days.keys()].sort()) {
    days.get(day).forEach((n,i) => {
      cumulative[i] += n;
      if (cumulative[i] > minimum[i]) { minimum[i] = cumulative[i]; bindingDay[i] = day; }
    });
    pooled = Math.max(pooled, sum(cumulative));
  }
  check(sum(cumulative) === sales - received - credits && sum(minimum) >= pooled);
  return { id: rule.id, delay, includeRepeated, creditReversals, sales, assumedArrivals: received,
    pending, credits, repeated, pooled, minimum: sum(minimum), hiddenByPooling: sum(minimum) - pooled,
    bySize: sizes.map((size,i) => ({ size, minimum: minimum[i], bindingDay: bindingDay[i] })) };
}

function scenario(state, rows, index) {
  check(verifiedInventory(state) && state.datasetId === source.id && state.onHand === null &&
    state.knownReceipts === null && state.knownAt === state.businessDate);
  const inputChecksum = evidenceChecksum([index, state.checksum, rows.map(row => row.checksum)]);
  const comparison = configuration.map(config => conditionalOpening(rows, state.businessDate, config));
  const result = { mode: 'SIMULATION_ONLY', scenarioVersion: 'apparel.opening.1',
    modelVersion: 'maximum-prefix-deficit.1', seed: null, deterministic: true,
    observedSnapshotChecksum: state.checksum, comparisonReference: 'same', inputChecksum, configuration,
    replayReference: state.replayReference, comparison, realOrders: false, physicalValidation: false,
    assumptions: ['OBSERVED_LINES_ONLY', 'NO_OTHER_FLOWS', 'ASSUMED_USABLE_DATE', 'NO_SIZE_SUBSTITUTION',
      'DAILY_NETTING', 'NO_VERIFIED_INITIAL_BALANCE'] };
  return freezeEvidence({ ...result, outputChecksum: evidenceChecksum(result) });
}

export function replayApparel(reader, sku, date) {
  const rows = reader.history(sku, date).map(apparelObservation);
  const scope = inventoryScope({ datasetId: source.id, storeId: store, productId: sku });
  const session = createInventorySession(scope);
  const timeline = [];
  let state;
  for (let i = 0; i < rows.length;) {
    const start = i, day = rows[i].businessDate;
    while (i < rows.length && rows[i].businessDate === day) i++;
    const group = rows.slice(start, i);
    state = session.step(day, group);
    const { alert, workItem, decision, anomalies } = buildInventoryBundle(state);
    timeline.push({ day, purchases: state.reportedPurchases, sales: state.knownSales,
      snapshot: state.checksum, issues: state.issues, references: state.evidenceReferences,
      review: decision ? { action: decision.action, reason: decision.reasonCode, priority: decision.priority,
        verification: decision.recommendation, state: decision.state, decisionId: decision.decisionId,
        alertId: alert.alertId, workItemId: workItem.workItemId, status: workItem.status, owner: workItem.ownerGroup,
        explanations: anomalies.flatMap(a => a.possibleExplanations) } : null });
  }
  if (state.businessDate !== date) state = session.step(date, []);
  const before = state.checksum;
  const simulation = scenario(state, rows, reader.sha256);
  check(session.asOf(date).checksum === before && reader.unchanged(), 'STALE_SELECTION');
  return { store, sku, date, mode: 'AS_OF', state, timeline, simulation, movements: rows.map(r => ({
    day: r.businessDate, kind: r.kind, valueStatus: r.valueStatus, sizes: r.sizes, quantity: r.quantity,
    observationId: r.observationId, reference: r.sourceRecordReference, checksum: r.checksum, file: r.lineage.fileSha256,
  })) };
}

export function apparelReader(root) {
  let reader;
  return {
    query(route, raw) {
      const catalog = route === 'apparel-catalog';
      const valid = condition => check(condition, 'INVALID_QUERY');
      const keys = ['dataset','index','date', ...(catalog ? ['page', 'q'] : ['sku'])];
      const query = Object.create(null);
      valid(typeof raw === 'string' && raw.length <= 512);
      for (const [k,v] of new URLSearchParams(raw)) {
        valid(!Object.hasOwn(query, k) && keys.includes(k));
        query[k] = v;
      }
      const { dataset, index, sku, date, q, page } = query;
      valid(dataset === source.id && isDay(date) && (index === undefined || /^[a-f0-9]{64}$/.test(index)));
      if (catalog) valid((q === undefined || /^[A-F0-9-]{1,16}$/.test(q)) &&
        (page === undefined || /^[1-9][0-9]{0,2}$/.test(page)));
      else valid(/^A-[A-F0-9]{14}$/.test(sku));
      if (reader && !reader.unchanged()) { reader.close(); reader = null; }
      reader ??= openApparel(root);
      if (index && index !== reader.sha256) check(false, 'STALE_SELECTION');
      const data = catalog ? { ...reader.products(date, q, Number(page ?? 1)), first: reader.summary.first,
        last: reader.summary.last, source: source.source, license: source.license, store } : replayApparel(reader, sku, date);
      return { dataset, revision: source.revision, index: reader.sha256, model: source.schema, precision: 'DAY',
        source: source.source, license: source.license, licenseUrl: source.licenseUrl, attribution: source.attribution,
        release: source.release, evidence: source.evidence, data };
    },
    close() { reader?.close(); reader = null; },
  };
}
