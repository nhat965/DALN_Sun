import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { installLauncher, launch, opening, probeStudies, requireDashboard } from './inventory_launch.mjs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const python = join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const [task, ...args] = process.argv.slice(2);
const studies = { queue: 'packages.dataset_validation.inventory_queue', originals: 'packages.dataset_validation.inventory_originals',
  storage: 'packages.dataset_manifest.inventory_storage',
  'weekly-check': 'packages.dataset_validation.inventory_weekly_ledger',
  'capacity-index': 'packages.dataset_validation.inventory_capacity_index',
  'capacity-check': 'packages.dataset_validation.inventory_capacity',
  intraday: 'packages.dataset_validation.inventory_intraday',
  transfer: 'packages.dataset_validation.inventory_nhi_transfer',
  flows: 'packages.dataset_validation.inventory_commercial',
  staleness: 'packages.dataset_validation.inventory_staleness',
  bounds: 'packages.dataset_validation.inventory_balance_replay',
  calendar: 'packages.dataset_validation.inventory_calendar', alignment: 'packages.dataset_validation.inventory_alignment', apparel: 'packages.dataset_validation.inventory_apparel', grocery: 'packages.dataset_validation.inventory_grocery', balance: 'packages.dataset_validation.inventory_balance', report: 'packages.dataset_validation.inventory_summary', shelf: 'packages.dataset_validation.inventory_shelf',
  vn2: 'packages.dataset_validation.inventory_vn2', pickup: 'packages.dataset_validation.inventory_pickup', policy: 'packages.dataset_validation.inventory_policy',
  forecast: 'packages.dataset_validation.inventory_forecast',
  recovery: 'packages.dataset_validation.inventory_recovery',
  prepare: 'packages.dataset_manifest.inventory', build: 'packages.dataset_validation.inventory_index' };
