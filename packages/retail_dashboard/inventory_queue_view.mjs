// Optional index of due work, independent of the selected budget. It contains
// no labels, completed tasks, alternative ranks or outcomes after the day close.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { checkInventory as check, isDay, shiftDay } from '../contracts/inventory_source.mjs';
import { openInventoryArtifact } from '../dataset_manifest/inventory_reader.mjs';
import { inventoryReviewVersion } from './inventory_decision.mjs';
import { decorate } from './inventory_queue.mjs';
import { compareQueue, monday, workFrame } from './inventory_rotation.mjs';
import { storeSnapshot } from './inventory_store.mjs';

const files = ['packages/contracts/evidence_state.mjs', 'packages/contracts/inventory_source.mjs',
  'packages/contracts/inventory_observation.mjs', 'packages/dataset_manifest/inventory_reader.mjs',
  'packages/retail_dashboard/evidence_state_reducer.mjs', 'packages/retail_dashboard/inventory_ledger.mjs',
  'packages/retail_dashboard/inventory_store.mjs', 'packages/retail_dashboard/inventory_decision.mjs',
  'packages/retail_dashboard/inventory_queue.mjs', 'packages/retail_dashboard/inventory_rotation.mjs',
  'packages/retail_dashboard/inventory_queue_view.mjs', 'scripts/build_inventory_queue.mjs',
  'packages/dataset_validation/inventory_queue.py'];
let builder;
export function queueContract(reader) {
  check(['set-c', 'set-d'].includes(reader.dataset));
  builder ??= evidenceChecksum(Object.fromEntries(files.map(name => [name, createHash('sha256').update(
    readFileSync(new URL('../../' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n')).digest('hex')])));
  return { schema: 'inventory.due-work.1', review: inventoryReviewVersion, builder,
    dataset: reader.dataset, source: reader.sha256, summary: reader.summary, format: 'deflate-raw' };
}

export function liveFrame(reader, store, date) {
  return workFrame(date, decorate(storeSnapshot(reader, store, date)));
}

export function openQueueView(root, reader) {
  const contract = queueContract(reader);
  return openInventoryArtifact(root, 'queue-' + reader.dataset,
    meta => evidenceChecksum(meta.contract) === evidenceChecksum(contract), db => {
      const lookup = db.prepare('SELECT payload FROM frames WHERE store=? AND day=?');
      return { source: reader.sha256, at(store, date) {
        const payload = lookup.get(store, date)?.payload;
        check(payload && payload.length <= 1_000_000, 'INVALID_INDEX');
        const frame = JSON.parse(inflateRawSync(payload, { maxOutputLength: 2_000_000 }).toString('utf8'));
        check(frame.store === store && frame.date === date && Array.isArray(frame.jobs) &&
          frame.jobs.length <= contract.summary.pairs && frame.jobs.every((r, i) =>
            r.rank === i + 1 && typeof r.action === 'string' && typeof r.reason === 'string' &&
            (r.shortfallShare === null || Number.isFinite(r.shortfallShare) && r.shortfallShare >= 0 &&
              r.shortfallShare <= 1) && Array.isArray(r.issues)), 'INVALID_INDEX');
        return { date, jobs: frame.jobs };
      } };
    }, 220_000_000);
}

export function queueViews(root) {
  const views = new Map();
  function drop(dataset) {
    views.get(dataset)?.close();
    views.delete(dataset);
  }
  return {
    compare(reader, { store, date, budget }) {
      const { dataset } = reader;
      check(['set-c', 'set-d'].includes(dataset), 'INVALID_QUERY');
      const first = reader.stores.find(s => s.store === store)?.first;
      check(first, 'STORE_NOT_FOUND');
      check(isDay(date) && date >= first && date <= reader.summary.last, 'DATE_OUT_OF_RANGE');
      const start = monday(date) < first ? first : monday(date);
      // Descending reads reuse the bounded Set D source cache. Dispatch then
      // runs in chronological order, with no data later than each prefix.
      function frames(view) {
        const rows = [];
        for (let d = date; d >= start; d = shiftDay(d, -1)) {
          rows.unshift(view ? view.at(store, d) : liveFrame(reader, store, d));
        }
        return rows;
      }
      let view = views.get(dataset);
      if (view && (view.source !== reader.sha256 || !view.unchanged())) { drop(dataset); view = null; }
      let input;
      try {
        if (!view) {
          view = openQueueView(root, reader);
          views.set(dataset, view);
        }
        input = frames(view);
        check(view.unchanged(), 'STALE_SELECTION');
      } catch {
        // Never trust a partial/incompatible projection. Recompute only the
        // bounded prefix from the verified underlying source instead.
        drop(dataset);
        view = null;
        input = frames(null);
      }
      return { ...compareQueue(reader, store, input, Number(budget ?? 10)), view: view?.sha256 ?? null };
    },
    close() { for (const dataset of views.keys()) drop(dataset); },
  };
}
