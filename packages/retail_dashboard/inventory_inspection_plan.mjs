// A bounded alternative to an existing guarded substitution. The actual queue,
// due state and presumed completion never change. No post-review input is accepted.
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check, inventoryRevision, isDay, shiftDay } from '../contracts/inventory_source.mjs';
import { openQueueView } from './inventory_queue_view.mjs';
import { caseKey, compareQueue, monday, pairKey, rotateWeek, rotationVersion } from './inventory_rotation.mjs';
import { inventoryReviewVersion } from './inventory_decision.mjs';

export const planVersion = 'inventory.inspection-priority.1';
const zero = 'OUT_OF_STOCK_OBSERVED';
const gap = 'SALES_WITHOUT_INVENTORY_COVERAGE';
const negative = 'NEGATIVE_INVENTORY';
const soldAtZero = 'ZERO_ON_HAND_WITH_SALES';

export function saleReason(row) {
  if (!(row.sales > 0) || !row.issues.includes(row.reason)) return null;
  if (row.reason === gap && row.onHand === null && row.action === 'REVIEW_MISSING_COVERAGE') return gap;
  if (row.reason === negative && row.onHand < 0 && row.action === 'REVIEW_NEGATIVE_INVENTORY') return negative;
  if (row.reason === soldAtZero && row.onHand === 0 && row.action === 'VERIFY_STOCK_LEVEL') return soldAtZero;
  return null;
}

function plainZero(job) {
  return job.reason === zero && job.inventoryStatus === zero && job.action === 'VERIFY_STOCK_LEVEL' &&
    job.onHand === 0 && job.sales === null && !job.issues.length;
}

// A missing sales value does not prove the absence of an activity row. Check
// both dates against the signed source partition. Never return a future end.
export function zeroHistory(reader, store) {
  check(reader.dataset === 'set-d' && reader.cadence === 1, 'SCOPE_MISMATCH');
  return (job, date) => {
    if (!plainZero(job)) return null;
    const previous = shiftDay(date, -1);
    const product = reader.product(store, job.productId, job.channelId, date);
    if (product.first > previous) return null;
    const { lines, intervals } = reader.series(product, previous, date);
    if (lines.length || intervals.length !== 1) return null;
    const [row] = intervals;
    return row.stock === 0 && row.start <= previous && row.end >= date ?
      { record: 'set-d/stock.parquet#' + row.line, effectiveFrom: row.start } : null;
  };
}

export function selectedJobs(frame, changes, budget) {
  const jobs = frame.jobs.slice(0, budget);
  for (const { repeated, added } of changes) {
    check(jobs[repeated.rank-1] === repeated && added.rank > budget && frame.jobs[added.rank-1] === added &&
      repeated.priority === added.priority && repeated.shortfallShare === added.shortfallShare, 'INVALID_INDEX');
    jobs[repeated.rank-1] = added;
  }
  check(new Set(jobs.map(pairKey)).size === jobs.length, 'INVALID_INDEX');
  return jobs;
}

function tally(jobs, memory) {
  let missing = 0, negativeSales = 0, zeroSales = 0, zeroBalances = 0;
  for (const row of jobs) {
    const reason = saleReason(row);
    if (reason === gap) missing++;
    if (reason === negative) negativeSales++;
    if (reason === soldAtZero) zeroSales++;
    if (plainZero(row)) zeroBalances++;
    memory?.add(caseKey(row));
  }
  return { missing, negativeSales, zeroSales, zeroBalances, ...(memory && { cases: memory.size }) };
}

// A case is identified by its reason, not by the amounts. A second sale or
// a worse balance can therefore be hidden by the weekly duplicate rule.
// Make changed amounts inspectable after selection, without re-ranking work.
function changedReminders(jobs, assigned, date, name, prior) {
  const current = new Set(assigned.map(caseKey));
  const examples = [];
  let omitted = 0, changed = 0, lowerNegative = 0;
  for (const row of jobs) {
    const id = caseKey(row);
    const before = prior.get(id);
    if (!before || current.has(id) || !saleReason(row) || (name === 'gap' && row.reason !== gap)) continue;
    omitted++;
    if (before.onHand === row.onHand && before.sales === row.sales) continue;
    changed++;
    if (row.onHand < 0 && row.onHand < before.onHand) lowerNegative++;
    if (examples.length < 4) examples.push({ before, current: row });
  }
  for (const row of assigned) {
    prior.set(caseKey(row), { date, onHand: row.onHand, sales: row.sales, rank: row.rank });
  }
  return { omitted, changed, lowerNegative, examples };
}