const modes = {
  flows: ['commercial', 'CA-MB', 'WHEAT', '20', '0'],
  'flows-dates': ['commercial', 'CA-MB', 'WHEAT', '48', '0'],
  'flows-combined': ['commercial', 'CA-MB', 'WHEAT', '52', '1'],
  intraday: ['intraday', 'TW-DB85B762D3F7DA', 'MASK-A', '2020-03-28', '41'],
  'intraday-miss': ['intraday', 'TW-C338900CB09965', 'MASK-A', '2020-03-28', '17'],
  'intraday-gap': ['intraday', 'TW-977084CDE4167C', 'MASK-A', '2020-03-28', '48'],
  'intraday-transfer': ['intraday', 'TW-24F48F0D58430B', 'MASK-C', '2020-04-25', '40'],
  apparel: ['apparel', 'A-69734DB71B9115', '2026-08-18'],
  cycle: ['bhagwati', 'BHAGWATI', 'B01', '2022-10-31', 'simulation'],
  negative: ['set-d', 'STR-1006', 'PROD-138995', '2026-03-21', 'product'],
  rotation: ['set-d', 'STR-1006', '2026-03-21', 'queue', '10', '1'],
  priority: ['set-d', 'STR-1006', '2026-03-21', 'queue', '10', 'sale'],
  missing: ['set-d', 'STR-1006', 'PROD-100353', '2026-01-19', 'product'],
  gap: ['set-d', 'STR-1006', 'PROD-100435', '2026-01-16', 'replay'],
  followup: ['set-d', 'STR-1006', 'PROD-100435', '2026-01-16', 'product'],
  interval: ['set-d', 'STR-1198', 'PROD-159674', '2026-04-03', 'product'],
  transition: ['set-d', 'STR-1222', 'PROD-100805', '2026-04-02', 'replay'],
  closing: ['set-c', 'STR-006', 'PROD-0000202', '2025-01-26', 'product'],
  stale: ['set-c', 'STR-016', 'PROD-0000310', '2026-04-20', 'product'],
  risk: ['set-c', 'STR-006', 'PROD-0000202', '2025-02-04', 'product'],
  spatial: ['exercise'],
  shelf: ['shelf', 'tray-apple'],
  pickup: ['pickup', 'R032', 'MK1E4LL/A', '2026-11-17T13:45:22Z'],
  allocation: ['validation', '2024-10-14', '16', '2024-10-17', '11', '10', 'policy', '156'],
  lastslot: ['validation', '2024-10-14', '358', '2024-10-19', '11', '10', 'policy', '376'],
  service: ['set-a', '63', '124', '2024-04-14', 'simulation'],
  orders: ['set-a', '61', '23', '2024-04-14', 'simulation'],
  orders60: ['set-a', '60', '126', '2024-04-14', 'simulation'],
  weekly: ['set-a', '45', '17', '2023-02-19', 'replay'],
  ledger: ['test-shop', 'SHOP', 'A159343', '2021-02-21', 'replay'],
  book: ['test-shop', 'SHOP', 'A101554', '2022-03-06', 'simulation'],
  'book-extra': ['test-shop', 'SHOP', 'A100303', '2022-03-06', 'simulation'],
  capacity: ['test-shop', 'SHOP', 'A118582', '2022-03-06', 'simulation', '1'],
  'capacity-cost': ['test-shop', 'SHOP', 'A101554', '2022-03-06', 'simulation', '1'],
  volatile: ['set-c', 'STR-010', 'PROD-0000148', '2025-07-26', 'replay'],
  simulate: ['set-c', 'STR-026', 'PROD-0000116', '2024-10-28', 'simulation'],
  delivery: ['set-c', 'STR-016', 'PROD-0000307', '2025-07-07', 'simulation'],
  'delivery-gap': ['set-d', 'STR-1198', 'PROD-159674', '2026-04-03', 'simulation'],
};
const help = 'npm run retail:inventory:dev -- --open [' + Object.keys(modes).join('|') + ']';
function run(file, params) {
  const result = spawnSync(file, params, { cwd: root, stdio: 'inherit', windowsHide: true,
    env: { ...process.env, PYTHONUTF8: '1', OMP_NUM_THREADS: '3', OPENBLAS_NUM_THREADS: '1', MKL_NUM_THREADS: '1' } });
  if (result.status !== 0 || result.error) throw Error('Lệnh không hoàn tất. Xem thông báo bên trên.');
}
async function dev() {
  const doctor = task === 'doctor';
  const names = args.filter(a => a !== '--open');
  const selected = names[0];
  if ((doctor && args.length) || names.length > 1 || args.length > names.length + 1 ||
      (selected !== undefined && !Object.hasOwn(modes, selected))) throw Error(help);
  requireDashboard(root);
  const { createInventoryQuery, inventoryBase } = await import('../packages/retail_dashboard/inventory_api.mjs');
  const api = createInventoryQuery();
  let initial;
  try {
    const { sources } = api.query(inventoryBase + 'readiness.json').body;
    if (doctor) {
      console.log('Node ' + process.version + ' · Đã kiểm tra các tệp giao diện.');
      for (const s of sources) console.log(s.dataset + ' · ' + (s.available ?
        s.stores + ' cửa hàng · ' + s.products + ' mã · ' + s.first + ' – ' + s.last : 'Chưa sẵn sàng'));
      const { transferDates } = await import('../packages/dataset_manifest/inventory_nhi.mjs');
      const probes = probeStudies((route, q, body) => api.query(inventoryBase + route + '.json', q, body), modes, transferDates);
      for (const p of probes) console.log(p.id + ' · ' + (p.available ? 'Sẵn sàng' : 'Tuỳ chọn chưa sẵn sàng · ' + p.command));
      console.log(existsSync(python) ? 'Có .venv để chạy nghiên cứu.' : 'Thiếu .venv cho nghiên cứu. Vẫn có thể xem các chỉ mục đã dựng.');
    }
    if (!sources.every(s => s.available)) {
      console.warn('Nguồn chưa sẵn sàng:', sources.filter(s => !s.available).map(s => s.dataset).join(', '));
      console.warn('Chuẩn bị dữ liệu bằng npm run retail:inventory:prepare rồi npm run retail:inventory:build.');
    }
    initial = opening(sources, selected === undefined ? undefined : modes[selected][0]);
  } finally { api.close(); }
  const { startModernFrontend, stopModernFrontendServer } = await import('../frontend/spatial-start.mjs');
  const app = await launch(startModernFrontend);
  const url = new URL(app.url);
  if (selected) {
    const params = modes[selected][0] === 'commercial' ? ['tab', 'cgRegion', 'cgCommodity', 'cgWeek', 'cgCombined'] :
      modes[selected][0] === 'intraday' ? ['tab', 'twStore', 'twSku', 'twDate', 'twStep'] :
      selected === 'apparel' ? ['tab', 'apSku', 'apDate'] : selected === 'shelf' ? ['tab', 'photo'] : selected === 'pickup' ? ['tab', 'rcStore', 'rcSku', 'rcAt'] :
      ['rotation','priority'].includes(selected) ? ['dataset', 'store', 'date', 'tab', 'budget', 'rotation'] :
      selected === 'spatial' ? ['tab'] : modes[selected][6] === 'policy' ? ['window', 'week', 'ltStore', 'ltDate', 'hour', 'k', 'tab', 'ltSku'] :
      ['dataset', 'store', 'sku', 'date', 'tab', 'capacity'];
    modes[selected].forEach((v, i) => url.searchParams.set('iv.' + params[i], v));
  }
  if (initial && initial !== 'set-c' && !url.searchParams.has('iv.dataset')) {
    console.info('Mở nguồn sẵn sàng đầu tiên · ' + initial);
    url.searchParams.set('iv.dataset', initial);
  }
  if (doctor) {
    try {
      const get = target => fetch(target, { signal: AbortSignal.timeout(10000), redirect: 'error' });
      const index = await get(url);
      const stores = await get(new URL(inventoryBase + 'stores.json?dataset=' + initial, url));
      if (!index.ok || !(await index.text()).includes('id="root"') ||
          !stores.ok || (await stores.json()).dataset !== initial) throw Error('Chưa đọc được ứng dụng trên loopback.');
      console.log('Đã kiểm tra phản hồi giao diện và danh mục ' + initial + ' tại cổng ' + url.port + '. Đóng máy chủ thử.');
    } finally { await stopModernFrontendServer(app.server); }
    return;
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
  const names = args.filter(a => !['--review', '--compare-leads'].includes(a));
  const leads = args.includes('--compare-leads');
  const review = args.includes('--review');
  const name = names[0] ?? (task === 'simulate' ? 'simulate' : 'negative');
  if (leads && (review || task !== 'simulate' || name !== 'simulate')) {
    throw Error('Chạy npm run retail:inventory:simulate -- --compare-leads cho ca Set C.');
  }
  if (!Object.hasOwn(modes, name) || names.length > 1 || args.length > names.length + Number(review) + Number(leads) ||
    (review && ['apparel', 'shelf', 'spatial', 'rotation', 'priority'].includes(name))) throw Error(help);
  if (task === 'simulate' && !['apparel', 'orders', 'orders60', 'service', 'cycle', 'simulate', 'interval', 'risk', 'volatile', 'delivery', 'delivery-gap', 'book', 'book-extra', 'capacity', 'capacity-cost'].includes(name)) {
    throw Error('Chọn simulate, delivery, delivery-gap, book, book-extra, capacity, capacity-cost, interval, risk, volatile, apparel, cycle, orders, orders60 hoặc service. Nguồn còn lại chưa đủ điều kiện mô phỏng.');
  }
  if (review) console.log('HẬU KIỂM · Có sử dụng kết quả sau thời điểm chọn.');
  const [dataset, store, sku, date] = modes[name];
  const { createInventoryQuery, inventoryBase } = await import('../packages/retail_dashboard/inventory_api.mjs');
  const api = createInventoryQuery();
  try {
    if (dataset === 'commercial') {
      if (!review) throw Error('Tệp tổng hợp cuối vụ chỉ dùng cho hậu kiểm. Thêm --review để mở.');
      const key = { dataset: 'cgc-primary', region: store, week: date, combined: modes[name][4], review: '1' };
      const read = (route, query) => api.query(inventoryBase + route + '.json', new URLSearchParams(query).toString());
      const list = read('commercial-catalog', key);
      if (list.status !== 200) throw Error('Chạy retail:inventory:flows lần lượt với prepare và build. Chỉ dùng cho nghiên cứu phi thương mại.');
      const { index, revision, data } = list.body;
      const snapshot = data.items.find(r => r.commodity === sku)?.snapshot;
      const result = read('commercial-replay', { ...key, index, revision, snapshot, commodity: sku });
      if (result.status !== 200) throw Error(result.body.code);
      const { mode, state, scenario, decision, workItem, anomalies, alert } = result.body.data;
      console.log(JSON.stringify({ mode, revision, index, state, decision, workItem, anomalies, alert, scenario,
        citation: result.body.citation, terms: result.body.licenceScope }, null, 2));
      return;
    }
    if (dataset === 'intraday') {
      const base = { dataset: 'tw-nhi', store, sku, date, step: modes[name][4] };
      const read = extra => api.query(inventoryBase + 'intraday-replay.json', new URLSearchParams({ ...base, ...extra }).toString());
      const result = read({ review: review ? '1' : '0' });
      if (result.status !== 200) throw Error(name === 'intraday-transfer' ?
        'Thiếu buổi bổ sung. Dùng retail:inventory:transfer lần lượt với prepare và build sau khi dựng mô hình tháng 3.' :
        'Thiếu dữ liệu theo phút. Dùng retail:inventory:intraday lần lượt với prepare, build và study.');
      const { state, mode, score, scoreStatus, decision, workItem, scenario, review: outcome } = result.body.data;
      const check = read({ stride: '1' });
      if (check.status !== 200 || check.body.data.state.checksum !== state.checksum ||
          scenario.observedSnapshotChecksum !== state.checksum) throw Error('Trạng thái thay đổi khi thử nhịp đọc.');
      console.log(JSON.stringify({ mode, state, scoreStatus, score, action: decision?.action, workItem, scenario,
        unchanged: true, review: outcome, attribution: result.body.attribution, archive: result.body.archive }, null, 2));
      return;
    }
    if (name === 'followup') {
      const key = { dataset, store, date, sku, channel: 'CH-1', budget: '10' };
      const read = (route, args) => {
        const r = api.query(inventoryBase + route + '.json', new URLSearchParams(args).toString());
        if (r.status !== 200) throw Error(r.body.code);
        return r.body;
      };
      const { data, index, revision } = read('inspection', key);
      if (!data.review) throw Error('Chưa có công việc ở mốc đã chọn.');
      const result = { dataset, revision, index, mode: 'AS_OF', inspection: data };
      if (review) {
        result.mode = 'POST_REVIEW';
        result.review = read('inspection-review', { ...key, index, revision, review: '1',
          snapshot: data.snapshot, work: data.review.workItemId }).data;
        const after = read('inspection', { ...key, index, revision });
        if (JSON.stringify(after.data) !== JSON.stringify(data)) throw Error('Công việc thay đổi sau hậu kiểm.');
      }
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    if (name === 'rotation' || name === 'priority') {
      const [dataset, store, date, , budget] = modes[name];
      const result = api.query(inventoryBase + 'queue-comparison.json',
        new URLSearchParams({ dataset, store, date, budget }).toString());
      if (result.status !== 200) throw Error(result.body.code);
      if (name === 'priority') {
        const { data, index, revision } = result.body;
        if (!data.view) throw Error('Cần lập chỉ mục bằng npm run retail:inventory:queue.');
        const plan = api.query(inventoryBase + 'inspection-plan.json', new URLSearchParams({
          dataset, store, date, budget, index, revision, comparison: data.outputChecksum,
        }).toString());
        if (plan.status !== 200) throw Error(plan.body.code);
        console.log(JSON.stringify(plan.body.data, null, 2));
        return;
      }
      console.log(JSON.stringify(result.body.data, null, 2));
      return;
    }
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
    if (modes[name][6] === 'policy') {
      const [window, week, store, date, hour, budget, , sku] = modes[name];
      const common = { dataset: 'freshretailnet-lt', window, store, date, budget };
      const result = api.query(inventoryBase + 'allocation.json', new URLSearchParams({
        ...common, hour, sku, review: review ? '1' : '0',
      }).toString());
      if (result.status !== 200) throw Error('Chưa có nghiên cứu LT. Chạy npm run retail:inventory:policy.');
      const summary = { ...result.body.data };
      if (review) {
        const r = api.query(inventoryBase + 'policy-comparison.json',
          new URLSearchParams({ ...common, week, index: result.body.index, review: '1' }).toString());
        if (r.status !== 200) throw Error(r.body.code);
        summary.credit = r.body.data.audit.rows.filter(v => String(v.sku) === sku ||
          Object.values(v.calls).some(call => call.slot === Number(budget)));
      }
      console.log(JSON.stringify(summary, null, 2));
      return;
    }
    const params = new URLSearchParams({ dataset, store, sku, date }).toString();
    const verifySimulation = (result, expectedSnapshot) => {
      const after = api.query(inventoryBase + 'snapshot.json', params);
      if (result.status !== 'SIMULATION_ONLY' || result.realOrders !== false ||
          result.observedSnapshotChecksum !== expectedSnapshot ||
          after.status !== 200 || after.body.data.checksum !== expectedSnapshot) {
        throw Error('Không đối chiếu được trạng thái quan sát sau khi mô phỏng.');
      }
      return { unchanged: true, realOrders: false, observedSnapshot: expectedSnapshot };
    };
    if (name === 'cycle' && task === 'simulate') {
      const profile = api.query(inventoryBase + 'delivery-profile.json', params);
      if (profile.status !== 200) throw Error(profile.body.code);
      const scenario = { mode: 'CYCLE', snapshot: profile.body.data.snapshot, initial: 10, firstDelivery: 5, review };
      const result = api.query(inventoryBase + 'simulation.json', params, scenario);
      if (result.status !== 200) throw Error(result.body.code);
      const { comparisons, ...report } = result.body.data;
      console.log(JSON.stringify({ ...report, ...verifySimulation(report, scenario.snapshot),
        comparisons: comparisons.map(({ events, ...m }) => m) }, null, 2));
      return;
    }
    if (['orders', 'orders60', 'service'].includes(name)) {
      const state = api.query(inventoryBase + 'snapshot.json', params);
      if (state.status !== 200) throw Error(state.body.code);
      const scenario = { mode: 'VN2', snapshot: state.body.data.checksum, review, percentile: name === 'service' ? 95 : 80 };
      const result = api.query(inventoryBase + 'simulation.json', params, scenario);
      if (result.status !== 200) throw Error(result.body.code);
      const { mode, status, initial, trials, inputChecksum, outputChecksum, scenarioVersion, modelVersion,
        configuration, assumptions, seed, comparisonReference, replayReference } = result.body.data;
      console.log(JSON.stringify({ dataset, store, sku, date, mode, status, initial, inputChecksum, outputChecksum,
        ...verifySimulation(result.body.data, scenario.snapshot), scenarioVersion, modelVersion,
        configuration, assumptions, seed, comparisonReference, replayReference,
        ...(name === 'service' && { service: result.body.data.service }),
        plans: trials.map(t => [t.method, review ? t.total : t.next]) }, null, 2));
      return;
    }
    const simulation = task === 'simulate';
    const assumption = name === 'delivery-gap' ? { days:7, dailyDemand:1 } : name === 'interval' ? { dailyDemand: 1 } : leads ? {
      policy: 'reorder', days: 21, leadTime: 3, quantity: 10, point: 3, safety: 1, minimum: 1, maximum: 20,
      period: 7, variability: 0, samples: 100, seed: 2601, scenarios: ['S0', 'B', 'C'],
      alternatives: { B: { policy: 'reorder', leadTime: 1 }, C: { policy: 'reorder', leadTime: 7 } },
    } : {};
    const before = simulation ? api.query(inventoryBase + 'snapshot.json', params) : null;
    if (before && before.status !== 200) throw Error(before.body.code);
    // The regular simulation endpoint never receives a review flag or post-origin values.
    function reviewPlan(result, scenario) {
      const { index, revision, data } = result.body;
      const { channelId:channel, checksum:snapshot } = before.body.data;
      const identity = new URLSearchParams({ channel, index, revision, review:'1' });
      const response = api.query(inventoryBase + 'simulation-review.json', params + '&' + identity, {
        scenario, snapshot, inputChecksum:data.inputChecksum, outputChecksum:data.outputChecksum,
      });
      if (response.status !== 200) throw Error(response.body.code);
      return response.body.data;
    }
    if (simulation && dataset === 'test-shop') {
      const { data:state, index, revision } = before.body;
      const origin = params + '&' + new URLSearchParams({ index, revision, channel:state.channelId });
      const bundle = api.query(inventoryBase + 'replay.json',origin);
      if (bundle.status !== 200) throw Error(bundle.body.code);
      const { predictions } = bundle.body.data;
      const row = predictions.current.find(r => r.horizon === 1);
      if (!row) throw Error('Cần chỉ mục dự báo tuần của Test-shop. Xem hướng dẫn retail:inventory:forecast.');
      const forecast={index:predictions.checksum,model:row.model};
      const scenario = name.startsWith('capacity') ? {
        mode:'WEEKLY_CAPACITY',assumeBook:true,snapshot:state.checksum,forecast,
        settings:{units:3000,slots:125,pack:1,usablePercent:100},list:{method:'MARGINAL_Q90',group:'REQUESTED',page:1},
      } : { mode:'WEEKLY_LEDGER', assumeBook:true, snapshot:state.checksum,
        forecast, settings:{ pack:1, safety:0, usablePercent:100 } };
      const result = api.query(inventoryBase + 'simulation.json', origin, scenario);
      if (result.status === 503 && name.startsWith('capacity')) throw Error('Chạy npm run retail:inventory:capacity:build để lập bảng phân bổ theo tuần.');
      if (result.status !== 200) throw Error(result.body.code);
      const plan = result.body.data;
      const post = review ? reviewPlan(result,scenario) : undefined;
      console.log(JSON.stringify({ dataset,store,sku,date,mode:review?'POST_REVIEW':'AS_OF',
        status:plan.status, ...verifySimulation(plan,state.checksum), plan, review:post },null,2));
      console.log('npm run retail:inventory:dev -- --open ' + name);
      return;
    }
    if (simulation && name === 'delivery') {
      const recipe = JSON.parse(readFileSync(join(root,'configs/research/inventory-simulation-review-v1.json'),'utf8'));
      const forecast = api.query(inventoryBase + 'forecast.json',params);
      const predictions = forecast.body.data?.predictions;
      const weekly = predictions?.current.find(r=>r.horizon===recipe.horizon);
      if (!weekly || predictions.checksum !== recipe.forecastIndex || forecast.body.index !== recipe.index ||
        forecast.body.revision !== recipe.revision || weekly.cutoff > date) {
        throw Error('Cần đúng chỉ mục dự báo 7 ngày của Set C. Xem hướng dẫn retail:inventory:forecast.');
      }
      const plans = recipe.origins.map(arm=>{
        const scenario = arm === 'history' ? recipe.plan : { ...recipe.plan,
          forecastInput:{statistic:arm,index:predictions.checksum,model:weekly.model} };
        const result = api.query(inventoryBase + 'simulation.json',params,scenario);
        if (result.status !== 200) throw Error(result.body.code);
        return { arm, scenario, result };
      });
      const comparison = plans.map(({arm,scenario,result})=>{
        const { outputChecksum,inputChecksum,configuration,scenarios } = result.body.data;
        const post = review ? reviewPlan(result,scenario) : undefined;
        return { arm, inputChecksum, outputChecksum, dailyDemand:configuration.dailyDemand,
          ...verifySimulation(result.body.data,before.body.data.checksum),
          schedules:scenarios.map(s=>({ lead:s.policy.leadTime, projectedLost:s.firstSample.lostDemandUnits,
            receipts:s.daily.map(d=>d.receivedUnits), checksum:s.outputChecksum })), review:post };
      });
      console.log(JSON.stringify({ dataset,store,sku,date,mode:review?'POST_REVIEW':'AS_OF',
        status:'SIMULATION_ONLY', assumptions:plans[0].result.body.data.assumptions, comparison },null,2));
      console.log('npm run retail:inventory:dev -- --open ' + name);
      return;
    }
    const result = api.query(inventoryBase + (simulation ? 'simulation' : 'replay') + '.json',
      review && !simulation ? params + '&review=1' : params, simulation ? assumption : null);
    if (result.status !== 200) throw Error(result.body.code + ' · kiểm tra dữ liệu bằng retail:inventory:build');
    const { state, decision, workItem, scenarios, inputChecksum, outputChecksum } = result.body.data;
    if (simulation) {
      const { status, scenarioVersion, modelVersion, origins, configuration, assumptions, unitAssumption,
        comparisonReference, replayReference, sampleChecksum } = result.body.data;
      console.log(JSON.stringify({ dataset, store, sku, date, status, inputChecksum, outputChecksum, scenarioVersion,
        modelVersion, origins, configuration, assumptions, unitAssumption, sampleChecksum, comparisonReference,
        replayReference, ...(review && { review:reviewPlan(result,assumption) }),
        ...verifySimulation(result.body.data, before.body.data.checksum),
        demandBasis: ['interval','delivery-gap'].includes(name) ? 'DEMO_ASSUMPTION' : origins.dailyDemand,
        dailyDemand: configuration.dailyDemand,
        simulated: scenarios.map(({ id, title, policy, distribution, firstSample, outputChecksum }) =>
          ({ id, title, ...firstSample, policy, distribution, outputChecksum })) }, null, 2));
    } else console.log(JSON.stringify(
      { state, decision, workItem, mode: result.body.data.mode, gap: result.body.data.gap, stale: result.body.data.stale, balanceRisk: result.body.data.balanceRisk,
        review: result.body.data.review }, null, 2));
    console.log('npm run retail:inventory:dev -- --open ' + name);
  } finally { api.close(); }
}

try {
  if (task === 'flows' && args.length === 1 && args[0] === 'study') {
    run(python, ['-B', '-m', 'packages.dataset_validation.inventory_commercial_study']);
  } else if (task === 'intraday' && args.length === 1 && args[0] === 'replay') {
    run(process.execPath, ['scripts/measure_inventory_intraday.mjs']);
  } else if (task === 'transfer' && args.length === 1 && args[0] === 'verify') {
    run(python, ['-B', '-m', 'packages.dataset_validation.inventory_nhi_report']);
  } else if (task === 'transfer' && args[0] === 'replay') {
    const { transferDates } = await import('../packages/dataset_manifest/inventory_nhi.mjs');
    if (args.length > 2 || (args.length === 2 && !transferDates.includes(args[1]))) throw Error('Buổi chưa đăng ký.');
    for (const date of args.length === 2 ? [args[1]] : transferDates) {
      run(process.execPath, ['scripts/measure_inventory_intraday.mjs', date]);
    }
  } else if (Object.hasOwn(studies, task)) {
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
  } else if (task === 'launcher' && !args.length) {
    console.log('Trình mở SmartStore trên Windows · ' + installLauncher(root));
  } else if (task === 'dev' || task === 'doctor') await dev();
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
