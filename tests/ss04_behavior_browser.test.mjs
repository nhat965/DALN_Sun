import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';

const playwright = process.env.SMARTSTORE_REPLAY_PLAYWRIGHT;
const assets = process.env.SMARTSTORE_SS04_DATA;
const output = process.env.SMARTSTORE_SS04_CAPTURE;

test('SS-04 behavior uses qualified windows and saved geometry in the SmartStore workflow', {
  skip: !(playwright && assets) && 'set Playwright and the qualified SS-04 source directory',
}, async context => {
  const { chromium } = createRequire(import.meta.url)(playwright);
  const browser = await chromium.launch({ channel: 'chrome' });
  context.after(() => browser.close());
  async function start(root) {
    const app = await startModernFrontend({ args: [], env: { SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_DATA_ROOT: root } });
    context.after(() => stopModernFrontendServer(app.server));
    return app.url;
  }
  const capture = (page, name) => output ? page.screenshot({ path: path.join(output, name + '.png'), fullPage: true }) : undefined;
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const origin = await start(assets);
  console.info('Chrome %s · desktop 1440×960 · %s', browser.version(), origin);
  await page.goto(origin);
  await page.getByLabel('Nguồn dữ liệu', { exact: true }).selectOption('RESEARCH');
  await page.getByRole('button', { name: 'Khách hàng', exact: true }).click();
  await page.locator('[data-window="0,750"]').waitFor();
  await page.getByRole('heading', { name: 'Mặt bằng và mật độ' }).waitFor();
  await page.getByLabel('Camera phân tích').selectOption('HallWide');
  await page.getByText(/878 lượt track-mẫu \/ 750 mẫu/).waitFor();
  await page.getByLabel('Khu vực phân tích').selectOption('HA3');
  assert.match(await page.locator('[data-zone-result="HA3"]').textContent(), /2,72/);
  await capture(page, 'behavior-hallwide');
  await page.getByLabel('Camera phân tích').selectOption('HallSeg');
  await page.getByLabel('Mốc bắt đầu').fill('259');
  await page.getByLabel('Mốc kết thúc').fill('264');
  await page.getByRole('button', { name: 'Áp dụng cửa sổ' }).click();
  await page.locator('[data-window="259,264"]').waitFor();
  await page.getByText(/10 lượt track-mẫu \/ 5 mẫu/).waitFor();
  await page.getByLabel('Khu vực phân tích').selectOption('HA');
  assert.match(await page.locator('[data-zone-result="HA"]').textContent(), /0,16/);
  await page.getByText(/0 chuyển vùng \/ 8 cặp/).waitFor();
  await page.getByRole('checkbox', { name: 'Hiện mật độ' }).uncheck();
  assert.equal(await page.locator('.behavior-map-heat rect').count(), 0);
  await page.getByRole('checkbox', { name: 'Hiện mật độ' }).check();
  assert.equal(await page.locator('.behavior-map-heat rect').count(), 2);
  await page.getByLabel('Đoạn quỹ đạo').selectOption({ index: 1 });
  await page.locator('.behavior-map-fragment').waitFor();
  await capture(page, 'behavior-short-window');
  await page.getByRole('button', { name: 'Mở Digital Twin' }).click();
  await page.locator('.sc-citic-panels[data-frame="259"][data-pts="132608"]').waitFor();
  await capture(page, 'behavior-return-to-twin');

  const temporary = mkdtempSync(path.join(tmpdir(), 'ss04-browser-'));
  context.after(() => rmSync(temporary, { recursive: true, force: true }));
  const local = await start(temporary);
  await page.goto(local + '#behavior');
  await page.getByLabel('Bố trí phân tích').selectOption('saved');
  await page.getByText(/bản bố trí 0/).waitFor();
  await page.getByLabel('Khu vực phân tích').selectOption('product-featured');
  assert.match(await page.locator('[data-zone-result="product-featured"]').textContent(), /205/);
  await page.getByRole('button', { name: 'Cấu hình cửa hàng', exact: true }).click();
  await page.getByLabel('Loại đối tượng').selectOption('zones');
  await page.getByLabel('Chọn khu vực').selectOption('product-featured');
  await page.getByLabel('Đến Y (m)', { exact: true }).fill('1.9');
  await page.getByRole('button', { name: 'Lưu cấu hình' }).click();
  await page.getByText('Đã lưu cấu hình · Bản 1').waitFor();
  await page.goto(local + '#behavior');
  await page.getByLabel('Bố trí phân tích').selectOption('saved');
  await page.getByText(/bản bố trí 1/).waitFor();
  await page.getByLabel('Khu vực phân tích').selectOption('product-featured');
  assert.match(await page.locator('[data-zone-result="product-featured"]').textContent(), /0 giây/);
  await page.getByText(/35 lượt vào theo sự kiện mô phỏng/).waitFor();
  await page.getByText(/23 lượt đến quầy trong fixture gốc/).waitFor();
  await capture(page, 'behavior-saved-revision');
  await page.reload();
  await page.getByLabel('Bố trí phân tích').selectOption('saved');
  await page.getByText(/bản bố trí 1/).waitFor();

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await mobile.goto(origin + '?source=RESEARCH#behavior');
  await mobile.locator('[data-window="0,750"]').waitFor();
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await capture(mobile, 'behavior-research-mobile');
  await mobile.goto(local + '?source=RESEARCH#behavior');
  await mobile.getByText('Chưa xác minh nguồn nghiên cứu CITIC.').waitFor();
  assert.equal(await mobile.locator('.behavior-map').count(), 0);
  await capture(mobile, 'behavior-unavailable');
  await mobile.goto(local + '?source=RETAIL_PILOT#behavior');
  await mobile.getByRole('heading', { name: 'Cửa hàng pilot chưa kết nối' }).waitFor();
  assert.deepEqual(errors, []);
});