// Both variants see the same original and guarded prefixes. Each carries its
// own proposed cases only, so past substitutions cannot leak from one to the other.
export function inspectionSchedule(frames, budget, lookup) {
  const guarded = rotateWeek(frames, budget);
  const limit = budget / 5;
  const history = Object.fromEntries(['original', 'guarded', 'sale', 'gap'].map(k => [k, new Set()]));
  const prior = { sale: new Map(), gap: new Map() };
  return frames.map((frame, i) => {
    const { jobs, date } = frame;
    const original = jobs.slice(0, budget);
    const changes = guarded.days[i].changes;
    const planned = selectedJobs(frame, changes, budget);
    const reserved = new Set([...original, ...planned].map(pairKey));
    const eligible = jobs.filter(r => !reserved.has(pairKey(r)) && saleReason(r));
    const proofs = new Map();
    // Even on a single zero interval, a rolling flag can expire overnight.
    // Check both job histories independently of the interval/activity proof.
    const previousZeros = new Set(i ? frames[i-1].jobs.filter(plainZero).map(pairKey) : []);
    function evidence(row) {
      if (!proofs.has(row)) proofs.set(row, plainZero(row) && previousZeros.has(pairKey(row)) ? lookup(row, date) : null);
      return proofs.get(row);
    }
    function evaluate(name) {
      const redirects = [];
      const seen = history[name];
      const chosen = new Set();
      const plan = changes.map(change => {
        const { repeated, added } = change;
        if (redirects.length === limit || !plainZero(repeated) || !plainZero(added)) return change;
        const target = eligible.find(job => !chosen.has(job) && !seen.has(caseKey(job)) &&
          (name === 'sale' || job.reason === gap) && repeated.priority === job.priority &&
          repeated.shortfallShare === job.shortfallShare);
        if (!target) return change;
        const source = evidence(repeated), alternative = evidence(added);
        if (!source || !alternative) return change;
        check(seen.has(caseKey(repeated)), 'INVALID_INDEX');
        chosen.add(target);
        redirects.push({ repeated, source, displaced: added, alternative, target });
        return { repeated, added: target };
      });
      const assigned = selectedJobs(frame, plan, budget);
      const counts = tally(assigned, seen);
      check(original.every(row => seen.has(caseKey(row))), 'INVALID_INDEX');
      const reminders = changedReminders(jobs, assigned, date, name, prior[name]);
      return { assigned, counts, redirects, reminders };
    }
    return { date, slots: original.length, due: jobs.length, pending: tally(jobs),
      original: { assigned: original, counts: tally(original, history.original) },
      guarded: { assigned: planned, counts: tally(planned, history.guarded) },
      sale: evaluate('sale'), gap: evaluate('gap') };
  });
}

// The compressed index is an optional acceleration of the existing queue.
// Open only during a preview. Bind the result to the exact guarded comparison
// on the screen. An absent optional projection leaves the ordinary queue usable.
export function inspectionPlan(root, reader, q) {
  const { store, date, dataset } = q;
  const budget = Number(q.budget);
  check(dataset === 'set-d' && reader.dataset === dataset && q.index === reader.sha256 &&
    q.revision === inventoryRevision && isDay(date) && [5,10,20].includes(budget), 'INVALID_QUERY');
  const first = reader.stores.find(s => s.store === store)?.first;
  check(first, 'STORE_NOT_FOUND');
  check(date >= first && date <= reader.summary.last, 'DATE_OUT_OF_RANGE');
  const from = monday(date) < first ? first : monday(date);
  const view = openQueueView(root, reader);
  try {
    const frames = [];
    for (let at = from; at <= date; at = shiftDay(at, 1)) frames.push(view.at(store, at));
    const reference = compareQueue(reader, store, frames, budget);
    check(q.comparison === reference.outputChecksum, 'STALE_SELECTION');
    const schedule = inspectionSchedule(frames, budget, zeroHistory(reader, store));
    const days = schedule.map(day => {
      const { date, slots, due, pending, original, guarded, sale, gap } = day;
      const variant = ({ counts, redirects, reminders }) => ({ counts, redirects, reminders });
      return { date, slots, due, pending, original: original.counts, guarded: guarded.counts,
        sale: variant(sale), gap: variant(gap) };
    });
    check(view.unchanged() && reader.unchanged(), 'STALE_SELECTION');
    const setup = { version: planVersion, reference: inventoryReviewVersion, rotation: rotationVersion,
      dataset, revision: inventoryRevision, index: reader.sha256, queue: view.sha256, store, from, date, budget,
      comparison: reference.outputChecksum, dailyLimit: budget/5 };
    const result = { ...setup, status: 'SIMULATION_ONLY', inputChecksum: evidenceChecksum(setup),
      changesPriority: false, allowsReasonChange: true, assigned: false, seed: null, deterministic: true, days,
      assumptions: ['PERIOD_CLOSE_ASSUMED','MONDAY_RESET','TIED_SLOTS_ONLY','UNCHANGED_ZERO_INTERVAL','NO_CONFIRMATION'],
      replayReference: [dataset, reader.sha256, store, date, budget, planVersion].join('/') };
    return freezeEvidence({ ...result, outputChecksum: evidenceChecksum(result) });
  } finally { view.close(); }
}
