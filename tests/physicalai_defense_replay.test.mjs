import assert from 'node:assert/strict';
import { once } from 'node:events';
import { get } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { createPhysicalaiDemoServer } from '../packages/replay2d/physicalai.mjs';

const enabled = process.env.SMARTSTORE_PHYSICALAI_EXPERIMENT === '1';
const playwright = process.env.SMARTSTORE_REPLAY_PLAYWRIGHT;

test('defense replay verifies video, overlays and local media access', {
  skip: !enabled && 'requires locally approved Scene041 experiment and source assets',
}, async t => {
  const server = createPhysicalaiDemoServer({ defense: true });
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  const data = await (await fetch(`${origin}/experiment.json`)).json();
  const [camera] = data.cameras;
  const route = camera.video_path;

  await t.test('ten media routes bind to pinned cameras and Ground Truth stays separate', () => {
    assert.equal(data.cameras.length, 10);
    assert.ok(data.cameras.every(c => c.video_path === `/media/scene041/${c.binding.camera_id}.mp4`));
    assert.equal(data.ground_truth_available, true);
    assert.equal(camera.frames[0].ground_truth.available, false);
    assert.equal(camera.frames[2].ground_truth.available, true);
    assert.ok(camera.frames[2].observation.boxes.every(box => Number.isFinite(box.score)));
    assert.ok(camera.frames[2].ground_truth.boxes.every(box => Object.keys(box).join(',') === 'values'));
    assert.equal(data.evaluation.policies[0].pooled.f1, 0.8202405288448775);
  });

  await t.test('video byte ranges and HEAD use a literal loopback allowlist', async () => {
    const head = await fetch(origin + route, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('accept-ranges'), 'bytes');
    assert.equal(head.headers.get('cross-origin-resource-policy'), 'same-origin');
    const total = Number(head.headers.get('content-length'));
    const partial = await fetch(origin + route, { headers: { Range: 'bytes=0-31' } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('content-range'), `bytes 0-31/${total}`);
    assert.equal((await partial.arrayBuffer()).byteLength, 32);
    const suffix = await fetch(origin + route, { headers: { Range: 'bytes=-7' } });
    assert.equal(suffix.status, 206);
    assert.equal(suffix.headers.get('content-range'), `bytes ${total-7}-${total-1}/${total}`);
    assert.equal((await suffix.arrayBuffer()).byteLength, 7);
    for (const range of ['bytes=0-1,3-4', 'bytes=-0', `bytes=${total}-`, 'bytes=10-9', 'bytes=0-99999999999999999999']) {
      const denied = await fetch(origin + route, { headers: { Range: range } });
      assert.equal(denied.status, 416, range);
    }
    const literal = (pathname, headers = {}) => new Promise((resolve, reject) => {
      get({ host: '127.0.0.1', port, path: pathname, headers }, response => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject);
    });
    for (const url of ['/datasets/raw/', '/media/scene041/camera_0371.mp4',
      '/media/scene041/../scene041/camera_0361.mp4', '/media/scene041/%63amera_0361.mp4',
      route+'?path=../../gt.jsonl', '/gt.jsonl']) {
      assert.equal(await literal(url), 404, url);
    }
    assert.equal(await literal(route, { Host: 'example.test' }), 403);
    assert.equal(await literal(route, { 'Sec-Fetch-Site': 'cross-site' }), 403);
    assert.equal((await fetch(origin + route, { method: 'POST' })).status, 405);
  });

  await t.test('Chrome aligns by decoded PTS and preserves box-only fallback', {
    skip: !playwright && 'requires local Playwright runtime',
  }, async t => {
    const { chromium } = createRequire(import.meta.url)(playwright);
    const browser = await chromium.launch({ channel: 'chrome' });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(origin);
    const aligned = async frame => page.waitForFunction(index =>
      document.getElementById('overlay').dataset.sourceFrame === String(index), frame);
    await aligned(0);
    assert.equal(await page.locator('#source-video').isVisible(), true);
    assert.equal(await page.locator('#image-format').textContent(), 'Mono video · 1920 × 1080');
    assert.equal(await page.locator('#evaluation-rows tr').first().locator('td').nth(5).textContent(), '82.02%');
    assert.match(await page.locator('#annotation-note').textContent(), /unavailable/);
    await page.locator('#seek').fill('123');
    await aligned(123);
    assert.equal(await page.locator('#pts-timebase').textContent(), '62976 × 1/15360 s');
    assert.equal(await page.locator('#overlay rect').count(), camera.frames[123].observation.boxes.length);
    await page.locator('#layer').selectOption('comparison');
    assert.equal(await page.locator('#overlay [data-layer="ground-truth"]').count(),
      camera.frames[123].ground_truth.boxes.length);
    assert.equal(await page.locator('#overlay [data-layer="prediction"]').count(),
      camera.frames[123].observation.boxes.length);
    const capture = process.env.SMARTSTORE_DEFENSE_CAPTURE;
    if (capture) await page.screenshot({ path: path.join(capture, 'defense-desktop.png'), fullPage: true });
    await page.locator('#layer').selectOption('ground-truth');
    assert.equal(await page.locator('#overlay [data-layer="prediction"]').count(), 0);
    await page.locator('#play').click();
    await page.waitForFunction(() => Number(document.getElementById('overlay').dataset.sourceFrame) > 123);
    await page.locator('#play').click();
    await page.locator('#camera').selectOption('camera_0370');
    await aligned(0);
    assert.match(await page.locator('#source-video').getAttribute('src'), /camera_0370\.mp4$/);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#seek').fill('299');
    await aligned(299);
    assert.equal(await page.locator('#source-pts').textContent(), '9.966667 s');
    assert.equal(await page.locator('#next').isDisabled(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    if (capture) await page.screenshot({ path: path.join(capture, 'defense-mobile.png'), fullPage: true });
    await page.locator('#backdrop').selectOption('boxes');
    assert.equal(await page.locator('#source-video').isVisible(), false);
    assert.equal(await page.locator('#image').isVisible(), true);
    await aligned(299);
  });
});
