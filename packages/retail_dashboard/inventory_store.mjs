import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { adaptPeriod, checkInventory as check, dayDistance, inventoryFiles, inventoryRevision, inventoryScope,
  isDay, shiftDay } from '../contracts/inventory_observation.mjs';
import { createInventorySession, inventoryListing } from './evidence_state_reducer.mjs';
import { inventoryWindow } from './inventory_ledger.mjs';

export const inventorySources = Object.freeze(['set-c', 'set-d', 'set-a']);
export const defaultStudy = () => process.env.SMARTSTORE_INVENTORY_ROOT ??
  'D:/SmartStore_Runs/inventory-digital-twin-v1/study';
const transform = createHash('sha256').update(readFileSync(
  new URL('../dataset_validation/inventory_index.py', import.meta.url))).digest('hex');
const contractFor = dataset => ({
  dataset, revision: inventoryRevision, schema: 'inventory.index.1', adapter: 'lemebase.1',
  files: Object.fromEntries(Object.values(inventoryFiles).filter(f => f.name.startsWith(dataset + '/'))
    .map(f => [f.name, f.sha256])),
  transformation: transform, configuration: { interval: 'inclusive', openEnd: '9999-12-31',
    availableAt: 'business-period-close-assumed', clock: 'unknown', quantity: 'publisher-selling-unit',
    weekly: 'week_start + 6', rowReference: 'one-based' },
});
const same = (a, b) => evidenceChecksum(a) === evidenceChecksum(b);
const checked = (p, max) => {
  const meta = statSync(p);
  check(meta.isFile() && meta.size <= max && realpathSync.native(p) === p, 'INVALID_INDEX');
  return meta;
};
function sha(p) {
  const handle = openSync(p, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 256), hash = createHash('sha256');
    let n;
    while ((n = readSync(handle, buffer))) hash.update(buffer.subarray(0, n));
    return hash.digest('hex');
  } finally { closeSync(handle); }
}
export function openInventory(dataset, root = defaultStudy()) {
  check(inventorySources.includes(dataset), 'SOURCE_UNAVAILABLE');
  const folder = resolve(root);
  check(basename(folder) === 'study' && realpathSync.native(folder) === folder, 'INVALID_INDEX');
  const marker = join(folder, dataset + '.json');
  const stamp = checked(marker, 16384);
  const { contract, summary, sha256 } = JSON.parse(readFileSync(marker, 'utf8'));
  check(same(contract, contractFor(dataset)) && /^[a-f0-9]{64}$/.test(sha256), 'INCOMPATIBLE_INDEX');
  const path = join(folder, dataset + '-' + sha256 + '.sqlite');
  const meta = checked(path, 400_000_000);
  check(sha(path) === sha256, 'INVALID_INDEX');
  // Lazy so the pre-existing Node 20 application remains usable outside inventory mode.
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(path, { readOnly: true, allowExtension: false });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA cache_size=-16384;');
    check(same(JSON.parse(db.prepare('SELECT doc FROM metadata').get().doc), { contract, summary }), 'INVALID_INDEX');
    return inventoryReader(db, dataset, summary, sha256, () =>
      statSync(marker).mtimeMs === stamp.mtimeMs && statSync(path).mtimeMs === meta.mtimeMs &&
      statSync(path).size === meta.size);
  } catch (e) { db.close(); throw e; }
}

export function scopeOf(datasetId, record) {
  return inventoryScope({ datasetId, storeId: record.store, productId: record.sku,
    channelId: record.channel, categoryId: record.category });
}

