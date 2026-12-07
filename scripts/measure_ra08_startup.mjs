// Fresh real-source wrapper timing, launched independently of the live demonstration server.
import { fork } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const stopAfter = 25000;
if (process.argv[2] === '--worker' && process.send) {
  const { startModernFrontend, stopModernFrontendServer } = await import('../frontend/start.mjs');
  const { server, url } = await startModernFrontend({ env: { SMARTSTORE_FRONTEND_PORT: '0' }, args: [] });
  process.on('message', async message => {
    if (message === 'memory') process.send({ memory: process.memoryUsage(), max_rss_kib: process.resourceUsage().maxRSS });
    if (message === 'shutdown') {
      await stopModernFrontendServer(server);
      process.disconnect();
    }
  });
  // Parent disappearing must not leave behind a local service.
  process.on('disconnect', () => { if (server.listening) void stopModernFrontendServer(server); });
  process.send({ ready: url, pid: process.pid });
} else {
  const out = process.argv[2];
  if (!out || process.argv.length !== 3) throw new Error('Usage: node scripts/measure_ra08_startup.mjs OUT');
  const start = performance.now();
  const worker = fork(fileURLToPath(import.meta.url), ['--worker'], { execArgv: [] });
  const exited = new Promise(resolve => worker.once('exit', (code, signal) => resolve({ code, signal })));
  const timeout = setTimeout(() => worker.kill(), stopAfter);
  let receipt;
  try {
    const message = async () => Promise.race([
      new Promise((resolve, reject) => {
        worker.once('error', reject);
        worker.once('message', resolve);
      }),
      exited.then(info => { throw new Error('Startup measurement worker exited: ' + JSON.stringify(info)); }),
    ]);
    const { ready, pid } = await message();
    const readyMs = performance.now() - start;
    const url = new URL(ready);
    if (url.hostname !== '127.0.0.1' || url.pathname !== '/app/') throw new Error('Unexpected fixture address');
    const navigation = performance.now();
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const body = await response.arrayBuffer();
    const firstGetMs = performance.now() - navigation;
    if (response.status !== 200) throw new Error('Initial shell HTTP ' + response.status);
    const memoryResponse = message();
    worker.send('memory');
    const memory = await memoryResponse;
    worker.send('shutdown');
    const exit = await exited;
    if (exit.code !== 0) throw new Error('Graceful shutdown did not complete');
    receipt = {
      asset_class: 'real', recorded_utc: new Date().toISOString(), worker_pid: pid, url: ready,
      scope: 'One fresh process, canonical built wrapper and real pinned sources. OS cache was not flushed.',
      method: 'Node fork to IPC readiness after loopback listen; then before fetch to complete first HTML body. Explicit helper-driven graceful shutdown. Browser rendering is outside this measurement.',
      process_spawn_to_ready_ms: readyMs, first_shell_get_ms: firstGetMs,
      html_bytes: body.byteLength, status: response.status, memory, exit,
      environment: { node: process.version, platform: process.platform, release: os.release(),
        free_host_memory_bytes_at_end: os.freemem(), total_host_memory_bytes: os.totalmem() },
    };
  } finally {
    clearTimeout(timeout);
    if (worker.connected) worker.disconnect();
    await exited;
  }
  await writeFile(out, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
}
