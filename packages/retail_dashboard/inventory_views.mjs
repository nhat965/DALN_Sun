// Materialized lists are optional. Individual evidence always comes from the source partition.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { checkInventory as check, dayDistance, isDay } from '../contracts/inventory_source.mjs';
import { openInventoryArtifact } from '../dataset_manifest/inventory_reader.mjs';
import { ledgerVersion, inventoryWindow } from './inventory_ledger.mjs';
import { storeSnapshot } from './inventory_store.mjs';

const hash = path => createHash('sha256').update(readFileSync(new URL(path, import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n')).digest('hex');
const files = ['./inventory_views.mjs', './inventory_store.mjs', './inventory_ledger.mjs',
  './evidence_state_reducer.mjs', '../dataset_manifest/inventory_reader.mjs', '../contracts/inventory_source.mjs',
  '../contracts/inventory_observation.mjs', '../contracts/evidence_state.mjs', '../../scripts/build_inventory_view.mjs',
  '../dataset_validation/inventory_view.py'];
let builder;

export function viewContract(reader) {
  check(reader.dataset === 'test-shop' && reader.stores.length === 1 && reader.stores[0].store === 'SHOP');
  builder ??= evidenceChecksum(Object.fromEntries(files.map(name => [name, hash(name)])));
  return { schema: 'inventory.view.1', builder, ledgerVersion, dataset: reader.dataset,
    source: reader.sha256, cadence: reader.cadence, configuration: { window: inventoryWindow, format: 'deflate-raw' },
    summary: reader.summary };
}

export function listingFields(state) {
  const { productId, channelId, categoryId, inventoryStatus, sourceQuality, onHand, knownSales: sales, issues,
    forecast: { threshold, velocity, expectedShortfall, shortfallShare, coveragePeriods }, ageDays,
    stablePeriods, businessDate, cadenceDays } = state;
  return { ...(state.ledger.comparisonUnits && { comparisonUnits: state.ledger.comparisonUnits }),
    productId, channelId, categoryId, inventoryStatus, sourceQuality, onHand, sales, issues,
    threshold, velocity, expectedShortfall, shortfallShare, coveragePeriods, ageDays, stablePeriods, businessDate, cadenceDays };
}

export function openShopView(root, reader) {
  const contract = viewContract(reader);
  return openInventoryArtifact(root, 'view-test-shop', meta => evidenceChecksum(meta.contract) === evidenceChecksum(contract),
    db => {
      const sql = db.prepare('SELECT payload FROM views WHERE day=?');
      const { first, last, products } = contract.summary;
      return { source: reader.sha256, at(day) {
        check(isDay(day) && first <= day && day <= last && dayDistance(first, day) % reader.cadence === 0,
          'DATE_OUT_OF_RANGE');
        const payload = sql.get(day)?.payload;
        check(payload && payload.length <= 2_000_000, 'INVALID_INDEX');
        const data = JSON.parse(inflateRawSync(payload, { maxOutputLength: 4_000_000 }).toString('utf8'));
        check(data.products.length === products && data.trend.length <= inventoryWindow &&
          data.trend.at(-1).date === day && data.trend.every(r => r.date <= day) &&
          data.products.every((r, i) => r.businessDate === day && r.cadenceDays === reader.cadence &&
            (i === 0 || r.productId > data.products[i - 1].productId)), 'INVALID_INDEX');
        return data;
      } };
    }, 120_000_000);
}

export function inventoryViews(root) {
  let shop;
  return {
    read(reader, store, day) {
      if (reader.dataset === 'test-shop') {
        check(store === 'SHOP', 'STORE_NOT_FOUND');
        try {
          if (shop && (!shop.unchanged() || shop.source !== reader.sha256)) { shop.close(); shop = null; }
          shop ??= openShopView(root, reader);
          return shop.at(day);
        } catch (e) {
          if (e.code === 'DATE_OUT_OF_RANGE') throw e;
          shop?.close();
          shop = null;
        }
      }
      return storeSnapshot(reader, store, day);
    },
    close() { shop?.close(); shop = null; },
  };
}
