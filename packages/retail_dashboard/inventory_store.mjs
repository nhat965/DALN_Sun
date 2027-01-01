import { adaptPeriod, checkInventory as check, dayDistance, inventoryScope, shiftDay } from '../contracts/inventory_observation.mjs';
import { createInventorySession, inventoryListing } from './evidence_state_reducer.mjs';
import { inventoryWindow } from './inventory_ledger.mjs';

export { openInventory, inventorySources, defaultStudy } from '../dataset_manifest/inventory_reader.mjs';

export function scopeOf(datasetId, record) {
  return inventoryScope({ datasetId, storeId: record.store, productId: record.sku,
    channelId: record.channel, categoryId: record.category });
}

// A bounded stream for UI and replay. The interval pointer advances once per interval.
// At most one output per business key even if several stock rows overlap it.
function* rawPeriods(scope, { lines, intervals }, first, last, dates = null) {
  let i = 0, j = 0, active = [];
  const empty = [];
  const steps = dayDistance(first, last) / scope.cadenceDays;
  check(Number.isInteger(steps) && steps >= 0 && steps <= 1100);
  for (let t = 0; t <= steps; t++) {
    const day = dates ? dates[t] : shiftDay(first, t * scope.cadenceDays);
    while (i < lines.length && lines[i].day < day) i++;
    const start = i;
    while (i < lines.length && lines[i].day === day) i++;
    while (j < intervals.length && intervals[j].start <= day) active = [...active, intervals[j++]];
    if (active.some(r => r.end < day)) active = active.filter(r => r.end >= day);
    const daily = i === start ? empty : lines.slice(start, i);
    yield { day, lines: daily, spans: active };
  }
}

export function* indexedPeriods(scope, data, first, last) {
  for (const { day, lines, spans } of rawPeriods(scope, data, first, last)) {
    yield { day, rows: adaptPeriod(scope, day, lines, spans), audit: lines[0]?.audit ?? null };
  }
}

export function storeSnapshot(reader, store, day) {
  const { dataset, cadence } = reader;
  const dates = Array.from({ length: inventoryWindow }, (_, i) => shiftDay(day, (i + 1 - inventoryWindow) * cadence));
  const trend = dates.filter(d => d >= reader.summary.first).map(date => ({ date, products: 0, observed: 0, zero: 0 }));
  const products = [];
  // Reuse only the empty calendar for a missing window. All scope, previous
  // observations, claims and outputs still belong to each individual product.
  const empty = dates.map(day => ({ day, lines: [], spans: [] }));
  for (const data of reader.listingSeries(store, dates[0], day)) {
    const scope = scopeOf(dataset, data.record);
    const range = data.record.first <= dates[0] ? dates : dates.filter(date => date >= data.record.first);
    const periods = data.lines.length || data.intervals.length ?
      Array.from(rawPeriods(scope, data, range[0], day, range)) : empty.slice(dates.length - range.length);
    for (const [i, period] of periods.entries()) {
      const bucket = trend[trend.length - periods.length + i];
      bucket.products++;
      const balance = period.spans.length === 1 ? period.spans[0].stock : period.lines[0]?.stock ?? null;
      if (balance !== null) bucket.observed++;
      if (balance === 0) bucket.zero++;
    }
    const current = periods.pop();
    const rows = adaptPeriod(scope, day, current.lines, current.spans);
    products.push(inventoryListing(scope, day, rows, periods, data.previous));
  }
  return { products, trend: trend.filter(r => r.products > 0) };
}

export function startOfWindow(record, first, cadence) {
  const from = shiftDay(first, -(inventoryWindow - 1) * cadence);
  return from < record.first ? record.first : from;
}

export function* replayProduct(reader, record, first, last, series, parameters = {}) {
  const scope = scopeOf(reader.dataset, record);
  const from = startOfWindow(record, first, reader.cadence);
  const source = series ?? reader.series(record, from, last);
  const session = createInventorySession(scope, null, parameters);
  if (source.previous) session.seedBalanceDate(source.previous);
  for (const { day, rows, audit } of indexedPeriods(scope, source, from, last)) {
    const state = session.step(day, rows);
    if (day >= first) yield { state, rows, audit };
  }
}
