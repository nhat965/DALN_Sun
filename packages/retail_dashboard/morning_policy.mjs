// Additive, research-only. This module never accepts future observations or labels.
import { readFileSync } from 'node:fs';
import { hourlyPlans, K, checkAllocation as check, reasons, allocationFrame } from './allocation.mjs';
import { selectHour, checkSchedule } from './retail_policy.mjs';

const config = JSON.parse(readFileSync(new URL('../../configs/research/retail-morning-v3.json', import.meta.url)));
export const policies = Object.freeze(config.policies);
check(config.budget === K && config.horizon === 3 && config.status === 'RETROSPECTIVE_ONLY');

export function morningPlan(prior, threshold) {
  const plans = hourlyPlans(prior, threshold);
  const tier = config.priorSkuDaysCutoffs.filter(limit => plans.daySkus > limit).length;
  const fallback = plans.P2.fallback;
  const opening = fallback ? K : config.openingFloors[tier];
  const schedule = checkSchedule(plans.P2.schedule.map(n => Math.max(n, opening)));
  return Object.freeze({ ...plans, P4: Object.freeze({
    schedule: Object.freeze(schedule), opening, tier: fallback ? null : tier, fallback,
  }) });
}

// Each caller owns its store-day. A previous classification is not a work order.
export function startMorning(plans, store, date) {
  const state = policies.map(() => ({ active: new Map(), used: 0 }));
  let next = 6;
  return (hour, rows) => {
    check(hour === next && rows[0]?.store === store && rows[0]?.date === date);
    const frame = allocationFrame(hour, rows);
    const slots = new Map(rows.map((r, i) => [r.product, i]));
    const result = Buffer.alloc(policies.length * rows.length);
    policies.forEach((arm, i) => {
      const plan = plans[arm];
      const history = state[i];
      const record = (r, reason, before) => {
        result[i * rows.length + slots.get(r.product)] = before * 8 + reasons[reason];
      };
      for (const row of frame.unavailable) {
        record(row, row.stock === null ? 'MISSING' : row.stock === 1 ? 'UNAVAILABLE' : 'NO_SCORE', history.used);
      }
      history.used = selectHour(frame, { ...history, threshold: plans.threshold, capacity: K,
        released: plan.schedule?.[hour-6] ?? K, reserve: plan.reserve?.[hour-6],
        preserveGaps: true, trace: record });
      check(history.used <= K);
    });
    next++;
    return result;
  };
}
