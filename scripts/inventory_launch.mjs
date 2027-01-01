// Read-only preflight for the existing SmartStore server. No model or acquisition jobs.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const shortcut = 'Mo_SmartStore_Inventory_v1.cmd';

// Only install into a local, non-redirected directory. Never overwrite a
// launcher, even when it belongs to a different SmartStore checkout.
export function installLauncher(root, directory = 'D:\\SmartStore_Demos') {
  if (process.platform !== 'win32') throw Error('Lệnh này dành cho Windows. Trên hệ khác dùng retail:inventory:dev.');
  const workspace = realpathSync(root);
  const target = resolve(directory);
  if (![workspace, target].every(p => /^[A-Za-z]:\\/.test(p) && !/[\r\n"%]/.test(p))) throw Error('Cần đường dẫn nội bộ hợp lệ.');
  if (!existsSync(join(workspace, 'scripts/inventory.mjs'))) throw Error('Thiếu scripts/inventory.mjs.');
  const template = readFileSync(join(workspace, 'scripts', shortcut), 'utf8');
  const marker = 'set "ROOT=%~dp0.."';
  if (template.split(marker).length !== 2) throw Error('Mẫu launcher không hợp lệ.');
  const content = template.replace(marker, () => 'set "ROOT=' + workspace + '"').replace(/\r?\n/g, '\r\n');
  if (!existsSync(target)) mkdirSync(target);
  const info = lstatSync(target);
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(target).toLowerCase() !== target.toLowerCase()) {
    throw Error('Thư mục đích bị chuyển hướng.');
  }
  const path = join(target, shortcut);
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
  const chunks = readdirSync(assets);
  for (const module of ['InventoryTwin', 'PolicyAllocation', 'Replenishment', 'SpatialInventory', 'ApparelReplay', 'PickupReplay', 'ShelfReview']) {
    const chunk = chunks.find(file => file.startsWith(module + '-') && file.endsWith('.js'));
    if (!chunk) build();
    required.push(chunk);
  }
  if (!required.some(n => n.startsWith('index-') && n.endsWith('.js')) ||
      !required.every(file => {
        const path = join(assets, file);
        const info = existsSync(path) && statSync(path);
        return info && info.isFile() && info.size > 0;
      })) build();
}

// An explicit request must never land on a different data source.
export function opening(sources, requested) {
  const first = sources.find(s => s.available);
  if (requested !== undefined) {
    const selected = sources.find(s => s.dataset === requested);
    if (selected && !selected.available) throw Error('Thiếu chỉ mục của ' + requested + '. Giữ nguyên nguồn đã chọn.');
    return requested;
  }
  if (!first) throw Error('Không có chỉ mục hợp lệ. Không tự tải hay huấn luyện.');
  return sources.some(s => s.dataset === 'set-c' && s.available) ? 'set-c' : first.dataset;
}

export function probeStudies(read, modes) {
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
  const snapshot = probe('snapshot', q)?.checksum;
  check('vn2', snapshot && probe('simulation', q, { mode: 'VN2', snapshot, review: false, percentile: 80 }), 'build');
  return results;
}

export async function launch(startModernFrontend, env = process.env) {
  const args = ['--public-inventory'];
  try {
    return await startModernFrontend({ args, env });
  } catch (err) {
    if (err.code !== 'EADDRINUSE') throw err;
    console.info('Cổng đang dùng. Chuyển sang cổng cục bộ còn trống.');
    return startModernFrontend({ args, env: { ...env, SMARTSTORE_FRONTEND_PORT: '0' } });
  }
}
