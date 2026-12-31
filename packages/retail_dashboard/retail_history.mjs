import { createHash } from 'node:crypto';
import { closeSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { freezeEvidence, requireEvidence } from '../contracts/evidence_state.mjs';
import { dates, hourVersion, publicHour, publicRetail } from '../contracts/retail_observation.mjs';

const require = createRequire(import.meta.url);
const manifest = new URL('../../datasets/manifests/freshretailnet-50k.json', import.meta.url);
const digest = text => createHash('sha256').update(text).digest('hex');
const expectedManifest = digest(readFileSync(manifest, 'utf8').replaceAll('\r\n', '\n'));
const DAY_BYTES = 226;
const limit = 500_000_000;
const check = ok => requireEvidence(ok, 'PUBLIC_INDEX_INVALID', 'Public research index failed verification.');

export function indexHash(file) {
  const hash = createHash('sha256');
  const chunk = Buffer.alloc(1 << 20);
  const fd = openSync(file, 'r');
  try {
    let bytes;
    while ((bytes = readSync(fd, chunk)) > 0) hash.update(chunk.subarray(0, bytes));
    return hash.digest('hex');
  } finally { closeSync(fd); }
}

export function publicRetailRoot(env = process.env) {
  const dir = env.SMARTSTORE_PUBLIC_RETAIL_ROOT ?? 'D:/SmartStore_Datasets/FreshRetailNet-50K';
  check(path.isAbsolute(dir) && path.basename(dir) === 'FreshRetailNet-50K');
  const root = path.resolve(dir);
  check(realpathSync.native(root) === root && lstatSync(root).isDirectory());
  return root;
}

export function checkedFile(root, name, maxBytes = 2_000_000) {
  check(/^[a-z][a-z0-9_-]*\.(json|sqlite)$/.test(name));
  const file = path.join(root, name);
  const info = lstatSync(file);
  check(info.isFile() && !info.isSymbolicLink() && info.size > 0 && info.size <= maxBytes);
  return file;
}

export function readPublicJson(root, name) {
  return JSON.parse(readFileSync(checkedFile(root, name), 'utf8'));
}

export function openReadOnly(root, expected, name) {
  const file = checkedFile(root, name, limit);
  check(expected?.name === name && expected.bytes === lstatSync(file).size && indexHash(file) === expected.sha256);
  // Lazy loading keeps the existing simulation app usable on non-SQLite Node runtimes.
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA cache_size=-4096;');
  return db;
}

export function decodeSeries(record) {
  const buffer = inflateSync(record.days, { maxOutputLength: DAY_BYTES * dates.length });
  check(buffer.length === DAY_BYTES * dates.length);
  const { store: storeId, product: productId, ordinal, category, city } = record;
  return Object.freeze({
    storeId, productId, category, ordinal, city,
    hour(day, h) {
      check(Number.isInteger(day) && day >= 0 && day < dates.length && Number.isInteger(h) && h >= 0 && h < 24);
      const offset = day * DAY_BYTES;
      return publicHour(ordinal, storeId, productId, day, h, buffer[offset + 192 + h], buffer.readDoubleLE(offset + h * 8));
    },
    context(day) {
      const offset = day * DAY_BYTES;
      return { activity: buffer[offset + 216] === 1, discount: buffer.readDoubleLE(offset + 217),
        holiday: buffer[offset + 225] === 1 };
    },
  });
}

export function openPublicStore(root, { cacheSize = 256 } = {}) {
  const profile = freezeEvidence(readPublicJson(root, 'profile.json'));
  check(profile.revision === publicRetail.revision && profile.schemaVersion === hourVersion &&
    profile.manifestSha256 === expectedManifest && profile.index.dayBytes === DAY_BYTES &&
    profile.days === dates.length && profile.series === 50000 && profile.quality.validFraction === 1);
  const db = openReadOnly(root, profile.index, 'observations.sqlite');
  try {
    const stores = db.prepare('SELECT store,city,count(*) AS products FROM series GROUP BY store,city ORDER BY store').all();
    check(stores.length === profile.stores && stores.reduce((n, r) => n + r.products, 0) === profile.series);
    const lookup = db.prepare('SELECT * FROM series WHERE store=? AND product=?');
    const products = db.prepare('SELECT product,category,ordinal FROM series WHERE store=? ORDER BY product');
    const cache = new Map();
    const meter = { hits: 0, misses: 0 };
    return {
      profile, stores, meter,
      products: store => products.all(store),
      read(store, product) {
        const key = store + ':' + product;
        if (cache.has(key)) { meter.hits++; return cache.get(key); }
        meter.misses++;
        const record = lookup.get(store, product);
        check(record);
        const result = decodeSeries(record);
        if (cacheSize > 0) {
          if (cache.size >= cacheSize) cache.delete(cache.keys().next().value);
          cache.set(key, result);
        }
        return result;
      },
      close() { cache.clear(); db.close(); },
    };
  } catch (error) { db.close(); throw error; }
}
