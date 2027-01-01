// The hourly admission kernel is shared with v1. This module adds the locked
// plans, explanations and a resumable research cursor, with no access to files.
import { assertEvidenceData, evidenceChecksum, freezeEvidence, requireEvidence } from '../contracts/evidence_state.mjs';
import { checkSchedule, primary, rank, selectHour } from './retail_policy.mjs';

export const allocationVersion = 'allocation-2.0.0';
export const policies = Object.freeze(['P0', 'P1', 'P2', 'P3']);
export const arms = Object.freeze([...policies, 'P0_EARLY', 'P2_EARLY']);
export const reasons = Object.freeze({
  MISSING: 0, UNAVAILABLE: 1, NO_SCORE: 2, BELOW_THRESHOLD: 3,
  COOLDOWN: 4, EXHAUSTED: 5, DEFERRED: 6, ISSUED: 7,
});
export const K = 10;
export const checkAllocation = ok => requireEvidence(ok, 'INVALID_ALLOCATION', 'Invalid research allocation data.');
const check = checkAllocation;
const slots = 13;
const even = Object.freeze(Array.from({ length: slots }, (_, i) => Math.ceil(K * (i + 1) / slots)));
const full = Object.freeze(Array(slots).fill(K));
const integer = n => Number.isSafeInteger(n) && n >= 0;
const risk = n => Number.isFinite(n) && n >= 0 && n <= 1;

// One vector of 7*13 earlier float32 origins per prior SKU. -1 means out
// at the origin. Missing input never becomes a zero sale or a zero forecast.
export function hourlyPlans(vectors, threshold) {
  check(risk(threshold) && threshold > 0 && Array.isArray(vectors));
  const floor = Math.fround(threshold);
  const mass = Array(slots).fill(1);
  const later = Array.from({ length: slots }, () => []);
  let available = 0, signals = 0, daySkus = 0, incomplete = !vectors.length;
  for (const week of vectors) {
    if (!week || week.length !== 7 * slots) { incomplete = true; continue; }
    for (let day = 0; day < 7; day++) {
      let maximum = -1;
      for (let i = slots - 1; i >= 0; i--) {
        if (maximum >= floor) later[i].push(maximum);
        const input = week[day * slots + i];
        if (input == null || input === -2) { incomplete = true; continue; }
        if (input === -1) continue;
        check(risk(input));
        const score = Math.fround(input);
        available++;
        if (score < floor) continue;
        signals++;
        mass[i] += score;
        maximum = Math.max(maximum, score);
      }
      if (maximum >= floor) daySkus++;
    }
  }
  const total = mass.reduce((a, b) => a + b);
  let cumulative = 0;
  const history = mass.map(value => Math.ceil(K * ((cumulative += value) / total)));
  const fallback = incomplete ? 'INCOMPLETE_HISTORY' : !available ? 'NO_PRIOR_ORIGIN' : null;
  const sparse = fallback ?? (daySkus < K ? 'SPARSE_PRIOR' : null);
  const reserve = later.map(scores => {
    scores.sort((a, b) => b - a);
    return Array.from({ length: K }, (_, i) => scores[7 * (i + 1) - 1] ?? floor);
  });
  return freezeEvidence({ threshold, signals, daySkus, mass,
    P0: { schedule: full, fallback: null }, P1: { schedule: even, fallback: null },
    P2: { schedule: fallback ? even : checkSchedule(history), fallback },
    P3: { schedule: sparse ? even : null, fallback: sparse, reserve: sparse ? null : reserve },
  });
}

// A frame contains observations from one instant. It cannot seek, rank a
// whole day or consult any future outcome. The optional experiment varies
// only within-hour order, never eligibility, the forecast or the budget.
export function allocationFrame(hour, rows, auxiliary = false) {
  check(Number.isInteger(hour) && hour >= 6 && hour <= 18 && rows.length > 0);
  const bySku = new Map(), ranking = [], unavailable = [];
  for (const row of rows) {
    check(row.hour === hour && row.store === rows[0].store && row.date === rows[0].date &&
      integer(row.product) && !bySku.has(row.product) &&
      (row.stock === 0 || row.stock === 1 || row.stock === null) &&
      (row.score === null || (row.stock === 0 && risk(row.score))));
    bySku.set(row.product, row);
    if (row.score === null) unavailable.push(row);
    else {
      const score = Math.fround(row.score);
      if (auxiliary) check(risk(row.early));
      const priority = auxiliary ? Math.fround((score + Math.fround(row.early)) / 2) : score;
      ranking.push({ ...row, score, priority });
    }
  }
  ranking.sort(auxiliary ? (a, b) => b.priority - a.priority || a.product - b.product : rank);
  return { hour, store: rows[0].store, date: rows[0].date, bySku, ranking, unavailable, auxiliary };
}

