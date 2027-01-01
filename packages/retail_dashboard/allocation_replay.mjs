import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { dates } from '../contracts/retail_observation.mjs';
import { buildAllocationBundle, createRetailSession } from './evidence_state_engine.mjs';
import { advanceAllocation, allocationCheckpoint, allocationFrame, checkAllocation as check,
  K, policies, startAllocation } from './allocation.mjs';
import { allocationScope, selectorSha256, verifyDescriptor } from './allocation_index.mjs';
import { reviewAllocation } from './allocation_review.mjs';

const at = (date, h) => date + 'T' + String(h + 1).padStart(2, '0') + ':00';
const top = hour => Math.min(18, hour);

// Expose one frame at a time. The state holds no outcomes or future frames.
// The compact checkpoint is sufficient to restore admission, work IDs and
// cooldowns, irrespective of whether the caller kept previous UI explanations.
export function createAllocationStream(index, { store, date, policy }, checkpoint = null) {
  const day = index.week.indexOf(date);
  check(day >= 0 && policies.includes(policy) && index.meta.split === 'train');
  verifyDescriptor(index.meta, index.meta.fold);
  const { series, plans } = index.read(store);
  const scope = allocationScope(index.meta, store, date);
  // Hashes identify a position but cannot establish that a caller kept all
  // cooldowns. Reconstruct at most 13 frames from the verified day before
  // accepting an external cursor. Continue from private state only.
  const state = startAllocation(scope, plans, policy);
  if (checkpoint !== null) {
    check(Number.isSafeInteger(checkpoint.cursor) && checkpoint.cursor >= 5 && checkpoint.cursor <= 18);
    while (state.cursor < checkpoint.cursor) receive(state.cursor + 1);
    check(evidenceChecksum(checkpoint) === evidenceChecksum(allocationCheckpoint(state)));
  }
  function receive(hour, observe) {
    check(Number.isSafeInteger(hour) && hour >= 6 && hour <= 18);
    if (hour <= state.cursor) {
      return { status: hour === state.cursor ? 'DUPLICATE_FRAME' : 'LATE_REPLAY_REQUIRED' };
    }
    // A gap must be explicitly represented, never silently shifted or filled.
    check(hour === state.cursor + 1);
    const frame = allocationFrame(hour, series.map(item => item.origin(day, hour)));
    return { status: 'COMMITTED', tick: advanceAllocation(state, frame, observe) };
  }
  return {
    scope, receive,
    get cursor() { return state.cursor; },
    next(observe) { return receive(state.cursor + 1, observe).tick; },
    checkpoint() { return allocationCheckpoint(state); },
  };
}

function framesForDay(day) {
  const sessions = new Map();
  function frameAt(item, atHour) {
    let entry = sessions.get(item.productId);
    if (!entry) {
      entry = { session: createRetailSession(item), frames: [] };
      sessions.set(item.productId, entry);
    }
    const { frames, session } = entry;
    while (frames.length <= atHour - 6) frames.push(session.append(item.hour(day, 6 + frames.length)));
    return frames[atHour - 6];
  }
  return frameAt;
}

// The stream and dashboard use the same observed frames and linked work IDs.
// The reader is limited to the hours of already admitted items.
export function createWorkProjection(index, { store, date, policy }) {
  const day = index.week.indexOf(date);
  check(day >= 0 && index.meta.split === 'train');
  const { series } = index.read(store);
  const frameAt = framesForDay(day);
  const lookup = new Map(series.map(s => [s.productId, s]));
  const work = [];
  let cursor = 5;
  return checkpoint => {
    const scope = checkpoint.identity;
    check(scope.store === store && scope.date === date && scope.arm === policy &&
      checkpoint.cursor === cursor + 1 && work.length <= checkpoint.issued.length);
    // A work item carries its prefix at admission, so subsequent frames
    // cannot mutate its evidence, position or remaining allowance.
    for (const item of checkpoint.issued.slice(work.length)) {
      check(item.hour === checkpoint.cursor && lookup.has(item.product));
      work.push(toWork(frameAt(lookup.get(item.product), item.hour).frame, checkpoint, item, null));
    }
    cursor = checkpoint.cursor;
    return work.slice();
  };
}

