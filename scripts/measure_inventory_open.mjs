// Reproduce a clean inventory launch without wiping OS caches or touching the user's Chrome profile.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';

const require = createRequire(import.meta.url);
const pw = process.env.SMARTSTORE_PLAYWRIGHT_MODULE || 'playwright';
const { chromium } = require(pw);
const digest = content => createHash('sha256').update(content).digest('hex');
const app = await startModernFrontend({ args: ['--public-inventory'], env: { ...process.env, SMARTSTORE_FRONTEND_PORT: '0' } });
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const sizes = [], samples = [], errors = [];
  let reference;
  for (let i = 0; i < 20; i++) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'vi-VN', reducedMotion: 'reduce' });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      page.on('pageerror', err => errors.push(err.name));
      page.on('console', msg => { if (msg.type() === 'error') errors.push('console error'); });
      page.on('request', req => {
        const u = new URL(req.url());
        if (['http:', 'https:'].includes(u.protocol) && u.origin !== new URL(app.url).origin) errors.push('external request');
      });
      const overview = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/inventory/v1/overview.json'));
      overview.catch(() => {});
      await page.goto(app.url);
      const response = await overview;
      assert.equal(response.status(), 200);
      const json = await response.json();
      assert.equal(json.dataset, 'set-c');
      await page.getByRole('heading', { name: 'Độ phủ tồn kho', exact: true }).waitFor();
      await page.locator('.iv-plot svg').first().waitFor();
      const timing = await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const time = performance.now();
        const nav = performance.getEntriesByType('navigation')[0];
        const assets = performance.getEntriesByType('resource');
        const scripts = assets.filter(a => a.name.includes('/app/assets/') && a.name.endsWith('.js'));
        const bytes = arr => arr.reduce((sum, r) => sum + r.encodedBodySize, 0);
        const api = assets.find(a => a.name.includes('/inventory/v1/overview.json?'));
        return { ms: time, responseMs: nav.responseStart, interactiveMs: nav.domInteractive,
          firstPaintMs: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
          overviewStartMs: api.startTime, overviewEndMs: api.responseEnd, scriptBytes: bytes(scripts),
          allResourceBytes: bytes(assets), scripts: scripts.length, spatial: scripts.some(s => s.name.includes('/spatial-')),
          text: document.querySelector('.iv').innerText };
      });
      const { text, scriptBytes, allResourceBytes, scripts, spatial, ...times } = timing;
      const actual = { text: digest(text), json: digest(JSON.stringify(json)), index: json.index };
      reference ??= actual;
      assert.deepEqual(actual, reference);
      sizes.push({ scriptBytes, allResourceBytes, scripts, spatial });
      samples.push(times);
    } finally { await context.close(); }
  }
  assert.deepEqual(errors, []);
  const metrics = {};
  for (const key of Object.keys(samples[0])) {
    const series = samples.map(s => s[key]).filter(Number.isFinite).sort((a, b) => a-b);
    if (!series.length) continue;
    const q = p => Math.round(series[Math.ceil(p*series.length)-1]*10)/10;
    metrics[key] = { n: series.length, p50: q(.5), p95: q(.95), max: q(1) };
  }
  const builds = ['frontend/dist/.vite/manifest.json','frontend/src/App.tsx','frontend/vite.config.ts','scripts/measure_inventory_open.mjs'];
  console.log(JSON.stringify({ schema: 'inventory.open.1', command: 'npm run retail:inventory:browser:open',
    chromium: browser.version(), playwright: require(pw+'/package.json').version, metrics, reference, errors,
    files: Object.fromEntries(builds.map(file => [file, digest(readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n','\n'))])),
    scope: 'Twenty new browser contexts, same Chrome process and loopback server, OS caches intact. Navigation start to verified Set C overview, SVG, fonts and two animation frames. Includes Playwright overhead. Encoded bytes from resource timing, excludes document. Measure separately from switching an existing selection.',
    sizes: Array.from(new Set(sizes.map(x => JSON.stringify(x))), x => JSON.parse(x)) },null,2));
} finally {
  await browser?.close();
  await stopModernFrontendServer(app.server);
}
