// A post-review of recorded balances and future verification signals. Never changes a task.
import { checkInventory as check, dayDistance, inventoryRevision, shiftDay } from '../contracts/inventory_source.mjs';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { inventoryReviewVersion } from './inventory_decision.mjs';
import { buildInventoryBundle } from './evidence_state_engine.mjs';
import { replayProduct } from './inventory_store.mjs';

export const workReviewVersion = 'inventory.inspection-review.1';
export const horizons = Object.freeze([1, 3, 7]);

export function recordChange(initial, later) {
  if (later === null) return 'MISSING';
  if (initial === null) return 'FIRST_AFTER_GAP';
  return initial === later ? 'SAME_RECORD' : 'OTHER_RECORD';
}

function point({ state, rows }) {
  const { decision, workItem } = buildInventoryBundle(state);
  const stockRows = rows.filter(r => r.kind === 'InventorySnapshot');
  const source = state.onHand === null ? null : stockRows[0];
  check(state.onHand === null || (stockRows.length === 1 && source.quantity === state.onHand &&
    source.valueStatus === 'OBSERVED' && source.effectiveFrom <= state.businessDate), 'STALE_SELECTION');
  check(state.businessDate === state.knownAt && (!workItem || workItem.status === 'OPEN' &&
    workItem.ownerGroup === null && workItem.decisionReference === decision.decisionId), 'STALE_SELECTION');
  return {
    day: state.businessDate, stock: state.onHand, status: state.inventoryStatus, snapshot: state.checksum,
    record: source?.sourceRecordReference ?? null, effectiveFrom: source?.effectiveFrom ?? null,
    check: decision ? { action: decision.action, reason: decision.reasonCode, priority: decision.priority,
      due: decision.due, caseReference: decision.caseReference, decisionId: decision.decisionId,
      workItemId: workItem.workItemId, status: workItem.status } : null,
  };
}

function anchor(reader, row, q) {
  const record = reader.product(q.store, row.productId, row.channelId, q.date);
  // This first query is bounded by the decision date. Keep the observation and
  // work identifiers identical to a replay with no post-review permission.
  const start = point(replayProduct(reader, record, q.date, q.date).next().value);
  const current = start.check;
  check(current && current.reason === row.review?.reasonCode && current.priority === row.review.priority &&
    current.action === row.review.action && current.due === row.review.due && start.stock === row.onHand &&
    record.sku === row.productId && record.channel === row.channelId && row.businessDate === q.date &&
    start.status === row.inventoryStatus && current.due === (row.rank !== null), 'STALE_SELECTION');
  if (q.sku) check(q.snapshot === start.snapshot && q.work === current.workItemId, 'STALE_SELECTION');
  return { record, origin: { sku: row.productId, channel: row.channelId, rank: row.rank, ...start } };
}

function follow(reader, { origin, record }, end) {
  const days = [];
  if (end > origin.day) {
    for (const tick of replayProduct(reader, record, shiftDay(origin.day, 1), end)) {
      const next = point(tick);
      const sameCase = next.check?.caseReference === origin.check.caseReference;
      check(sameCase === (next.check?.action === origin.check.action && next.check?.reason === origin.check.reason),
        'STALE_SELECTION');
      const change = recordChange(origin.record, next.record);
      check(next.day === shiftDay(origin.day, days.length + 1) && (change !== 'SAME_RECORD' ||
        origin.stock === next.stock && origin.effectiveFrom === next.effectiveFrom), 'STALE_SELECTION');
      days.push({ ...next, sameCase, sameDue: sameCase && next.check.due, change });
    }
  }
  check(days.length === dayDistance(origin.day, end), 'STALE_SELECTION');
  return { ...origin, days };
}

function atHorizon(rows, n, available) {
  // A partial horizon contributes no negative labels and no zero counts.
  if (n > available) return { days: n, censored: true, counts: null };
  const counts = { missing: 0, firstAfterGap: 0, sameRecord: 0, otherRecord: 0, sameDue: 0,
    sameCase: 0, negative: 0, zero: 0, positive: 0 };
  for (const row of rows) {
    const p = row.days[n-1];
    if (p.sameDue) counts.sameDue++;
    if (p.sameCase) counts.sameCase++;
    if (p.change === 'MISSING') counts.missing++;
    else {
      if (p.change === 'SAME_RECORD') counts.sameRecord++;
      else if (p.change === 'OTHER_RECORD') counts.otherRecord++;
      else counts.firstAfterGap++;
      counts[p.stock < 0 ? 'negative' : p.stock === 0 ? 'zero' : 'positive']++;
    }
  }
  return { days: n, censored: false, counts };
}

export function inspectionReview(reader, listing, q) {
  check(q.review === '1' && q.dataset === reader.dataset && q.index === reader.sha256 &&
    q.revision === inventoryRevision && ['5', '10', '20'].includes(q.budget) &&
    ['set-c', 'set-d'].includes(q.dataset) && reader.cadence === 1, 'INVALID_QUERY');
  const budget = Number(q.budget);
  const due = listing.counts.due;
  const selected = q.sku ? listing.products.filter(row => row.productId === q.sku && row.channelId === q.channel) :
    listing.products.slice(0, Math.min(budget, due));
  if (q.sku) check(selected.length === 1 && selected[0].review, 'STALE_SELECTION');
  else check(selected.length === Math.min(budget, due) &&
    selected.every((row, i) => row.rank === i+1 && row.review?.due), 'STALE_SELECTION');
  const anchored = selected.map(row => anchor(reader, row, q));
  const scope = { version: workReviewVersion, reference: inventoryReviewVersion,
    dataset: reader.dataset, revision: q.revision, index: reader.sha256, store: q.store, date: q.date,
    budget, due, selection: q.sku ? 'MARKED' : 'PROPOSED' };
  const inputChecksum = evidenceChecksum([scope, anchored.map(({ origin }) => origin)]);
  const available = Math.min(horizons.at(-1), dayDistance(q.date, reader.summary.last));
  const through = shiftDay(q.date, available);
  const rows = anchored.map(item => follow(reader, item, through));
  check(reader.unchanged(), 'STALE_SELECTION');
  const result = { ...scope, mode: 'POST_REVIEW', classification: 'RETROSPECTIVE_ONLY',
    completion: 'UNVERIFIED', realActions: false, through, available, inputChecksum, rows,
    horizons: horizons.map(n => atHorizon(rows, n, available)) };
  return freezeEvidence({ ...result, outputChecksum: evidenceChecksum(result) });
}
