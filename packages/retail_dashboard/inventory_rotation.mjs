// A paired what-if on due work. Neither marks nor future observations are inputs.
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check, dayDistance, isDay, shiftDay } from '../contracts/inventory_source.mjs';
import { inventoryReviewVersion } from './inventory_decision.mjs';
import { member } from './inventory_queue.mjs';

export const rotationVersion = 'inventory.rotation.1';
export const monday = date => shiftDay(date, -((new Date(date).getUTCDay() + 6) % 7));
export const pairKey = job => job.productId + ':' + job.channelId;
export const caseKey = job => pairKey(job) + ':' + job.action + ':' + job.reason;

// Capture the evidence used for the tie decision. A proposed inspection does
// not verify a balance, resolve a case or change the eligibility of a later one.
export function workFrame(date, listing) {
  const jobs = listing.products.slice(0, listing.counts.due).map((row, i) => {
    check(row.rank === i + 1 && row.review?.due && row.businessDate === date);
    return { ...member(row), inventoryStatus: row.inventoryStatus, onHand: row.onHand,
      sales: row.sales, threshold: row.threshold, issues: [...row.issues] };
  });
  return { date, jobs };
}

const sameWork = (a, b) => a.priority === b.priority && a.shortfallShare === b.shortfallShare &&
  a.inventoryStatus === b.inventoryStatus && a.onHand === b.onHand && a.sales === b.sales &&
  a.threshold === b.threshold && a.issues.length === b.issues.length && a.issues.every((x, i) => x === b.issues[i]);

function proposals() {
  const seen = new Set(), pairs = new Set();
  let previous = new Map();
  return {
    seen, prior: key => previous.get(key),
    record(jobs) {
      previous = new Map();
      for (const row of jobs) {
        const key = caseKey(row);
        check(!previous.has(key));
        previous.set(key, row);
        seen.add(key);
        pairs.add(pairKey(row));
      }
      return { cases: seen.size, pairs: pairs.size };
    },
  };
}

// Only a repeated slot can change. Keep its priority and exact share (including
// null) fixed. The guarded variant additionally keeps its verification purpose.
export function rotateWeek(frames, budget, arm = 'guarded') {
  check([5, 10, 20].includes(budget) && ['guarded', 'spread'].includes(arm) &&
    frames.length >= 1 && frames.length <= 7 && isDay(frames[0].date));
  const guarded = arm === 'guarded';
  const week = monday(frames[0].date);
  const reference = proposals(), alternate = proposals(), due = new Set();
  const days = [];
  const tier = j => j.priority + ':' + j.shortfallShare + (guarded ? ':' + j.action + ':' + j.reason : '');
  let slots = 0;
  for (const { date, jobs } of frames) {
    check(isDay(date) && monday(date) === week && dayDistance(frames[0].date, date) === days.length);
    const baseline = jobs.slice(0, budget);
    const next = [], changes = [], waiting = new Map();
    for (const row of jobs) {
      const id = caseKey(row);
      due.add(id);
      if (row.rank <= budget || alternate.seen.has(id)) continue;
      const key = tier(row);
      if (!waiting.has(key)) waiting.set(key, []);
      waiting.get(key).push(row);
    }
    for (const row of baseline) {
      const key = caseKey(row);
      const prior = reference.prior(key);
      const mayRotate = prior && (!guarded || (alternate.prior(key) && sameWork(prior, row)));
      const added = mayRotate && waiting.get(tier(row))?.shift();
      if (!added) next.push(row);
      else {
        check(added.rank > budget && alternate.seen.has(key) && !alternate.seen.has(caseKey(added)));
        next.push(added);
        changes.push({ repeated: row, added });
      }
    }
    slots += baseline.length;
    const original = reference.record(baseline), proposed = alternate.record(next);
    check(baseline.every(r => alternate.seen.has(caseKey(r))));
    days.push({ date, due: jobs.length, slots: baseline.length, original, proposed, changes });
  }
  return { week, slots, dueCases: due.size, days };
}

export function compareQueue(reader, store, frames, budget) {
  const { dataset, sha256: index } = reader;
  check(['set-c', 'set-d'].includes(dataset) && reader.unchanged(), 'STALE_SELECTION');
  const trace = rotateWeek(frames, budget);
  const date = frames.at(-1).date;
  const setup = { version: rotationVersion, reference: inventoryReviewVersion, dataset, index, store, date,
    from: frames[0].date, budget, arm: 'guarded', seed: null, deterministic: true };
  const result = { ...setup, ...trace, inputChecksum: evidenceChecksum([setup, frames]),
    status: 'SIMULATION_ONLY', changesPriority: false, assigned: false,
    replayReference: [dataset, index, store, date, budget, rotationVersion].join('/'),
    assumptions: ['PERIOD_CLOSE_ASSUMED', 'MONDAY_RESET', 'PROPOSALS_ONLY', 'NO_CONFIRMATION'] };
  return freezeEvidence({ ...result, outputChecksum: evidenceChecksum(result) });
}