function inventoryReader(db, dataset, summary, sha256, unchanged) {
  const cadence = dataset === 'set-a' ? 7 : 1;
  const stores = db.prepare('SELECT store, min(first) AS first, count(*) AS products FROM catalog GROUP BY store ORDER BY store').all();
  const sku = db.prepare('SELECT * FROM catalog WHERE store=? AND sku=? AND channel=? AND first<=?');
  const catalog = db.prepare('SELECT * FROM catalog WHERE store=? AND first<=? ORDER BY sku,channel');
  const rows = db.prepare('SELECT * FROM activity WHERE store=? AND sku=? AND channel=? AND day BETWEEN ? AND ? ORDER BY day,line');
  const spans = db.prepare('SELECT * FROM spans WHERE store=? AND sku=? AND channel=? AND end>=? AND start<=? ORDER BY start,line');
  const prior = db.prepare(dataset === 'set-d'
    ? 'SELECT max(end) AS day FROM spans WHERE store=? AND sku=? AND channel=? AND end<?'
    : 'SELECT day FROM activity WHERE store=? AND sku=? AND channel=? AND day<? AND stock IS NOT NULL ORDER BY day DESC LIMIT 1');
  const allRows = db.prepare('SELECT * FROM activity WHERE store=? AND day BETWEEN ? AND ? ORDER BY sku,channel,day,line');
  const allSpans = db.prepare('SELECT * FROM spans WHERE store=? AND end>=? AND start<=? ORDER BY sku,channel,start,line');
  const selected = (store, day) => {
    const info = stores.find(s => s.store === store);
    check(info, 'STORE_NOT_FOUND');
    check(isDay(day) && day >= info.first && day <= summary.last && dayDistance(summary.first, day) % cadence === 0,
      'DATE_OUT_OF_RANGE');
  };
  function product(store, productId, channel, day) {
    selected(store, day);
    const record = sku.get(store, productId, channel, day);
    check(record, 'PRODUCT_NOT_FOUND');
    return record;
  }
  function series(record, first, last) {
    const key = [record.store, record.sku, record.channel];
    return {
      lines: rows.all(...key, first, last),
      intervals: dataset === 'set-d' ? spans.all(...key, first, last) : [],
      previous: dataset !== 'set-a' ? prior.get(...key, first)?.day : null,
    };
  }
  function storeSeries(store, first, last) {
    selected(store, last);
    const products = catalog.all(store, last);
    const key = row => row.sku + ':' + row.channel;
    const groups = new Map(products.map(r => [key(r), { record: r, lines: [], intervals: [] }]));
    for (const row of allRows.iterate(store, first, last)) groups.get(key(row)).lines.push(row);
    if (dataset === 'set-d') {
      for (const row of allSpans.iterate(store, first, last)) groups.get(key(row)).intervals.push(row);
    }
    if (dataset !== 'set-a') for (const group of groups.values()) {
      const r = group.record;
      group.previous = prior.get(r.store, r.sku, r.channel, first)?.day;
    }
    return groups.values();
  }
  return { dataset, sha256, stores, summary, cadence, product, series, storeSeries, unchanged,
    close: () => db.close(), catalog: (store, day) => { selected(store, day); return catalog.all(store, day); } };
}

// A bounded stream for UI and replay. The interval pointer advances once per interval.
// At most one output per business key even if several stock rows overlap it.
function* rawPeriods(scope, { lines, intervals }, first, last, dates = null) {
  let i = 0, j = 0, active = [];
  const steps = dayDistance(first, last) / scope.cadenceDays;
  check(Number.isInteger(steps) && steps >= 0 && steps <= 1100);
  for (let t = 0; t <= steps; t++) {
    const day = dates ? dates[t] : shiftDay(first, t * scope.cadenceDays);
    while (i < lines.length && lines[i].day < day) i++;
    const start = i;
    while (i < lines.length && lines[i].day === day) i++;
    while (j < intervals.length && intervals[j].start <= day) active = [...active, intervals[j++]];
    if (active.some(r => r.end < day)) active = active.filter(r => r.end >= day);
    const daily = lines.slice(start, i);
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
  for (const data of reader.storeSeries(store, dates[0], day)) {
    const scope = scopeOf(dataset, data.record);
    const range = dates.filter(date => date >= data.record.first);
    const periods = Array.from(rawPeriods(scope, data, range[0], day, range));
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
