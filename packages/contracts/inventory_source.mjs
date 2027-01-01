import { readFileSync } from 'node:fs';
import { assertEvidenceData, freezeEvidence, requireEvidence } from './evidence_state.mjs';

const manifest = name => freezeEvidence(JSON.parse(readFileSync(new URL('../../configs/research/' + name, import.meta.url))));
export const reportedStock = Object.freeze({ stockUnit: 'reported-stock-unit', salesUnit: 'selling-unit', conversion: null });
export const sourceAdapter = dataset => dataset === 'set-c' ? 'lemebase.1.1' : 'lemebase.1';
export const dailyInventory = manifest('retail-stock-daily-v1.json');
export const weeklyInventory = manifest('inventory-weekly-v1.json');
export const shopInventory = manifest('inventory-test-shop-v1.json');
export const inventoryRevision = dailyInventory.revision;
export const apparelSource = manifest('inventory-apparel-v1.json');
export const groceryInventory = manifest('inventory-bhagwati-v1.json');
export const revisionFor = dataset => dataset === groceryInventory.id ? groceryInventory.revision :
  dataset === apparelSource.id ? apparelSource.revision : inventoryRevision;
export const inventoryFiles = Object.freeze(Object.fromEntries(
  [...dailyInventory.files, ...weeklyInventory.files, ...shopInventory.files].map(f => [f.name, f])));
export const checkInventory = (ok, code = 'INVALID_INVENTORY') =>
  requireEvidence(ok, code, 'Invalid inventory evidence or incompatible scope.');
const code = s => typeof s === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(s);
// A store projection reuses the same 28 dates across many products. Only cache
// validated ISO days, never business values, user text or failed parses.
const calendar = new Map();
export function isDay(s) {
  if (calendar.has(s)) return true;
  if (typeof s !== 'string' || !/^(?:19|20)\d\d-\d\d-\d\d$/.test(s)) return false;
  const time = Date.parse(s);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== s) return false;
  if (calendar.size >= 2048) calendar.clear();
  calendar.set(s, time);
  return true;
}
const timeOf = day => calendar.get(day) ?? Date.parse(day);
// UTC arithmetic is a date index. No offset, real arrival instant or store clock is inferred.
export const shiftDay = (day, n) => new Date(timeOf(day) + n * 86400000).toISOString().slice(0, 10);
export const dayDistance = (a, b) => (timeOf(b) - timeOf(a)) / 86400000;

const scopes = new WeakSet();
export const isInventoryScope = scope => scopes.has(scope);
export function inventoryScope(input) {
  if (isInventoryScope(input)) return input;
  assertEvidenceData(input);
  const { datasetId, storeId, productId, channelId = '-', locationId = 'STORE', categoryId = '-' } = input;
  checkInventory(['set-c', 'set-d', 'set-a', 'test-shop', 'bhagwati', 'apparel', 'synthetic'].includes(datasetId) &&
    [storeId, productId, channelId, locationId, categoryId].every(code));
  const synthetic = datasetId === 'synthetic';
  const sourceRevision = synthetic ? 'fixture-1' : revisionFor(datasetId);
  const timePrecision = ['set-a', 'test-shop'].includes(datasetId) ? 'WEEK' : 'DAY';
  const namespace = [datasetId, sourceRevision, storeId, productId, channelId, locationId].join(':');
  const scope = Object.freeze({ datasetId, sourceRevision, storeId, productId, channelId, locationId, categoryId,
    namespace, timePrecision, cadenceDays: timePrecision === 'WEEK' ? 7 : 1 });
  // An explicit revision or clock on a restored key must describe this exact partition.
  // Silently replacing it would make an old source appear to be the pinned revision.
  for (const key of ['sourceRevision', 'namespace', 'cadenceDays', 'timePrecision']) {
    if (Object.hasOwn(input, key)) checkInventory(input[key] === scope[key], 'SCOPE_MISMATCH');
  }
  scopes.add(scope);
  return scope;
}
