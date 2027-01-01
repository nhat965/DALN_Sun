// Read-only preflight for the existing SmartStore server. No model or acquisition jobs.
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const shortcut = 'Mo_SmartStore_Inventory_v1.cmd';
export const spatialShortcut = 'Mo_SmartStore_Spatial_Twin_v1.cmd';

// Only install into a local, non-redirected directory. Never overwrite a
// launcher, even when it belongs to a different SmartStore checkout.
export function installLauncher(root, directory = 'D:\\SmartStore_Demos', kind = 'inventory') {
  if (!['inventory','spatial'].includes(kind)) throw Error('Tên ứng dụng không hợp lệ.');
  const fileName = kind === 'spatial' ? spatialShortcut : shortcut;
  if (process.platform !== 'win32') throw Error('Lệnh này dành cho Windows. Trên hệ khác dùng retail:inventory:dev.');
  const workspace = realpathSync(root);
  const target = resolve(directory);
  if (![workspace, target].every(p => /^[A-Za-z]:\\/.test(p) && !/[\r\n"%]/.test(p))) throw Error('Cần đường dẫn nội bộ hợp lệ.');
  if (!existsSync(join(workspace, 'scripts',kind+'.mjs'))) throw Error('Thiếu scripts/'+kind+'.mjs.');
  const template = readFileSync(join(workspace, 'scripts', fileName), 'utf8');
  const marker = 'set "ROOT=%~dp0.."';
  if (template.split(marker).length !== 2) throw Error('Mẫu launcher không hợp lệ.');
  const content = template.replace(marker, () => 'set "ROOT=' + workspace + '"').replace(/\r?\n/g, '\r\n');
  if (!existsSync(target)) mkdirSync(target);
  const info = lstatSync(target);
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(target).toLowerCase() !== target.toLowerCase()) {
    throw Error('Thư mục đích bị chuyển hướng.');
  }
  const path = join(target, fileName);
  try {
    writeFileSync(path, content, { flag: 'wx' });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    const file = lstatSync(path);
    if (file.isSymbolicLink() || !file.isFile() || file.size !== Buffer.byteLength(content) ||
        readFileSync(path, 'utf8') !== content) throw Error('Đã có tệp khác ở đích. Giữ nguyên tệp hiện có.');
  }
  return path;
}

export function requireDashboard(root) {
  if (Number(process.versions.node.split('.')[0]) < 24) throw Error('Cần Node.js 24 để đọc chỉ mục SQLite.');
  if (!existsSync(join(root, 'node_modules/ajv/package.json')) || !existsSync(join(root, 'frontend/node_modules/react/package.json'))) {
    throw Error('Chạy npm ci và npm --prefix frontend ci trong worktree trước khi mở.');
  }
  const dist = join(root, 'frontend/dist');
  const assets = join(dist, 'assets');
  const index = join(dist, 'index.html');
  const build = () => { throw Error('Thiếu giao diện tồn kho hoặc bản dựng không đầy đủ. Chạy npm run frontend:build.'); };
  if (!existsSync(assets) || !statSync(assets).isDirectory() || !existsSync(index) || !statSync(index).isFile()) build();
  const required = Array.from(readFileSync(index, 'utf8').matchAll(/(?:src|href)="\/app\/assets\/([\w.-]+\.(?:js|css))"/g), m => m[1]);
  let manifest;
  try { manifest = JSON.parse(readFileSync(join(dist, '.vite/manifest.json'), 'utf8')); }
  catch { build(); }
  const entry = manifest?.['index.html'];
  if (!entry?.isEntry || !required.some(file => 'assets/' + file === entry.file)) build();
  const seen = new Set();
  const files = new Set(required.map(file => 'assets/' + file));
  const visit = (key, dynamic) => {
    if (seen.has(key)) return;
    const chunk = manifest[key];
    if (!chunk?.file) build();
    seen.add(key);
    files.add(chunk.file);
    for (const name of [...(chunk.css ?? []), ...(chunk.assets ?? [])]) files.add(name);
    for (const dep of chunk.imports ?? []) visit(dep, dynamic);
    if (dynamic) for (const dep of chunk.dynamicImports ?? []) visit(dep, true);
  };
  // Follow every lazy dependency of inventory, including nested simulation
  // and evidence modules. Unrelated workspaces may load their own features.
  visit('index.html', false);
  // Rollup can give the shared InventoryTwin bundle a generated manifest key.
  const workspace = [...seen].flatMap(key => manifest[key].dynamicImports ?? [])
    .find(key => manifest[key]?.name === 'InventoryTwin' || key === 'src/intelligence/inventory/InventoryTwin.tsx');
  if (!workspace) build();
  visit(workspace, true);
  for (const file of files) {
    if (!/^assets\/[\w.-]+$/.test(file)) build();
    const path = join(dist, file);
    const info = existsSync(path) && statSync(path);
    if (!info || !info.isFile() || !info.size) build();
  }
}

// Return the main ledger for the header and the Back button. Standalone
// modes keep their own explicitly selected source in the tab parameters.
export function opening(sources, requested) {
  const first = sources.find(s => s.available);
  if (requested !== undefined) {
    const selected = sources.find(s => s.dataset === requested);
    if (selected && !selected.available) throw Error('Thiếu chỉ mục của ' + requested + '. Giữ nguyên nguồn đã chọn.');
    if (selected) return requested;
    if (!first) return undefined;
  }
  if (!first) throw Error('Không có chỉ mục hợp lệ. Không tự tải hay huấn luyện.');
  return sources.some(s => s.dataset === 'set-c' && s.available) ? 'set-c' : first.dataset;
}

export function probeStudies(read, modes, transferDates = []) {
  const probe = (route, args, payload) => {
    const r = read(route, new URLSearchParams(args).toString(), payload);
    if (r.status === 200) return r.body.data;
  };
  const results = [];
  function check(id, available, command) {
    results.push({ id, available: Boolean(available), ...(!available && { command: 'npm run retail:inventory:' + command }) });
  }
  for (const name of ['validation', 'retrospective', 'replication']) {
    check('lt-' + name, probe('policy-catalog', { dataset: 'freshretailnet-lt', window: name }), 'policy');
  }
  check('agrishelf', probe('shelf-catalog', { dataset: 'agrishelf' }), 'shelf -- prepare rồi npm run retail:inventory:shelf -- build');
  check('restockcheck', probe('pickup-catalog', { dataset: 'restockcheck' }), 'build');
  check('cgc-primary · hậu kiểm phi thương mại', probe('commercial-catalog',
    { dataset: 'cgc-primary', region: 'CA-MB', week: 20, review: 1 })?.items?.length === 15,
    'flows -- prepare rồi npm run retail:inventory:flows -- build');
  const [, store, sku, date, step] = modes.intraday;
  const intraday = probe('intraday-replay', { dataset: 'tw-nhi', store, sku, date, step });
  check('tw-nhi', intraday?.state, 'intraday -- prepare rồi npm run retail:inventory:intraday -- build');
  check('risk-tw-nhi', intraday?.score?.explanation, 'intraday -- study');
  for (const date of transferDates) {
    const list = probe('intraday-catalog', { dataset: 'tw-nhi', date, step: 0, sku });
    check('tw-nhi · ' + date, list?.watch && list.scoreIndex, 'transfer -- prepare rồi npm run retail:inventory:transfer -- build');
  }
  check('apparel · nghiên cứu phi thương mại', probe('apparel-catalog', { dataset: 'apparel', date: modes.apparel[2] }), 'apparel -- --fetch');
  const select = key => {
    const [dataset, store, sku, date] = modes[key];
    return { dataset, store, sku, date };
  };
  for (const key of ['risk', 'ledger', 'weekly', 'transition']) {
    const q = select(key);
    const item = probe('replay', q);
    if (key === 'transition') check('balance-set-d', item?.balanceRisk?.status === 'AVAILABLE', 'balance');
    else check('forecast-' + q.dataset, item?.predictions?.checksum, 'forecast');
    if (key === 'transition' || key === 'risk') {
      check('alignment-' + q.dataset, item?.alignment?.comparison?.status === 'DIAGNOSTIC', 'alignment');
    }
    if (key === 'risk') check('calendar-set-c', item?.alignment?.calendar?.status === 'EXPLORATORY', 'calendar');
  }
  const q = select('orders');
  if (modes.capacity) {
    const chosen = select('capacity');
    const r = read('replay',new URLSearchParams(chosen).toString());
    const origin = r.status === 200 && r.body.data;
    const f = origin && origin.predictions.current.find(row=>row.horizon===1);
    const ready = f && probe('simulation',{...chosen,index:r.body.index,revision:r.body.revision,channel:origin.state.channelId},{
      mode:'WEEKLY_CAPACITY',assumeBook:true,snapshot:origin.state.checksum,
      forecast:{index:origin.predictions.checksum,model:f.model},
      settings:{units:3000,slots:125,pack:1,usablePercent:100},list:{method:'MARGINAL_Q90',group:'REQUESTED',page:1},
    });
    check('capacity-test-shop', ready?.status === 'SIMULATION_ONLY', f ? 'capacity:build' : 'forecast rồi npm run retail:inventory:capacity:build');
  }
  const snapshot = probe('snapshot', q)?.checksum;
  check('vn2', snapshot && probe('simulation', q, { mode: 'VN2', snapshot, review: false, percentile: 80 }), 'build');
  return results;
}

export async function launch(startModernFrontend, env = process.env, notify = console.info) {
  const args = ['--public-inventory'];
  try {
    return await startModernFrontend({ args, env });
  } catch (err) {
    if (err.code !== 'EADDRINUSE') throw err;
    notify('Cổng đang dùng. Chuyển sang cổng cục bộ còn trống.');
    return startModernFrontend({ args, env: { ...env, SMARTSTORE_FRONTEND_PORT: '0' } });
  }
}
