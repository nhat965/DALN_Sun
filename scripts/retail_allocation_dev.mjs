import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';

const env = { ...process.env, SMARTSTORE_FRONTEND_PORT: process.env.SMARTSTORE_FRONTEND_PORT ?? '18779' };
const end = env.RETAIL_JOB_END ? Date.parse(env.RETAIL_JOB_END) - 5000 : Date.now() + 2 * 3600000;
if (!Number.isFinite(end) || end <= Date.now()) throw Error('Expired session');
const { server, url } = await startModernFrontend({ env, args: ['--public-retail'] });
console.log('SmartStore · ' + url.replace('#intelligence', '&allocation=v2#intelligence'));
console.log('Press Ctrl+C to close. Session ends at ' + new Date(end).toISOString());
const timeout = setTimeout(shutdown, end - Date.now());
function shutdown() {
  clearTimeout(timeout);
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  stopModernFrontendServer(server).catch(error => { console.error(error.message); process.exitCode = 1; });
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
