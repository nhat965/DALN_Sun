// Bounded per-API readers for inspection requests. Only retained state is the
// immutable SQLite handle for each source, never a list of outcomes.
import { checkInventory as check } from '../contracts/inventory_source.mjs';
import { openQueueView } from './inventory_queue_view.mjs';
import { inspectionPlan } from './inventory_inspection_plan.mjs';
import { inspectionReview } from './inventory_work_review.mjs';

export function inspectionAccess(root, open = openQueueView) {
  const views = new Map();
  function drop(dataset) {
    views.get(dataset)?.close();
    views.delete(dataset);
  }
  function read(reader) {
    const { dataset, sha256 } = reader;
    check(['set-c','set-d'].includes(dataset), 'INVALID_QUERY');
    const current = views.get(dataset);
    if (current?.source === sha256 && current.unchanged()) return current;
    drop(dataset);
    const view = open(root, reader);
    views.set(dataset, view);
    return view;
  }
  function proposed(reader, q) {
    // Individual tickets may be under monitoring and absent from the due
    // list. Always retain the full listing path for a marked ticket.
    if (q.sku) return null;
    const first = reader.stores.find(info => info.store === q.store)?.first;
    check(first, 'STORE_NOT_FOUND');
    check(q.date >= first && q.date <= reader.summary.last, 'DATE_OUT_OF_RANGE');
    let view, jobs;
    try {
      view = read(reader);
      ({ jobs } = view.at(q.store,q.date));
      check(view.source === reader.sha256 && view.unchanged(), 'STALE_SELECTION');
    } catch {
      // A missing, stale or damaged acceleration must not replace primary
      // evidence. Fall back to the normal listing before following any case.
      drop(reader.dataset);
      return null;
    }
    const products = jobs.slice(0,Number(q.budget)).map(row => ({ ...row, businessDate: q.date,
      review: { action: row.action, priority: row.priority, reasonCode: row.reason, due: true } }));
    // Reconstruct every origin and subsequent day through the same reducer.
    // Any mismatch with the source rejects this result.
    const result = inspectionReview(reader, { products, counts: { due: jobs.length } }, q);
    check(view.unchanged(), 'STALE_SELECTION');
    return result;
  }
  return {
    proposed,
    plan(reader,q) { return inspectionPlan(read, reader, q); },
    close() { for (const dataset of views.keys()) drop(dataset); },
  };
}
