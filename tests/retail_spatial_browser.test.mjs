import assert from 'node:assert/strict';
import { mkdtemp, rmdir, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';

const playwright = process.env.SMARTSTORE_REPLAY_PLAYWRIGHT;
const capture = process.env.SMARTSTORE_SPATIAL_CAPTURE;

test('Chrome coordinates the Site03 map, PTS and both verified camera images', {
  skip: (!playwright || process.env.SMARTSTORE_RETAIL_EVIDENCE !== '1') && 'requires Chrome and accepted local Site03 artifacts',
}, async context => {
  const { chromium } = createRequire(import.meta.url)(playwright);
  const browser = await chromium.launch({ channel: 'chrome' });
  context.after(() => browser.close());
  const started = performance.now();
  const server = createRetailProductServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const resources = { server_start_ms: performance.now() - started, tests_and_server_rss_bytes: process.memoryUsage().rss, devices: [] };

  for (const [device, width, height] of [['desktop', 1440, 1000], ['mobile', 390, 844]]) {
    await context.test(device, async current => {
      const page = await browser.newPage({ viewport: { width, height }, isMobile: device === 'mobile', hasTouch: device === 'mobile' });
      current.after(() => page.close());
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Performance.enable');
      const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()); });
      await page.goto(`${origin}/twin/`);
      await page.locator('#workspace').waitFor({ state: 'visible' });
      const map = page.locator('#twin-map');
      const views = page.locator('#camera-feeds article');
      assert.equal(await views.count(), 2);
      for (const view of await views.all()) await view.locator('img').waitFor({ state: 'visible' });
      assert.equal(await map.locator('[data-camera-id]').count(), 2);
      assert.equal(await map.locator('[data-coordinate-extent]').count(), 1);

      await page.locator('#seek').fill('95');
      await page.locator('#track-select').selectOption('T07');
      const box = page.locator('#camera-feeds article[data-camera-id="C0001056_v2"] rect[data-track-id="T07"]');
      await box.waitFor({ state: 'visible' });
      assert.equal(await map.locator('[data-current-point][data-track-id="T07"]').count(), 0);
      assert.match(await page.locator('#track-status').textContent(), /Thiếu vị trí/u);
      assert.match(await page.locator('#readout').textContent(), /95.*6,333/u);
      for (const view of await views.all()) {
        assert.equal(await view.getAttribute('data-frame-index'), '95');
        const image = view.locator('img');
        await image.waitFor({ state: 'visible' });
        assert.match(await image.getAttribute('src'), /frame-000096\.jpg$/u);
        assert.deepEqual(await image.evaluate(img => [img.naturalWidth, img.naturalHeight]), [896, 672]);
      }
      await page.locator('#heat-toggle').check();
      assert.ok(await map.locator('[data-heat-cell]').count() > 0);
      await page.locator('#view-oblique').click();
      assert.equal(await page.locator('#view-oblique').getAttribute('aria-pressed'), 'true');
      const beforeOrbit = await map.locator('[data-coordinate-extent]').getAttribute('points');
      await map.focus();
      await page.keyboard.press('e');
      assert.notEqual(await map.locator('[data-coordinate-extent]').getAttribute('points'), beforeOrbit);
      await page.locator('#zoom-in').click();
      await page.locator('#pan-right').click();
      await page.locator('#reset-view').click();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      if (capture) await page.screenshot({ path: path.join(capture, `${device}-twin.png`), fullPage: true });

      await page.locator('#seek').fill('40');
      const initial = await metrics();
      const start = performance.now();
      await page.locator('#play').click();
      await page.waitForFunction(() => Number(document.querySelector('#seek').value) >= 56);
      await page.locator('#play').click();
      const seconds = (performance.now() - start) / 1000;
      const frames = Number(await page.locator('#seek').inputValue()) - 40;
      const end = await metrics();
      resources.devices.push({ device, playback_sample_wall_seconds: seconds, playback_cursor_advances: frames,
        cursor_advances_per_second: frames / seconds, chromium_task_seconds: end.TaskDuration - initial.TaskDuration,
        chromium_js_heap_bytes_sampled: end.JSHeapUsedSize });
      assert.deepEqual(errors, []);
    });
  }
  await context.test('playback scales source PTS and owns a single timer across rate changes', async current => {
    const page = await browser.newPage();
    current.after(() => page.close());
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(1000);
    await page.goto(`${origin}/twin/`);
    await page.locator('#workspace').waitFor({ state: 'visible' });
    const play = page.locator('#play');
    const rate = page.getByLabel('Tốc độ');
    const seek = page.locator('#seek');
    const click = locator => locator.evaluate(button => button.click());
    const seekTo = value => seek.evaluate((input, position) => {
      input.value = position;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
    const expectFrame = async expected => {
      assert.equal(await seek.inputValue(), String(expected));
      assert.equal(await page.locator('#twin-map').getAttribute('data-frame-index'), String(expected));
      for (const view of await page.locator('#camera-feeds article').all()) {
        assert.equal(await view.getAttribute('data-frame-index'), String(expected));
      }
    };

    assert.equal(await rate.inputValue(), '1');
    await click(play);
    await page.clock.runFor(65);
    await expectFrame(0);
    await page.clock.runFor(3);
    await expectFrame(1);
    assert.match(await page.locator('#readout').textContent(), /Khung 1 · PTS 0,0667 giây/u);

    await rate.selectOption('0.5');
    await page.clock.runFor(132);
    await expectFrame(1);
    await page.clock.runFor(3);
    await expectFrame(2);
    await rate.selectOption('2');
    await page.clock.runFor(32);
    await expectFrame(2);
    await page.clock.runFor(3);
    await expectFrame(3);
    await page.clock.runFor(33);
    await expectFrame(4);
    await click(play);
    await page.clock.runFor(150);
    await expectFrame(4);

    await click(play);
    await seekTo(95);
    await page.clock.runFor(150);
    await expectFrame(95);
    await click(play);
    await click(page.locator('#frame-next'));
    await page.clock.runFor(150);
    await expectFrame(96);

    await seekTo(98);
    await click(play);
    await page.clock.runFor(35);
    await expectFrame(99);
    assert.equal(await play.textContent(), 'Phát');
    assert.ok(await page.locator('#frame-next').isDisabled());
    await page.clock.runFor(150);
    await expectFrame(99);
    await click(play);
    await expectFrame(0);
    assert.equal(await rate.inputValue(), '2');
    await page.clock.runFor(35);
    await expectFrame(1);
  });
  await context.test('unavailable Site03 retains working links to product modes', async current => {
    const emptyRoot = await mkdtemp(path.join(tmpdir(), 'smartstore-twin-browser-'));
    current.after(() => rmdir(emptyRoot));
    const emptyServer = createRetailProductServer(emptyRoot).listen(0, '127.0.0.1');
    await once(emptyServer, 'listening');
    current.after(() => new Promise(resolve => emptyServer.close(resolve)));
    const page = await browser.newPage();
    current.after(() => page.close());
    await page.goto(`http://127.0.0.1:${emptyServer.address().port}/twin/`);
    await page.locator('#related-views').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#workspace').isVisible(), false);
    await page.locator('#related-views a[href="/product/#research"]').click();
    await page.locator('#research').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#site03-links').isVisible(), false);
  });
  if (capture) await writeFile(path.join(capture, 'browser-resources.json'), `${JSON.stringify(resources, null, 2)}\n`, { flag: 'wx' });
});