export function startAllocation(scope, plans, arm, saved = null) {
  check(arms.includes(arm) && integer(scope.store) && /^\d{4}-\d\d-\d\d$/.test(scope.date) &&
    scope.policyVersion === allocationVersion && scope.threshold === plans.threshold &&
    ['modelSha256', 'dataSha256', 'protocolSha256', 'foldSha256'].every(k => /^[a-f0-9]{64}$/.test(scope[k])));
  const policy = arm.slice(0, 2);
  const plan = plans[policy];
  const identity = { ...scope, arm, budget: K, horizon: primary };
  const state = { identity, plan, cursor: 5, used: 0, active: new Map(), releases: [], issued: [] };
  if (saved) {
    assertEvidenceData(saved);
    const { checksum, ...body } = saved;
    check(evidenceChecksum(body) === checksum && body.version === 'allocation.cursor.v2' &&
      evidenceChecksum(body.identity) === evidenceChecksum(identity) && body.planSha256 === evidenceChecksum(plan) &&
      integer(body.cursor) && body.cursor >= 5 && body.cursor <= 18 && integer(body.used) &&
      body.used <= K && body.remaining === K - body.used && body.issued.length === body.used &&
      body.releases.length === body.cursor - 5 && body.active.length <= body.used);
    const active = new Map(body.active);
    check(active.size === body.active.length && [...active].every(([sku, until]) =>
      integer(sku) && integer(until) && until > body.cursor && until <= body.cursor + primary &&
      body.issued.some(item => item.product === sku && item.hour + primary === until)));
    let used = 0;
    for (let h = 6; h <= body.cursor; h++) {
      const released = body.releases[h - 6];
      used += body.issued.filter(x => x.hour === h).length;
      check(integer(released) && released === (plan.schedule?.[h - 6] ?? (h === 18 ? K : used)) && used <= released);
    }
    check(used === body.used && body.issued.every((item, i) => integer(item.product) &&
      item.used === i + 1 && item.hour >= (body.issued[i - 1]?.hour ?? 6) && risk(item.score) &&
      item.score >= Math.fround(scope.threshold) && item.score >= item.floor));
    Object.assign(state, { active, cursor: body.cursor, used, issued: [...body.issued], releases: [...body.releases] });
  }
  return state;
}

export function allocationCheckpoint(state) {
  const { identity, plan, cursor, used, active, releases, issued } = state;
  const body = { version: 'allocation.cursor.v2', identity, planSha256: evidenceChecksum(plan),
    cursor, used, remaining: K - used, active: [...active], releases: [...releases], issued: [...issued] };
  return freezeEvidence({ ...body, checksum: evidenceChecksum(body) });
}

export function advanceAllocation(state, frame, observe) {
  const { identity, plan } = state;
  const { hour, store, date } = frame;
  check(store === identity.store && date === identity.date && hour === state.cursor + 1 &&
    frame.auxiliary === identity.arm.endsWith('_EARLY'));
  const slot = hour - 6;
  const before = state.used;
  const cap = plan.schedule?.[slot] ?? K;
  for (const row of frame.unavailable) {
    const reason = row.stock === null ? 'MISSING' : row.stock === 1 ? 'UNAVAILABLE' : 'NO_SCORE';
    observe?.(row, reason, before, null, null);
  }
  let order = 0;
  state.used = selectHour(frame, { active: state.active, used: before, threshold: identity.threshold,
    capacity: K, released: cap, reserve: plan.reserve?.[slot], preserveGaps: true,
    trace(row, reason, used, floor) {
      order++;
      if (reason === 'ISSUED') {
        state.issued.push({ hour, product: row.product, score: row.score, floor, used: used + 1 });
      }
      observe?.(row, reason, used, floor, order);
    } });
  state.cursor = hour;
  const released = plan.schedule ? cap : hour === 18 ? K : state.used;
  state.releases.push(released);
  check(state.used <= released && state.used === state.issued.length);
  if (hour === 18) checkSchedule(state.releases);
  return { hour, released, before, used: state.used, remaining: K - state.used };
}