function evaluateDay(index, { store, date, policy, compare }, through) {
  const streams = [policy, compare].map(p => createAllocationStream(index, { store, date, policy: p }));
  return streams.map(stream => {
    const curve = [], rows = new Map();
    for (let h = 6; h <= top(through); h++) {
      const decisions = new Map();
      const tick = stream.next((row, reason, before, floor, rank) => {
        decisions.set(row.product, { reason, before, after: before + Number(reason === 'ISSUED'), floor, rank });
      });
      rows.set(h, decisions);
      curve.push(tick);
    }
    return { curve, rows, checkpoint: stream.checkpoint() };
  });
}

// Pick a useful first row from the current prefix, even on a review page.
// The first policy's map is in score/SKU order after the unscored items.
// Prefer a disagreement over a shared admission, then the top forecast.
// This is a display choice only. It cannot change the budget or ranking.
function focusAt(prefix, hour, fallback) {
  let firstIssued, firstScore;
  const [a, b] = prefix.map(item => item.rows.get(hour));
  if (!a) return fallback;
  for (const [product, decision] of a) {
    if (decision.rank === null) continue;
    firstScore ??= product;
    const left = decision.reason === 'ISSUED';
    const right = b.get(product).reason === 'ISSUED';
    if (left !== right) return product;
    if (left) firstIssued ??= product;
  }
  return firstIssued ?? firstScore ?? fallback;
}

function toWork(frame, saved, item, outcome) {
  const { identity, releases } = saved;
  const { product, hour, score, used, floor } = item;
  const { store, date, modelSha256, modelVersion, arm: policy, policyVersion, threshold, protocolSha256 } = identity;
  const schedule = releases.slice(0, hour - 5);
  const assignment = { policy, policyVersion, modelVersion, protocolSha256, schedule, budget: K,
    used, before: used - 1, remaining: K - used, reasonCode: 'ISSUED', floor };
  const origin = { store, product, date, hour, score, threshold, horizon: 3, modelSha256 };
  const { decision, alert, workItem } = buildAllocationBundle(frame, origin, assignment);
  return { ...origin, ...assignment, availableAt: decision.createdEventTime, sourceReference: decision.sourceReference,
    decisionId: decision.decisionId, alertId: alert.alertId, workItemId: workItem.workItemId,
    replayReference: workItem.replayReference, snapshotId: decision.stateReference,
    evidenceReferences: decision.evidenceReferences, queue: workItem.queue, executable: workItem.executable, outcome };
}

function issueReason(rows, product, hour) {
  return rows.get(hour)?.get(product) ?? null;
}

const missReasons = ['BELOW_THRESHOLD', 'COOLDOWN', 'DEFERRED', 'EXHAUSTED'];
const earlyReasons = ['NO_WINDOW', ...missReasons];

// This is a second question about the same decision stream. The original
// episode attribution can include the last slot. An early opportunity cannot.
function attribution(possible, start, absent) {
  const grant = possible.find(i => i.reason === 'ISSUED');
  if (grant) return { reason: start - grant.hour === 1 ? 'NEAR' : 'EARLY', hour: grant.hour };
  if (!possible.length) return { reason: absent, hour: null };
  for (const code of ['DEFERRED', 'EXHAUSTED', 'COOLDOWN', 'BELOW_THRESHOLD']) {
    const item = possible.find(i => i.reason === code);
    if (item) return item;
  }
  check(false);
}

function episodeOrigins(rows, product, start, observations) {
  const possible = [];
  let priorOut = false, covered = false;
  for (let h = start - 1; h >= Math.max(6, start - 3); h--) {
    const status = observations[h - 6].stock;
    if (status !== 0 && status !== 1) break;
    if (status === 1) priorOut = true;
    const item = issueReason(rows, product, h);
    if (status !== 0 || !item || item.reason === 'NO_SCORE' || item.reason === 'MISSING') continue;
    covered = true;
    if (!priorOut) possible.push({ hour: h, reason: item.reason });
  }
  const absent = start === 6 ? 'OPENING' : covered ? 'NOT_FIRST' : 'NO_ORIGIN';
  const decision = attribution(possible, start, absent);
  const early = possible.length ? attribution(possible.filter(i => i.hour <= start - 2), start, 'NO_WINDOW') : null;
  return { decision, early };
}

