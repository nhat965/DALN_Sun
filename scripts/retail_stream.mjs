import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpus, totalmem } from 'node:os';
import { parseArgs } from 'node:util';
import { dates, publicRetail } from '../packages/contracts/retail_observation.mjs';
import { createRetailSession } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { openPublicStore, publicRetailRoot } from '../packages/retail_dashboard/retail_history.mjs';

const { values } = parseArgs({ options: { stores: { type: 'string', default: '1' }, all: { type: 'boolean' } } });
const limit = values.all ? 898 : Number(values.stores);
assert.ok(Number.isInteger(limit) && limit >= 1 && limit <= 898);
const cpu = process.cpuUsage(), start = performance.now();
const history = openPublicStore(publicRetailRoot(), { cacheSize: 0 });
const openMs = performance.now() - start;
const sums = { businessHours: 0, episodes: 0, out: 0, inStockZero: 0, leftCensored: 0, rightCensored: 0,
  recoveries: 0, continuations: 0, prolonged: 0, repeated: 0, salesWhileOut: 0 };
const events = { STOCKOUT_STARTED: 'episodes', STOCKOUT_CONTINUED: 'continuations',
  REPEATED_STOCKOUT: 'repeated', PROLONGED_STOCKOUT: 'prolonged',
  AVAILABILITY_RECOVERED: 'recoveries', SALES_WITHOUT_STOCK_CONFIRMATION: 'salesWhileOut' };
const terminals = createHash('sha256');
let stores = 0, pairs = 0, calls = 0;
const points = [];

function receipt() {
  const seconds = (performance.now() - start) / 1000;
  const usage = process.cpuUsage(cpu);
  const cpuSeconds = (usage.user + usage.system) / 1e6;
  return { stores, pairs, n: sums.businessHours, seconds, cpuSeconds, cpuCoreEquivalents: cpuSeconds / seconds,
    peakBytes: process.resourceUsage().maxRSS * 1024, obsPerSec: sums.businessHours / seconds };
}

try {
  for (const { store } of history.stores.slice(0, limit)) {
    for (const { product } of history.products(store)) {
      const row = history.read(store, product);
      const session = createRetailSession(row);
      let frame;
      for (let d = 0; d < dates.length; d++) {
        for (let h = 6; h <= 21; h++) {
          const step = session.append(row.hour(d, h));
          frame = step.frame;
          if (step.reason || frame.gap || frame.conflicts.length) throw Error('Unexpected interval in qualified input');
          sums.businessHours++;
          if (frame.value === 'IN_STOCK') {
            if (frame.observation.payload.sale === 0) sums.inStockZero++;
          } else if (frame.value === 'OUT_OF_STOCK') {
            sums.out++;
            if (frame.leftCensored && frame.duration === 1) sums.leftCensored++;
            if (h === 21) sums.rightCensored++;
          } else throw Error('Unqualified state');
          for (const event of step.events) {
            const counter = events[event.eventType];
            if (!counter) throw Error('Unexpected event');
            sums[counter]++;
            calls++;
          }
        }
      }
      assert.equal(frame.stateVersion, dates.length * 16);
      terminals.update(frame.currentStateChecksum);
      pairs++;
    }
    stores++;
    if ([1, 10, 100, limit].includes(stores)) points.push(receipt());
    if (stores % 100 === 0) console.error('Processed', stores, 'stores and', sums.businessHours, 'business hours');
  }
  if (limit === history.stores.length) {
    assert.equal(pairs, history.profile.series);
    for (const [key, n] of Object.entries(sums)) assert.equal(n, history.profile.splits.all[key], key);
  }
  const machine = cpus();
  console.log(JSON.stringify({ schemaVersion: 'retail.stream.v1', revision: publicRetail.revision,
    index: history.profile.index.sha256, mode: 'PUBLIC_RESEARCH_DATA', machine: { platform: process.platform,
      cpu: machine[0].model, threads: machine.length, ramBytes: totalmem(), node: process.versions.node },
    scope: 'Single-process ascending store then SKU. Includes open, digest, SQLite decode, adapter, reducer, events and counting. No synthetic rows.',
    openMs, points, totals: sums, events: calls, matchesFullProfile: limit === history.stores.length,
    terminalChain: terminals.digest('hex'), release: publicRetail.policy }, null, 2));
} finally { history.close(); }
