// A conditional planning aid. All calibration and chronological checks end before VN2 round one.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check } from '../contracts/inventory_source.mjs';
import { periodClose, weeklyRules, weeklyTrajectory } from './inventory_weekly.mjs';

const raw = readFileSync(new URL('../../configs/research/inventory-vn2-service-v1.json', import.meta.url));
export const serviceProtocol = createHash('sha256').update(raw).digest('hex');
export const serviceRules = freezeEvidence(JSON.parse(raw));
const { cutoff, historyWeeks, blocks, blockWeeks, percentiles, targets, minimumUnits, minimumActivePercent } = serviceRules;
check(serviceProtocol === '5258384b4477c1d488e216fd874972b8648a8466b017bb35aaf0514df054b2ea' &&
  historyWeeks === weeklyRules.weeklyHistory && cutoff === weeklyRules.knownThrough && blockWeeks === weeklyRules.weeks,
'INCOMPATIBLE_INDEX');

const sum = (rows, k) => rows.reduce((s, row) => s+row[k], 0);
const ratio = (units, missed) => units > 0 ? (units-missed)/units : null;
const meets = (units, missed, target) => units > 0 && 100*(units-missed) >= target*units;
const start = { balance: 0, transit1: 0, transit2: 0 };

function summarize(past) {
  const volume = sum(past, 'demand');
  const active = past.filter(b => b.demand > 0).length;
  const curve = percentiles.map(percentile => {
    const observed = past.map(b => b.values[percentile]);
    const missed = sum(observed, 'missed');
    return { percentile, missed, scoreCents: sum(observed, 'scoreCents'), fill: ratio(volume, missed) };
  });
  return { volume, active, periods: past.length, curve };
}

export function selectServiceTrial(history, target) {
  check(targets.includes(target));
  const { volume, active, periods, curve } = history;
  if (volume < minimumUnits || 100*active < periods*minimumActivePercent) return { target, status: 'INSUFFICIENT_HISTORY', percentile: null };
  const eligible = curve.filter(row => meets(volume, row.missed, target));
  eligible.sort((a,b) => a.scoreCents-b.scoreCents || a.missed-b.missed || a.percentile-b.percentile);
  return { target, status: eligible.length ? 'CANDIDATE' : 'UNATTAINED', percentile: eligible[0]?.percentile ?? null };
}

function rolling(history, target) {
  const stats = { tests: 0, proposed: 0, withDemand: 0, reached: 0, units: 0, missed: 0, scoreCents: 0 };
  for (let n = 5; n < blocks; n++) {
    stats.tests++;
    const chosen = selectServiceTrial(summarize(history.slice(0, n)), target);
    if (chosen.percentile === null) continue;
    const current = history[n], result = current.values[chosen.percentile];
    stats.proposed++;
    stats.units += current.demand;
    stats.missed += result.missed;
    stats.scoreCents += result.scoreCents;
    if (current.demand > 0) stats.withDemand++;
    if (meets(current.demand, result.missed, target)) stats.reached++;
  }
  return { ...stats, fill: ratio(stats.units, stats.missed) };
}

export function serviceProfile(prefix) {
  // Never silently trim a vector with already-revealed outcomes.
  check(prefix.length === historyWeeks && prefix.every((r, i) =>
    r.day === periodClose(i + 1 - historyWeeks) && r.store === prefix[0].store && r.sku === prefix[0].sku &&
    r.channel === '-' && Number.isSafeInteger(r.units) && r.units >= 0 && [0, 1].includes(r.available)),
  'INCOMPATIBLE_INDEX');
  const history = [];
  for (let i = blocks; i >= 1; i--) {
    const first = historyWeeks - i*blockWeeks;
    const before = prefix.slice(first-52, first);
    const seen = prefix.slice(first, first+blockWeeks);
    const demand = sum(seen.slice(weeklyRules.scoredFrom-1), 'units');
    const values = {};
    for (const p of percentiles) {
      const { total } = weeklyTrajectory(before, seen, start, 'custom', p/100);
      check(total.demand === demand && total.unitsMissed <= demand, 'SIMULATION_BALANCE');
      values[p] = { missed: total.unitsMissed, scoreCents: total.scoreCents };
    }
    history.push({ demand, values });
  }
  const panel = summarize(history);
  const options = targets.map(t => ({ ...selectServiceTrial(panel, t), rolling: rolling(history, t) }));
  const profile = { ...panel, options, minimumUnits, minimumActivePercent, mode: 'SIMULATION_ONLY',
    version: serviceRules.schema, protocol: serviceProtocol, cutoff,
    first: prefix[historyWeeks-blocks*blockWeeks].day, salesProxy: 'REPORTED_SALES',
    historySha256: evidenceChecksum(prefix.map(({ day, units, available }) => [day, units, available])) };
  return freezeEvidence({ ...profile, checksum: evidenceChecksum(profile) });
}
