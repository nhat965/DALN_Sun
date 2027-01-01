// Historical diagnostics only. This is never called by the reducer, planner or work queue.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checkInventory as check, inventoryRevision } from '../contracts/inventory_source.mjs';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { openInventoryArtifact } from '../dataset_manifest/inventory_reader.mjs';

const hash = path => createHash('sha256').update(readFileSync(new URL(path, import.meta.url))).digest('hex');
const protocolPath = '../../configs/research/inventory-sales-alignment-v1.json';
const protocol = 'ff919f6e88d9ca911bedf3d67fba26284fa5d6b6339fd908625a6db1c5b5f92b';
const version = 'inventory.stock-comparison.1';

function open(root, dataset, source) {
  check(hash(protocolPath) === protocol);
  const contract = { schema: version, protocol, dataset, source, revision: inventoryRevision,
    transform: hash('../dataset_validation/inventory_alignment.py') };
  return openInventoryArtifact(root, 'alignment-' + dataset,
    meta => evidenceChecksum(meta.contract) === evidenceChecksum(contract), db => {
      const lookup = db.prepare('SELECT day,peers,multiple,supporting,stores FROM checks ' +
        'WHERE store=? AND sku=? AND channel=? AND day BETWEEN ? AND ? ORDER BY day LIMIT 181');
      return { source, lookup };
    }, 32_000_000);
}

export function alignmentReader(root) {
  const indexes = new Map();
  function read(reader, detail) {
    const { state, history, alignment } = detail;
    const { datasetId, storeId, productId, channelId } = state;
    if (!['set-c', 'set-d'].includes(datasetId)) return;
    try {
      let view = indexes.get(datasetId);
      if (view && (!view.unchanged() || view.source !== reader.sha256)) {
        view.close();
        indexes.delete(datasetId);
        view = null;
      }
      if (!view) {
        view = open(root, datasetId, reader.sha256);
        indexes.set(datasetId, view);
      }
      const rows = view.lookup.all(storeId, productId, channelId, alignment.from, state.businessDate);
      check(rows.length === alignment.eligible && view.unchanged() && reader.unchanged());
      const days = new Map(history.map(item => [item.day, item]));
      const examples = rows.map(({ day, peers, multiple, supporting, stores }) => {
        const actual = days.get(day);
        check(actual && actual.sales > 0 && actual.returns === null && Number.isSafeInteger(actual.delta) &&
          Number.isSafeInteger(peers) && peers >= 0 && (multiple === null ?
            supporting === null && stores === null : [multiple, supporting, stores].every(Number.isSafeInteger) &&
            multiple >= 1 && peers >= 5 && stores >= 3 && supporting >= stores && supporting <= peers &&
            2*supporting > peers && Number.isSafeInteger(actual.sales * multiple)));
        return { day, peers, multiple, supporting, stores, sales: actual.sales, drop: -actual.delta,
          matches: multiple === null ? null : -actual.delta === multiple * actual.sales };
      });
      return { version, status: 'DIAGNOSTIC', scope: 'SAME_DAY_OTHER_STORES_AND_PRODUCTS', conversion: null,
        protocol, index: view.sha256, source: reader.sha256, snapshot: state.checksum, examples };
    } catch {
      // The book and one-for-one comparison still work without this optional side index.
      return { version, status: 'INDEX_NOT_READY' };
    }
  }
  return { read, close() { for (const view of indexes.values()) view.close(); indexes.clear(); } };
}
