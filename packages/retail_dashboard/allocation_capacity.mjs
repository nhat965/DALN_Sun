// Retrospective upper bounds only. No SKU choices, work IDs or forecasts
// are created. The selector and replay never import this calculation.
import { K, checkAllocation as check } from './allocation.mjs';
import { checkSchedule } from './retail_policy.mjs';

export const capacitySpec = '1f81d490ab7ef4f8d2588411ab22f9ffa9cf1807839ce0fe877b1716b40a0ad2';

function bound(latest, schedule) {
  checkSchedule(schedule);
  // Every episode has one last usable early origin. At that slot, count
  // as many deadlines as still fit. The unused quota carries within the day.
  return latest.reduce((matched, n, i) => Math.min(matched + n, schedule[i]), 0);
}

export function reviewCapacity(index, { store, date, review }) {
  const day = index.week.indexOf(date);
  check(review === true && index.meta.split === 'train' && day >= 0);
  const { series, plans } = index.read(store);
  const cutoff = Math.fround(index.meta.threshold);
  const latest = Array(13).fill(0);
  for (const sku of series) {
    const stock = Array.from({ length: 16 }, (_, i) => sku.stockAt(day, i + 6));
    check(stock.every(x => x === 0 || x === 1));
    for (let s = 2; s < stock.length; s++) {
      if (stock[s] !== 1 || stock[s-1] !== 0) continue;
      for (let i = s-2; i >= Math.max(0, s-3); i--) {
        if (stock[i] !== 0) break;
        if (i > 12) continue;
        const { score } = sku.origin(day, i+6);
        check(Number.isFinite(score) && score >= 0 && score <= 1);
        if (Math.fround(score) < cutoff) continue;
        latest[i]++;
        break;
      }
    }
  }
  const qualified = latest.reduce((n,m) => n+m, 0);
  const P0 = bound(latest, plans.P0.schedule);
  const P1 = bound(latest, plans.P1.schedule);
  const P2 = bound(latest, plans.P2.schedule);
  check(P0 === Math.min(K, qualified) && P1 <= P0 && P2 <= P0);
  return { analysisSha256: capacitySpec, qualified, latest, P0, P1, P2 };
}
