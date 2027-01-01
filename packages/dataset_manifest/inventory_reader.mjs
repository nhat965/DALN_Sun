import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { checkInventory as check, reportedStock, sourceAdapter, dayDistance, groceryInventory, inventoryFiles, inventoryRevision, isDay, shiftDay } from '../contracts/inventory_source.mjs';

export const inventorySources = Object.freeze(['set-c', 'set-d', 'set-a', 'test-shop', 'bhagwati']);
export const defaultStudy = () => process.env.SMARTSTORE_INVENTORY_ROOT ??
  'D:/SmartStore_Runs/inventory-digital-twin-v1/study';
const transform = () => createHash('sha256').update(readFileSync(
  new URL('../dataset_validation/inventory_index.py', import.meta.url))).digest('hex');
const hashInput = path => createHash('sha256').update(readFileSync(new URL(path, import.meta.url))).digest('hex');
const contractFor = dataset => dataset === groceryInventory.id ? {
  dataset, revision: groceryInventory.revision, schema: 'inventory.index.1', adapter: 'grocery.1',
  files: { [groceryInventory.file.name]: groceryInventory.file.sha256 }, configuration: groceryInventory.configuration,
  manifest: hashInput('../../configs/research/inventory-bhagwati-v1.json'),
  transformation: hashInput('../dataset_validation/inventory_grocery.py'), tables: transform(),
} : ({
  dataset, revision: inventoryRevision, schema: 'inventory.index.1', adapter: sourceAdapter(dataset),
  files: Object.fromEntries(Object.values(inventoryFiles).filter(f => f.name.startsWith(dataset + '/'))
    .map(f => [f.name, f.sha256])),
  transformation: transform(), configuration: { interval: 'inclusive', openEnd: '9999-12-31',
    availableAt: 'business-period-close-assumed', clock: 'unknown', quantity: 'publisher-selling-unit',
    weekly: 'week_start + 6', rowReference: 'one-based',
    ...(dataset === 'set-c' && { quantity: 'publisher-columns', ...reportedStock }),
    ...(dataset === 'test-shop' &&
      { unitScale: 10, calendar: 'shifted', onHand: 'nullable-carried-ledger', store: 'SHOP' }) },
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
export function openInventoryArtifact(root, name, verify, build, maxBytes = 400_000_000) {
  check(/^[a-z0-9-]{1,48}$/.test(name), 'INVALID_INDEX');
  const folder = resolve(root);
  check(basename(folder) === 'study' && realpathSync.native(folder) === folder, 'INVALID_INDEX');
  const marker = join(folder, name + '.json');
  const stamp = checked(marker, 16384);
  const { sha256, ...metadata } = JSON.parse(readFileSync(marker, 'utf8'));
  check(/^[a-f0-9]{64}$/.test(sha256) && verify(metadata), 'INCOMPATIBLE_INDEX');
  const path = join(folder, name + '-' + sha256 + '.sqlite');
  const meta = checked(path, maxBytes);
  check(sha(path) === sha256, 'INVALID_INDEX');
  // Lazy so the pre-existing Node 20 application remains usable outside inventory mode.
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(path, { readOnly: true, allowExtension: false });
  const unchanged = () => {
    try {
      return [marker, path].every((p, i) => {
        const before = i ? meta : stamp;
        const after = statSync(p);
        return before.ino === after.ino && before.ctimeMs === after.ctimeMs &&
          before.mtimeMs === after.mtimeMs && before.size === after.size;
      });
    } catch { return false; }
  };
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA cache_size=-16384;');
    const result = db.prepare('SELECT doc FROM metadata LIMIT 2').all();
    check(result.length === 1 && same(JSON.parse(result[0].doc), metadata) && unchanged(), 'INVALID_INDEX');
    return { ...build(db, metadata), sha256, unchanged, close: () => db.close() };
  } catch (e) { db.close(); throw e; }
}

export function openInventory(dataset, root = defaultStudy(), listingReaders = 1) {
  check(listingReaders === 1 || listingReaders === 2);
  check(inventorySources.includes(dataset), 'SOURCE_UNAVAILABLE');
  return openInventoryArtifact(root, dataset, meta => same(meta.contract, contractFor(dataset)),
    (db, meta) => inventoryReader(db, dataset, meta.summary, listingReaders));
}

const origin = new WeakMap();
export const isSourceRow = (row, dataset) => origin.get(row) === dataset;
function inventoryReader(db, dataset, summary, listingReaders) {
  function pin(row) {
    origin.set(row, dataset);
    return Object.freeze(row);
  }
  const cadence = ['set-a', 'test-shop'].includes(dataset) ? 7 : 1;
  const stores = db.prepare('SELECT store, min(first) AS first, count(*) AS products FROM catalog GROUP BY store ORDER BY store').all();
  const sku = db.prepare('SELECT * FROM catalog WHERE store=? AND sku=? AND channel=? AND first<=?');
  const channels = db.prepare('SELECT * FROM catalog WHERE store=? AND sku=? AND first<=? ORDER BY channel LIMIT 2');
  const catalog = db.prepare('SELECT * FROM catalog WHERE store=? AND first<=? ORDER BY sku,channel');
  const rows = db.prepare('SELECT * FROM activity WHERE store=? AND sku=? AND channel=? AND day BETWEEN ? AND ? ORDER BY day,line');
  const spans = db.prepare('SELECT * FROM spans WHERE store=? AND sku=? AND channel=? AND end>=? AND start<=? ORDER BY start,line');
  const prior = db.prepare(dataset === 'set-d'
    ? 'SELECT max(end) AS day FROM spans WHERE store=? AND sku=? AND channel=? AND end<?'
    : 'SELECT day FROM activity WHERE store=? AND sku=? AND channel=? AND day<? AND stock IS NOT NULL ORDER BY day DESC LIMIT 1');
  // One bounded aggregate for the store. A point lookup for every listed SKU would
  // repeatedly cross the SQLite boundary even for products with no active stock span.
  const priorIntervals = dataset === 'set-d' && db.prepare(
    'SELECT sku,channel,MAX(end) AS day FROM spans WHERE store=? AND end<? GROUP BY sku,channel');
  if (priorIntervals) priorIntervals.setReturnArrays(true);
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
    // Resolve an omitted channel only if it is unambiguous in the known prefix.
    const candidates = channel === undefined ? channels.all(store, productId, day) : null;
    check(!candidates || candidates.length < 2, 'CHANNEL_REQUIRED');
    const record = candidates ? candidates[0] : sku.get(store, productId, channel, day);
    check(record, 'PRODUCT_NOT_FOUND');
    return record;
  }
  function series(record, first, last) {
    const key = [record.store, record.sku, record.channel];
    return {
      lines: rows.all(...key, first, last).map(pin),
      intervals: dataset === 'set-d' ? spans.all(...key, first, last).map(pin) : [],
      previous: dataset !== 'set-a' ? prior.get(...key, first)?.day : null,
    };
  }
  function storeSeries(store, first, last) {
    selected(store, last);
    const products = catalog.all(store, last);
    const key = row => row.sku + ':' + row.channel;
    const groups = new Map(products.map(r => [key(r), { record: r, lines: [], intervals: [], previous: null }]));
    for (const row of allRows.iterate(store, first, last)) groups.get(key(row)).lines.push(pin(row));
    if (dataset === 'set-d') {
      for (const row of allSpans.iterate(store, first, last)) groups.get(key(row)).intervals.push(pin(row));
    }
    if (priorIntervals) {
      for (const [sku, channel, day] of priorIntervals.all(store, first)) groups.get(sku + ':' + channel).previous = day;
    } else if (dataset !== 'set-a' && dataset !== 'bhagwati') {
      for (const group of groups.values()) {
        const r = group.record;
        group.previous = prior.get(r.store, r.sku, r.channel, first)?.day;
      }
    }
    return groups.values();
  }
  // Cache recent source rows only. The same 32,000-row cap covers all stores
  // combined. Evict the least recently used store first. Each request still cuts
  // the catalog, lines, spans and prior balance at its own historical boundaries.
  // Other sources and all point lookups continue to use the exact SQL range.
  // Both readers in the HTTP server divide the same source budget even when one is idle.
  const maxRows = 32000 / listingReaders, maxStores = 4 / listingReaders;
  const prefixes = new Map();
  let resident = 0;
  function forget(store) {
    const removed = prefixes.get(store);
    if (removed) {
      resident -= removed.size;
      prefixes.delete(store);
    }
    return removed;
  }
  function* listingSeries(store, first, last) {
    selected(store, last);
    check(isDay(first) && first <= last, 'DATE_OUT_OF_RANGE');
    if (dataset !== 'set-d' || dayDistance(first, last) > 27) {
      yield* storeSeries(store, first, last);
      return;
    }
    let range = forget(store);
    if (!range || first < range.first || last > range.last) {
      const start = shiftDay(first, -56);
      const groups = [...storeSeries(store, start, last)];
      const size = groups.reduce((n, g) => n + 1 + g.lines.length + g.intervals.length, 0);
      range = { first: start, last, groups, size };
    }
    if (range.size <= maxRows) {
      while (prefixes.size >= maxStores || resident + range.size > maxRows) forget(prefixes.keys().next().value);
      prefixes.set(store, range);
      resident += range.size;
    }
    for (const group of range.groups) {
      if (group.record.first > last) continue;
      let previous = group.previous;
      const intervals = [];
      for (const row of group.intervals) {
        if (row.start > last) break;
        if (row.end >= first) intervals.push(row);
        else if (!previous || row.end > previous) previous = row.end;
      }
      const lines = group.lines.filter(r => r.day >= first && r.day <= last);
      yield { record: Object.freeze(group.record), intervals, previous, lines };
    }
  }
  // No calendar date or inventory status can be inferred from this separate lookup.
  const term = dataset === groceryInventory.id && db.prepare('SELECT line,batch,period FROM terms WHERE sku=?');
  return { dataset, stores, summary, cadence, product, series, storeSeries, listingSeries,
    ...(term && { scenarioTerms: sku => term.get(sku) }),
    catalog: (store, day) => { selected(store, day); return catalog.all(store, day); } };
}
