// Long production-browser replay. Revisit the exact same cutoffs without a refresh.
// The explicit collection checkpoints measure retained objects, not peak browser RSS.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';

const require = createRequire(import.meta.url);
const pw = process.env.SMARTSTORE_PLAYWRIGHT_MODULE || 'playwright';
const { chromium } = require(pw);
const profile = process.argv.includes('--profile');
const base = '2023-12-31', length = 175, repeats = profile ? 8 : 4;
const selection = { dataset: 'set-c', store: 'STR-006', sku: 'PROD-0000202', date: base, tab: 'replay' };
const dateAt = step => new Date(Date.parse(base) + 86400000 * step).toISOString().slice(0, 10);
const formatDay = date => date.split('-').reverse().join('/');
const number = x => x === null ? '—' : x.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
const sha = value => createHash('sha256').update(value).digest('hex');
// Only release counts by V8 type. Snapshots can contain full application data
// and are deliberately discarded in-process without writing them to disk.
async function retained(cdp) {
  const chunks = [];
  const receive = ({ chunk }) => chunks.push(chunk);
  cdp.on('HeapProfiler.addHeapSnapshotChunk', receive);
  try {
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  } finally {
    cdp.off('HeapProfiler.addHeapSnapshotChunk', receive);
  }
  const { nodes, strings, snapshot: { meta } } = JSON.parse(chunks.join(''));
  const fields = meta.node_fields;
  const type = fields.indexOf('type'), size = fields.indexOf('self_size'), name = fields.indexOf('name');
  assert.ok(Math.min(type, size, name) >= 0);
  const groups = {};
  let replayQueryHashes = 0;
  for (let i = 0; i < nodes.length; i += fields.length) {
    const key = meta.node_types[type][nodes[i+type]];
    const row = groups[key] ??= { count: 0, selfBytes: 0 };
    row.count++;
    row.selfBytes += nodes[i+size];
    // TanStack's query hashes are plain JSON strings. This is a proxy for
    // keyed data retained in V8, independent of URL entries in network logs.
    if (key === 'string' && strings[nodes[i+name]].startsWith('["inventory-v1","replay","')) replayQueryHashes++;
  }
  return { groups, replayQueryHashes };
}
const stats = values => {
  const sorted = values.toSorted((a, b) => a - b);
  const q = p => Math.round(10*sorted[Math.ceil(sorted.length*p)-1])/10;
  return { n: values.length, p50: q(.5), p95: q(.95), p99: q(.99), max: q(1) };
};
const launch = { args: ['--public-inventory'], env: { ...process.env, SMARTSTORE_FRONTEND_PORT: '0' } };
const app = await startModernFrontend(launch);
let browser;
try {
  const url = new URL(app.url);
  for (const [k, v] of Object.entries(selection)) url.searchParams.set('iv.' + k, v);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'vi-VN', reducedMotion: 'reduce' });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  page.setDefaultTimeout(7000);
  const errors = [], samples = [], passes = [], requestTimes = new WeakMap();
  const iv = page.locator('.iv');
  const seek = iv.getByLabel('Đến kỳ', { exact: true });
  const control = name => iv.locator('.iv-replay').getByRole('button', { name, exact: true });
  let requests = 0, source, digest;
  const replay = u => u.pathname === '/retail/inventory/v1/replay.json';
  page.on('request', req => {
    const u = new URL(req.url());
    if (['http:', 'https:'].includes(u.protocol) && u.origin !== url.origin) errors.push('unexpected origin');
    if (replay(u)) {
      requests++;
      requestTimes.set(req, performance.now());
      if (u.searchParams.has('review')) errors.push('review requested');
    }
  });
  page.on('pageerror', e => errors.push(e.name));
  page.on('console', m => { if (m.type() === 'error') errors.push('console error'); });
  async function memory(pass, count) {
    await cdp.send('HeapProfiler.collectGarbage');
    const { usedSize, embedderHeapUsedSize, backingStorageSize } = await cdp.send('Runtime.getHeapUsage');
    const dom = await cdp.send('Memory.getDOMCounters');
    samples.push({ pass, count, day: dateAt(count-1), usedSize, embedderHeapUsedSize, backingStorageSize, ...dom });
    console.error(pass, count, usedSize, dom.nodes, dom.jsEventListeners);
  }
  const started = performance.now();
  for (let pass = 1; pass <= repeats; pass++) {
    const sequence = createHash('sha256'), timings = [], intervals = [];
    let previous;
    for (let step = 0; step < length; step++) {
      const day = dateAt(step);
      const ready = page.waitForResponse(res => replay(new URL(res.url())), { timeout: 12000 });
      // An action can fail before Playwright emits a response. Always observe the
      // promise now and propagate the original rejection on await below.
      ready.catch(() => {});
      if (!step) {
        if (pass === 1) await page.goto(url.href);
        else await seek.press('Home');
      } else if (step === 1) {
        await iv.getByRole('combobox', { name: 'Tốc độ', exact: true }).selectOption('4');
        await control('Phát lại').click();
      }
      const response = await ready.catch(async error => {
        console.error('Stopped', { pass, step, day, requests, errors }, (await iv.innerText()).slice(0, 970));
        throw error;
      });
      const t = requestTimes.get(response.request());
      assert.ok(Number.isFinite(t));
      if (step >= 2) intervals.push(t-previous);
      previous = t;
      assert.equal(response.status(), 200);
      assert.equal(new URL(response.url()).searchParams.get('date'), day);
      const { index, data } = await response.json();
      source ??= index;
      assert.equal(index, source);
      assert.equal(data.mode, 'AS_OF');
      assert.equal(data.review, undefined);
      assert.equal(data.state.businessDate, day);
      assert.equal(data.state.knownAt, day);
      assert.equal(data.state.storeId, selection.store);
      assert.equal(data.state.productId, selection.sku);
      assert.ok(data.history.every(r => r.day <= day));
      assert.ok(data.predictions.timeline.every(r => r.day <= day));
      sequence.update(JSON.stringify(data));
      const cell = iv.locator('.iv-plot tbody tr:last-child').first();
      await cell.getByText(formatDay(day), { exact: true }).waitFor({ state: 'attached' });
      await iv.locator('.iv-plot svg').first().waitFor();
      const painted = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
        const values = sel => [...document.querySelectorAll(sel)].map(node => node.textContent);
        resolve({ numbers: values('.iv-detail-stats b'), day: values('.iv-plot tbody tr:last-child th')[0],
          url: new URL(location.href).searchParams.get('iv.date'), post: !!document.querySelector('.iv input[type=checkbox]:checked') });
      }))));
      const { onHand, knownSales, knownReturns, ledger } = data.state;
      assert.deepEqual(painted.numbers, [onHand, knownSales, knownReturns, ledger.observedDelta, ledger.unexplainedNetFlow].map(number));
      assert.deepEqual([painted.day, painted.url, painted.post], [formatDay(day), day, false]);
      if (step >= 2) timings.push(performance.now()-t);
      if (step === length-1) await control('Tạm dừng').click();
      if ((step+1)%35 === 0) await memory(pass, step+1);
    }
    const computed = sequence.digest('hex');
    digest ??= computed;
    assert.equal(computed, digest);
    const heap = profile ? await retained(cdp) : undefined;
    passes.push({ pass, sha256: computed, intervalsMs: stats(intervals), requestToDisplayMs: stats(timings), heap });
  }
  assert.equal(requests, repeats*length);
  assert.deepEqual(errors, []);
  const sources = ['scripts/measure_inventory_replay.mjs','frontend/src/intelligence/inventory/ProductHistory.tsx',
    'frontend/src/intelligence/inventory/InventoryTwin.tsx',
    'frontend/src/intelligence/inventory/contract.ts','frontend/src/intelligence/inventory/InventoryPlot.tsx'];
  console.log(JSON.stringify({ schema: 'inventory.browser-replay.1', status: 'MEASURED', selection, last: dateAt(length-1),
    speed: 4, profile, repeatedDays: length, passes, samples, requests, errors, source, browser: browser.version(),
    playwright: require(pw + '/package.json').version, seconds: (performance.now()-started)/1000,
    implementations: Object.fromEntries(sources.map(name => [name, sha(readFileSync(new URL('../' + name, import.meta.url),
      'utf8').replaceAll('\r\n', '\n'))])),
    method: 'One tab, production build, real play and pause and keyboard Home. All response bodies hashed in order. Compare the five rendered values, URL, and plot to each selected close. Time from Playwright request event through two animation frames after the data and SVG are present. Exclude opening and first step. Explicit GC every 35 days affects cadence.',
    limitations: 'CDP main-target JavaScript and DOM counters after forced collection. Excludes GPU and OS caches. Same dates revisited after query expiry. Finite stress sample, no guarantee for arbitrary sessions.' }, null, 2));
} finally {
  await browser?.close();
  await stopModernFrontendServer(app.server);
}
