// Research dispatch receives only the current frame and the preceding seven days.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { freezeEvidence } from '../contracts/evidence_state.mjs';
import { isDay } from '../contracts/inventory_source.mjs';
import { allocationFrame, checkAllocation as check, reasons } from './allocation.mjs';
import { morningPlan } from './morning_policy.mjs';
import { selectHour } from './retail_policy.mjs';

const raw = readFileSync(new URL('../../configs/research/inventory-policy-p5-v1.json', import.meta.url));
export const policyDigest = 'b4cdfe62d0cb19b662c40eb159f527235f401e68b87184bb62f6871f1a6549d9';
check(createHash('sha256').update(raw).digest('hex') === policyDigest);
export const policyStudy = freezeEvidence(JSON.parse(raw));
export const legacy = Object.freeze(['P0', 'P1', 'P2', 'P3', 'P4']);
const nHours = 13;
const seq = f => Array.from({ length: nHours }, (_, i) => f(i));

// Compare each possible next admission with prior SKU-day opportunities strictly after this hour.
// Day maxima count one possible replacement per SKU, not a new opportunity on every tied hour.
function floors(prior, cutoff, k, weights) {
  const later = seq(() => []);
  for (const week of prior) for (let d = 0; d < 7; d++) {
    let top = -1;
    for (let h = nHours - 1; h >= 0; h--) {
      if (top >= 0) later[h].push(top);
      const score = Math.fround(week[d * nHours + h]);
      if (score >= cutoff) top = Math.max(top, score * weights[h]);
    }
  }
  return later.map((points, h) => {
    points.sort((a, b) => b - a);
    return Array.from({ length: k }, (_, i) => Math.max(cutoff, (points[7 * (i + 1) - 1] ?? 0) / weights[h]));
  });
}

function legacyPlans(plan, k, reserve) {
  if (k === 10) return Object.fromEntries(legacy.map(arm => [arm, plan[arm]]));
  const even = seq(i => Math.ceil(k * (i + 1) / nHours));
  const total = plan.mass.reduce((a, b) => a + b, 0);
  let elapsed = 0;
  const fallback = plan.P2.fallback;
  const weighted = fallback ? even : plan.mass.map(x => Math.ceil(k * ((elapsed += x) / total)));
  const sparse = fallback ?? (plan.daySkus < k ? 'SPARSE_PRIOR' : null);
  const opening = fallback || plan.daySkus <= 7 * k ? k : Math.ceil((plan.daySkus <= 14 * k ? .4 : .2) * k);
  return {
    P0: { schedule: seq(() => k) }, P1: { schedule: even }, P2: { schedule: weighted, fallback },
    P3: { schedule: sparse ? even : null, reserve: sparse ? null : reserve, fallback: sparse },
    P4: { schedule: weighted.map(value => Math.max(value, opening)), opening, fallback },
  };
}

export function adaptivePlan(prior, threshold, k, weights, variants) {
  check(policyStudy.budgets.includes(k) && Array.isArray(weights) && weights.length === nHours &&
    weights.every(v => Number.isFinite(v) && v >= .25 && v <= 1.25));
  check(Array.isArray(variants) && variants.length > 0 && new Set(variants).size === variants.length &&
    variants.every(v => Object.hasOwn(policyStudy.variants, v)));
  const baseline = morningPlan(prior, threshold);
  const cut = Math.fround(threshold);
  const sparse = Boolean(baseline.P2.fallback) || baseline.daySkus < k;
  const pressured = baseline.daySkus > 7 * k;
  const regular = sparse ? null : k === 10 ? baseline.P3.reserve : floors(prior, cut, k, seq(() => 1));
  const adjusted = sparse ? null : floors(prior, cut, k, weights);
  const arms = legacyPlans(baseline, k, regular);
  for (const variant of variants) {
    const [mode, adjust] = policyStudy.variants[variant];
    const protectedCount = !pressured || mode === 'full' ? k : mode === 'tail' ? k - Math.ceil(k / 5) : 0;
    const table = adjust === 'raw' ? regular : adjusted;
    const reserve = table?.map((hour, h) => hour.map((value, idx) => {
      if (h >= 6) return value;
      const used = k - 1 - idx;
      return used < protectedCount ? cut : Math.min(value, Math.fround(cut + .05));
    })) ?? null;
    arms[variant] = { reserve, opening: protectedCount, fallback: sparse ? 'P0' : null, mode, adjust };
  }
  return freezeEvidence({ arms, threshold, budget: k, daySkus: baseline.daySkus, weights: [...weights] });
}

export function startAdaptive(plans, store, date) {
  const arms = Object.keys(plans.arms);
  check(isDay(date) && Number.isSafeInteger(store) && store >= 0);
  const state = arms.map(() => ({ active: new Map(), used: 0 }));
  let next = 6;
  return function step(hour, rows, observe) {
    check(hour === next && rows[0]?.store === store && rows[0]?.date === date);
    const frame = allocationFrame(hour, rows);
    const slots = new Map(rows.map((r, i) => [r.product, i]));
    const encoded = Buffer.alloc(arms.length * rows.length);
    for (const [i, arm] of arms.entries()) {
      const plan = plans.arms[arm];
      const history = state[i];
      const cap = plan.schedule?.[hour - 6] ?? plans.budget;
      const record = (row, reason, before, floor = null) => {
        encoded[i * rows.length + slots.get(row.product)] = before * 8 + reasons[reason];
        observe?.({ product: row.product, arm, hour, score: row.score, reason, before, floor, cap });
      };
      for (const row of frame.unavailable) {
        record(row, row.stock === null ? 'MISSING' : row.stock === 1 ? 'UNAVAILABLE' : 'NO_SCORE', history.used);
      }
      history.used = selectHour(frame, { active: history.active, used: history.used,
        threshold: plans.threshold, released: cap, capacity: plans.budget,
        reserve: plan.reserve?.[hour - 6], preserveGaps: true, trace: record });
      check(history.used <= plans.budget);
    }
    next++;
    return encoded;
  };
}

export function decodeScores(bytes, length) {
  check(Buffer.isBuffer(bytes) && bytes.length === 4 * length);
  return Float32Array.from({ length }, (_, i) => bytes.readFloatLE(i * 4));
}

export function currentFrame(store, date, hour, keys, scores, offset) {
  return keys.map((product, index) => {
    const score = scores[offset + index];
    check(score === -2 || score === -1 || (score >= 0 && score <= 1));
    return { store, product, date, hour, stock: score === -2 ? null : score === -1 ? 1 : 0,
      score: score < 0 ? null : score };
  });
}
