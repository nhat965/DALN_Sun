// VN2 is an isolated replenishment scenario on the same lost-sales simulator as daily planning.
// The challenge inventory is supplied to the simulator, never to the observation reducer.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check, shiftDay } from '../contracts/inventory_source.mjs';
import { openInventoryArtifact } from '../dataset_manifest/inventory_reader.mjs';
import { simulateInventory } from './whatif_operations.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const file = name => readFileSync(new URL('../../' + name, import.meta.url));
const config = file('configs/research/inventory-vn2-v1.json');
const pin = '629a78e2bc6f961c581bb66131ea87d9635718d11046c41da175d7a4c75f3f92';
export const challenge = freezeEvidence(JSON.parse(config));
export const weeklyRules = challenge.protocol;
const { knownThrough, thresholds, weeklyHistory, weeks, orderRounds, holdingCents, missedCents, quantiles } = weeklyRules;
export const periodClose = n => shiftDay(knownThrough, 7 * n);
const sum = a => a.reduce((x, y) => x + y, 0);
const count = n => Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000;
const histories = ['regular', 'intermittent', 'sparse'];
export function demandGroup(prefix) {
  const last = prefix.slice(-52);
  check(last.length === 52, 'INSUFFICIENT_HISTORY');
  const share = last.filter(r => r.units === 0).length / last.length;
  return histories[share < thresholds[0] ? 0 : share < thresholds[1] ? 1 : 2];
}

// A controller receives only closed weeks, one hypothetical balance and confirmed transit.
// Shortages occurring before the delivery date cannot be filled by this order.
export function weeklyOrder(prefix, position, method, quantile) {
  const { balance, transit1, transit2 } = position;
  const history = prefix.slice(-52);
  check(history.length === 52 && [balance, transit1, transit2].every(count));
  if (method === 'mean13') {
    const last = history.slice(-13);
    const available = last.filter(r => r.available);
    const support = available.length ? available : last;
    const target = Math.round(3 * sum(support.map(r => r.units)) / support.length);
    return { units: Math.max(0, target - balance - transit1 - transit2), support: support.length,
      target, fallback: !available.length, quantile: null };
  }
  const q = method === 'critical' ? missedCents / (missedCents + holdingCents) : quantile;
  check(method === 'critical' || (['historical', 'custom'].includes(method) && q > 0 && q <= 1));
  const eligible = [], all = [];
  for (let i = 2; i < history.length; i++) {
    const a = history[i - 2], b = history[i - 1], c = history[i];
    const afterFirst = Math.max(0, balance + transit1 - a.units);
    const afterSecond = Math.max(0, afterFirst + transit2 - b.units);
    const gap = Math.max(0, c.units - afterSecond);
    all.push(gap);
    if (a.available && b.available && c.available) eligible.push(gap);
  }
  const fallback = eligible.length < 12;
  const support = (fallback ? all : eligible).sort((a, b) => a - b);
  // The API supplies integer percentages. Multiplying 0.14 by 50 first would
  // incorrectly advance the nearest rank from 7 to 8 on a floating point tie.
  const percent = Math.round(q * 100);
  const rank = percent / 100 === q ? Math.ceil(percent * support.length / 100) :
    q === missedCents / (missedCents + holdingCents) ? Math.ceil(missedCents * support.length / (missedCents + holdingCents)) :
      Math.ceil(q * support.length);
  return { units: support[rank - 1], support: support.length,
    target: null, quantile: q, fallback };
}

export function weeklyTrajectory(prefix, elapsed, initial, method, quantile, published = null) {
  check(Array.isArray(prefix) && prefix.length >= 52 && Array.isArray(elapsed) && elapsed.length <= weeks &&
    [initial.balance, initial.transit1, initial.transit2].every(count) &&
    (method !== 'published' || (Array.isArray(published) && published.length === orderRounds && published.every(count))));
  const known = prefix.slice(-52);
  const actions = [];
  function choose(round, position) {
    if (round > orderRounds) return 0;
    const plan = method === 'published' ? { units: published[round - 1], quantile: null, support: null, fallback: false, target: null } :
      weeklyOrder(known, position, method, quantile);
    check(count(plan.units));
    actions.push({ round, ...position, ...plan, arrives: round + weeklyRules.leadWeeks });
    return plan.units;
  }
  const firstOrder = choose(1, initial);
  const total = { holdingCents: 0, missedCents: 0, setupCents: 0, scoreCents: 0, unitsMissed: 0, ordered: 0, demand: 0, closing: 0 };
  if (!elapsed.length) return { method, next: actions[0], steps: [], total };
  // An order selected after week n is for the beginning of week n+1. It arrives at
  // the beginning of n+3. The review callback never sees the remaining sales vector.
  const { events } = simulateInventory({
    horizonDays: elapsed.length, initialStock: initial.balance, incomingUnits: initial.transit1, shipmentDelayDays: 0,
    leadTimeDays: 3, orderQuantity: 1, reorderPoint: 0, demand: elapsed.map(r => r.units),
  }, (day, position, { onHand, next, pending }) => {
    check(position === onHand + pending);
    known.push(elapsed[day]);
    const decision = choose(day + 2, { balance: onHand, transit1: next, transit2: pending - next });
    return { units: day + 1 === elapsed.length ? 0 : decision, lead: 3 };
  }, [{ dueDay: 1, units: initial.transit2 }, { dueDay: 2, units: firstOrder }]);
  const steps = events.map((e, i) => {
    const act = actions[i];
    const round = i + 1;
    const order = act?.units ?? 0;
    const holding = e.closingStock * holdingCents, missed = e.lostDemandUnits * missedCents;
    const cost = holding + missed;
    check(e.openingStock + e.receivedUnits - e.fulfilledUnits === e.closingStock &&
      e.receivedUnits === (i === 0 ? initial.transit1 : i === 1 ? initial.transit2 : actions[i - 2].units) &&
      e.lostDemandUnits + e.fulfilledUnits === e.demandUnits &&
      (!act || (act.transit1 === e.receivedUnits && act.balance === e.openingStock)), 'SIMULATION_BALANCE');
    total.ordered += order;
    const scored = round >= weeklyRules.scoredFrom;
    if (scored) {
      total.holdingCents += holding;
      total.missedCents += missed;
      total.scoreCents += cost;
      total.demand += e.demandUnits;
      total.unitsMissed += e.lostDemandUnits;
      total.closing += e.closingStock;
    } else total.setupCents += cost;
    return { round, scored, order, opening: e.openingStock, received: e.receivedUnits, sold: e.fulfilledUnits,
      demand: e.demandUnits, missed: e.lostDemandUnits, closing: e.closingStock,
      holdingCents: holding, missedCents: missed, costCents: cost, fallback: Boolean(act?.fallback) };
  });
  return { method, steps, total, next: actions[elapsed.length] ?? null };
}

