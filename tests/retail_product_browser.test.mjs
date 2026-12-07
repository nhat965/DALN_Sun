import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';

const playwright = process.env.SMARTSTORE_REPLAY_PLAYWRIGHT;
const capture = process.env.SMARTSTORE_PRODUCT_CAPTURE;

test('Chrome renders independent SmartStore modes on desktop and mobile', {
  skip: !playwright && 'requires the existing local Playwright runtime',
}, async context => {
  const server = createRetailProductServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const research = await fetch(`${origin}/product/research.json`).then(response => response.json());
  if (process.env.SMARTSTORE_RETAIL_EVIDENCE === '1') {
    assert.equal(research.site03.status, 'AVAILABLE');
    assert.equal(research.scene041.status, 'AVAILABLE');
    assert.equal(research.scene041.metrics.annotatedFrames, 2980);
    assert.equal(research.scene041.metrics.totalFrames, 3000);
    assert.equal(research.scene041.metrics.tp, 15448);
  }
  const { chromium } = createRequire(import.meta.url)(playwright);
  const browser = await chromium.launch({ channel: 'chrome' });
  context.after(() => browser.close());

  for (const [device, width, height] of [['desktop', 1440, 960], ['mobile', 390, 844]]) {
    await context.test(device, async current => {
      const page = await browser.newPage({ viewport: { width, height }, isMobile: device === 'mobile', hasTouch: device === 'mobile' });
      current.after(() => page.close());
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()); });
      await page.goto(`${origin}/product/`);
      await page.locator('#simulation-content').waitFor({ state: 'visible' });
      assert.equal(await page.locator('.badge').textContent(), 'SIMULATED_DATA');
      assert.equal(await page.locator('#kpis').getByText('Lượt ghé khu vực', { exact: true }).count(), 1);
      assert.equal(await page.locator('[data-heat-cell]').count(), 13);
      assert.equal(await page.locator('#zone-table tbody tr').count(), 6);
      assert.equal(await page.locator('#flow-matrix tbody tr').count(), 6);
      assert.equal(await page.locator('#insight-list article').count(), 5);
      const engagement = await page.locator('#zone-table tbody tr td:last-child').allTextContents();
      assert.deepEqual(engagement.map(value => Number(value.replace(/[^0-9]/g, ''))), [100, 100, 75, 25, 100, 100]);
      assert.ok(engagement.every(value => value.includes('%')));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      if (capture) await page.screenshot({ path: path.join(capture, `${device}.png`) });

      await page.locator('#floor-layer').selectOption('journey');
      await page.locator('#journey-select').selectOption('3');
      assert.equal(await page.locator('[data-journey="sim-D"]').count(), 1);
      await page.locator('#journey-visits summary').click();
      assert.equal(await page.locator('#visit-table tbody tr').count(), 5);
      await page.locator('#floor-layer').selectOption('flow');
      await page.locator('#flow-select').selectOption('entrance');
      assert.equal(await page.locator('[data-flow="entrance:product-featured"]').count(), 1);
      await page.locator('#floor-layer').selectOption('cell-flow');
      assert.equal(await page.locator('[data-cell-flow]').count(), 14);
      await page.locator('#occupancy-select').selectOption('checkout');
      assert.match(await page.locator('#occupancy-summary').textContent(), /3.*17/s);
      assert.equal(await page.locator('#occupancy-table tbody tr').count(), 17);

      await page.locator('[data-view="research"]').click();
      await page.locator('#research').waitFor({ state: 'visible' });
      assert.equal(await page.locator('.badge').textContent(), 'RESEARCH');
      assert.equal(await page.locator('#simulation').isVisible(), false);
      if (research.scene041.status === 'AVAILABLE') {
        await page.locator('#research-metrics').waitFor({ state: 'visible' });
        assert.equal(await page.locator('#research-metrics tbody tr').count(), 7);
      }
      if (research.site03.status === 'AVAILABLE') {
        const link = page.locator('#research a[href="/research/"]');
        await link.waitFor({ state: 'visible' });
        await link.click();
        await page.locator('#overview').waitFor({ state: 'visible' });
        assert.equal(await page.locator('#camera option').count(), 2);
        await page.locator('a[href="/replay/"]').click();
        const cameraImage = page.locator('#cameras image').first();
        await cameraImage.waitFor({ state: 'visible' });
        const image = await page.request.get(`${origin}/replay/${await cameraImage.getAttribute('href')}`);
        assert.equal(image.status(), 200);
        assert.equal(image.headers()['content-type'], 'image/jpeg');
        await page.goto(`${origin}/product/#research`);
      }

      await page.locator('[data-view="pilot"]').click();
      await page.locator('#pilot').waitFor({ state: 'visible' });
      assert.equal(await page.locator('.badge').textContent(), 'RETAIL_PILOT');
      await page.locator('#readiness-items dt').first().waitFor({ state: 'visible' });
      assert.equal(await page.locator('#readiness-items dt').count(), 5);
      assert.equal(await page.locator('#simulation').isVisible(), false);
      assert.equal(await page.locator('#research').isVisible(), false);
      assert.deepEqual(errors, []);
    });
  }
});
