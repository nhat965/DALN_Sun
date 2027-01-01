// Measured on production assets and the immutable public indexes. Uses a private loopback listener.
import assert from 'node:assert/strict';
import { writeStudy } from './inventory_output.mjs';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { transferDates } from '../packages/dataset_manifest/inventory_nhi.mjs';
import { availableParallelism, cpus, totalmem } from 'node:os';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import { shiftDay } from '../packages/contracts/inventory_source.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';

const flags = process.argv.slice(2);
assert.ok(flags.length === 0 || flags.length === 1 && ['--serial','--inspections','--deliveries','--weekly'].includes(flags[0]),
  'Use --serial, --inspections, --deliveries, --weekly or no arguments');
const book = flags.includes('--weekly');
const inspections = flags.includes('--inspections');
const deliveries = flags.includes('--deliveries');
const serial = book || deliveries || inspections || flags.includes('--serial') || availableParallelism() < 2;
const start = performance.now(), cpu = process.cpuUsage();
const app = await startModernFrontend({ args: ['--public-inventory'], env: { ...process.env,
  SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_INVENTORY_SERIAL: serial ? '1' : '0' } });
const report = { version: 'inventory.http.11', host: { os: process.platform, node: process.version, cpu: cpus()[0].model,
  logicalProcessors: cpus().length, ram: totalmem() }, mode: 'real', dispatch: serial ? 'SERIAL' : 'BOUNDED_PARALLEL', bootMs: performance.now() - start,
  scope: 'Single-server loopback through body parse, sequential except contention. First call per group, OS caches intact. Uncached listings can reuse bounded same-store source rows. Cross-store batches rotate across four stores.',
  routes: {}, indexes: {}, requests: 0, bytes: 0, skipped: [] };
