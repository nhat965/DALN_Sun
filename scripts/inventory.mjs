import { spawn, spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const python = join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const [task, ...args] = process.argv.slice(2);
const studies = { originals: 'packages.dataset_validation.inventory_originals',
  staleness: 'packages.dataset_validation.inventory_staleness',
  bounds: 'packages.dataset_validation.inventory_balance_sensitivity',
  calendar: 'packages.dataset_validation.inventory_calendar', alignment: 'packages.dataset_validation.inventory_alignment', apparel: 'packages.dataset_validation.inventory_apparel', grocery: 'packages.dataset_validation.inventory_grocery', balance: 'packages.dataset_validation.inventory_balance', report: 'packages.dataset_validation.inventory_summary', shelf: 'packages.dataset_validation.inventory_shelf',
  vn2: 'packages.dataset_validation.inventory_vn2', pickup: 'packages.dataset_validation.inventory_pickup', policy: 'packages.dataset_validation.inventory_policy',
  forecast: 'packages.dataset_validation.inventory_forecast',
  recovery: 'packages.dataset_validation.inventory_recovery',
  prepare: 'packages.dataset_manifest.inventory', build: 'packages.dataset_validation.inventory_index' };
const modes = {
  apparel: ['apparel', 'A-69734DB71B9115', '2026-08-18'],
  cycle: ['bhagwati', 'BHAGWATI', 'B01', '2022-10-31', 'simulation'],
  negative: ['set-d', 'STR-1006', 'PROD-138995', '2026-03-21', 'product'],
  missing: ['set-d', 'STR-1006', 'PROD-100353', '2026-01-19', 'product'],
  gap: ['set-d', 'STR-1006', 'PROD-100435', '2026-01-16', 'replay'],
  interval: ['set-d', 'STR-1198', 'PROD-159674', '2026-04-03', 'product'],
  transition: ['set-d', 'STR-1222', 'PROD-100805', '2026-04-02', 'replay'],
  closing: ['set-c', 'STR-006', 'PROD-0000202', '2025-01-26', 'product'],
  stale: ['set-c', 'STR-016', 'PROD-0000310', '2026-04-20', 'product'],
  risk: ['set-c', 'STR-006', 'PROD-0000202', '2025-02-04', 'product'],
  spatial: ['exercise'],
  shelf: ['shelf', 'tray-apple'],
  pickup: ['pickup', 'R032', 'MK1E4LL/A', '2026-11-17T13:45:22Z'],
  allocation: ['validation', '2024-10-14', '16', '2024-10-17', '11', '10', 'policy'],
  service: ['set-a', '63', '124', '2024-04-14', 'simulation'],
  orders: ['set-a', '61', '23', '2024-04-14', 'simulation'],
  orders60: ['set-a', '60', '126', '2024-04-14', 'simulation'],
  weekly: ['set-a', '45', '17', '2023-02-19', 'replay'],
  ledger: ['test-shop', 'SHOP', 'A159343', '2021-02-21', 'replay'],
  volatile: ['set-c', 'STR-010', 'PROD-0000148', '2025-07-26', 'replay'],
  simulate: ['set-c', 'STR-026', 'PROD-0000116', '2024-10-28', 'simulation'],
};
const help = 'npm run retail:inventory:dev -- --open [negative|missing|gap|interval|transition|apparel|cycle|risk|closing|volatile|weekly|ledger|allocation|simulate|spatial|shelf|pickup|orders|orders60|service]';
function run(file, params) {
  const result = spawnSync(file, params, { cwd: root, stdio: 'inherit', windowsHide: true,
    env: { ...process.env, PYTHONUTF8: '1', OMP_NUM_THREADS: '3', OPENBLAS_NUM_THREADS: '1', MKL_NUM_THREADS: '1' } });
  if (result.status !== 0 || result.error) throw Error('Lệnh không hoàn tất. Xem thông báo bên trên.');
}
async function dev() {
  if (+process.versions.node.split('.')[0] < 24) throw Error('Cần Node.js 24 để đọc chỉ mục SQLite.');
  const selected = args.find(a => a !== '--open');
  if (args.some(a => a !== '--open' && !Object.hasOwn(modes, a))) throw Error(help);
  if (!existsSync(join(root, 'node_modules/ajv')) || !existsSync(join(root, 'frontend/node_modules/react'))) {
    throw Error('Chạy npm ci và npm --prefix frontend ci trong worktree trước khi mở.');
  }
  const index = join(root, 'frontend/dist/index.html');
  if (!existsSync(index) || !statSync(index).isFile()) throw Error('Thiếu giao diện. Chạy npm run frontend:build.');
  const { createInventoryQuery, inventoryBase } = await import('../packages/retail_dashboard/inventory_api.mjs');
  const api = createInventoryQuery();
  try {
    const { sources } = api.query(inventoryBase + 'readiness.json').body;
    if (!sources.every(s => s.available)) {
      console.warn('Nguồn chưa sẵn sàng:', sources.filter(s => !s.available).map(s => s.dataset).join(', '));
      console.warn('Chuẩn bị dữ liệu bằng npm run retail:inventory:prepare rồi npm run retail:inventory:build.');
      if (!sources.some(s => s.available)) throw Error('Không có chỉ mục hợp lệ. Không tự tải hay huấn luyện.');
    }
  } finally { api.close(); }
  const { startModernFrontend, stopModernFrontendServer } = await import('../frontend/start.mjs');
  const options = { args: ['--public-inventory'] };
  let app;
  try { app = await startModernFrontend(options); }
  catch (err) {
    if (err.code !== 'EADDRINUSE') throw err;
    console.info('Cổng đang dùng. Chuyển sang cổng cục bộ còn trống.');
    app = await startModernFrontend({ ...options, env: { ...process.env, SMARTSTORE_FRONTEND_PORT: '0' } });
  }
  const url = new URL(app.url);
  if (selected) {
    const params = selected === 'apparel' ? ['tab', 'apSku', 'apDate'] : selected === 'shelf' ? ['tab', 'photo'] : selected === 'pickup' ? ['tab', 'rcStore', 'rcSku', 'rcAt'] :
      selected === 'spatial' ? ['tab'] : selected === 'allocation' ? ['window', 'week', 'ltStore', 'ltDate', 'hour', 'k', 'tab'] :
      ['dataset', 'store', 'sku', 'date', 'tab'];
    modes[selected].forEach((v, i) => url.searchParams.set('iv.' + params[i], v));
  }
  const shutdown = () => stopModernFrontendServer(app.server).catch(() => { process.exitCode = 1; });
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  console.log('SmartStore · ' + url.href);
  console.log('Nhấn Ctrl+C để dừng máy chủ cục bộ.');
  if (args.includes('--open')) {
    const command = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const browser = spawn(command, [url.href], { stdio: 'ignore', windowsHide: true });
    browser.on('error', () => console.warn('Mở đường dẫn đã in ở trên bằng trình duyệt.'));
    browser.unref();
  }
}

async function inspect() {
  const names = args.filter(a => a !== '--review');
  const review = args.includes('--review');
  const name = names[0] ?? (task === 'simulate' ? 'simulate' : 'negative');
  if (!Object.hasOwn(modes, name) || names.length > 1 || args.length > names.length + Number(review) ||
    (review && (['apparel', 'shelf', 'spatial'].includes(name) || (task === 'simulate' && !['orders', 'orders60', 'service', 'cycle'].includes(name))))) throw Error(help);
  if (task === 'simulate' && !['apparel', 'orders', 'orders60', 'service', 'cycle', 'simulate', 'interval', 'risk', 'volatile'].includes(name)) {
    throw Error('Chọn simulate, interval, risk, volatile, apparel, cycle, orders, orders60 hoặc service. Nguồn còn lại chưa đủ điều kiện mô phỏng.');
  }
  if (review) console.log('HẬU KIỂM · Có sử dụng kết quả sau thời điểm chọn.');
  const [dataset, store, sku, date] = modes[name];
  const { createInventoryQuery, inventoryBase } = await import('../packages/retail_dashboard/inventory_api.mjs');
  const api = createInventoryQuery();
  try {
    if (name === 'apparel') {
      const [, article, cutoff] = modes.apparel;
      const result = api.query(inventoryBase + 'apparel-replay.json', new URLSearchParams({
        dataset: 'apparel', sku: article, date: cutoff,
      }).toString());
      if (result.status !== 200) throw Error('Nguồn tùy chọn. Dùng npm run retail:inventory:apparel -- --fetch cho nghiên cứu phi thương mại.');
      const { state, timeline, simulation } = result.body.data;
      console.log(JSON.stringify({ sku: article, cutoff, state: state.inventoryStatus, onHand: state.onHand,
        receipts: state.knownReceipts, reviews: timeline.filter(r => r.review).map(r => r.review),
        license: 'CC BY-NC-SA 4.0', source: 'Tayyab.1805, Kaggle 11707071 v2', simulation }, null, 2));
      return;
    }
    if (name === 'pickup') {
      const [, store, sku, at] = modes.pickup;
      const base = { dataset: 'restockcheck', store, sku, at, review: review ? '1' : '0' };
      const r = api.query(inventoryBase + 'pickup-replay.json', new URLSearchParams(base).toString());
      if (r.status !== 200) throw Error(r.body.code);
      const { state, mode, decision, review: result } = r.body.data;
      console.log(JSON.stringify({ mode, state, decision, review: result }, null, 2));
      return;
    }
    if (name === 'shelf') {
      const result = api.query(inventoryBase + 'shelf-annotation.json', 'dataset=agrishelf&sample=tray-apple');
      if (result.status !== 200) throw Error('Chỉ mục ảnh chưa có. Chuẩn bị và lập chỉ mục bằng retail:inventory:shelf.');
      const { rgb, ...annotation } = result.body.data;
      console.log(JSON.stringify({ binding: result.body.binding, annotation }, null, 2));
      return;
    }
    if (name === 'spatial') {
      const result = api.query(inventoryBase + 'spatial-exercise.json', 'inspect=1');
      if (result.status !== 200) throw Error(result.body.code);
      console.log(JSON.stringify(result.body.products, null, 2));
      return;
    }
    if (name === 'allocation') {
      const [window, , store, date, hour, budget] = modes.allocation;
      const result = api.query(inventoryBase + 'allocation.json', new URLSearchParams({
        dataset: 'freshretailnet-lt', window, store, date, hour, budget, sku: '156', review: review ? '1' : '0',
      }).toString());
      if (result.status !== 200) throw Error('Chưa có nghiên cứu LT. Chạy npm run retail:inventory:policy.');
      console.log(JSON.stringify(result.body.data, null, 2));
      return;
    }
    const params = new URLSearchParams({ dataset, store, sku, date }).toString();
    if (name === 'cycle' && task === 'simulate') {
      const profile = api.query(inventoryBase + 'delivery-profile.json', params);
      if (profile.status !== 200) throw Error(profile.body.code);
      const scenario = { mode: 'CYCLE', snapshot: profile.body.data.snapshot, initial: 10, firstDelivery: 5, review };
      const result = api.query(inventoryBase + 'simulation.json', params, scenario);
      if (result.status !== 200) throw Error(result.body.code);
      const { comparisons, ...report } = result.body.data;
      console.log(JSON.stringify({ ...report, comparisons: comparisons.map(({ events, ...m }) => m) }, null, 2));
      return;
    }
    if (['orders', 'orders60', 'service'].includes(name)) {
      const state = api.query(inventoryBase + 'snapshot.json', params);
      if (state.status !== 200) throw Error(state.body.code);
      const scenario = { mode: 'VN2', snapshot: state.body.data.checksum, review, percentile: name === 'service' ? 95 : 80 };
      const result = api.query(inventoryBase + 'simulation.json', params, scenario);
      if (result.status !== 200) throw Error(result.body.code);
      const { mode, status, initial, trials, inputChecksum, outputChecksum } = result.body.data;
      console.log(JSON.stringify({ mode, status, initial, inputChecksum, outputChecksum,
        ...(name === 'service' && { service: result.body.data.service }),
        plans: trials.map(t => [t.method, review ? t.total : t.next]) }, null, 2));
      return;
    }
    const simulation = task === 'simulate';
    const assumption = name === 'interval' ? { dailyDemand: 1 } : {};
    const result = api.query(inventoryBase + (simulation ? 'simulation' : 'replay') + '.json',
      review ? params + '&review=1' : params, simulation ? assumption : null);
    if (result.status !== 200) throw Error(result.body.code + ' · kiểm tra dữ liệu bằng retail:inventory:build');
    const { state, decision, workItem, scenarios, inputChecksum, outputChecksum } = result.body.data;
    console.log(JSON.stringify(simulation ? { dataset, store, sku, date, inputChecksum, outputChecksum,
      status: result.body.data.status, demandBasis: name === 'interval' ? 'DEMO_ASSUMPTION' : result.body.data.origins.dailyDemand,
      dailyDemand: result.body.data.configuration.dailyDemand, observedSnapshot: result.body.data.observedSnapshotChecksum,
      simulated: scenarios.map(r => ({ id: r.id, title: r.title, ...r.firstSample })) } :
      { state, decision, workItem, mode: result.body.data.mode, gap: result.body.data.gap, stale: result.body.data.stale, balanceRisk: result.body.data.balanceRisk,
        review: result.body.data.review }, null, 2));
    console.log('npm run retail:inventory:dev -- --open ' + name);
  } finally { api.close(); }
}

try {
  if (Object.hasOwn(studies, task)) {
    if (!existsSync(python)) throw Error('Cần .venv và requirements/retail-intelligence.lock.txt.');
    run(python, ['-B', '-m', studies[task], ...args]);
    if (task === 'apparel') run(process.execPath, ['scripts/measure_inventory_apparel.mjs']);
    if (task === 'forecast' && !args.length) run(python, ['-B', '-m', studies.balance]);
    if (task === 'build') {
      run(python, ['-B', '-m', 'packages.dataset_validation.inventory_view']);
      run(python, ['-B', '-m', studies.alignment]);
      run(python, ['-B', '-m', studies.calendar]);
    }
    if (task === 'prepare' || task === 'build') {
      for (const step of [studies.pickup, studies.vn2, studies.grocery]) run(python, ['-B', '-m', step, task]);
    }
  } else if (task === 'dev') await dev();
  else if (task === 'case' || task === 'simulate') await inspect();
  else if (task === 'experiment') {
    run(python, ['-B', '-m', 'packages.dataset_validation.inventory_source_audit']);
    run(process.execPath, ['scripts/inventory_experiment.mjs']);
    run(process.execPath, ['scripts/inventory_sensitivity.mjs']);
    run(process.execPath, ['scripts/inventory_vn2.mjs', 'score']);
    run(process.execPath, ['scripts/inventory_service.mjs']);
    run(process.execPath, ['scripts/inventory_cycle.mjs']);
    run(process.execPath, ['scripts/measure_inventory_projection.mjs']);
  } else throw Error(help);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
