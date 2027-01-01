import { execFile } from 'node:child_process';
import { parseArgs } from 'node:util';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { createIntelligenceQuery } from '../packages/retail_dashboard/intelligence_api.mjs';
import { readCase } from './retail_allocation_case.mjs';

const usage = [
  'npm run retail:allocation:dev -- [--open] [--case saved|lost|near]',
  'Mở Phân bổ lượt kiểm tra trên 127.0.0.1 trong 2 giờ. Dùng Ctrl+C để đóng.',
  'Mặc định phát lại đến ô đã chọn. --case mở tình huống trong Hậu kiểm.',
  'Đổi cổng bằng SMARTSTORE_FRONTEND_PORT. Chỉ đọc chỉ mục đã có.',
].join('\n');

function openBrowser(url) {
  // The argument is an internal loopback URL from the bound server. Avoid
  // shell interpretation of the query string or any user-supplied URL.
  const [file, ...args] = process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler'] :
    process.platform === 'darwin' ? ['open'] : ['xdg-open'];
  execFile(file, [...args, url], { windowsHide: true, timeout: 15000 }, error => {
    if (error) console.warn('Hãy mở đường dẫn SmartStore đã in ở trên trong trình duyệt.');
  });
}

export async function startAllocationDashboard(args, environment, visit = openBrowser) {
  const { values } = parseArgs({ args, options: {
    open: { type: 'boolean' }, case: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) { console.log(usage); return; }
  if (values.case !== undefined && !['saved', 'lost', 'near'].includes(values.case)) throw Error(usage);
  const env = { ...environment, SMARTSTORE_FRONTEND_PORT: environment.SMARTSTORE_FRONTEND_PORT ?? '18779' };
  const limit = Date.now() + 2 * 3600000;
  const end = env.RETAIL_JOB_END ? Math.min(limit, Date.parse(env.RETAIL_JOB_END) - 5000) : limit;
  if (!Number.isFinite(end) || end <= Date.now()) throw Error('Expired session');
  const { server, url } = await startModernFrontend({ env, args: ['--public-retail'] });
  let page = url.replace('#intelligence', '&allocation=v2#intelligence');
  try {
    if (values.case) {
      const api = createIntelligenceQuery(env.SMARTSTORE_PUBLIC_RETAIL_ROOT ?? 'D:/SmartStore_Datasets/FreshRetailNet-50K',
        env.SMARTSTORE_POLICY_ROOT);
      try { page = readCase(api, ['--case', values.case], new URL(url).port).url; }
      finally { api.close(); }
    }
    console.log('SmartStore · ' + page);
    console.log('Ctrl+C để đóng · Tự dừng lúc ' + new Date(end).toLocaleString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
    }) + ' (giờ Việt Nam)');
    if (values.open) visit(page);
  } catch (error) {
    await stopModernFrontendServer(server);
    throw error;
  }
  const timeout = setTimeout(shutdown, end - Date.now());
  let closing;
  function shutdown() {
    clearTimeout(timeout);
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
    return closing ??= stopModernFrontendServer(server).catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  return { page, shutdown };
}

if (import.meta.main) {
  try { await startAllocationDashboard(process.argv.slice(2), process.env); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