const memory = [], checksums = [];
const comparisons = new Set(['set-c', 'set-d']
  .filter(id => existsSync(join(defaultStudy(), 'alignment-' + id + '.json'))));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const summary = a => {
  const sorted = a.toSorted((x,y) => x-y);
  const percentile = p => sorted[Math.ceil(sorted.length*p)-1];
  return { n: a.length, p50: percentile(.5), p95: percentile(.95),
    p99: a.length >= 100 ? percentile(.99) : null, max: sorted.at(-1) };
};
const a = { dataset: 'set-a', store: '45', sku: '17', date: '2023-02-19' };
const shop = { dataset: 'test-shop', store: 'SHOP', date: '2023-04-23' };
const c = { dataset: 'set-c', store: 'STR-026', sku: 'PROD-0000116', date: '2024-10-28' };
const d = { dataset: 'set-d', store: 'STR-1006', sku: 'PROD-138995', date: '2026-03-21' };
const cycle = { dataset: 'bhagwati', store: 'BHAGWATI', sku: 'B01', date: '2022-10-31' };
const weekly = { dataset: 'set-a', store: '61', sku: '23', date: '2024-04-14' };
const pickup = { dataset: 'restockcheck', store: 'R032', sku: 'MK1E4LL/A', at: '2026-11-17T13:45:22Z' };
const hourly = { dataset: 'freshretailnet-lt', window: 'validation', store: '16', date: '2024-10-17', budget: '10' };
const busiest = { dataset: 'set-d', store: 'STR-1010', date: '2026-04-24' };
const name = route => inventoryBase + route + '.json';
const indexKey = q => q.dataset === 'tw-nhi' && transferDates.includes(q.date) ? 'tw-nhi-' + q.date : q.window ?? q.dataset;
const direct = createInventoryQuery(defaultStudy(), (route, error) => {
  console.error('Direct query failed', route, error);
});
async function request(route, query, payload) {
  const target = new URL(name(route) + '?' + new URLSearchParams(query), app.url);
  // Keep input order independent of the completion order of simultaneous HTTP requests.
  const position = checksums.push(null) - 1;
  const begin = performance.now();
  const response = await fetch(target, payload ? {
    method: 'POST', body: JSON.stringify(payload), headers: { 'Content-Type': 'application/json' },
  } : {});
  const body = await response.text();
  const result = JSON.parse(body);
  const ms = performance.now()-begin;
  assert.equal(response.status, 200, route + ' ' + result.code + ' ' + target.search);
  assert.equal(result.version, 'inventory.api.1');
  checksums[position] = hash(JSON.stringify([route, query, payload, body]));
  if (result.index) {
    const key = indexKey(query);
    report.indexes[key] ??= result.index;
    assert.equal(result.index, report.indexes[key]);
  }
  const bytes = Buffer.byteLength(body);
  report.requests++;
  report.bytes += bytes;
  memory.push(process.memoryUsage.rss());
  return { ms, bytes, data: result.data, revision: result.revision };
}
async function measure(label, route, params, n = 100, payload, verify) {
  const before = process.cpuUsage(), clock = performance.now();
  const cold = await request(route, params(0), payload);
  verify?.(cold, 0);
  const samples = [], sizes = [];
  for (let i = 1; i <= n; i++) {
    const r = await request(route, params(i), payload);
    verify?.(r, i);
    samples.push(r.ms);
    sizes.push(r.bytes);
    if (route === 'replay') {
      assert.equal(r.data.asOf, params(i).date);
      if (comparisons.has(params(i).dataset)) {
        const { comparison } = r.data.alignment;
        assert.equal(comparison.status, 'DIAGNOSTIC');
        assert.equal(comparison.snapshot, r.data.state.checksum);
        assert.ok(comparison.examples.every(row => row.day <= r.data.asOf));
      }
    }
    if (route === 'allocation') assert.equal(r.data.curve.length, Number(params(i).hour)-5);
    if (route === 'queue-comparison') {
      assert.equal(r.data.status, 'SIMULATION_ONLY');
      assert.equal(r.data.budget, params(i).budget);
      assert.equal(r.data.days.at(-1).date, params(i).date);
      assert.equal(r.data.changesPriority, false);
      assert.ok(r.data.view);
      const key = 'queue-' + params(i).dataset;
      report.indexes[key] ??= r.data.view;
      assert.equal(r.data.view, report.indexes[key]);
    }
    if (route === 'policy-comparison') {
      assert.equal(r.data.mode, 'POST_REVIEW');
      assert.equal(r.data.date, params(i).date);
      assert.ok(r.data.audit.rows.length <= 6 * r.data.budget);
      const credit = r.data.audit.rows.find(x => x.sku === 376 && x.onset === 14);
      if (r.data.budget === 10) assert.deepEqual(Object.keys(credit.calls), ['P0']);
    }
    if (label === 'C_stale_prior') {
      assert.equal(r.data.stale.prior.day, '2025-12-27');
      assert.equal(r.data.stale.snapshot, r.data.state.checksum);
      assert.equal(r.data.state.onHand, null);
      assert.equal(r.data.stale.imputed, false);
    }
    if (label === 'C_stale_group') {
      assert.equal(r.data.total, 18);
      assert.ok(r.data.items.every(r => r.onHand === null && r.ageDays === 114));
    }
    if (route === 'simulation') {
      assert.ok(cold.data.outputChecksum);
      assert.equal(r.data.outputChecksum, cold.data.outputChecksum);
    }
    if (route === 'inspection') {
      assert.equal(r.data.snapshot, cold.data.snapshot);
      assert.equal(r.data.budget, params(i).budget);
      assert.equal(r.data.review.selected.rank, cold.data.review.selected.rank);
    }
    if (route === 'pickup-replay') assert.equal(r.data.mode, 'AS_OF');
    if (route === 'intraday-replay' && params(i).session) {
      const { mode, session, scoreIndex, step } = r.data;
      assert.equal(mode, 'POST_REVIEW');
      assert.equal(scoreIndex, params(i).scoreIndex);
      assert.equal(session.rows.length, 61);
      assert.equal(session.rows[step].at, r.data.asOf);
      assert.equal(session.rows[40].result, 'HIT');
      assert.equal(session.rows[40].targetBalance, 0);
      assert.ok(!('decision' in r.data));
    } else if (route === 'intraday-replay') {
      const { timeline, state, mode, review, scenario, asOf } = r.data;
      assert.equal(mode, 'AS_OF');
      assert.equal(review, undefined);
      assert.equal(r.data.session, undefined);
      assert.equal(timeline.length, params(i).step + 1);
      assert.equal(timeline.at(-1).at, asOf);
      assert.equal(scenario.observedSnapshotChecksum, state.checksum);
      assert.ok(scenario.readAt <= asOf);
      assert.equal(r.data.scoreChanged, undefined);
      if (state.onHand > 0) assert.equal(r.data.scoreIndex ?? 'absent', params(i).scoreIndex);
      if (r.data.scoreIndex) {
        const key = 'risk-' + indexKey(params(i));
        report.indexes[key] ??= r.data.scoreIndex;
        assert.equal(report.indexes[key], r.data.scoreIndex);
      }
    }
    if (route === 'intraday-catalog' && transferDates.includes(params(i).date)) {
      const key = 'risk-' + indexKey(params(i));
      assert.equal(r.data.date, params(i).date);
      assert.equal(r.data.step, params(i).step);
      assert.ok(r.data.watch && r.data.scoreIndex);
      report.indexes[key] ??= r.data.scoreIndex;
      assert.equal(report.indexes[key], r.data.scoreIndex);
    }
    if (route === 'shelf-annotation') assert.equal(r.data.points.length, 4);
  }
  const spent = process.cpuUsage(before);
  report.routes[label] = { firstMs: cold.ms, ms: summary(samples), wireBytes: summary(sizes),
    elapsedMs: performance.now() - clock, processCpuMs: (spent.user + spent.system) / 1000 };
  console.log(label, 'p95', report.routes[label].ms.p95.toFixed(2));
  return cold;
}
async function measureWeeklyLedger() {
  report.version = 'inventory.http.weekly-ledger.1';
  report.scope = 'Sequential loopback on Test-shop. Each group includes a separate first call, then 100 timed requests with JSON parsing. Checksums and setup reads outside the timed interval. Warm OS caches.';
  for (const [caseName,sku,date,sales] of [['trade','A101554','2022-03-06',279],
    ['extra','A100303','2022-03-06',4],['end','A100303','2023-04-23',null]]) {
    const q = {dataset:'test-shop',store:'SHOP',sku,channel:'-',date};
    const {data:{state,predictions},revision} = await request('replay',q);
    const params = {...q,index:report.indexes[q.dataset],revision};
    const target = predictions.current.find(x=>x.horizon===1);
    assert.equal(Boolean(target),sales!==null);
    const scenario = {mode:'WEEKLY_LEDGER',assumeBook:true,snapshot:state.checksum,settings:{pack:1,safety:0,usablePercent:100},
      forecast:target?{index:predictions.checksum,model:target.model}:null};
    const {data:plan} = await measure(caseName+'_weekly_plan','simulation',()=>params,100,scenario,({data})=>{
      const {outputChecksum,...raw} = data;
      assert.equal(outputChecksum,evidenceChecksum(raw));
      assert.equal(data.observedSnapshotChecksum,state.checksum);
      assert.equal(data.mode,'AS_OF');
      assert.equal(data.orders.length,target?5:2);
      assert.equal(data.realOrders,false);
    });
    const compare={scenario,snapshot:state.checksum,inputChecksum:plan.inputChecksum,outputChecksum:plan.outputChecksum};
    let expected;
    await measure(caseName+'_weekly_review','simulation-review',()=>({...params,review:'1'}),100,compare,({data})=>{
      const {outputChecksum,...raw}=data;
      assert.equal(outputChecksum,evidenceChecksum(raw));
      expected??=outputChecksum;
      assert.equal(outputChecksum,expected);
      assert.equal(data.planChecksum,plan.outputChecksum);
      assert.equal(data.outcome.sales,sales);
      assert.equal(data.mode,'POST_REVIEW');
      assert.equal(data.results===null,sales===null);
    });
    report.routes[caseName+'_weekly_plan'].checksum=plan.outputChecksum;
    report.routes[caseName+'_weekly_review'].checksum=expected;
    assert.equal((await request('snapshot',params)).data.checksum,state.checksum);
  }
}
async function measureDeliveries() {
  report.version = 'inventory.http.deliveries.1';
  report.scope = 'Loopback, sequential, one first call then 100 measured calls per group, OS caches intact. Review recomputes the entire original plan. Includes JSON parsing, excludes independent digest checks and verification reads.';
  const cases = [
    ['C_week', { ...c, store:'STR-016', sku:'PROD-0000307', date:'2025-07-07', channel:'-' },
      { days:7,policy:'forecast',period:4,scenarios:['S0','B','C'],alternatives:{
        B:{policy:'forecast',leadTime:1},C:{policy:'forecast',leadTime:7},
      }}],
    ['D_no_sales', { dataset:'set-d',store:'STR-1198',sku:'PROD-159674',date:'2026-04-03',channel:'CH-1' },
      { days:7,dailyDemand:1 }],
    ['C_month', { ...c,channel:'-' }, { days:30,samples:100,variability:2 }],
    ['C_long', { ...c,channel:'-' }, { days:90,samples:300,variability:7 }],
  ];
  for (const [id,q,scenario] of cases) {
    const { data:plan, revision } = await measure(id+'_plan','simulation',()=>q,100,scenario);
    const { observedSnapshotChecksum:snapshot,inputChecksum,outputChecksum } = plan;
    const params = { ...q,revision,index:report.indexes[q.dataset],review:'1' };
    const expected = { scenario, snapshot, inputChecksum, outputChecksum };
    let review;
    await measure(id+'_review','simulation-review',()=>params,100,expected,({data})=>{
      const {outputChecksum:hash,...raw} = data;
      assert.equal(hash,evidenceChecksum(raw));
      review ??= hash;
      assert.equal(hash,review);
      assert.equal(data.snapshot,snapshot);
      assert.equal(data.planChecksum,outputChecksum);
      assert.equal(data.mode,'POST_REVIEW');
      assert.equal(data.coverage.expected,scenario.days);
      assert.equal(data.comparison !== null,data.complete);
      if (id==='D_no_sales') assert.equal(data.coverage.missing,7);
      if (id==='C_week') assert.deepEqual(data.comparison.trials.map(t=>t.recorded.metrics.lost),[0,0,2]);
    });
    const after = await request('snapshot',q);
    assert.equal(after.data.checksum,snapshot);
    report.routes[id+'_review'].reviewChecksum = review;
    report.routes[id+'_plan'].configuration = scenario;
  }
}
async function contention(crossStore = false) {
  const stores = ['STR-1010', 'STR-1198', 'STR-1006', 'STR-1044'];
  const elapsed = [], timer = performance.now(), cpuAtStart = process.cpuUsage();
  // Distinct store dates defeat the six-entry list cache. Include queueing in each client timing.
  for (let k = 0; k < 10; k++) {
    const batch = stores.map((store, j) => crossStore ? { ...busiest, store, date: shiftDay(busiest.date, -k) } :
      { ...busiest, date: shiftDay(busiest.date, -1-4*k-j) });
    const rows = await Promise.all(batch.map(params => request('overview', params)));
    rows.forEach(({ data, ms }, j) => {
      assert.equal(data.date, batch[j].date);
      assert.equal(data.store, batch[j].store);
      assert.ok(data.counts.products >= 2000);
      elapsed.push(ms);
    });
  }
  const usage = process.cpuUsage(cpuAtStart);
  const group = crossStore ? 'crossStore' : 'concurrent';
  report[group] = { label: crossStore ? 'D_4_stores' : 'D_4_concurrent_uncached',
    stores: crossStore ? stores : [busiest.store], clients: 4, batches: 10, ms: summary(elapsed),
    firstBatch: summary(elapsed.slice(0,4)), subsequentBatches: summary(elapsed.slice(4)),
    elapsedMs: performance.now()-timer, processCpuMs: (usage.user + usage.system)/1000 };
  console.log(group, report[group].ms.p95.toFixed(2));
}
// Unrelated stores outside recently held date ranges. Include every store once.
async function distinctStores() {
  const { stores } = (await request('stores', { dataset: 'set-d' })).data;
  const samples = [], date = '2026-01-19';
  const timer = performance.now(), cpuAtStart = process.cpuUsage();
  for (let i = 0; i < stores.length; i += 4) {
    const group = stores.slice(i, i+4);
    const results = await Promise.all(group.map(({ store }) => request('overview', { dataset: 'set-d', store, date })));
    results.forEach(({ data, ms }, j) => {
      assert.equal(data.store, group[j].store);
      assert.equal(data.date, date);
      samples.push(ms);
    });
  }
  const usage = process.cpuUsage(cpuAtStart);
  report.distinctStores = { clients: 4, date, stores: stores.length, ms: summary(samples),
    elapsedMs: performance.now()-timer, processCpuMs: (usage.user + usage.system)/1000 };
  console.log('distinctStores', report.distinctStores.ms.p95.toFixed(2));
}