// Kept behind a review-only branch. A later grant supersedes deferrals. This
// function never feeds labels, ranks or totals back to the issuance stream.
function postmortem(index, params, series, selected, day, observations, timeline) {
  const whole = evaluateDay(index, params, 18);
  const results = [];
  for (const point of timeline) {
    if (point.state !== 'OUT_OF_STOCK' || point.duration !== 1) continue;
    const end = timeline.find(x => x.hour > point.hour && x.state === 'IN_STOCK');
    results.push({ start: point.hour, recovered: end?.hour ?? null,
      decisions: whole.map(v => episodeOrigins(v.rows, selected.productId, point.hour, observations).decision) });
  }
  return { episodes: results, ...issuedChecks(series, day, whole) };
}

// This is also the only source of per-origin outcomes for a store drill-down.
// The caller explicitly enters review and gets no history outside this fold.
export function reviewIssuedDay(index, params) {
  const day = index.week.indexOf(params.date);
  check(params.review === true && day >= 0 && params.policy !== params.compare);
  const whole = evaluateDay(index, params, 18);
  return issuedChecks(index.read(params.store).series, day, whole);
}

// The three-slot outcome is already final. Preserve end-of-day censoring
// when showing context beyond it, even if the following label is missing.
export function afterFalseAlert(stockAt, hour) {
  check(Number.isInteger(hour) && hour >= 6 && hour <= 18);
  for (let h = hour + 4; h <= 21; h++) {
    const stock = stockAt(h);
    if (stock === 1) return { laterOnset: h, followUp: h === hour + 4 ? 'NEXT_SLOT' : 'LATER' };
    if (stock !== 0) return { laterOnset: null, followUp: 'UNKNOWN' };
  }
  return { laterOnset: null, followUp: hour === 18 ? 'CLOSED' : 'TO_CLOSE' };
}

function issuedChecks(series, day, whole) {
  const lookup = new Map(series.map(s => [s.productId, s]));
  // Match identical decisions by (store, day, SKU, origin), not by SKU
  // alone. Two policies can inspect the same SKU at different hours with
  // different outcomes. At most two daily budgets reach the client.
  const checks = new Map();
  const totals = whole.map(({ checkpoint }) => {
    const counts = { EARLY: 0, NEAR: 0, FALSE: 0, INCOMPLETE: 0 };
    for (const item of checkpoint.issued) {
      const { product, hour, score } = item;
      const key = product + ':' + hour;
      if (!checks.has(key)) {
        const stockAt = h => lookup.get(product).stockAt(day, h);
        const outcome = reviewAllocation(stockAt, hour);
        const later = outcome.status === 'FALSE' ? afterFalseAlert(stockAt, hour) : { laterOnset: null, followUp: null };
        checks.set(key, { product, hour, score, outcome, ...later,
          decisions: whole.map(v => issueReason(v.rows, product, hour)) });
      }
      counts[checks.get(key).outcome.status]++;
    }
    return { policy: checkpoint.identity.arm, used: checkpoint.used, counts,
      exhaustedAt: checkpoint.issued[K - 1]?.hour ?? null };
  });
  return { totals,
    checks: [...checks.values()].sort((a,b) => a.hour - b.hour || b.score - a.score || a.product - b.product) };
}

const timingViews = ['A','B'].flatMap(side => ['NEAR','MISSED'].flatMap(status =>
  earlyReasons.map(reason => [side,status,reason].join('.'))));
export const episodeViews = Object.freeze(['different', 'onlyA', 'onlyB', 'earlier', 'later', 'both',
  'neither', 'unreachable', 'all', ...missReasons.flatMap(reason => ['A-'+reason, 'B-'+reason]), ...timingViews]);

