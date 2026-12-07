import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';

const playwright = process.env.SMARTSTORE_REPLAY_PLAYWRIGHT;
const qualifiedRoot = process.env.SMARTSTORE_SS04_DATA;
const output = process.env.SMARTSTORE_SS07_CAPTURE;
const skip = !(playwright && qualifiedRoot) && 'requires local Chrome/Playwright and qualified CITIC data';
const metric = (page, id) => page.locator(`[data-decision-metric="${id}"] td`);

test('SS-07 manager workflow keeps the qualified SKU, observation window, and submitted scenarios in history', { skip }, async context => {
  const { browser, app, page } = await workspace(context, true);
  const capture = evidence(browser, page, 'simulation');
  await page.goto(app.url);
  await page.getByText('689.000', { exact: false }).first().waitFor();
  await page.getByRole('heading', { name: '18 lượt còn chờ cuối kỳ' }).waitFor();
  await capture('overview', 'R11/R12/R13 full fixture and observed management problems');

  await page.getByRole('button', { name: 'So sánh số quầy', exact: true }).click();
  await metric(page, 'waitingAtHorizon').nth(1).getByText('13', { exact: true }).waitFor();
  assert.deepEqual(await metric(page, 'completedCount').allTextContents(), ['4', '8', '+4']);
  await capture('checkout', '23 arrivals, one and two counters at 45 seconds');
  await page.getByLabel('Số quầy thử', { exact: true }).fill('1');
  await page.getByLabel('Giây phục vụ mỗi lượt', { exact: true }).fill('35');
  await page.getByRole('button', { name: 'Tính phương án', exact: true }).click();
  await metric(page, 'completedCount').nth(1).getByText('6', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('checkout.serviceSeconds'), '35');
  await page.reload();
  await metric(page, 'completedCount').nth(1).getByText('6', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Đặt lại theo phương án gốc' }).click();
  await metric(page, 'waitingAtHorizon').nth(1).getByText('18', { exact: true }).waitFor();

  await page.getByRole('button', { name: 'Nhân sự', exact: true }).click();
  await page.locator('[data-staffing-bin="120"]').getByText('Ưu tiên theo lượt vào').waitFor();
  await page.getByRole('button', { name: 'Quầy thanh toán', exact: true }).click();
  await metric(page, 'waitingAtHorizon').nth(1).getByText('18', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Tổng quan', exact: true }).click();
  await page.getByRole('button', { name: 'Thử lịch nhập', exact: true }).click();
  await page.getByLabel('Sản phẩm', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Sản phẩm', { exact: true }).inputValue(), 'VN-MAT-01');
  await metric(page, 'lostDemandUnits').nth(0).getByText('1', { exact: true }).waitFor();
  await page.getByLabel('Ngày nhận tính từ mốc dự báo').fill('0');
  await page.getByRole('button', { name: 'Tính phương án', exact: true }).click();
  await metric(page, 'lostDemandUnits').nth(1).getByText('0', { exact: true }).waitFor();
  await capture('replenishment', 'MAT, on hand 0, earlier ETA and zero lost units in trial');

  await page.getByRole('button', { name: 'Mở phân tích kinh doanh', exact: true }).click();
  await page.locator('[data-retail-window="0,240"]').waitFor();
  await page.locator('[data-retail-sku="VN-MAT-01"]').waitFor();
  await page.goBack();
  await metric(page, 'lostDemandUnits').nth(1).getByText('0', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Ngày nhận tính từ mốc dự báo').inputValue(), '0');
  await page.goForward();
  await page.locator('[data-retail-sku="VN-MAT-01"]').waitFor();

  await page.getByLabel('Đến trước (s)', { exact: true }).fill('120');
  await page.getByRole('button', { name: 'Áp dụng cửa sổ' }).click();
  await page.locator('[data-retail-window="0,120"]').waitFor();
  await page.getByLabel('Khu vực', { exact: true }).selectOption('product-featured');
  await page.locator('[data-retail-zone="product-featured"]').waitFor();
  await capture('retail', '[0,120), Hàng nổi bật, BANH selected by qualification');
  await page.getByRole('button', { name: 'Mở phân tích hiện diện' }).click();
  await page.locator('[data-window="0,120"]').waitFor();
  await page.locator('[data-zone-result="product-featured"]').waitFor();
  await capture('behavior', '[0,120), product-featured, spatial heat layer');
  await page.goBack();
  await page.locator('[data-retail-zone="product-featured"]').waitFor();
  await page.reload();
  await page.locator('[data-retail-window="0,120"]').waitFor();
  await page.locator('[data-retail-zone="product-featured"]').waitFor();
  await page.getByRole('button', { name: 'Thử phương án nhập hàng' }).click();
  await metric(page, 'lostDemandUnits').nth(0).getByText('10', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Sản phẩm', { exact: true }).inputValue(), 'VN-BANH-01');

  await page.getByRole('button', { name: 'Bố trí trưng bày', exact: true }).click();
  await metric(page, 'promotionExposures').nth(1).getByText('12', { exact: true }).waitFor();
  assert.deepEqual((await metric(page, 'promotionExposures').allTextContents()).slice(0, 2), ['20', '12']);
  await capture('layout', 'front/rear on R11 graph, 20/12 exposure');
  await page.getByRole('button', { name: 'Mở Digital Twin', exact: true }).click();
  await page.getByRole('heading', { name: 'Digital Twin', exact: true }).waitFor();
  await page.locator('.sc-store3d, .sc-plan').first().waitFor();
  await capture('simulation-twin', 'same fixture and focused promotion zone');

  await page.getByRole('button', { name: 'Cấu hình cửa hàng', exact: true }).click();
  await page.getByLabel('Loại đối tượng').selectOption('zones');
  await page.getByLabel('Chọn khu vực').selectOption('product-featured');
  await page.getByLabel('Đến Y (m)', { exact: true }).fill('1.9');
  await page.getByRole('button', { name: 'Lưu cấu hình' }).click();
  await page.getByText('Đã lưu cấu hình · Bản 1').waitFor();
  await capture('store-setup', 'isolated profile saved revision 1');
  await page.reload();
  await page.getByRole('img', { name: 'Mặt bằng cửa hàng mô phỏng' }).waitFor();
  await page.getByRole('button', { name: 'Mở Digital Twin', exact: true }).click();
  await page.getByText(/Bản lưu 1/).waitFor();
  await page.goto(app.url + '?layout=saved&revision=1&zone=product-featured#behavior');
  await page.locator('[data-zone-result="product-featured"]').waitFor();
  assert.match(await page.locator('[data-zone-result="product-featured"]').textContent(), /0 giây/);
  await page.getByRole('button', { name: 'Mở phân tích kinh doanh' }).click();
  await page.getByText(/Bố trí 1 chưa có vị trí SKU được xác nhận/).waitFor();
  await page.goto(app.url + '?layout=saved&revision=0#retail');
  await page.getByText(/Phiên bản bố trí không trùng/).waitFor();
  assert.equal(await page.locator('[data-retail-window]').count(), 0);
  await page.getByRole('button', { name: 'Tải lại bố trí', exact: true }).click();
  await page.getByText(/Bố trí 1 chưa có vị trí SKU được xác nhận/).waitFor();
  await page.goto(app.url + '?layout=saved&revision=1#what-if-layout');
  await page.getByRole('heading', { name: 'Chưa thể so sánh phương án' }).waitFor();
  await page.getByRole('button', { name: 'Dùng mặt bằng mẫu' }).click();
  await metric(page, 'promotionExposures').nth(1).getByText('12', { exact: true }).waitFor();
  capture.finish('screenshots-after-simulation.json');
});

test('SS-07 Research keeps a native camera context through Twin, Behavior and browser Back', { skip }, async context => {
  const { browser, app, page } = await workspace(context, false);
  const capture = evidence(browser, page, 'research');
  await page.goto(app.url + '?source=RESEARCH#overview');
  await page.getByRole('heading', { name: 'Tổng quan nghiên cứu' }).waitFor();
  await page.getByRole('button', { name: 'Mở Digital Twin CITIC' }).click();
  await page.locator('.sc-citic-panels[data-frame="0"]').waitFor();
  const layers = page.getByRole('group', { name: 'Lớp video và mặt bằng' });
  await layers.getByRole('checkbox', { name: 'Khung phát hiện' }).uncheck();
  assert.equal(await page.locator('svg[aria-label="Phát hiện AI"]').count(), 0);
  await layers.getByRole('checkbox', { name: 'Khung phát hiện' }).check();
  await page.getByRole('button', { name: 'Phát lại', exact: true }).click();
  await page.waitForFunction(() => Number(document.querySelector('.sc-citic-panels')?.dataset.frame) > 1);
  await page.getByRole('button', { name: 'Tạm dừng', exact: true }).click();
  await page.goto(app.url + '?source=RESEARCH&dataset=citic&camera=HallWide&frame=261&start=259&end=264#twin');
  await page.locator('.sc-citic-panels[data-frame="261"]').waitFor();
  const detection = page.locator('svg[aria-label="Phát hiện AI"] [data-track]').first();
  await detection.click();
  assert.match(await page.getByLabel('Quỹ đạo theo camera').inputValue(), /^HallWide:local-/);
  assert.ok(!page.url().includes('local-'));
  await capture('research-twin', 'CITIC HallWide native frame 261 with local track selected');
  await page.getByRole('button', { name: 'Phân tích hiện diện', exact: true }).last().click();
  await page.locator('[data-window="259,264"]').waitFor();
  assert.equal(await page.getByLabel('Camera phân tích').inputValue(), 'HallWide');
  await page.getByRole('button', { name: 'Mở Digital Twin' }).click();
  await page.locator('.sc-citic-panels[data-frame="259"]').waitFor();
  assert.equal(await page.getByLabel('Camera nghiên cứu').inputValue(), 'HallWide');
  await page.getByLabel('Nguồn dữ liệu', { exact: true }).selectOption('RETAIL_PILOT');
  await page.getByRole('heading', { name: 'Chuẩn bị triển khai' }).waitFor();
  assert.equal(await page.locator('video').count(), 0);
  await page.goBack();
  await page.locator('.sc-citic-panels[data-frame="259"]').waitFor();
  assert.equal(await page.getByLabel('Nguồn dữ liệu', { exact: true }).inputValue(), 'RESEARCH');
  await page.goForward();
  await page.getByRole('heading', { name: 'Chuẩn bị triển khai' }).waitFor();
  assert.equal(await page.getByLabel('Nguồn dữ liệu', { exact: true }).inputValue(), 'RETAIL_PILOT');
  capture.finish('screenshots-after-research.json');
});

test('SS-07 fits laptop and mobile, exposes keyboard focus and recovers from unavailable or invalid data', { skip }, async context => {
  const { browser, app } = await workspace(context, true);
  const laptop = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  const capture = evidence(browser, mobile, 'mobile');
  for (const page of [laptop, mobile]) {
    for (const [route, ready] of [['#overview', '.manager-overview-stats'], ['#behavior', '[data-window="0,240"]'],
      ['#retail', '[data-retail-window="0,240"]'], ['#what-if-inventory', '[data-decision-result="inventory"]']]) {
      await page.goto(app.url + route);
      await page.locator(ready).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), route);
    }
  }
  await capture('mobile', '390×844, inventory comparison and trace inside viewport');
  await mobile.getByRole('button', { name: 'Thu gọn hoặc mở điều hướng' }).press('Enter');
  const mobileSidebar = mobile.getByRole('dialog').filter({ has: mobile.getByRole('button', { name: 'Tổng quan', exact: true }) });
  await mobileSidebar.waitFor();
  await mobile.keyboard.press('Escape');
  await mobileSidebar.waitFor({ state: 'hidden' });
  assert.equal(await mobile.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Thu gọn hoặc mở điều hướng');

  await laptop.goto(app.url + '#overview');
  await laptop.getByRole('button', { name: 'Tìm màn hình Ctrl K' }).focus();
  assert.equal(await laptop.getByRole('button', { name: 'Tìm màn hình Ctrl K' }).evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
  await laptop.keyboard.press('Control+k');
  await laptop.getByRole('textbox', { name: 'Tìm không gian làm việc' }).fill('Phân tích kinh doanh');
  await laptop.getByRole('dialog', { name: 'Tìm màn hình' }).getByRole('button', { name: 'Phân tích kinh doanh' }).press('Enter');
  await laptop.locator('[data-retail-window="0,240"]').waitFor();
  const contrast = await laptop.locator('h1').evaluate(element => {
    const triplet = value => value.match(/\d+/g).slice(0, 3).map(Number);
    const linear = channel => (channel /= 255) <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    const luma = ([r, g, b]) => .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
    const foreground = luma(triplet(getComputedStyle(element).color));
    let ancestor = element.parentElement;
    while (ancestor && getComputedStyle(ancestor).backgroundColor === 'rgba(0, 0, 0, 0)') ancestor = ancestor.parentElement;
    const background = ancestor ? luma(triplet(getComputedStyle(ancestor).backgroundColor)) : 1;
    return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
  }).catch(() => null);
  assert.ok(contrast >= 4.5, 'heading contrast against effective background');

  await laptop.goto(app.url + '?start=250&end=0#retail');
  await laptop.getByRole('status').filter({ hasText: 'Tham số liên kết không hợp lệ' }).waitFor();
  await laptop.locator('[data-retail-window="0,240"]').waitFor();
  await laptop.goto(app.url + '#muc-khong-co');
  await laptop.getByRole('heading', { name: 'Không tìm thấy màn hình' }).waitFor();
  await laptop.getByRole('button', { name: 'Về tổng quan' }).click();
  await laptop.locator('.manager-overview-stats').waitFor();

  let failRequest = true;
  await laptop.route('**/store/retail-context.json?*', route => {
    if (failRequest) { failRequest = false; return route.abort(); }
    return route.continue();
  });
  await laptop.goto(app.url + '#retail');
  await laptop.getByRole('heading', { name: 'Chưa tải được nguồn dữ liệu' }).waitFor();
  assert.equal(await laptop.locator('[data-retail-window]').count(), 0);
  await laptop.getByRole('button', { name: 'Thử tải lại' }).click();
  await laptop.locator('[data-retail-window="0,240"]').waitFor();
  await laptop.goto(app.url + '?checkout.counters=99#what-if-checkout');
  await laptop.getByRole('heading', { name: 'Chưa tải được nguồn dữ liệu' }).waitFor();
  await laptop.getByRole('button', { name: 'Khôi phục tham số mặc định' }).click();
  await metric(laptop, 'waitingAtHorizon').nth(1).getByText('13', { exact: true }).waitFor();
  capture.finish('screenshots-after-mobile.json');
  console.info('Chrome %s laptop 1366×768 and mobile 390×844 fit; heading contrast ratio %s', browser.version(), contrast.toFixed(2));
});

async function workspace(context, isolated) {
  const { chromium } = createRequire(import.meta.url)(playwright);
  const browser = await chromium.launch({ channel: 'chrome' });
  const root = isolated ? mkdtempSync(path.join(tmpdir(), 'ss07-browser-')) : qualifiedRoot;
  let app;
  context.after(async () => {
    await browser.close();
    if (app) await stopModernFrontendServer(app.server);
    if (isolated) rmSync(root, { recursive: true, force: true });
  });
  app = await startModernFrontend({ args: [], env: { SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_DATA_ROOT: root } });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12000);
  console.info('Chrome %s desktop 1440×960 · %s · %s', browser.version(), app.url, isolated ? 'isolated simulation' : 'qualified CITIC');
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  context.after(() => { assert.deepEqual(errors, []); });
  return { browser, app, page };
}

function evidence(browser, page, mode) {
  const rows = [];
  const capture = async (id, selected) => {
    if (!output) return;
    await page.evaluate(() => window.scrollTo(0, 0));
    const filename = 'after-' + id + '.png';
    await page.screenshot({ path: path.join(output, filename), fullPage: true });
    rows.push({ filename, route: new URL(page.url()).search + new URL(page.url()).hash, mode,
      source: mode === 'research' ? 'CITIC Capture 3' : 'R11/R12/R13 fixture',
      viewport: page.viewportSize(), selected, browser: browser.version() });
  };
  capture.finish = name => {
    if (output) writeFileSync(path.join(output, name), JSON.stringify(rows, null, 2) + '\n');
  };
  return capture;
}
