// Read the immutable channel partition. Observed queries never read window ends or durations as features.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check } from '../contracts/inventory_source.mjs';
import { openInventoryArtifact } from './inventory_reader.mjs';

const manifest = readFileSync(new URL('../../configs/research/inventory-pickup-v1.json', import.meta.url));
const sha = data => createHash('sha256').update(data).digest('hex');
const pin = '7ee0b2cd801776152aae394bb4cd06ca8ba13417454eeaa8ec0d7786ec07d0f3';
export const pickupSource = freezeEvidence(JSON.parse(manifest));
const issued = new WeakSet();
export const isPickupSignal = signal => issued.has(signal);
export const pickupInstant = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value.replace('Z', '.000Z');

export function openPickup(root) {
  const source = pickupSource;
  check(sha(manifest) === pin && source.id === 'restockcheck', 'INCOMPATIBLE_INDEX');
  const contract = { schema: source.schema, manifest: pin, revision: source.revision,
    files: Object.fromEntries(source.files.map(f => [f.name, f.sha256])),
    transformation: sha(readFileSync(new URL('../dataset_validation/inventory_pickup.py', import.meta.url))),
    configuration: source.contract };
  return openInventoryArtifact(root, source.id, m => evidenceChecksum(m.contract) === evidenceChecksum(contract),
    (db, { summary }) => {
      const pairs = db.prepare('SELECT store,sku,country,zone FROM catalog ORDER BY store,sku LIMIT 201').all();
      check(pairs.length === summary.pairs && pairs.length <= 200 && summary.snapshot === source.snapshot &&
        pickupInstant(summary.first) && summary.rows === source.files[0].rows, 'INVALID_INDEX');
      const prefix = 'SELECT instant FROM signals WHERE store=? AND sku=? ';
      const first = db.prepare(prefix + 'ORDER BY instant LIMIT 1');
      const next = db.prepare(prefix + 'AND instant>? ORDER BY instant LIMIT 1');
      const prior = db.prepare(prefix + 'AND instant<? ORDER BY instant DESC LIMIT 1');
      const history = db.prepare('SELECT store,sku,instant,available,line FROM signals WHERE store=? AND sku=? AND instant<=? ORDER BY instant DESC LIMIT 16');
      const outcome = db.prepare('SELECT closed FROM outcomes WHERE line=?');
      const sampling = db.prepare('SELECT doc FROM audit');
      return {
        pairs, start: summary.first, snapshot: summary.snapshot,
        select({ store, sku, at, move, review }) {
          check(pairs.some(p => p.store === store), 'STORE_NOT_FOUND');
          const pair = pairs.find(p => p.store === store && p.sku === sku);
          check(pair, 'PRODUCT_NOT_FOUND');
          const hit = !at ? first.get(store, sku) : !move ? { instant: at } :
            (move === 'next' ? next : prior).get(store, sku, at);
          const asOf = hit?.instant ?? at;
          check(pickupInstant(asOf) && asOf >= summary.first && asOf <= source.snapshot, 'DATE_OUT_OF_RANGE');
          const rows = history.all(store, sku, asOf).reverse();
          for (const row of rows) {
            check(pickupInstant(row.instant) && row.instant <= asOf && [0, 1].includes(row.available) &&
              Number.isSafeInteger(row.line) && row.line >= 1 && row.line <= summary.rows, 'INVALID_INDEX');
            issued.add(Object.freeze(row));
          }
          const result = { asOf, pair, rows, boundary: !hit };
          if (review === '1') {
            const latest = rows.at(-1);
            const closed = latest ? outcome.get(latest.line).closed : null;
            const since = rows.find(row => row.line === latest?.line && row.available === 1)?.instant;
            check(!closed || pickupInstant(closed) && since && since < closed && closed <= source.snapshot, 'INVALID_INDEX');
            result.review = { closed, seconds: closed ? (Date.parse(closed) - Date.parse(since)) / 1000 : null,
              rightCensored: Boolean(latest && !closed), allClosed: summary.closed, allOpen: summary.rightCensored,
              monitored: summary.monitoredStores, withEvents: summary.storesWithEvents, sampling: JSON.parse(sampling.get().doc) };
          }
          return result;
        },
      };
    }, 16_777_216);
}
