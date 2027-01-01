// Local, on-demand browser acceptance for the production build and verified public indexes.
// Expects Playwright in a separate tool environment. Does not download a browser or data.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';

const require = createRequire(import.meta.url);
const packagePath = process.env.SMARTSTORE_PLAYWRIGHT_MODULE || 'playwright';
const { chromium } = require(packagePath);
const version = JSON.parse(readFileSync(require.resolve(packagePath + '/package.json'), 'utf8')).version;
const output = join(dirname(defaultStudy()), 'output', 'playwright');
const log = { playwright: version, captures: [], checks: [], timings: {}, widths: {}, consoleErrors: [], requests: 0 };
const sizes = { 320: 780, 375: 812, 768: 1024, 1440: 960 };
const viewport = width => ({ width, height: sizes[width] });
const summarize = values => {
  const sorted = values.toSorted((a, b) => a - b);
  const q = r => Math.round(10 * sorted[Math.ceil(r * sorted.length) - 1]) / 10;
  return { n: sorted.length, p50: q(.5), p95: q(.95), max: q(1) };
};
const mark = step => { log.checks.push(step); console.log(step); };
const args = { args: ['--public-inventory'], env: { ...process.env, SMARTSTORE_FRONTEND_PORT: '0' } };
const app = await startModernFrontend(args);
let browser, page;
try {
  mkdirSync(output, { recursive: true });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  log.chrome = browser.version();
  const context = await browser.newContext({ viewport: viewport(1440), locale: 'vi-VN', reducedMotion: 'reduce' });
  page = await context.newPage();
  page.setDefaultTimeout(7000);
  const iv = page.locator('.iv');
  const link = name => iv.getByRole('button', { name, exact: true });
  const tab = name => iv.locator('nav').getByRole('button', { name, exact: true }).click();
  const heading = name => iv.getByRole('heading', { name }).first().waitFor();
  const field = label => iv.getByLabel(label, { exact: true })
    .or(iv.getByRole('combobox', { name: label, exact: true }));
  const draw = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const origin = new URL(app.url).origin;
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      if (url.origin !== origin) log.consoleErrors.push('unexpected-origin');
      if (url.pathname.includes('/inventory/v1/')) log.requests++;
    }
  });
  page.on('pageerror', e => log.consoleErrors.push(e.message.slice(0, 130)));
  page.on('console', msg => {
    if (msg.type() === 'error' && !msg.text().includes('503 (Service Unavailable)')) log.consoleErrors.push(msg.text().slice(0, 130));
  });
  const shot = async name => {
    await draw();
    await page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' });
    log.captures.push(name);
  };
  const fit = async (panel, widths = [320, 375, 768, 1440]) => {
    log.widths[panel] = [];
    for (const width of widths) {
      await page.setViewportSize(viewport(width));
      await draw();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.equal(overflow, 0, panel + ' @ ' + width + ' overflow');
      log.widths[panel].push(width);
      if (width === 320 && ['overview','replay','policy','simulation','map'].includes(panel)) await shot(panel + '-320');
    }
    if (widths.at(-1) !== 1440) await page.setViewportSize(viewport(1440));
  };
  const example = async title => {
    await iv.locator('.iv-examples > summary').click();
    await iv.locator('.iv-examples').getByRole('button', { name: new RegExp('^' + title) }).click();
  };
  const top = async () => { await page.evaluate(() => window.scrollTo(0,0)); await draw(); };
  const reveal = async locator => { await locator.evaluate(e => window.scrollBy(0, e.getBoundingClientRect().top - 95)); await draw(); };
  const clock = performance.now();
  await page.goto(app.url);
  await heading('Độ phủ tồn kho');
  await iv.locator('.iv-plot svg').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await draw();
  log.timings.firstOverviewMs = performance.now() - clock;
  await shot('overview');
  await fit('overview');
  mark('Overview from real Set C');
  const stores = [], products = [];
  for (let i = 0; i < 20; i++) {
    const id = 'STR-' + String(i+1).padStart(3,'0');
    const start = performance.now();
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().includes('/overview.json?') && new URL(r.url()).searchParams.get('store') === id),
      field('Cửa hàng').selectOption(id),
    ]);
    const expected = (await response.json()).data;
    await iv.locator('.iv-stats b').first().filter({ hasText: new RegExp('^' + expected.counts.products + '$') }).waitFor();
    await draw();
    stores.push(performance.now() - start);
    if (!expected.items[0]?.review) continue;
    const first = expected.items[0];
    const button = iv.locator('button.iv-row').filter({ hasText: first.productId }).first();
    await button.scrollIntoViewIfNeeded();
    const t = performance.now();
    await button.click();
    await heading(first.productId);
    await heading('Lịch sử kiểm tra');
    await draw();
    products.push(performance.now() - t);
    assert.equal(await iv.locator('.iv-detail-stats b').first().innerText(), first.onHand == null ? '—' : first.onHand.toLocaleString('vi-VN'));
    await tab('Tổng quan');
    await heading('Độ phủ tồn kho');
  }
  log.timings.storeSwitchMs = summarize(stores);
  log.timings.productSwitchMs = summarize(products);
  mark('Rendered store and product switches against indexed balances');
  await field('Cửa hàng').selectOption('STR-016');
  await heading('Độ phủ tồn kho');
  await tab('Sản phẩm');
  await heading('Danh sách sản phẩm');
  await link('Trang tiếp').click();
  await iv.getByText(/Trang 2 \//).waitFor();
  await field('Sắp xếp').selectOption('sku');
  await iv.locator('button.iv-row').first().waitFor();
  await iv.getByPlaceholder('Tìm SKU').fill('invalid-sku');
  await page.keyboard.press('Enter');
  await heading('Không có kết quả');
  await link('Xoá lọc').click();
  await iv.locator('button.iv-row').first().waitFor();
  await field('Tình trạng').selectOption('LOW_STOCK_CANDIDATE');
  await iv.locator('button.iv-row').first().waitFor();
  assert.ok((await iv.locator('button.iv-row').allTextContents()).every(s => s.includes('Nguy cơ thiếu')));
  await fit('products');
  await tab('Bất thường');
  await heading('Bất thường cần xác minh');
  await field('Bất thường').selectOption('STALE_INVENTORY');
  await iv.locator('button.iv-row').first().waitFor();
  await fit('anomalies');
  await tab('Công việc');
  await heading('Công việc đang mở');
  await field('Lượt kiểm tra').selectOption('5');
  await iv.getByText(/Đề xuất 5 việc/).waitFor();
  assert.equal(await iv.locator('button.iv-row').filter({ hasText: 'Trong hạn mức' }).count(), 5);
  await field('Trong lịch kiểm tra').selectOption('deferred');
  await iv.locator('button.iv-row').filter({ hasText: 'Ngoài hạn mức' }).first().waitFor();
  assert.equal(await iv.locator('button.iv-row').filter({ hasText: 'Trong hạn mức' }).count(), 0);
  await iv.getByText('Phân bổ theo loại việc của cả cửa hàng').click();
  await iv.locator('.iv-workgroups tbody button').first().click();
  await iv.locator('button.iv-row').first().waitFor();
  assert.notEqual(await field('Việc cần làm').inputValue(), '');
  assert.equal(await field('Trong lịch kiểm tra').inputValue(), '');
  await fit('queue');
  await shot('grouped-queue');
  mark('Search, keyboard submit, empty state, sort, issue, pagination and inspection budget');
  await example('Tồn âm');
  await heading('PROD-138995');
  await iv.getByText('Xác minh tồn âm', { exact: true }).first().waitFor();
  assert.equal(await iv.locator('.iv-detail-stats b').first().innerText(), '-2');
  await iv.getByText(/Kênh CH-1/).first().waitFor();
  await shot('negative');
  await fit('negative');
  await example('Thiếu khoảng tồn');
  await heading('PROD-100353');
  await iv.getByText('Kiểm tra nguồn tồn', { exact: true }).first().waitFor();
  assert.deepEqual((await iv.locator('.iv-detail-stats b').allTextContents()).slice(0,2), ['—','2']);
  await shot('missing');
  await tab('Mô phỏng nhập hàng');
  await iv.getByText(/Chưa đủ số tồn/).waitFor();
  assert.equal(await link('So sánh 3 phương án').count(), 0);
  await tab('Bản sao số');
  await iv.getByText('Chưa gắn vị trí').waitFor();
  assert.equal(await iv.locator('.sc-plan').count(), 0);
  mark('Set D negative, uncovered sale, no order, no shelf mapping');
  await example('Nguy cơ thiếu');
  await heading('PROD-0000202');
  await heading('Dự báo tại');
  await shot('risk');
  await reveal(iv.getByRole('heading', { name: /Dự báo tại/ }));
  await shot('forecast');
  await iv.getByText('Bằng chứng và nguồn gốc').click();
  await iv.getByText(/set-c\/daily.parquet#/).first().waitFor();
  await tab('Mô phỏng nhập hàng');
  await field('Nguồn nhu cầu').selectOption('q90');
  await link('So sánh 3 phương án').click();
  await iv.getByText(/Phân vị 90% của tổng bán 7 ngày/).waitFor();
  await reveal(iv.getByRole('heading', { name: 'So sánh tồn cuối ngày' }));
  await shot('forecast-simulation');
  await fit('forecast-simulation', [320, 768, 1440]);
  await example('Số dư biến động');
  await heading('Phát lại theo ngày');
  await heading('Lịch sử kiểm tra');
  const review = field('Hậu kiểm kết quả tương lai');
  assert.equal(await iv.getByText(/Hậu kiểm · Sau/).count(), 0);
  await review.check();
  await heading('Hậu kiểm · Sau');
  await iv.getByText(/Hậu kiểm kỳ kế tiếp · Số tồn 0/).waitFor();
  await shot('post-review');
  await link('Tiến một kỳ').click();
  await heading('Lịch sử kiểm tra');
  assert.equal(await review.isChecked(), false);
  assert.equal(await iv.locator('.iv-detail-stats b').first().innerText(), '0');
  await iv.getByText('Doanh số có thể bị giới hạn vì hết hàng').waitFor();
  await reveal(iv.getByRole('complementary', { name: 'Giới hạn của doanh số' }));
  await shot('censoring');
  await link('Lùi một kỳ').click();
  await heading('Lịch sử kiểm tra');
  await field('Tốc độ').selectOption('4');
  await iv.locator('.iv-replay').getByRole('button', { name: 'Phát lại', exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('iv.date') === '2025-07-27');
  await link('Tạm dừng').click();
  await field('Đến kỳ').focus();
  await page.keyboard.press('ArrowLeft');
  await heading('Lịch sử kiểm tra');
  await fit('replay');
  await example('Rủi ro theo tuần');
  await heading('Phát lại theo tuần');
  await heading('Dự báo tại');
  await review.check();
  await iv.getByText(/Có cờ thiếu hàng/).first().waitFor();
  await shot('weekly');
  mark('Daily and weekly forecast, lineage, play, pause, keyboard seek and explicit outcomes');
  await example('Sổ tuần thiếu tồn');
  await heading('A159343');
  await heading('Lịch sử kiểm tra');
  assert.deepEqual((await iv.locator('.iv-detail-stats b').allTextContents()).slice(0,2), ['—','4']);
  assert.equal(await review.isChecked(), false);
  await shot('shop-ledger');
  await tab('Công việc');
  await heading('Công việc đang mở');
  await iv.getByText(/việc ưu tiên cao vượt hạn mức của cửa hàng/).waitFor();
  await fit('large-queue');
  mark('Shifted weekly book, explicit unknown, independent review and overload warning');
  await example('Nhận hàng theo giây');
  await heading('R032 · MK1E4LL/A');
  await iv.getByText('13:45:22 UTC', { exact: false }).first().waitFor();
  const hindsight = field('Hậu kiểm cửa sổ và nhịp cập nhật');
  assert.equal(await hindsight.isChecked(), false);
  assert.equal(await iv.getByText(/Độ dài 27 giây|13:45:49 UTC|Việc kiểm tra · Chưa phân công/).count(), 0);
  await link('Tín hiệu tiếp').click();
  await iv.getByText('Việc kiểm tra · Chưa phân công').waitFor();
  await iv.getByText('13:45:49 UTC', { exact: false }).first().waitFor();
  await link('Tín hiệu trước').click();
  await heading('Tối đa 16 tín hiệu gần nhất');
  await hindsight.check();
  await iv.getByText(/Độ dài 27 giây/).waitFor();
  await field('Cập nhật mỗi').selectOption('60');
  await iv.getByRole('status').getByText('76,6%', { exact: true }).waitFor();
  await shot('pickup');
  await fit('pickup');
  await field('Điểm nhận').selectOption('R095');
  await heading('R095');
  assert.equal(await hindsight.isChecked(), false);
  await link('Về sổ tồn kho').click();
  await heading('Độ phủ tồn kho');
  mark('Public pickup UTC transitions, separate review of 27s window, cadence and reset');
  await example('Thử nhập hàng');
  await field('B · Thay đổi thứ nhất').selectOption('custom');
  await field('C · Thay đổi thứ hai').selectOption('custom');
  await iv.getByText('Chu kỳ, giới hạn, độ trễ và chi phí giả định').click();
  await field('Số lần lấy mẫu').fill('100');
  await iv.getByText('Chu kỳ, giới hạn, độ trễ và chi phí giả định').click();
  await link('So sánh 3 phương án').click();
  await heading('So sánh tồn cuối ngày');
  await reveal(iv.getByRole('heading', { name: 'So sánh tồn cuối ngày' }));
  await shot('simulation');
  const leads = iv.locator('tr').filter({ hasText: 'Thời gian giao cơ sở' });
  assert.deepEqual(await leads.locator('td').allTextContents(), ['3 ngày', '1 ngày', '7 ngày']);
  await fit('simulation');
  await link('Khôi phục').click();
  assert.equal(await field('B · Thay đổi thứ nhất').inputValue(), 'S3');
  await link('Xem số liệu đã ghi nhận').click();
  await heading('PROD-0000116');
  mark('A/B/C custom ETA comparison, 100 matched draws, reset, back to observed SKU');
  await tab('Phân bổ kiểm tra');
  await link('Mở ca tranh lượt').click();
  await heading('Vì sao SKU 156');
  const selected = iv.locator('tr[data-focus=true]').filter({ hasText: '156' });
  assert.deepEqual((await selected.locator('td').allTextContents()).slice(2), ['Cấp lượt','Giữ lượt','Cấp lượt']);
  await shot('policy');
  await reveal(iv.getByRole('heading', { name: 'Quyết định lúc 11h' }));
  await shot('contention');
  await field('Hậu kiểm cả ngày và tuần').check();
  await heading('Hậu kiểm · Có kết quả');
  const results = iv.getByRole('region', { name: 'Bảng hậu kiểm' });
  assert.deepEqual((await results.locator('tbody tr').last().locator('td').allTextContents()).slice(0,5), ['10','3','1','6','0']);
  await selected.getByText(/Thiếu sau 2 ô/).waitFor();
  await reveal(iv.getByRole('heading', { name: /Hậu kiểm · Có kết quả/ }));
  await shot('comparison');
  await field('Phạm vi so sánh').selectOption('week');
  await field('Phạm vi so sánh').selectOption('network');
  await fit('policy');
  for (const k of ['5','20','10']) {
    await field('Hạn mức mỗi ngày').selectOption(k);
    await heading('Phân bổ ' + k + ' lượt kiểm tra');
    assert.equal(await results.count(), 0);
  }
  await link('Tiến một giờ').click();
  await heading('Quyết định lúc 12h');
  mark('LT contention across K, P0/P3/P5 choices and review boundaries');
  await tab('Bản sao số');
  await link('Xem cửa hàng tổng hợp 2D/3D').click();
  await heading('Cửa hàng tổng hợp R12');
  await field('Kệ').selectOption('featured-display');
  await heading('Bánh gạo giòn');
  await iv.getByText('Chưa rõ', { exact: true }).first().waitFor();
  await field('Giả định kiểm tra thấy kệ gạo trống').check();
  await heading('Gạo thơm');
  await iv.getByText('Chờ xác minh · Chưa giao việc').waitFor();
  await shot('spatial2d');
  await fit('map');
  await link('3D').click();
  await iv.locator('canvas.sc-webgl, .sc-fallback-status').waitFor();
  log.webgl = await iv.locator('canvas.sc-webgl').isVisible();
  if (log.webgl) {
    await iv.locator('.sc-inventory-marker').first().waitFor();
    await link('Phóng to').click();
  }
  await draw();
  await shot('spatial3d');
  await link('Trở về dữ liệu công khai').click();
  await iv.getByText('Chưa gắn vị trí').waitFor();
  mark('R12 only, unknown and empty shelf markers, held check, 2D and 3D');

  // Delay one legitimate store response while a different store is selected. Do not
  // substitute a different payload. Check again after the slow response has finished.
  let delayed;
  const started = new Promise(resolve => { delayed = resolve; });
  const pending = '**/inventory/v1/overview.json?**';
  await page.route(pending, async route => {
    if (new URL(route.request().url()).searchParams.get('store') === 'STR-025') {
      delayed();
      await wait(500);
    }
    await route.continue().catch(() => {});
  });
  await tab('Tổng quan');
  await heading('Độ phủ tồn kho');
  await field('Cửa hàng').selectOption('STR-025');
  await started;
  await field('Cửa hàng').selectOption('STR-024');
  await heading('Độ phủ tồn kho');
  await wait(600);
  const response = await context.request.get(origin + '/retail/inventory/v1/overview.json?dataset=set-c&store=STR-024&date=2026-04-20');
  assert.equal(await iv.locator('.iv-stats b').first().innerText(), String((await response.json()).data.counts.products));
  assert.equal(await field('Cửa hàng').inputValue(), 'STR-024');
  await page.unroute(pending);
  await page.route(pending, route => route.fulfill({ status: 503, json: {
    code: 'INDEX_NOT_READY', status: 'UNAVAILABLE', version: 'inventory.api.1',
  } }), { times: 1 });
  await field('Cửa hàng').selectOption('STR-022');
  await heading('Chưa tải được nguồn dữ liệu');
  await link('Thử tải lại').click();
  await heading('Độ phủ tồn kho');
  mark('Delayed response discarded and isolated unavailable-index response recovered via retry');
  assert.deepEqual(log.consoleErrors, []);
  log.result = 'VERIFIED';
} catch (err) {
  log.result = 'FAIL';
  if (page) {
    console.error((await page.locator('.iv').innerText()).slice(0, 900));
    await page.screenshot({ path: join(output, 'attention.png') });
  }
  throw err;
} finally {
  await browser?.close();
  await stopModernFrontendServer(app.server);
  writeFileSync(join(output, 'browser.json'), JSON.stringify(log, null, 2) + '\n');
  console.log(log.result, log.timings, log.consoleErrors);
}
