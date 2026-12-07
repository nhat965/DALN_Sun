import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';

const playwright = process.env.SMARTSTORE_REPLAY_PLAYWRIGHT;
const capture = process.env.SMARTSTORE_COMMERCE_CAPTURE;

test('Chrome commerce views render only within simulation on desktop and mobile', {
  skip: !playwright && 'requires a local Playwright runtime',
}, async context => {
  const { chromium } = createRequire(import.meta.url)(playwright);
  const browser = await chromium.launch({ channel: 'chrome' });
  context.after(() => browser.close());
  const server = createRetailProductServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;

  for (const [device, width, height] of [['desktop', 1440, 960], ['mobile', 390, 844]]) {
    await context.test(device, async current => {
      const page = await browser.newPage({ viewport: { width, height }, isMobile: device === 'mobile', hasTouch: device === 'mobile' });
      current.after(() => page.close());
      const errors = [];
      let commerceRequests = 0;
      page.on('request', request => { if (request.url().endsWith('/product/commerce.json')) commerceRequests++; });
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()); });

      await page.goto(`${origin}/product/#research`);
      await page.locator('#research').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#commerce-content').isVisible(), false);
      await page.locator('[data-view="pilot"]').click();
      await page.locator('#readiness-items').waitFor({ state: 'visible' });
      assert.equal(commerceRequests, 0);
      assert.equal(await page.locator('#commerce-content').isVisible(), false);

      await page.locator('[data-view="simulation"]').click();
      await page.locator('#commerce-content').waitFor({ state: 'visible' });
      assert.equal(commerceRequests, 1);
      assert.equal(await page.locator('.badge').textContent(), 'SIMULATED_DATA');
      assert.match(await page.locator('#commerce-scope').textContent(), /28 ngày.*UTC/u);
      assert.match(await page.locator('#sales-kpis').textContent(), /6\.912\.000/u);
      assert.match(await page.locator('#sales-kpis').textContent(), /161\.000/u);
      assert.equal(await page.locator('#sales-daily tbody tr').count(), 28);
      assert.equal(await page.locator('#sales-products tbody tr').count(), 6);
      await page.locator('[data-sales-day="2026-01-08"] title').waitFor({ state: 'attached' });
      await page.locator('a[href="#sales"]').click();
      if (capture) await page.screenshot({ path: path.join(capture, `${device}-sales.png`) });

      const honey = page.locator('#inventory-table tbody tr').filter({ hasText: 'VN-MAT-01' });
      assert.deepEqual((await honey.locator('td').allTextContents()).slice(1), ['0', '5', '3', '2', 'Hết hàng']);
      await page.locator('#inventory-select').selectOption('VN-MAT-01');
      assert.match(await page.locator('#inventory-history tbody tr').last().textContent(), /Đặt hàng.*incoming-28-a/su);
      await page.locator('#forecast-model').selectOption('seasonal-naive');
      assert.equal(await page.locator('#forecast-predictions tbody tr').count(), 7);
      assert.equal(await page.locator('#forecast-table tbody tr').count(), 3);
      assert.match(await page.locator('#forecast-scope').textContent(), /21.*7.*trước ngày đó/su);
      assert.equal(await page.locator('#commerce-zones tbody tr').count(), 3);
      assert.equal(await page.locator('#commerce-comparison tbody tr').count(), 2);
      assert.equal(await page.locator('[data-commerce-insight]').count(), 5);
      await page.locator('a[href="#forecast"]').click();
      if (capture) await page.screenshot({ path: path.join(capture, `${device}-forecast.png`) });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      assert.deepEqual(errors, []);
    });
  }
});