// Review is aggregated across the full catalog before filtering. A delayed
// selection still counts and one start can occupy at most one row.
export function reviewAllocationEpisodes(index, params) {
  const { store, date, policy, compare, review, page, size, filter } = params;
  const day = index.week.indexOf(date);
  check(review === true && day >= 0 && policy !== compare && episodeViews.includes(filter) &&
    Number.isInteger(page) && page >= 0 && Number.isInteger(size) && size >= 1 && size <= 20);
  const whole = evaluateDay(index, params, 18);
  const { series } = index.read(store);
  const counts = Object.fromEntries(episodeViews.map(k => [k, 0]));
  const filtered = [];
  const hit = d => d.reason === 'EARLY' || d.reason === 'NEAR';
  const unavailable = d => ['OPENING', 'NO_ORIGIN', 'NOT_FIRST', 'INCOMPLETE'].includes(d.reason);
  for (const sku of series) {
    const observations = Array.from({ length: 16 }, (_, i) => ({ stock: sku.stockAt(day, 6 + i) }));
    for (let i = 0; i < observations.length; i++) {
      if (observations[i].stock !== 1 || observations[i-1]?.stock === 1) continue;
      const start = 6 + i;
      const reasons = whole.map(v => episodeOrigins(v.rows, sku.productId, start, observations));
      const decisions = reasons.map(v => v.decision);
      const early = reasons.map(v => v.early);
      const [a, b] = decisions;
      check(unavailable(a) === unavailable(b));
      const kind = unavailable(a) ? 'unreachable' : hit(a) ? (hit(b) ? 'both' : 'onlyA') : hit(b) ? 'onlyB' : 'neither';
      const change = kind === 'both' && a.reason !== b.reason ? (b.reason === 'EARLY' ? 'earlier' : 'later') : null;
      const different = kind === 'onlyA' || kind === 'onlyB' || change !== null;
      counts.all++;
      counts[kind]++;
      if (change) counts[change]++;
      if (different) counts.different++;
      // One attributed miss per policy and reachable episode, after every
      // later opportunity has been adjudicated. Never count a held origin here.
      const missedA = missReasons.includes(a.reason) ? 'A-'+a.reason : null;
      const missedB = missReasons.includes(b.reason) ? 'B-'+b.reason : null;
      if (missedA) counts[missedA]++;
      if (missedB) counts[missedB]++;
      const timing = decisions.map(({ reason }, j) => {
        if (!early[j] || reason === 'EARLY') return null;
        const key = [j ? 'B' : 'A', reason === 'NEAR' ? 'NEAR' : 'MISSED', early[j].reason].join('.');
        check(Object.hasOwn(counts, key));
        counts[key]++;
        return key;
      });
      if (filter === 'all' || filter === kind || filter === change || filter === missedA || filter === missedB || timing.includes(filter) ||
          (filter === 'different' && different)) {
        filtered.push({ product: sku.productId, category: sku.category, start, kind, change, decisions, early });
      }
    }
  }
  filtered.sort((a, b) => a.start - b.start || a.product - b.product);
  const missed = side => missReasons.reduce((n,k) => n + counts[side+'-'+k], 0);
  check(filtered.length === counts[filter] && missed('A') === counts.onlyB + counts.neither &&
    missed('B') === counts.onlyA + counts.neither);
  const { modelVersion } = allocationScope(index.meta, store, date);
  return { review: true, store, date, modelVersion, policy, compare, page, size, filter, counts,
    items: filtered.slice(page * size, (page + 1) * size) };
}

// A compact explanation over the unfiltered frame. Describe only decisions
// the selector already made. Never attribute a particular outcome to its rank.
function originReview(prefix, product, hour) {
  if (hour > 18) return null;
  let scored = 0;
  const order = [];
  for (const [sku, item] of prefix[0].rows.get(hour)) {
    if (item.rank === null) continue;
    scored++;
    if (item.reason !== 'BELOW_THRESHOLD') order.push(sku);
  }
  const index = order.indexOf(product);
  const prior = index > 0 ? order[index - 1] : null;
  const choices = prefix.map(({ rows }) => {
    const counts = { ISSUED: 0, COOLDOWN: 0, DEFERRED: 0, EXHAUSTED: 0 };
    for (const sku of order) counts[rows.get(hour).get(sku).reason]++;
    check(Object.values(counts).reduce((n,v) => n+v,0) === order.length);
    return counts;
  });
  return { scored, eligible: order.length, choices, preceding: prior === null ? null : {
    product: prior, rank: index, reasons: prefix.map(v => issueReason(v.rows, prior, hour).reason),
  } };
}