async function measureInspections() {
  report.version = 'inventory.inspections.http.1';
  report.scope = 'Serial loopback through JSON parse. Separate first call per group, OS caches intact. ' +
    'Cycle each store once per step. All Set D stores on three Sundays with K=5,10,20. ' +
    'All Set C stores on four Sundays with K=10,5,20,10. The first Sunday is repeated once for warm-up. ' +
    'No SKU, review label or result is an input to a plan. Verify all checksums after stopping the request timer.';
  for (const dataset of ['set-d','set-c']) {
    const { data: { stores, index }, revision } = await request('stores', { dataset });
    assert.equal(stores.length, dataset === 'set-d' ? 40 : 29);
    const isD = dataset === 'set-d';
    const budgets = isD ? [5,10,20] : [10,5,20,10];
    const n = budgets.length * stores.length;
    const params = i => {
      const j = Math.max(0,i-1);
      const round = Math.floor(j / stores.length);
      return { dataset, store: stores[j%stores.length].store, revision, index, budget: budgets[round],
        date: shiftDay('2026-03-22', -7*round) };
    };
    const verify = ({ outputChecksum, ...data }) => assert.equal(outputChecksum, evidenceChecksum(data));
    if (isD) {
      const plans = [];
      await measure('D_rotation', 'queue-comparison', params, n, undefined, ({ data },i) => {
        const { view, ...rotation } = data;
        assert.ok(view);
        verify(rotation);
        plans.push({ ...params(i), comparison: rotation.outputChecksum });
      });
      await measure('D_priority', 'inspection-plan', i => plans[i], n, undefined, ({ data }, i) => {
        const q = plans[i];
        assert.equal(data.comparison,q.comparison);
        assert.equal(data.store,q.store);
        assert.equal(data.index,q.index);
        assert.equal(data.days.length,7);
        assert.equal(data.days.at(-1).date,q.date);
        assert.equal(data.budget,q.budget);
        assert.equal(data.status,'SIMULATION_ONLY');
        verify(data);
      });
    }
    await measure((isD ? 'D' : 'C') + '_followup', 'inspection-review', i => ({ ...params(i), review:1 }), n,
      undefined, ({ data },i) => {
        const q = params(i);
        assert.equal(data.mode,'POST_REVIEW');
        assert.equal(data.through,shiftDay(q.date,7));
        assert.equal(data.store,q.store);
        assert.equal(data.index,q.index);
        assert.equal(data.rows.length,Math.min(q.budget,data.due));
        assert.ok(data.rows.every((row,n) => row.rank === n+1 && row.days.length === 7 && row.check.status === 'OPEN'));
        verify(data);
      });
  }
}

