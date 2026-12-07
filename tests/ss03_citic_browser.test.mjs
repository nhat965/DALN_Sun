import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';

const playwright = process.env.SMARTSTORE_REPLAY_PLAYWRIGHT;
const root = process.env.SMARTSTORE_SS03_DATA;
const evidence = process.env.SMARTSTORE_SS03_CAPTURE;

test('modern Digital Twin presents the same native PTS for video, predictions and map', {
  skip: !(playwright && root) && 'set local Playwright and qualified CITIC data paths',
}, async context => {
  const app = await startModernFrontend({ args: [], env: { SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_DATA_ROOT: root } });
  context.after(() => stopModernFrontendServer(app.server));
  const { chromium } = createRequire(import.meta.url)(playwright);
  const browser = await chromium.launch({ channel: 'chrome' });
  context.after(() => browser.close());
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
  desktop.setDefaultTimeout(10000);
  const errors = [];
  desktop.on('pageerror', error => errors.push(error.message));
  const capture = (page, filename, options) => evidence ? page.screenshot({ path: path.join(evidence, `${filename}.png`), ...options }) : undefined;
  const verifyFrame = async (page, index) => {
    const current = page.locator(`.sc-citic-panels[data-frame="${index}"]`);
    await current.waitFor();
    const pts = Number(await current.getAttribute('data-pts'));
    const actual = Number(await current.getAttribute('data-media-time'));
    assert.equal(pts, index * 512);
    assert.ok(Math.abs(actual * 12800 - pts) <= .5);
    assert.equal(await page.locator('svg[aria-label="Phát hiện AI"]').getAttribute('data-frame'), String(index));
    assert.equal(await page.locator('.sc-research-map > svg').getAttribute('data-frame'), String(index));
    console.info('frame=%d pts=%d presented=%s s delta=%s ticks', index, pts, actual, Math.abs(actual * 12800 - pts));
  };
  const seek = async (page, index) => {
    await page.getByRole('slider', { name: 'Mốc bản ghi CITIC' }).evaluate((input, frame) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(frame * .04));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, index);
    await verifyFrame(page, index);
  };

  console.info('Chrome %s desktop 1440×960 · %s', browser.version(), app.url);
  await desktop.goto(app.url);
  await desktop.getByLabel('Nguồn dữ liệu', { exact: true }).selectOption('RESEARCH');
  await desktop.getByRole('button', { name: 'Digital Twin', exact: true }).click();
  await desktop.getByRole('button', { name: 'CITIC · lịch sử' }).click();
  await desktop.getByRole('heading', { name: 'CITIC Capture 3 · Sảnh HA' }).waitFor();
  assert.equal(await desktop.getByLabel('Camera nghiên cứu').inputValue(), 'HallSeg');
  await verifyFrame(desktop, 0);
  await seek(desktop, 261);
  const primary = desktop.locator('svg[aria-label="Phát hiện AI"] [data-track]').first();
  const track = await primary.getAttribute('data-track');
  assert.match(track, /^HallSeg:local-/);
  await primary.click();
  const map = desktop.locator('.sc-research-map');
  const marker = map.locator(`[data-projected="${track}"]`);
  await marker.waitFor();
  const [x, y, z] = (await marker.getAttribute('data-coordinate')).split(',').map(Number);
  assert.ok(Math.abs(x - 28.72822501885061) < 1e-9 && Math.abs(y - 10.22164662238989) < 1e-9 && z === 0);
  assert.ok(await map.locator(`[data-track="${track}"] line`).count() > 0);
  await marker.press('Enter');
  assert.equal(await desktop.getByLabel('Quỹ đạo theo camera').inputValue(), track);
  await capture(desktop, 'citic-hallseg-frame261');

  await desktop.getByRole('button', { name: 'Tiến một mốc' }).click();
  await verifyFrame(desktop, 262);
  await desktop.getByRole('button', { name: 'Lùi một mốc' }).click();
  await verifyFrame(desktop, 261);
  await desktop.getByRole('button', { name: 'Phát lại', exact: true }).click();
  await desktop.waitForFunction(() => Number(document.querySelector('.sc-citic-panels')?.dataset.frame) > 263);
  await desktop.getByRole('button', { name: 'Tạm dừng', exact: true }).click();
  await desktop.getByLabel('Quỹ đạo theo camera').selectOption('HallSeg:local-1');
  await seek(desktop, 32);
  await desktop.locator('[data-observation-state="OUTSIDE_PUBLISHER_COVERAGE"]').waitFor();
  assert.equal(await map.locator('[data-projected="HallSeg:local-1"]').count(), 0);
  assert.equal(await desktop.locator('svg[aria-label="Phát hiện AI"] [data-track="HallSeg:local-1"]').count(), 1);
  assert.ok((await map.locator('[data-end-frame]').evaluateAll(lines => lines.every(line => Number(line.dataset.endFrame) <= 32))));
  await capture(desktop, 'citic-hallseg-rejected-frame32');

  await desktop.getByLabel('Camera nghiên cứu').selectOption('HallWide');
  await verifyFrame(desktop, 0);
  await seek(desktop, 261);
  assert.equal(await desktop.getByLabel('Quỹ đạo theo camera').inputValue(), '');
  await capture(desktop, 'citic-hallwide-frame261');
  await seek(desktop, 744);
  await desktop.getByLabel('Tốc độ Mốc bản ghi CITIC').selectOption('0.5');
  assert.equal(await desktop.locator('video').evaluate(video => video.playbackRate), .5);
  await desktop.getByRole('button', { name: 'Phát lại', exact: true }).click();
  await verifyFrame(desktop, 749);
  await desktop.getByRole('button', { name: 'Phát lại', exact: true }).waitFor();
  await desktop.getByRole('button', { name: 'Về đầu đoạn' }).click();
  await verifyFrame(desktop, 0);

  await desktop.getByLabel('Nguồn dữ liệu', { exact: true }).selectOption('SIMULATION');
  await desktop.getByRole('button', { name: 'Cấu hình cửa hàng', exact: true }).click();
  await desktop.getByRole('img', { name: 'Mặt bằng cửa hàng mô phỏng' }).waitFor();
  assert.equal(await desktop.locator('video').count(), 0);
  await capture(desktop, 'return-to-ss02-setup');
  assert.deepEqual(errors, []);

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  mobile.setDefaultTimeout(10000);
  console.info('Chrome %s mobile 390×844 · %s?source=RESEARCH&dataset=citic#twin', browser.version(), app.url);
  await mobile.goto(app.url + '?source=RESEARCH&dataset=citic#twin');
  await verifyFrame(mobile, 0);
  await seek(mobile, 261);
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await capture(mobile, 'citic-mobile-frame261', { fullPage: true });

  await mobile.route('**/twin/citic-video.json', route => route.fulfill({ json: { schemaVersion: 1, status: 'UNAVAILABLE' } }));
  await mobile.reload();
  await mobile.getByText('Chưa có bản MP4 đã xác minh cho màn này.', { exact: false }).waitFor();
  assert.equal(await mobile.locator('video').count(), 0);
  await capture(mobile, 'citic-native-unavailable', { fullPage: true });
});
