import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';

const playwright = process.env.SMARTSTORE_REPLAY_PLAYWRIGHT;
const evidence = process.env.SMARTSTORE_SS02_CAPTURE;

test('SS-02 Store Setup validates and saves a camera and zone for Digital Twin', {
  skip: !playwright && 'set SMARTSTORE_REPLAY_PLAYWRIGHT to the local Playwright module',
}, async context => {
  const dataRoot = mkdtempSync(path.join(tmpdir(), 'smartstore-ss02-browser-'));
  context.after(() => rmSync(dataRoot, { recursive: true, force: true }));
  const start = () => startModernFrontend({ args: [], env: { SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_DATA_ROOT: dataRoot } });
  const app = await start();
  context.after(() => { if (app.server.listening) return stopModernFrontendServer(app.server); });
  const { chromium } = createRequire(import.meta.url)(playwright);
  const browser = await chromium.launch({ channel: 'chrome' });
  context.after(() => browser.close());
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
  const pageErrors = [];
  desktop.on('pageerror', error => pageErrors.push(error.message));
  console.info('Chrome %s · 1440×960 · %s', browser.version(), app.url);
  const capture = (page, name) => evidence ? page.screenshot({ path: path.join(evidence, `${name}.png`) }) : undefined;

  await desktop.goto(app.url + '#setup');
  const map = desktop.getByRole('img', { name: 'Mặt bằng cửa hàng mô phỏng' });
  await map.waitFor();
  assert.equal(await map.locator('[data-zone-id]').count(), 6);
  assert.equal(await map.locator('.store-plan-shelf').count(), 3);
  assert.equal(await map.locator('.store-plan-checkout').count(), 2);
  assert.equal(await map.locator('[data-camera-id]').count(), 2);
  assert.equal(await map.locator('.store-plan-floor').evaluate(node => getComputedStyle(node).fill), 'rgb(255, 255, 255)');
  assert.equal(await desktop.locator('.store-plan-legend dd').first().evaluate(node => getComputedStyle(node).color), 'rgb(89, 103, 125)');
  await capture(desktop, 'setup-desktop');

  await desktop.getByRole('button', { name: 'Thêm camera' }).click();
  await desktop.getByLabel('Tên camera').fill('Camera cửa vào SS-02');
  await desktop.getByLabel('Vị trí X (m)').fill('30');
  await desktop.getByRole('button', { name: 'Kiểm tra cấu hình' }).click();
  await desktop.getByText('Cấu hình chưa hợp lệ', { exact: true }).waitFor();
  await desktop.getByText('Tọa độ phải hợp lệ và nằm trong vùng chứa.', { exact: true }).first().waitFor();
  await capture(desktop, 'validation-error');

  await desktop.getByLabel('Vị trí X (m)').fill('1.25');
  await desktop.getByLabel('Vị trí Y (m)').fill('3.5');
  await desktop.getByLabel('Vùng phủ', { exact: true }).selectOption('MANUAL');
  await desktop.getByLabel('Phủ đến X (m)').fill('3');
  await desktop.getByLabel('Phủ đến Y (m)').fill('5');
  const cameraId = await desktop.getByLabel('Chọn camera').inputValue();
  assert.equal(await map.locator(`[data-camera-id="${cameraId}"]`).getAttribute('data-position'), '1.25,3.5');

  await desktop.getByLabel('Loại đối tượng').selectOption('zones');
  await desktop.getByLabel('Chọn khu vực').selectOption('product-featured');
  await desktop.getByLabel('Tên khu vực').fill('Hàng nổi bật SS-02');
  await desktop.getByRole('button', { name: 'Kiểm tra cấu hình' }).click();
  await desktop.getByText('Cấu hình hợp lệ', { exact: true }).waitFor();
  await desktop.getByRole('button', { name: 'Lưu cấu hình' }).click();
  await desktop.getByText('Đã lưu cấu hình · Bản 1').waitFor();
  await desktop.reload();
  await desktop.getByText(/floor-main.*Bản lưu 1/).waitFor();
  await desktop.getByLabel('Chọn camera').selectOption(cameraId);
  assert.equal(await desktop.getByLabel('Tên camera').inputValue(), 'Camera cửa vào SS-02');
  await capture(desktop, 'setup-reloaded');

  await desktop.getByRole('button', { name: 'Mở Digital Twin', exact: true }).click();
  await desktop.getByRole('heading', { name: 'Camera trên mặt bằng' }).waitFor();
  await desktop.getByRole('button', { name: /Camera cửa vào SS-02/ }).click();
  assert.equal(await map.locator(`[data-camera-id="${cameraId}"]`).getAttribute('data-position'), '1.25,3.5');
  assert.equal(await map.locator('[data-zone-id="product-featured"] title').textContent(), 'Hàng nổi bật SS-02');
  assert.equal(await map.locator('.store-plan-coverage').count(), 1);
  await desktop.getByText('1.25, 3.5 m · Vùng phủ khai báo · Chưa hiệu chuẩn', { exact: true }).waitFor();
  await capture(desktop, 'twin-saved');

  await desktop.goto(app.url + '?source=RESEARCH#setup');
  await desktop.getByRole('heading', { name: 'Cấu hình theo nguồn nghiên cứu' }).waitFor();
  await desktop.goto(app.url + '?source=RETAIL_PILOT#setup');
  await desktop.getByRole('heading', { name: 'Hồ sơ triển khai cửa hàng' }).waitFor();
  assert.equal(await desktop.getByRole('button', { name: 'Lưu cấu hình' }).count(), 0);
  assert.deepEqual(pageErrors, []);

  await stopModernFrontendServer(app.server);
  const restarted = await start();
  try {
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    console.info('Chrome %s · 390×844 · %s', browser.version(), restarted.url);
    await mobile.goto(restarted.url + '#twin-config');
    await mobile.getByRole('button', { name: /Camera cửa vào SS-02/ }).waitFor();
    assert.equal(await mobile.locator(`[data-camera-id="${cameraId}"]`).getAttribute('data-position'), '1.25,3.5');
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await capture(mobile, 'twin-mobile');
  } finally { await stopModernFrontendServer(restarted.server); }
});
