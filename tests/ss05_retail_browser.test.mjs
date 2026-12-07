import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';

const playwright = process.env.SMARTSTORE_REPLAY_PLAYWRIGHT;
const output = process.env.SMARTSTORE_SS05_CAPTURE;

test('SS-05 Chrome workflow navigates POS, map, SKU, stock, forecast, saved revisions and source modes', {
  skip: !playwright && 'set SMARTSTORE_REPLAY_PLAYWRIGHT to the Playwright module',
}, async context => {
  const { chromium } = createRequire(import.meta.url)(playwright);
  const browser = await chromium.launch({ channel: 'chrome' });
  const root = mkdtempSync(path.join(tmpdir(), 'ss05-browser-'));
  let app;
  context.after(async () => {
    await browser.close();
    if (app) await stopModernFrontendServer(app.server);
    rmSync(root, { recursive: true, force: true });
  });
  app = await startModernFrontend({ args: [], env: { SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_DATA_ROOT: root } });
  const origin = app.url;
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  const capture = async (target, name) => {
    if (!output) return;
    await target.evaluate(() => window.scrollTo(0, 0));
    await target.screenshot({ path: path.join(output, name + '.png'), fullPage: true });
  };
  const assertWindow = async (target, interval, gross) => {
    const summary = target.locator('[data-retail-window="' + interval + '"]');
    await summary.waitFor();
    assert.match(await summary.textContent(), gross);
  };

  console.info('Chrome %s · desktop 1440×960 · %s', browser.version(), origin);
  await page.goto(origin);
  await page.getByRole('button', { name: 'Bán hàng', exact: true }).click();
  const business = page.getByRole('group', { name: 'Không gian nghiệp vụ' });
  await business.getByRole('button', { name: 'Phân tích kinh doanh', exact: true }).click();
  await assertWindow(page, '0,240', /689\.000/);
  await page.getByLabel('Đến trước (s)', { exact: true }).fill('120');
  await page.getByRole('button', { name: 'Áp dụng cửa sổ' }).click();
  await assertWindow(page, '0,120', /300\.000/);
  await page.getByText('17', { exact: true }).waitFor();
  console.info('Simulation [0,120) · 300000 VND · 17 arrivals');

  const zoneSelect = page.getByLabel('Khu vực', { exact: true });
  const featuredName = await zoneSelect.locator('option[value="product-featured"]').textContent();
  const zone = page.locator('.behavior-map').getByRole('button', { name: featuredName, exact: true });
  await zone.locator('polygon').click();
  await page.locator('[data-retail-zone="product-featured"]').waitFor();
  await page.getByRole('button', { name: /Bánh gạo giòn.*Đặt tại vùng này/ }).click();
  const sku = page.locator('[data-retail-sku="VN-BANH-01"]');
  assert.match(await sku.textContent(), /75\.000/);
  assert.match(await sku.textContent(), /giây 240.*2 sản phẩm · Tồn thấp/);
  await page.getByText('4 sản phẩm/ngày · 28 sản phẩm toàn kỳ').waitFor();
  await page.getByText('2 sản phẩm · đã tính 8 sản phẩm nhập đủ điều kiện').waitFor();
  await page.getByText('Đối chiếu dự báo trên lịch sử mô phỏng').click();
  await page.getByText('23,529%', { exact: true }).waitFor();
  await capture(page, 'retail-desktop-window-sku');

  await page.getByRole('button', { name: 'Mở phân tích hiện diện' }).click();
  await page.locator('[data-window="0,120"]').waitFor();
  await page.locator('[data-zone-result="product-featured"]').waitFor();
  await page.getByRole('button', { name: 'Mở phân tích kinh doanh' }).click();
  await assertWindow(page, '0,120', /300\.000/);
  await sku.waitFor();
  await page.getByRole('button', { name: 'Mở chi tiết tồn kho' }).click();
  await page.locator('.business-stock-row.is-selected').getByText('Bánh gạo giòn', { exact: true }).waitFor();
  await business.getByRole('button', { name: 'Phân tích kinh doanh' }).click();
  await assertWindow(page, '0,120', /300\.000/);
  await sku.waitFor();

  await page.getByRole('button', { name: 'Cấu hình cửa hàng', exact: true }).click();
  await page.getByLabel('Loại đối tượng').selectOption('zones');
  await page.getByLabel('Chọn khu vực').selectOption('product-featured');
  await page.getByLabel('Đến Y (m)', { exact: true }).fill('1.9');
  await page.getByRole('button', { name: 'Lưu cấu hình' }).click();
  await page.getByText('Đã lưu cấu hình · Bản 1').waitFor();
  await page.getByRole('button', { name: 'Bán hàng', exact: true }).click();
  await business.getByRole('button', { name: 'Phân tích kinh doanh' }).click();
  await page.getByLabel('Bố trí phân tích').selectOption('saved');
  await page.getByText(/Bố trí 1 chưa có vị trí SKU được xác nhận/).waitFor();
  await assertWindow(page, '0,120', /300\.000/);
  await zoneSelect.selectOption('product-featured');
  assert.match(await page.locator('[data-retail-zone="product-featured"]').textContent(), /0 quỹ đạo·giây.*Chưa đủ dữ liệu/);
  assert.equal(await page.getByText('Đặt tại vùng này', { exact: false }).count(), 0);
  await capture(page, 'retail-saved-revision');
  console.info('Simulation saved revision 1 · featured dwell 0 · zone association unavailable · POS 300000 VND');

  const source = page.getByLabel('Nguồn dữ liệu', { exact: true });
  await source.selectOption('RESEARCH');
  await page.getByRole('heading', { name: 'Nguồn nghiên cứu chưa có dữ liệu bán hàng cùng địa điểm' }).waitFor();
  assert.equal(await page.locator('[data-retail-window]').count(), 0);
  await capture(page, 'retail-research-unavailable');
  await source.selectOption('RETAIL_PILOT');
  await page.getByRole('heading', { name: 'Cửa hàng pilot chưa kết nối' }).waitFor();
  assert.equal(await page.locator('[data-retail-window]').count(), 0);
  await capture(page, 'retail-pilot-unavailable');

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  mobile.setDefaultTimeout(12000);
  mobile.on('pageerror', error => errors.push(error.message));
  console.info('Chrome %s · mobile 390×844 · %s#retail', browser.version(), origin);
  await mobile.goto(origin + '#retail');
  await assertWindow(mobile, '0,240', /689\.000/);
  const mobileZone = mobile.getByLabel('Khu vực', { exact: true });
  await mobileZone.selectOption('product-low');
  await mobile.getByRole('button', { name: /Mật ong.*Đặt tại vùng này/ }).click();
  await mobile.getByText('0 sản phẩm · Hết hàng').waitFor();
  await mobile.getByText('1 sản phẩm trong kỳ').waitFor();
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await capture(mobile, 'retail-mobile-stockout');
  assert.deepEqual(errors, []);
});
