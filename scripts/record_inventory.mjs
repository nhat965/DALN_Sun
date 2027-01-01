// Record the production UI via Playwright's real browser video stream. FFmpeg adds a
// caption band below the original viewport. Never replace page data or synthesize frames.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { captureLease } from './inventory_output.mjs';

const modulePath = process.env.SMARTSTORE_PLAYWRIGHT_MODULE || 'playwright';
const require = createRequire(import.meta.url);
const { chromium } = require(modulePath);
const root = defaultStudy();
const directory = join(dirname(root), 'output', 'walkthrough', new Date().toISOString().replaceAll(/[:.]/g, '-'));
const partTwo = process.argv[2] === '--operations';
assert(process.argv.length === 2 || (partTwo && process.argv.length === 3), 'Use --operations for the second walkthrough');
const title = partTwo ? 'SmartStore-Inventory-v1-Operations' : 'SmartStore-Inventory-v1';
const viewport = { width: 1920, height: 990 };
const movie = title + '.mp4';
const report = { classification: 'RESEARCH_ONLY', node: process.version, captions: [], calls: 0, failures: [],
  playwright: require(modulePath + '/package.json').version, viewport };
const execute = (binary, args) => execFileSync(binary, args, {
  cwd: directory, windowsHide: true, timeout: 360000, encoding: 'utf8', maxBuffer: 2_000_000,
});
function media(file) {
  return JSON.parse(execute('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_type,width,height,codec_name,nb_frames,r_frame_rate:format=duration,size', '-of', 'json', file]));
}
function toTime(sec) {
  const value = new Date(1000*sec).toISOString();
  return value.slice(12,22);
}
async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
async function render(source) {
  const original = media(source);
  assert.equal(original.streams.length, 1);
  assert.equal(original.streams[0].width, viewport.width);
  assert.equal(original.streams[0].height, viewport.height);
  const length = +original.format.duration;
  assert.ok(length >= 60 && length < 360 && +original.format.size < 220_000_000);
  const delta = length - report.elapsed;
  assert.ok(Math.abs(delta) < 3, 'Capture and interaction timings differ');
  const lines = [
    '[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 1920', 'PlayResY: 1080', 'WrapStyle: 2', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: vi,Segoe UI,33,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,2,30,30,25,1', '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const segments = report.captions;
  // The recorder may start just before or after page creation. Only align captions.
  for (const [i, row] of segments.entries()) {
    const begin = Math.max(0, row.at + delta), end = Math.min(length, (segments[i+1]?.at ?? report.elapsed) + delta);
    assert.ok(end-begin > 2.5 && row.text.length <= 107);
    row.start = toTime(begin);
    row.end = toTime(end);
    lines.push('Dialogue: 0,' + row.start + ',' + row.end + ',vi,,0,0,0,,' + row.text);
  }
  writeFileSync(join(directory, 'vi.ass'), lines.join('\n') + '\n', { flag: 'wx' });
  execute('ffmpeg', ['-n', '-nostdin', '-loglevel', 'error', '-i', source, '-an', '-vf',
    'pad=1920:1080:0:0:color=0x172033,ass=vi.ass', '-c:v', 'libx264', '-crf', '17', '-preset', 'veryfast',
    '-threads', '4', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-fs', '380000000', movie]);
  const result = media(movie);
  const [stream] = result.streams;
  assert.equal(result.streams.length, 1);
  assert.equal(stream.width, 1920);
  assert.equal(stream.height, 1080);
  assert.equal(stream.codec_name, 'h264');
  assert.ok(Math.abs(+result.format.duration - length) < .25 && +stream.nb_frames > 1400);
  report.original = original;
  report.movie = result;
  report.sourceSha256 = await digest(source);
  report.mp4Sha256 = await digest(join(directory, movie));
  console.log('Full HD', result, report.mp4Sha256);
}

// Part two shares the real browser, caption timing and verification path
// with the original walkthrough. Keep both videos in separate run folders.
async function operations({ iv,link,heading,field,checked,show,press,select,tab,example,explain,top }) {
  await explain('SmartStore   ·   Từ công việc cần kiểm tra đến mô phỏng phân bổ hàng cho cả cửa hàng.');
  await tab('Công việc');
  await heading('Công việc đang mở').waitFor();
  await select('Lượt kiểm tra','5');
  await iv.getByText(/Đề xuất 5 việc/).waitFor();
  await select('Trong lịch kiểm tra','deferred');
  const target=iv.locator('button.iv-row').first();
  await target.getByText(/Ngoài hạn mức/).waitFor();
  await show(target);
  await explain('Set C   ·   Khi chỉ kiểm tra được năm mã, hãy xem những việc chưa có lượt.');
  await press(target);
  await press(checked('Vì sao xếp việc này?'));
  const inspection=iv.locator('.iv-inspection');
  await inspection.getByText(/#5 ·/).waitFor();
  await select('Ghi dấu trong phiên','Cần đối chiếu');
  await show(inspection);
  await explain('Xem lý do xếp hạng và đánh dấu để đối chiếu. Dấu này chỉ dùng trong phiên.');
  await press(link('Xem phiếu kiểm tra'));
  const sheet=iv.locator('.iv-sheet');
  await sheet.getByText('Cần đối chiếu',{exact:true}).waitFor();
  await show(sheet);
  await explain('Có thể lưu phiếu về máy. Chưa có bằng chứng đã kiểm đếm hay hoàn thành công việc.');
  await example('Luân phiên việc đồng hạng');
  const rotation=iv.getByRole('region',{name:'Luân phiên việc đồng hạng'});
  await rotation.getByText('40 việc · 40 cặp mã và kênh').waitFor();
  const priority=rotation.getByRole('region',{name:'Ưu tiên mã có bán'});
  await press(priority.getByRole('button',{name:'So sánh ưu tiên mã có bán'}));
  await priority.getByText('1 việc có số tồn âm hơn.').waitFor();
  await show(priority);
  await explain('Set D   ·   Thử đổi thứ tự kiểm tra. Một mã có số dư từ âm một xuống âm hai.');
  await select('Ưu tiên khi đổi lượt','gap');
  const missing=priority.getByRole('button',{name:'#63 · PROD-168855 · CH-1'});
  await missing.waitFor();
  await show(priority);
  await explain('Ưu tiên bản ghi có bán nhưng thiếu số tồn sẽ dời hai lượt kiểm tra khác. Cân nhắc cả hai phía.');
  await press(missing);
  await heading('PROD-168855').waitFor();
  await press(checked('Vì sao xếp việc này?'));
  await inspection.getByText(/Hạng 63 \/ 92/).waitFor();
  await show(inspection);
  await explain('Khi mở lại sổ, mã vừa thử vẫn ở hạng 63 trong 92 việc. Hàng đợi thật không thay đổi.');
  await example('Thiếu khoảng tồn');
  await heading('PROD-100353').waitFor();
  const follow=iv.locator('.iv-follow');
  await press(follow.locator(':scope > summary'));
  await follow.getByText(/Chưa ghi nhận được số tồn/).waitFor();
  const later=follow.getByRole('region',{name:'Diễn biến sau ngày chốt'});
  assert.equal(await later.getByText('Chưa rõ',{exact:true}).count(),8);
  await show(follow);
  await explain('Hậu kiểm   ·   Sau bảy ngày vẫn chưa có số tồn. Giữ trạng thái chưa rõ và kiểm tra nguồn.');
  await press(later.getByRole('button',{name:'22/01/2026'}));
  await heading('Phát lại theo ngày').waitFor();
  assert.equal(await field('Hậu kiểm kết quả tương lai').isChecked(),false);
  await explain('Chọn ngày để phát lại. Hậu kiểm đã tắt, màn hình chỉ hiện những gì biết đến ngày đó.');
  await example('Giao hàng trong tuần');
  await heading('PROD-0000307').waitFor();
  await press(link('Dùng mẫu giao sau 1, 3 và 7 ngày'));
  await select('Nguồn nhu cầu','point');
  await show(field('Nguồn nhu cầu'));
  await explain('Set C   ·   Giữ cùng dự báo và thử ba lịch giao. Việc đổi đơn vị bán sang tồn là giả định.');
  await press(link('So sánh 3 phương án'));
  const delivery=iv.locator('.iv-simulation-follow');
  await press(delivery.locator(':scope > summary'));
  await delivery.getByText(/Bán ghi nhận 3 đơn vị trong 7 ngày/).waitFor();
  const comparison=delivery.getByRole('region',{name:'Đáp ứng lượng bán ghi nhận'});
  assert.deepEqual(await comparison.locator('tbody tr [data-metric=lost]').allTextContents(),['1','1','2']);
  await show(delivery);
  await explain('Hậu kiểm   ·   Giao sau một hoặc ba ngày còn thiếu một đơn vị. Giao sau bảy ngày thiếu hai.');
  await press(comparison.getByRole('button',{name:/C · Theo dự báo · 7 ngày/}));
  await show(delivery.getByRole('region',{name:'Hậu kiểm lịch giao theo ngày'}));
  await explain('Đọc từng ngày để phân biệt hàng đã đến, hàng đang chờ và số dư sổ.');
  await example('Bổ sung theo tuần');
  await heading('A101554').waitFor();
  const form=iv.locator('.iv-weekly-form');
  await form.getByRole('checkbox').check();
  await show(form);
  await explain('Test-shop   ·   Thử dùng cả số dư sổ của A101554. Lịch đã dịch và số dư có thể được giữ từ trước.');
  await press(link('So sánh theo tuần'));
  const out=iv.locator('.iv-weekly-output');
  await select('Mức bán thử cho tuần tới','2');
  await show(out);
  await explain('So sánh lượng bổ sung cho một mã. Mức bán thử lấy từ dự báo ở ngày chốt.');
  const review=iv.locator('.iv-weekly-review');
  await press(review.locator(':scope > summary'));
  await review.getByText(/Đã ghi nhận bán 279/).waitFor();
  await show(review);
  await explain('Hậu kiểm   ·   Với 279 đơn vị bán, trung bình dự báo thiếu 81. Phân vị 90% để dư 67.');
  await example('Chia hàng khi có giới hạn');
  await form.getByText(/A118582/).waitFor();
  await form.getByRole('checkbox').check();
  await show(form);
  await explain('Giờ xét cả cửa hàng. Cùng giới hạn 3.000 đơn vị, tối đa 125 mã và một đơn vị mỗi lô.');
  await press(link('So sánh cách cấp hàng'));
  const store=iv.locator('.iv-capacity');
  await store.locator('tr[data-rule="Q90"]').waitFor();
  await show(store);
  await explain('Cùng lượng cấp, cách phân vị 90% ưu tiên tám mã. Chia từng lô theo lịch sử giúp 56 mã nhận hàng.');
  await show(store.locator('.iv-weekly-difference'));
  await explain('A118582 nhận 80 đơn vị trong phương án chia lô. Xem danh sách mã và lý do cấp từng phần.');
  const post=iv.locator('.iv-capacity-review');
  await press(post.locator(':scope > summary'));
  const summary=post.locator('.iv-weekly-difference');
  await summary.getByText(/giảm 336/).waitFor();
  await show(post);
  await explain('Hậu kiểm   ·   Chia từng lô giảm thiếu 336 đơn vị ở tuần này. Riêng A118582 giảm 80.');
  await show(summary);
  await explain('Ngay cả khi biết trước lượng bán, hai giới hạn vẫn khiến cửa hàng thiếu ít nhất 1.762 đơn vị.');
  await example('Bổ sung theo tuần');
  await press(link('Chia hàng cho cửa hàng'));
  await form.getByText(/A101554/).waitFor();
  await form.getByRole('checkbox').check();
  await press(link('So sánh cách cấp hàng'));
  await press(post.locator(':scope > summary'));
  await summary.getByText(/tăng 57/).waitFor();
  await show(post);
  await explain('Có mã bị bất lợi. A101554 thiếu thêm 57 đơn vị dù cả cửa hàng giảm thiếu ở cùng tuần.');
  await top();
  await explain('Nguồn   ·   Jimmy Smith và LemeBase, CC BY 4.0. Mỗi kịch bản chỉ dùng cho nghiên cứu.');
  await explain('Số bán có thể thấp hơn nhu cầu. Đây là mô phỏng, không tạo đơn hay giao việc thật.');
}

async function walkthrough(context, url) {
  const page = await context.newPage();
  const start = performance.now();
  page.setDefaultTimeout(12000);
  const elapsed = () => (performance.now()-start)/1000;
  const iv = page.locator('.iv');
  const link = name => iv.getByRole('button', { name, exact: true });
  const heading = name => iv.getByRole('heading', { name }).first();
  const field = name => iv.getByLabel(name, { exact: true }).or(iv.getByRole('combobox', { name, exact: true }));
  const checked = name => iv.getByText(name, { exact: true }).first();
  const top = async () => { await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' })); await pause(900); };
  const show = async item => {
    await item.evaluate(e => window.scrollBy({ top: e.getBoundingClientRect().top-106, behavior: 'smooth' }));
    await pause(700);
  };
  const press = async item => {
    await item.focus();
    await pause(420);
    await item.press('Enter');
  };
  const select = async (name, value) => {
    await field(name).focus();
    await pause(390);
    await field(name).selectOption(value);
  };
  const tab = async name => {
    await top();
    await press(iv.locator('nav').getByRole('button', { name, exact: true }));
  };
  const example = async label => {
    await top();
    await press(iv.locator('.iv-examples summary'));
    const choice = iv.locator('.iv-examples').getByRole('button', { name: new RegExp('^' + label) });
    await choice.scrollIntoViewIfNeeded();
    await pause(430);
    await press(choice);
  };
  const explain = async (text, seconds = 4.6) => {
    await page.evaluate(() => document.fonts.ready);
    console.log(elapsed().toFixed(1), text);
    report.captions.push({ at: elapsed(), text });
    await pause(seconds*1000);
  };
  const origin = new URL(url).origin;
  page.on('request', req => {
    const target = new URL(req.url());
    if (['https:', 'http:'].includes(target.protocol) && target.origin !== origin) report.failures.push('EXTERNAL_ORIGIN');
  });
  page.on('response', result => {
    if (result.url().includes('/inventory/v1/')) {
      report.calls++;
      if (!result.ok()) report.failures.push('HTTP_' + result.status());
    }
  });
  page.on('pageerror', () => report.failures.push('PAGE_ERROR'));
  await page.goto(url);
  await heading('Độ phủ tồn kho').waitFor();
  await iv.locator('.iv-plot svg').first().waitFor();
  await iv.getByText(/62 . 133 mã có số tồn/).waitFor();
  if (partTwo) {
    report.chapter='inspection-and-replenishment';
    await operations({ iv,link,heading,field,checked,show,press,select,tab,example,explain,top });
    return finish();
  }
  await explain('Set C   ·   Tại STR-016, chỉ 62 trong 133 mã có số tồn vào ngày chốt. Cần kiểm tra độ phủ trước.', 5.1);
  await tab('Bất thường');
  await heading('Bất thường cần xác minh').waitFor();
  await select('Bất thường', 'STALE_INVENTORY');
  const shared = iv.getByRole('region', { name: 'Đối chiếu ngày ngừng cập nhật' });
  await press(shared.locator('summary'));
  const group = shared.getByRole('row').filter({ hasText: '27/12/2025' });
  assert.deepEqual(await group.locator('td').allTextContents(), ['114','18','2','0']);
  await show(shared);
  await explain('18 mã cùng dừng ghi tồn sau ngày 27 tháng 12. Nên kiểm tra đợt cập nhật chung trước.', 4.5);
  await press(group.getByRole('button'));
  await link('Bỏ lọc · Ghi lần cuối 27/12/2025').waitFor();
  await press(iv.locator('button.iv-row').filter({ hasText: 'PROD-0000310' }));
  const aged = iv.getByRole('region', { name: 'Số dư trước khi gián đoạn' });
  await aged.getByText('Đã 114 ngày chưa có số tồn mới').waitFor();
  assert.equal(await iv.locator('.iv-detail-stats b').first().innerText(), '—');
  await show(aged);
  await explain('Mã PROD-0000310   ·   Số dư 74 thuộc về 114 ngày trước. Chưa biết số dư hiện tại.', 4.5);
  await tab('Tổng quan');
  await heading('Độ phủ tồn kho').waitFor();
  await select('Bộ dữ liệu', 'set-d');
  await select('Cửa hàng', 'STR-1006');
  await field('Ngày chốt kỳ').fill('21/03/2026');
  await field('Ngày chốt kỳ').press('Enter');
  await heading('Độ phủ tồn kho').waitFor();
  await tab('Sản phẩm');
  await heading('Danh sách sản phẩm').waitFor();
  await iv.getByPlaceholder('Tìm SKU').fill('PROD-138995');
  await page.keyboard.press('Enter');
  const product = iv.locator('button.iv-row').filter({ hasText: 'PROD-138995' });
  await product.waitFor();
  await explain('Chọn nguồn Set D, cửa hàng STR-1006, ngày chốt và tìm mã PROD-138995 trong danh mục.', 3.9);
  await press(product);
  await heading('PROD-138995').waitFor();
  await checked('Xác minh tồn âm').waitFor();
  assert.equal(await iv.locator('.iv-detail-stats b').first().innerText(), '-2');
  await explain('Set D   ·   Số dư −2. Hãy kiểm đếm và đối chiếu phiếu xuất, nhập trước khi kết luận.', 5);
  await press(checked('Vì sao xếp việc này?'));
  const inspection = iv.locator('.iv-inspection');
  await inspection.getByText(/Hạng 30 \/ 92/).waitFor();
  await show(inspection);
  await explain('Ưu tiên kiểm tra   ·   Xem các việc xếp trên, cách xử lý đồng hạng và giới hạn số lượt.');
  await example('Luân phiên việc đồng hạng');
  const rotation = iv.getByRole('region', { name: 'Luân phiên việc đồng hạng' });
  await rotation.getByText('40 việc · 40 cặp mã và kênh').waitFor();
  await rotation.getByText('10 việc · 10 cặp mã và kênh').waitFor();
  await show(rotation);
  await explain('Mô phỏng   ·   Cùng 60 lượt trong sáu ngày, luân phiên giúp đề xuất 40 việc khác nhau thay vì 10.');
  const alternatives = iv.getByRole('region', { name: 'Các cặp đồng hạng' });
  await show(alternatives);
  await explain('Chỉ đổi lượt nhắc lại cùng mức ưu tiên. Hàng đợi gốc và trạng thái công việc vẫn giữ nguyên.');
  await example('Thiếu khoảng tồn');
  await heading('PROD-100353').waitFor();
  await checked('Kiểm tra nguồn tồn').waitFor();
  assert.deepEqual((await iv.locator('.iv-detail-stats b').allTextContents()).slice(0,2), ['—','2']);
  await explain('Set D   ·   Bán 2 đơn vị nhưng thiếu khoảng tồn. Số dư vẫn chưa biết.', 4.4);
  await tab('Mô phỏng nhập hàng');
  await iv.getByText(/Chưa đủ số tồn/).waitFor();
  assert.equal(await link('So sánh 3 phương án').count(), 0);
  await explain('Chưa đủ bằng chứng để mô phỏng từ số dư quan sát. Bước tiếp theo là kiểm tra nguồn.', 4.3);
  await example('Kiểm tra gián đoạn');
  const gap = iv.getByRole('region', { name: 'Vì sao thiếu số tồn' });
  await gap.getByText(/Lượng bán bằng số tồn hôm trước/).waitFor();
  const later = iv.getByText(/Có số tồn trở lại ngày 23.01.2026/);
  assert.equal(await later.count(), 0);
  await show(gap);
  await explain('Bán đúng bằng số tồn hôm trước vẫn chưa đủ để xác nhận số dư hôm nay bằng 0.', 4.5);
  await field('Hậu kiểm kết quả tương lai').check();
  await later.waitFor();
  await show(later);
  await explain('Hậu kiểm   ·   Sổ có số dư trở lại sau 7 ngày. Vẫn giữ trống số tồn của ngày 16 tháng 1.', 4.8);
  await example('Ngày chốt sổ');
  const units = iv.getByRole('complementary', { name: 'Đơn vị bán và tồn' });
  await press(units.getByText('Kiểm tra ảnh hưởng của ngày chốt sổ'));
  await units.getByText('320/500', { exact: true }).waitFor();
  await show(units);
  await explain('Set C   ·   Nhiều mã cùng đổi tồn vào ngày không bán. Cần kiểm tra cách tổng hợp và đơn vị.', 4.5);
  await press(link('Xem các mã tại cửa hàng cùng biến động ngày 26/01/2025'));
  await heading('14 mã thay đổi số tồn khi lượng bán bằng 0').waitFor();
  await explain('Ngày 26 tháng 1   ·   Đối chiếu cùng lúc 14 mã ở STR-006 trước khi tìm chứng từ từng mặt hàng.', 4.5);
  await example('Nguy cơ thiếu');
  await heading('PROD-0000202').waitFor();
  await heading('Dự báo tại').waitFor();
  await explain('Ngưỡng kiểm tra dựa trên lượng bán trước mốc chốt. Tỷ lệ giữa tồn và bán vẫn cần xác minh.');
  await show(heading('Dự báo tại'));
  await explain('Dự báo bán và điểm rủi ro có mục tiêu riêng. Yếu tố ảnh hưởng chưa chứng minh quan hệ nhân quả.');
  await press(checked('Bằng chứng và nguồn gốc'));
  await select('Kỳ cần đối chiếu', '2025-01-31');
  await iv.getByText(/set-c\/daily.parquet#161417/).first().waitFor();
  await show(checked('Bằng chứng và nguồn gốc'));
  await explain('Truy vết   ·   Mở dòng gốc ngày 31 tháng 1 trong cửa sổ bằng chứng của quyết định.');
  await press(link('Xem quyết định ngày 31/01/2025'));
  await heading('Phát lại theo ngày').waitFor();
  assert.equal(await field('Hậu kiểm kết quả tương lai').isChecked(), false);
  await explain('Phát lại   ·   Khi lùi ngày, hệ thống dựng lại trạng thái và ẩn các kết quả tương lai.');
  await field('Hậu kiểm kết quả tương lai').check();
  await heading('Hậu kiểm · Sau').waitFor();
  await press(checked('Bằng chứng và nguồn gốc'));
  const publication = iv.getByRole('region', { name: 'Hậu kiểm bản công bố gốc' });
  await publication.getByText('set-c/daily.parquet · Bản ghi gốc 161417').waitFor();
  await show(publication);
  await explain('Hậu kiểm   ·   Bản ghi 161417 khớp với dữ liệu gốc. Vẫn cần xác nhận đơn vị của số tồn.', 4.8);
  await top();
  await press(link('Tiến một kỳ'));
  await heading('Lịch sử kiểm tra').waitFor();
  assert.equal(await publication.count(), 0);
  await explain('Mỗi bước dùng dữ liệu đến ngày đang chọn. Doanh số trong lúc thiếu hàng có thể thấp hơn nhu cầu.');
  await tab('Phân bổ kiểm tra');
  await press(link('Mở ca tranh lượt'));
  await heading('Vì sao SKU 156').waitFor();
  assert.equal(await field('Hậu kiểm cả ngày và tuần').isChecked(), false);
  await explain('FreshRetailNet-LT   ·   Tại cửa hàng 16, so sánh các cách dùng 10 lượt kiểm tra trong ngày.');
  await show(heading('Quyết định lúc 11h'));
  const selected = iv.locator('tr[data-focus=true]').filter({ hasText: '156' });
  assert.deepEqual((await selected.locator('td').allTextContents()).slice(2), ['Cấp lượt','Giữ lượt','Cấp lượt']);
  await explain('Lúc 11 giờ   ·   P0 và P5 cấp lượt cho mã 156. P3 giữ lượt cho giờ sau.', 5.2);
  await field('Hậu kiểm cả ngày và tuần').check();
  await heading('Hậu kiểm · Có kết quả').waitFor();
  await selected.getByText(/Thiếu sau 2 ô/).waitFor();
  await show(heading('Hậu kiểm · Có kết quả'));
  await explain('Hậu kiểm   ·   Mở kết quả để xem báo sớm, sát giờ và sai. Một ca riêng chưa đủ để thay P0.', 5);
  await top();
  await press(link('Mở ca lượt cuối'));
  await heading('Vì sao SKU 376').waitFor();
  await show(heading('Quyết định lúc 11h'));
  await explain('LT 358   ·   Lúc 11 giờ, P0 dùng lượt cuối cho mã 376. P5 giữ lại vì điểm chưa đạt 26%.', 4.6);
  await field('Hậu kiểm cả ngày và tuần').check();
  const paired = iv.locator('.iv-calls');
  await press(paired.locator('summary'));
  const loss = link('Xem P0 · SKU 376 · 11h · lượt 10');
  await loss.waitFor();
  await show(paired);
  await explain('Hậu kiểm   ·   Mã 376 thiếu từ 14 giờ. P5 mất một cơ hội báo sớm trong buổi sáng.', 4.6);
  await press(loss);
  await heading('Vì sao SKU 376').waitFor();
  assert.equal(await field('Hậu kiểm cả ngày và tuần').isChecked(), false);
  await explain('Mở lại lượt đã cấp để xem lý do. Thông tin sau thời điểm quyết định đã được ẩn.', 4.2);
  await tab('Tổng quan');
  await heading('Độ phủ tồn kho').waitFor();
  await example('Thử nhập hàng');
  await select('B · Thay đổi thứ nhất', 'custom');
  await select('C · Thay đổi thứ hai', 'custom');
  await press(checked('Chu kỳ, giới hạn, độ trễ và chi phí giả định'));
  await field('Số lần lấy mẫu').fill('100');
  await press(checked('Chu kỳ, giới hạn, độ trễ và chi phí giả định'));
  await explain('Mô phỏng Set C   ·   Giữ cùng 100 mẫu nhu cầu. Thử hàng về sau 3 ngày, 1 ngày và 7 ngày.');
  await press(link('So sánh 3 phương án'));
  await heading('So sánh tồn cuối ngày').waitFor();
  const leads = iv.locator('tr').filter({ hasText: 'Thời gian giao cơ sở' });
  assert.deepEqual(await leads.locator('td').allTextContents(), ['3 ngày', '1 ngày', '7 ngày']);
  await show(heading('Trung bình qua 100 lần lấy mẫu'));
  await explain('So sánh trung bình   ·   Giao sớm có thể giảm phần thiếu. Cần xem cả lượng tồn phải giữ.', 4.7);
  await show(heading('So sánh tồn cuối ngày'));
  await explain('Lần lấy mẫu đầu tiên   ·   Đường tồn A, B và C giả định một đơn vị bán giảm một đơn vị tồn.', 5);
  await show(leads);
  await explain('Tồn ghi nhận giữ nguyên. Các phương án không tạo đơn thật hay xác nhận hiệu quả kinh doanh.');
  await show(link('Lưu kịch bản'));
  const save = page.waitForEvent('download');
  await press(link('Lưu kịch bản'));
  const download = await save;
  await press(link('Khôi phục'));
  const choose = page.waitForEvent('filechooser');
  await press(link('Mở kịch bản'));
  await (await choose).setFiles(await download.path());
  await link('Phát lại và đối chiếu').waitFor();
  await explain('Lưu kịch bản tại máy   ·   Mở lại thông số đã lưu trên đúng mã và ngày chốt.', 4.4);
  await press(link('Phát lại và đối chiếu'));
  const verified = iv.getByText(/kết quả đều khớp với tệp/);
  await verified.waitFor();
  await show(verified);
  await explain('Máy vừa chạy lại mô phỏng và kiểm tra phiên bản, dữ liệu đầu vào cùng kết quả.', 4.3);
  await example('VN2 · Mức đáp ứng');
  await heading('Chi phí và mức đáp ứng').waitFor();
  await show(heading('Chi phí và mức đáp ứng'));
  await press(link('Thử phân vị 95%'));
  await checked('Đã chọn trong mô phỏng').waitFor();
  await explain('VN2   ·   Thử phân vị 95% cho một mã khác. Quy tắc chi phí chỉ áp dụng trong cuộc thi.');
  await field('Hậu kiểm cả tám tuần').check();
  await heading('Hậu kiểm · Tám tuần VN2').waitFor();
  await show(heading('Hậu kiểm · Tám tuần VN2'));
  await explain('Hậu kiểm tám tuần   ·   So sánh chi phí và số lượng thiếu với đối chứng do ban tổ chức cung cấp.');
  await tab('Bản sao số');
  await checked('Chưa gắn vị trí').waitFor();
  await explain('Kho và kệ   ·   Không có bản đồ đã xác minh của cùng cửa hàng. Mã công khai chưa được gắn vào kệ.');
  await press(link('Xem cửa hàng tổng hợp 2D/3D'));
  await heading('Cửa hàng tổng hợp R12').waitFor();
  await select('Kệ', 'featured-display');
  await heading('Bánh gạo giòn').waitFor();
  await explain('Cửa hàng tổng hợp R12   ·   Chọn một kệ trên bản đồ. Số tồn cả cửa hàng không chia đều lên kệ.');
  await field('Giả định kiểm tra thấy kệ gạo trống').check();
  await checked('Chờ xác minh · Chưa giao việc').waitFor();
  await explain('Tình huống tổng hợp   ·   Giả định kệ trống dù kho còn hàng. Hệ thống yêu cầu xác minh.');
  await press(link('3D'));
  await iv.locator('canvas.sc-webgl, .sc-fallback-status').waitFor();
  report.webgl = await iv.locator('canvas.sc-webgl').isVisible();
  if (report.webgl) {
    await iv.locator('.sc-inventory-marker').first().waitFor();
    await press(link('Phóng to'));
    await explain('Góc nhìn 3D   ·   Các ký hiệu chỉ áp dụng cho hình học tổng hợp và phiên mô phỏng này.', 4.8);
  }
  await press(link('Trở về dữ liệu công khai'));
  await checked('Chưa gắn vị trí').waitFor();
  if (existsSync(join(root, 'agrishelf.json'))) {
    await press(link('Xem ảnh kệ công khai'));
    await heading('Táo · 4 điểm chú thích').waitFor();
    await field('Hiện nhãn').uncheck();
    await pause(650);
    await field('Hiện nhãn').check();
    await field('Chọn điểm chú thích').press('ArrowRight');
    await checked('Điểm 2/4 · x = 57 · y = 97 pixel').waitFor();
    await explain('AgriShelf v4   ·   Jano, Kharbeche và Hamila   ·   CC BY 4.0   ·   Ảnh thu nhỏ, hiển thị lại nhãn.', 4);
    await explain('Các điểm chỉ xác định vị trí trong ảnh. Cần sơ đồ và bằng chứng cùng cửa hàng để đối chiếu với kho.', 4.4);
    await press(link('Trở về bản đồ'));
  }
  await tab('Tổng quan');
  await heading('Lượng bán và khả năng đáp ứng theo tuần').waitFor();
  await select('Bộ dữ liệu', 'set-c');
  await heading('Độ phủ tồn kho').waitFor();
  if (existsSync(join(root, 'risk-tw-nhi.json')) && existsSync(join(root, 'tw-nhi.json'))) {
    await top();
    await select('Bộ dữ liệu', 'intraday');
    const frame = iv.getByRole('region', { name: 'Số dư của cơ sở' });
    await frame.getByText('3 chiếc', { exact: true }).waitFor();
    await checked('69,57%').waitFor();
    await show(frame);
    await explain('NHI Đài Loan   ·   Cơ sở DB85 còn 3 khẩu trang theo bản tin. Không suy ra số đã bán hoặc tồn kệ.');
    await press(checked('Giải thích điểm bằng TreeSHAP'));
    await show(iv.locator('.iv-minute-risk'));
    await explain('Điểm 69,57% cho khả năng bản tin thứ năm tới báo 0. Cùng xem yếu tố làm thay đổi điểm.');
    await field('Hậu kiểm sau 5 bản tin').check();
    const review = iv.getByRole('region', { name: 'Hậu kiểm bản tin' });
    await review.getByText(/Báo trước đúng/).waitFor();
    await show(review);
    await explain('Hậu kiểm   ·   Bản tin sau năm bước ghi số dư bằng 0. Các lượt liên tiếp có thể cùng báo một đợt.');
    await press(link('Bản tin tiếp'));
    const simulation = iv.getByRole('region', { name: 'Mô phỏng nhịp đọc' });
    await simulation.getByText(/Giữ bản cũ sẽ báo còn hàng/).waitFor();
    await show(simulation);
    await explain('Đọc thưa   ·   Số cũ là 27 dù bản tin mới báo 0. Thử ngừng dùng dữ liệu cũ hơn 300 giây.');
    await press(checked('Chọn cơ sở khác hoặc mở tình huống'));
    await press(link('Bản 18 · Cơ sở C338'));
    await heading('TW-C338900CB09965').waitFor();
    await field('Hậu kiểm sau 5 bản tin').check();
    await review.getByText(/Báo sai ở mốc đánh giá/).waitFor();
    await show(review);
    await explain('Cơ sở C338   ·   Mô hình cũng có thể sai. Vẫn còn 3 chiếc ở mốc kiểm tra dù điểm trên 73%.');
    await show(iv.locator('footer'));
    await explain('Nguồn NHI   ·   Dữ liệu mở Đài Loan, bản lưu của Kiang. Chỉ giữ mã đã ẩn và các trường cần thiết.');
    await press(link('Về sổ tồn kho'));
    await heading('Độ phủ tồn kho').waitFor();
  }
  await top();
  await explain('Nguồn   ·   Jimmy Smith và LemeBase, Vandeput (SupChains), Dingdong-Inc   ·   CC BY 4.0.', 4.2);
  await explain('SmartStore   ·   Dữ liệu nghiên cứu công khai. P0 vẫn là mặc định. Không có đặt hàng hay giao việc thật.', 5);
  return finish();
  async function finish() {
    report.elapsed = elapsed();
    assert.deepEqual(report.failures, []);
    assert.ok(report.calls >= 20);
    const video = page.video();
    await page.close();
    return await video.path();
  }
}

const release = await captureLease('record');
let browser, app;
try {
  mkdirSync(directory, { recursive: true });
  console.log('Walkthrough', directory);
  report.ffmpeg = execute('ffmpeg', ['-version']).split('\n')[0].trim();
  execute('ffprobe', ['-version']);
  app = await startModernFrontend({ args: ['--public-inventory'], env: { ...process.env, SMARTSTORE_FRONTEND_PORT: '0' } });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  report.chrome = browser.version();
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'vi-VN',
    recordVideo: { dir: directory, size: viewport } });
  const source = await walkthrough(context, app.url);
  await context.close();
  await browser.close();
  browser = null;
  await stopModernFrontendServer(app.server);
  app = null;
  assert.ok(statSync(source).isFile());
  await render(source);
  writeFileSync(join(directory, 'evidence.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
} finally {
  await browser?.close();
  if (app) await stopModernFrontendServer(app.server);
  await release();
}