async function measureCatalog() {
  const one = await measure('C_history', 'replay', i => ({ ...c, date: shiftDay(c.date,-i) }));
  await measure('D_interval_history', 'replay', i => ({ ...d, date: shiftDay(d.date,-i%8) }));
  await measure('VN2_weekly_history', 'replay', i => ({ ...a, date: shiftDay(a.date,-7*(i%40)) }));
  await measure('shop_weekly_history', 'replay', i => ({ ...shop, sku: 'A159343', date: shiftDay(shop.date, -7*i) }));
  await measure('shop_uncached', 'overview', i => ({ ...shop, date: shiftDay(shop.date, -7*i) }), 40);
  await measure('D_filter_cached', 'products', i => ({ ...busiest, page: 1+i%30, size: 15 }));
  await measure('D_store_day_uncached', 'overview', i => ({ ...busiest, date: shiftDay(busiest.date,-(i+1)) }), 40);
  await contention();
  await measure('C_inspection', 'inspection', i => ({ ...c, budget: [5,10,20][i%3] }));
  await measure('D_inspection', 'inspection', i => ({ ...d, budget: [5,10,20][i%3] }));
  await measure('D_balance_risk', 'replay', () => ({ dataset: 'set-d', store: 'STR-1222', sku: 'PROD-100805', date: '2026-04-02' }));
  const snapshot = (await request('snapshot', weekly)).data.checksum;
  await measure('VN2_simulation', 'simulation', () => weekly, 100, { mode: 'VN2', snapshot, review: false, percentile: 80 });
  const profile = (await request('delivery-profile', cycle)).data;
  await measure('Bhagwati_simulation', 'simulation', () => cycle, 100, {
    mode: 'CYCLE', snapshot: profile.snapshot, initial: 10, firstDelivery: 5, review: false,
  });
  await measure('RestockCheck_replay', 'pickup-replay', () => pickup);
  if (existsSync(join(defaultStudy(), 'tw-nhi.json'))) {
    const minute = { dataset: 'tw-nhi', date: '2020-03-28', sku: 'MASK-A' };
    const catalog = await measure('NHI_catalog', 'intraday-catalog', i => ({ ...minute, step: i%61, page: i+1 }));
    const first = await measure('NHI_replay', 'intraday-replay', i => ({ ...minute, store: 'TW-DB85B762D3F7DA',
      index: report.indexes['tw-nhi'], scoreIndex: catalog.data.scoreIndex ?? 'absent',
      step: (i+41)%61, stride: [1,5,15,30][i%4] }), 122);
    if (!first.data.score?.explanation) report.skipped.push('NHI_risk');
  } else report.skipped.push('NHI_replay');
  if (existsSync(join(defaultStudy(), 'apparel.json'))) {
    await measure('Apparel_replay', 'apparel-replay', () => ({
      dataset: 'apparel', date: '2026-08-18', sku: 'A-69734DB71B9115',
    }));
  } else report.skipped.push('Apparel_replay');
  if (existsSync(join(defaultStudy(), 'agrishelf.json'))) {
    await measure('AgriShelf_annotation', 'shelf-annotation', () => ({ dataset: 'agrishelf', sample: 'tray-apple' }));
  } else report.skipped.push('AgriShelf_annotation');
  await measure('LT_hourly', 'allocation', i => ({ ...hourly, hour: 6 + i % 13 }));
  await measure('simulation_3x100', 'simulation', () => c, 100,
    { policy: 'reorder', days: 21, samples: 100, variability: 2, scenarios: ['S0','S3','S9'] });
  await measure('spatial_synthetic', 'spatial-exercise', i => ({ inspect: i%2 }), 25);
  assert.equal((await request('replay', c)).data.state.checksum, one.data.state.checksum);
  await contention(true);
  await distinctStores();
  await measure('C_evidence', 'evidence', i => ({ ...c, date: shiftDay(c.date,-i) }));
  const stale = { dataset: 'set-c', store: 'STR-016', date: '2026-04-20' };
  await measure('C_stale_prior', 'replay', i => ({ ...stale, sku: 'PROD-0000310', date: shiftDay(stale.date,-i) }));
  await measure('C_stale_group', 'anomalies', i => ({ ...stale, lastSeen: '2025-12-27', page: 1+i%2 }));
  await measure('LT_paired_review', 'policy-comparison', i => ({ ...hourly, store: '358', week: '2024-10-14',
    date: '2024-10-19', budget: [5,10,20][i%3], review: '1' }));
  for (const [dataset, store] of [['set-c', 'STR-016'], ['set-d', 'STR-1006']]) {
    const label = 'queue-' + dataset;
    if (existsSync(join(defaultStudy(), label + '.json'))) {
      await measure(label, 'queue-comparison', i => ({
        dataset, store, date: shiftDay('2026-04-19', -7*(i%40)), budget: [5,10,20][i%3],
      }));
    } else report.skipped.push(label);
  }
  const phases = [];
  for (let phase = 0; phase < 8; phase++) {
    for (let i = 0; i < 125; i++) {
      const date = shiftDay(c.date, -i);
      const row = await request('replay', { ...c, date });
      assert.equal(row.data.mode, 'AS_OF');
      assert.equal(row.data.state.businessDate, date);
      assert.equal(row.data.review, undefined);
    }
    global.gc?.();
    const { heapUsed, rss, external } = process.memoryUsage();
    phases.push({ cumulative: (phase+1) * 125, heapUsed, rss, external });
  }
  report.longReplay = { source: 'set-c', repeatedDays: 125, phases, explicitGC: !!global.gc };
  report.beforeTransfer = { requests: report.requests, bytes: report.bytes, requestResponseSha256: hash(checksums.join('')) };
  if (transferDates.every(d => ['tw-nhi','risk-tw-nhi'].every(k =>
      existsSync(join(defaultStudy(), 'nhi-'+d, 'study', k+'.json'))))) {
    const minute = { dataset: 'tw-nhi', sku: 'MASK-C' };
    const date = '2020-04-25';
    // Switch partitions on every request. This includes checking the backing SQLite hashes.
    await measure('NHI_switch_morning', 'intraday-catalog', i => ({
      ...minute, date: transferDates[i % transferDates.length], step: i % 61,
    }), 35);
    const key = indexKey({ ...minute, date });
    const cut = { ...minute, date, store: 'TW-24F48F0D58430B', index: report.indexes[key],
      scoreIndex: report.indexes['risk-'+key] };
    await measure('NHI_April_as_of', 'intraday-replay', i => ({ ...cut, step: i % 61 }), 122);
    await measure('NHI_April_session', 'intraday-replay', i => ({ ...cut, step: i % 61, review: 1, session: 1 }), 122);
  } else report.skipped.push('NHI_transfer');
  report.beforeCommercial = { requests: report.requests, bytes: report.bytes, requestResponseSha256: hash(checksums.join('')) };
  if (existsSync(join(defaultStudy(), 'cgc-primary.json'))) {
    const scopes = i => ({ dataset: 'cgc-primary', region: ['CA-MB','CA-SK','CA-AB','CA-BC'][i % 4],
      week: i ? (i-1) % 52 + 1 : 20, combined: i === 104 ? 1 : 0, review: 1 });
    const selections = [];
    await measure('CGC_catalog', 'commercial-catalog', scopes, 104, undefined, ({ data, revision }, i) => {
      assert.equal(data.mode, 'POST_REVIEW');
      assert.equal(data.items.length, 15);
      const { commodity, snapshot } = data.items[i ? i%15 : 14];
      selections.push({ ...scopes(i), commodity, snapshot, revision, index: report.indexes['cgc-primary'] });
    });
    await measure('CGC_replay', 'commercial-replay', i => selections[i], 104, undefined, ({ data }, i) => {
      const q = selections[i];
      assert.equal(data.mode, 'POST_REVIEW');
      assert.equal(data.state.checksum, q.snapshot);
      assert.equal(data.history.length, q.week);
      assert.equal(data.history.at(-1).combined, !!q.combined);
      assert.equal(data.state.storeId, null);
      assert.equal(data.state.knownSales, null);
      assert.equal(!!data.scenario, data.state.ledger.unexplainedNetFlow !== null);
      if (data.scenario) assert.equal(data.scenario.observedSnapshotChecksum, q.snapshot);
    });
  } else report.skipped.push('CGC_archive');
  // Separate in-process cache sample, no substitution for the end-to-end HTTP measurements.
  for (let i = 0; i < 10; i++) {
    for (const route of ['overview','products','anomalies','work-queue']) {
      const q = { dataset: 'set-c', store: c.store, date: shiftDay(c.date, -i) };
      const response = direct.query(name(route), new URLSearchParams(q).toString());
      assert.equal(response.status, 200, route + ' ' + q.date + ' ' + response.body.code);
    }
  }
  const cache = direct.stats();
  assert.deepEqual(cache, { hits: 30, misses: 10, cacheEntries: 6 });
  report.lookupCache = { ...cache, rate: cache.hits / (cache.hits + cache.misses),
    pattern: '10 unique Set C store-days, four consecutive listing endpoints each, separate in-process test' };
}

try {
  if (book) await measureWeeklyLedger();
  else if (deliveries) await measureDeliveries();
  else if (inspections) await measureInspections();
  else await measureCatalog();
  const spent = process.cpuUsage(cpu);
  report.process = { seconds: (performance.now()-start)/1000, cpuSeconds: (spent.user+spent.system)/1e6,
    meanSampledRss: Math.round(memory.reduce((s, x) => s+x, 0)/memory.length), rssSamples: memory.length,
    peakRss: process.resourceUsage().maxRSS*1024 };
  assert.equal(report.requests, checksums.length);
  assert.ok(checksums.every(Boolean));
  report.requestResponseSha256 = hash(checksums.join(''));
  report.serverCounters = app.server.inventoryStats();
  if (!serial) assert.ok(report.serverCounters.offloaded > 0, 'Concurrent worker unavailable');
  writeStudy(book ? 'http-weekly' : deliveries ? 'http-deliveries' : inspections ? 'http-inspections' : serial ? 'http-metrics-serial' : 'http-metrics', report);
  console.log(report.requests, report.process);
} finally {
  direct.close();
  await stopModernFrontendServer(app.server);
}