export function fitWeekly(reader) {
  check(reader.dataset === 'set-a' && sha(config) === pin);
  const groups = Object.fromEntries(histories.map(name => [name, { blocks: 0, costs: quantiles.map(() => 0) }]));
  let pairs = 0;
  for (const { store } of reader.stores) {
    for (const { lines } of reader.storeSeries(store, reader.summary.first, knownThrough)) {
      check(lines.length === weeklyHistory && lines.at(-1).day === knownThrough);
      pairs++;
      for (let i = weeklyRules.developmentBlocks; i >= 1; i--) {
        const first = lines.length - weeks * i;
        const prefix = lines.slice(0, first), past = lines.slice(first, first + weeks);
        const group = groups[demandGroup(prefix)];
        group.blocks++;
        for (const [index, q] of quantiles.entries()) {
          const model = weeklyTrajectory(prefix, past, { balance: 0, transit1: 0, transit2: 0 }, 'historical', q);
          group.costs[index] += model.total.scoreCents;
        }
      }
    }
  }
  for (const group of Object.values(groups)) {
    check(group.blocks > 0);
    group.quantile = quantiles[group.costs.indexOf(Math.min(...group.costs))];
  }
  check(pairs === 599 && reader.unchanged());
  return { knownThrough, source: reader.sha256, groups, pairs, protocol: pin };
}

function planningContract(reader) {
  const paths = ['packages/retail_dashboard/inventory_weekly.mjs',
    'packages/retail_dashboard/whatif_operations.mjs', 'scripts/inventory_vn2.mjs'];
  check(sha(config) === pin && reader.dataset === 'set-a', 'INCOMPATIBLE_INDEX');
  return { schema: challenge.schema, manifest: pin, revision: challenge.revision, adapter: 'vn2-challenge.1',
    files: Object.fromEntries(challenge.files.map(f => [f.name, f.sha256])), source: reader.sha256,
    transformation: sha(file('packages/dataset_validation/inventory_vn2.py')),
    builders: Object.fromEntries(paths.map(p => [p, sha(file(p).toString('utf8').replaceAll('\r\n', '\n'))])) };
}

export function openChallenge(root, reader) {
  const expected = planningContract(reader);
  return openInventoryArtifact(root, 'vn2', m => evidenceChecksum(m.contract) === evidenceChecksum(expected),
    (db, { fit, coverage }) => {
      check(fit.source === reader.sha256 && fit.protocol === pin && fit.knownThrough === knownThrough &&
        coverage.comparedWeeklyCells === 98835 && coverage.discrepancies === 0 &&
        histories.every(k => quantiles.includes(fit.groups[k].quantile)), 'INCOMPATIBLE_INDEX');
      const starts = db.prepare('SELECT balance,transit1,transit2,line FROM starts WHERE store=? AND sku=?');
      const orders = db.prepare('SELECT round,quantity FROM submitted WHERE store=? AND sku=? ORDER BY round');
      return {
        fit: freezeEvidence(fit), coverage, source: reader.sha256,
        initial(store, sku) {
          const row = starts.get(store, sku);
          check(row, 'PRODUCT_NOT_FOUND');
          return row;
        },
        published(store, sku) {
          const rows = orders.all(store, sku);
          check(rows.length === orderRounds && rows.every((r, i) => r.round === i + 1 && count(r.quantity)), 'INVALID_INDEX');
          return rows.map(r => r.quantity);
        },
      };
    }, 16_777_216);
}

export function weeklyComparison(lines, book, store, sku, custom = null, review = false) {
  check(lines.length >= weeklyHistory && lines.length <= weeklyHistory + weeks &&
    lines.every((r, i) => r.day === periodClose(i + 1 - weeklyHistory) && r.store === store && r.sku === sku &&
      r.channel === '-' && count(r.units) && [0, 1].includes(r.available)), 'INCOMPATIBLE_INDEX');
  const { line, ...initial } = book.initial(store, sku);
  const prefix = lines.slice(0, weeklyHistory), elapsed = lines.slice(weeklyHistory);
  const group = demandGroup(prefix), quantile = book.fit.groups[group].quantile;
  const policy = (method, q, orders) => weeklyTrajectory(prefix, elapsed, initial, method, q, orders);
  const trials = [policy('mean13'), policy('critical'), policy('historical', quantile)];
  if (custom !== null) trials.push(policy('custom', custom));
  if (review) {
    check(elapsed.length === weeks);
    trials.unshift(policy('published', null, book.published(store, sku)));
  }
  return { initial, initialLine: line, group, quantile, trials };
}
