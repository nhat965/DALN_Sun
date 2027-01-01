// Emit only as-of features for clean, positive sales with a positive closing balance.
// The separate evaluation process obtains the next close after selecting origins.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { dayDistance, movementKind } from '../packages/contracts/inventory_observation.mjs';
import { openInventory, replayProduct } from '../packages/retail_dashboard/inventory_store.mjs';

const plan = JSON.parse(readFileSync(new URL('../configs/research/inventory-balance-risk-v1.json', import.meta.url)));
const reader = openInventory(plan.dataset);
async function send(row) {
  if (!process.stdout.write(JSON.stringify(row) + '\n')) await once(process.stdout, 'drain');
}

function features({ state: s, rows }) {
  const { forecast: f, ledger } = s;
  const span = rows.find(o => o.kind === 'InventorySnapshot');
  assert(s.sourceRevision === plan.revision && span?.quantity === s.onHand && span.effectiveTo === null);
  assert(s.knownAt === s.businessDate && s.sourceQuality === 'OBSERVED' && s.knownReturns === null);
  const values = {
    onHand: s.onHand, sales: s.knownSales, previousBalance: ledger.previousOnHand,
    delta: ledger.observedDelta, residual: ledger.unexplainedNetFlow,
    intervalAge: dayDistance(span.effectiveFrom, s.businessDate),
    coveredDays: s.sourceCoverage.balances, salesDays: f.observations,
    conditionalSalesMean: f.velocity, zeroDays: f.censoredPeriods, historyDays: f.periods,
    weekday: new Date(s.businessDate).getUTCDay(),
  };
  return plan.features.map(name => {
    assert(Object.hasOwn(values, name));
    return values[name];
  });
}

try {
  const start = performance.now(), cpu = process.cpuUsage();
  let keys = 0, accepted = 0;
  await send({ source: reader.sha256, ...reader.summary });
  for (const { store } of reader.stores) {
    for (const data of reader.storeSeries(store, reader.summary.first, reader.summary.last)) {
      const { record, lines, intervals } = data;
      let span = 0;
      for (let i = 0; i < lines.length;) {
        const first = i, day = lines[i].day;
        while (i < lines.length && lines[i].day === day) i++;
        keys++;
        const sales = lines.slice(first, i);
        if (!sales.every(line => movementKind(line) === 'Sales') || !sales.some(line => line.units > 0)) continue;
        // Cheap exclusion only. All emitted states still go through the canonical adapter and reducer.
        while (span < intervals.length && intervals[span].end < day) span++;
        if (!intervals[span] || intervals[span].start > day || intervals[span].stock <= 0) continue;
        const point = replayProduct(reader, record, day, day, data).next().value;
        const { state } = point;
        if (state.onHand === null || state.onHand <= 0 || !state.knownSales || state.knownReturns !== null) continue;
        assert.equal(state.businessDate, day);
        const vector = features(point);
        await send([store, record.sku, record.channel, day, record.category, state.checksum, ...vector]);
        accepted++;
      }
    }
  }
  assert(reader.unchanged());
  const used = process.cpuUsage(cpu);
  await send({ keys, accepted, source: reader.sha256, wallSeconds: (performance.now()-start)/1000,
    cpuSeconds: (used.user+used.system)/1e6, peakRss: process.resourceUsage().maxRSS*1024 });
} finally { reader.close(); }
