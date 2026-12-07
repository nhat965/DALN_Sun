import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';

const playwright = process.env.SMARTSTORE_REPLAY_PLAYWRIGHT;
const output = process.env.SMARTSTORE_SS06_CAPTURE;

test('SS-06 Chrome runs and resets checkout, inventory, staffing and layout without changing live state', {
  skip: !playwright && 'set SMARTSTORE_REPLAY_PLAYWRIGHT to the Playwright module',
}, async context => {
  const { chromium } = createRequire(import.meta.url)(playwright);
  const browser = await chromium.launch({ channel: 'chrome' });
  const root = mkdtempSync(path.join(tmpdir(), 'ss06-browser-'));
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
  const result = (target, kind) => target.locator('[data-decision-result="' + kind + '"]');
  const metric = (target, key) => target.locator('[data-decision-metric="' + key + '"]');
  const compare = async (target, key, before, after) => {
    const cells = metric(target, key).getByRole('cell');
    await cells.nth(1).getByText(String(after), { exact: true }).waitFor();
    assert.equal(await cells.nth(0).textContent(), String(before));
  };
  const category = (target, name) => target.getByRole('group', { name: 'Nhóm quyết định' }).getByRole('button', { name, exact: true });

  console.info('Chrome %s desktop 1440×960 · %s', browser.version(), origin);
  await page.goto(origin);
  await page.getByRole('button', { name: 'Thử phương án', exact: true }).click();
  await result(page, 'checkout').getByText('Cuối kỳ còn 18 lượt chờ ở phương án gốc.').waitFor();
  await compare(page, 'waitingAtHorizon', 18, 13);
  await compare(page, 'completedCount', 4, 8);
  await capture(page, 'decision-checkout-comparison');
  await page.getByLabel('Số quầy thử', { exact: true }).fill('1');
  await page.getByLabel('Giây phục vụ mỗi lượt', { exact: true }).fill('35');
  await page.getByRole('button', { name: 'Tính phương án', exact: true }).click();
  await compare(page, 'completedCount', 4, 6);
  await page.getByRole('button', { name: 'Đặt lại theo phương án gốc' }).click();
  await compare(page, 'waitingAtHorizon', 18, 18);
  await page.getByText('Đang xem phương án gốc', { exact: false }).waitFor();

  await category(page, 'Nhập hàng').click();
  const sku = page.getByLabel('Sản phẩm', { exact: true });
  await sku.selectOption('VN-MAT-01');
  await compare(page, 'lostDemandUnits', 1, 1);
  await page.getByLabel('Ngày nhận tính từ mốc dự báo').fill('0');
  await page.getByRole('button', { name: 'Tính phương án', exact: true }).click();
  await compare(page, 'lostDemandUnits', 1, 0);
  const trace = page.getByRole('region', { name: 'Sổ tồn từng ngày' });
  await trace.getByRole('row', { name: /^05\/12\/2026 0 3 4 0 1 1 8$/ }).waitFor();
  await capture(page, 'decision-replenishment-eta');
  await page.getByRole('button', { name: 'Mở phân tích kinh doanh' }).click();
  await page.locator('[data-retail-sku="VN-MAT-01"]').waitFor();
  await page.getByRole('group', { name: 'Không gian nghiệp vụ' }).getByRole('button', { name: 'Bán hàng', exact: true }).click();
  await page.getByRole('button', { name: 'Thử phương án', exact: true }).click();
  await category(page, 'Nhân sự').click();
  await compare(page, 'arrivals', 9, 10);
  await page.locator('[data-staffing-bin="120"]').getByText('Ưu tiên theo lượt vào').waitFor();
  await capture(page, 'decision-staffing-priority');
  await page.getByRole('button', { name: 'Mở phân tích hiện diện' }).click();
  await page.locator('[data-window="0,240"]').waitFor();

  await page.getByRole('button', { name: 'Thử phương án', exact: true }).click();
  await category(page, 'Bố trí trưng bày').click();
  await compare(page, 'promotionExposures', 20, 12);
  assert.equal(await page.locator('.decision-maps .behavior-map').count(), 2);
  await capture(page, 'decision-layout-presets');
  await page.getByRole('button', { name: 'Mở Digital Twin', exact: true }).click();
  await page.getByRole('heading', { name: 'Digital Twin', exact: true }).waitFor();

  await page.getByRole('button', { name: 'Cấu hình cửa hàng', exact: true }).click();
  await page.getByLabel('Loại đối tượng').selectOption('zones');
  await page.getByLabel('Chọn khu vực').selectOption('product-featured');
  await page.getByLabel('Đến Y (m)', { exact: true }).fill('1.9');
  await page.getByRole('button', { name: 'Lưu cấu hình' }).click();
  await page.getByText('Đã lưu cấu hình · Bản 1').waitFor();
  await page.getByRole('button', { name: 'Thử phương án', exact: true }).click();
  await category(page, 'Bố trí trưng bày').click();
  await page.getByLabel('Bố trí nguồn').selectOption('saved');
  await page.getByText('Bố trí hoặc vị trí hàng đã lưu chưa có phiên bản tương thích.', { exact: false }).waitFor();
  assert.equal(await page.locator('[data-decision-result]').count(), 0);
  await capture(page, 'decision-layout-mismatch');
  await page.getByRole('button', { name: 'Dùng mặt bằng mẫu' }).click();
  await compare(page, 'promotionExposures', 20, 12);

  const source = page.getByLabel('Nguồn dữ liệu', { exact: true });
  await source.selectOption('RESEARCH');
  await page.getByRole('heading', { name: 'Nguồn nghiên cứu chưa đủ điều kiện cho quyết định bán lẻ', exact: true }).waitFor();
  assert.equal(await page.locator('[data-decision-result]').count(), 0);
  await source.selectOption('RETAIL_PILOT');
  await page.getByRole('heading', { name: 'Cửa hàng pilot chưa kết nối', exact: true }).waitFor();
  assert.equal(await page.locator('[data-decision-result]').count(), 0);
  await capture(page, 'decision-pilot-unavailable');

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  mobile.setDefaultTimeout(12000);
  mobile.on('pageerror', error => errors.push(error.message));
  console.info('Chrome %s mobile 390×844 · %s#what-if-inventory', browser.version(), origin);
  await mobile.goto(origin + '#what-if-inventory');
  await compare(mobile, 'lostDemandUnits', 10, 10);
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  assert.ok(await mobile.locator('.decision-table:not([role="region"])').evaluate(
    table => table.scrollWidth <= table.clientWidth + 1), 'comparison columns should fit on a 390px screen');
  await capture(mobile, 'decision-mobile-stock');
  assert.deepEqual(errors, []);
});