export function allocationReplay(index, params) {
  const { store, date, product: requested, hour, policy, compare, review = false, page = 0, size = 8,
    category = null, filter = 'all' } = params;
  const day = index.week.indexOf(date);
  check(day >= 0 && policy !== compare && Number.isInteger(hour) && hour >= 6 && hour <= 21 &&
    Number.isInteger(page) && page >= 0 && Number.isInteger(size) && size >= 1 && size <= 20);
  const { series, plans } = index.read(store);
  const lookup = new Map(series.map(s => [s.productId, s]));
  const prefix = evaluateDay(index, params, hour);
  const product = requested === 'focus' ? focusAt(prefix, hour, series[0].productId) : requested;
  const selected = lookup.get(product);
  check(selected);
  const scope = allocationScope(index.meta, store, date);
  const frameAt = framesForDay(day);
  const reference = (s, h) => ['train', s.ordinal * 90 + index.meta.fold + day, h].join(':');
  // Never attach labels, review totals or future scores in replay, including
  // for an earlier issue whose outcome has since matured.
  const resultAt = (s, h) => review ? reviewAllocation(t => s.stockAt(day, t), h) : null;
  const allocations = prefix.map(({ checkpoint, curve }) => {
    const arm = checkpoint.identity.arm;
    const plan = plans[arm];
    const work = checkpoint.issued.map(issue => {
      const sku = lookup.get(issue.product);
      return toWork(frameAt(sku, issue.hour).frame, checkpoint, issue, resultAt(sku, issue.hour));
    });
    return { policy: arm, used: checkpoint.used, remaining: checkpoint.remaining, released: checkpoint.releases.at(-1),
      exhaustedAt: work[K - 1]?.hour ?? null, plan: plan.schedule, fallback: plan.fallback,
      curve, work, checkpointSha256: checkpoint.checksum };
  });
  const observations = [], timeline = [];
  for (let h = 6; h <= (review ? 21 : hour); h++) {
    const { frame, events } = frameAt(selected, h);
    const observation = selected.origin(day, h);
    observations.push(observation);
    timeline.push({ hour: h, state: frame.value, duration: frame.duration,
      events: events.map(e => e.eventType), sale: observation.sale,
      score: h <= hour ? observation.score : null, reference: reference(selected, h),
      decisions: prefix.map(({ rows }) => issueReason(rows, product, h)),
      outcome: h <= hour && observation.score !== null ? resultAt(selected, h) : null });
  }
  const current = series.map(s => {
    const row = s.origin(day, hour);
    return { product: row.product, category: row.category, stock: row.stock, score: row.score, sale: row.sale,
      reference: reference(s, hour), decisions: prefix.map(v => issueReason(v.rows, row.product, hour)),
      outcome: row.score !== null ? resultAt(s, hour) : null };
  }).sort((a, b) => (a.decisions[0]?.rank ?? Infinity) - (b.decisions[0]?.rank ?? Infinity) || a.product - b.product);
  const filtered = current.filter(r => {
    if (category !== null && r.category !== category) return false;
    const chosen = r.decisions.some(d => d?.reason === 'ISSUED');
    const above = r.score !== null && r.score >= Math.fround(scope.threshold);
    return filter === 'all' || (filter === 'issued' && chosen) || (filter === 'skipped' && above && !chosen) ||
      (filter === 'eligible' && above) || (filter === 'different' && r.decisions[0]?.reason !== r.decisions[1]?.reason);
  });
  // Locate the selection after the two policies have spent against the
  // full store. Unscored SKUs also have a position, even after the last origin.
  const catalogIndex = current.findIndex(r => r.product === product);
  const filteredIndex = filtered.indexOf(current[catalogIndex]);
  const positionChecksum = evidenceChecksum([scope.protocolSha256, selectorSha256, scope.modelVersion, store, product,
    date, hour, policy, compare, allocations.map(a => a.work.map(w => w.workItemId)),
    timeline.slice(0, hour - 5).map(x => [x.state, x.score, x.sale, x.decisions])]);
  return freezeEvidence({
    scope: { store, product, date, hour, asOf: at(date, hour), policy, compare, review, budget: K, horizon: 3,
      threshold: scope.threshold, modelVersion: scope.modelVersion, modelSha256: scope.modelSha256,
      fold: index.meta.fold, category, filter, products: series.length },
    positionChecksum,
    prior: { first: dates[scope.fold-7], last: dates[scope.fold-1],
      signals: plans.signals, daySkus: plans.daySkus, mass: plans.mass },
    allocations, timeline, originSummary: originReview(prefix, product, hour),
    ranking: { page, size, total: filtered.length, catalogIndex,
      filteredIndex: filteredIndex === -1 ? null : filteredIndex, items: filtered.slice(page*size, (page+1)*size) },
    review: review ? postmortem(index, params, series, selected, day, observations, timeline) : null,
  });
}
