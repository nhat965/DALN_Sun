// Synthetic browser QA fault harness. Production startup never imports this module.
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createModernFrontendServer, stopModernFrontendServer } from '../frontend/start.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cases = new Set(['healthy', 'review503', 'network', 'slow', 'conflict']);
const slowSampleMs = 750;

export async function serveFaultFixture(port = 18808) {
  const reviewDirectory = await mkdtemp(path.join(path.resolve(os.tmpdir()), 'ra08-fault-review-'));
  const removeJournal = () => {
    if (path.dirname(reviewDirectory) !== path.resolve(os.tmpdir())
        || !/^ra08-fault-review-/u.test(path.basename(reviewDirectory))) throw new Error('Unexpected fixture journal path');
    return rm(reviewDirectory, { recursive: true, force: true });
  };
  let server;
  try {
    server = createModernFrontendServer(root, undefined, { reviewDirectory });
    const [delegate] = server.listeners('request');
    server.removeListener('request', delegate);
    let active = 'healthy';
    let conflictPending = false;
    server.on('request', (request, response) => {
      const { host, origin, 'sec-fetch-site': site } = request.headers;
      const allowed = ['127.0.0.1:' + request.socket.localPort, 'localhost:' + request.socket.localPort];
      if (request.socket.remoteAddress !== '127.0.0.1' || !allowed.includes(host)
          || site === 'cross-site' || (origin !== undefined && origin !== 'http://' + host)) {
        delegate.call(server, request, response);
        return;
      }
      const [route, query = ''] = request.url.split('?', 2);
      const params = new URLSearchParams(query);
      if (request.method === 'GET' && route === '/app/' && params.has('fixture')) {
        const requested = params.get('fixture');
        if (params.getAll('fixture').length !== 1 || !cases.has(requested)) {
          response.writeHead(400, { 'Cache-Control': 'no-store' }).end();
          return;
        }
        active = requested;
        conflictPending = active === 'conflict';
      }
      const isSample = request.method === 'GET' && route === '/retailaction/sample.json';
      const isReview = ['/retailaction/reviews', '/retailaction/reviews.json', '/retailaction/review-summary.json'].includes(route);
      if (active === 'network' && isSample) {
        request.socket.destroy();
        return;
      }
      if (active === 'slow' && isSample) {
        const timer = setTimeout(() => delegate.call(server, request, response), slowSampleMs);
        response.once('close', () => clearTimeout(timer));
        return;
      }
      if ((active === 'review503' && isReview)
          || (active === 'conflict' && conflictPending && request.method === 'POST'
              && route === '/retailaction/reviews' && origin === 'http://' + host)) {
        const status = active === 'review503' ? 503 : 409;
        conflictPending = false;
        response.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ status: status === 503 ? 'REVIEW_STORE_UNAVAILABLE' : 'VERSION_CONFLICT' }));
        return;
      }
      delegate.call(server, request, response);
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
    return { server, origin: 'http://127.0.0.1:' + server.address().port,
      async close() {
        try { await stopModernFrontendServer(server); }
        finally { await removeJournal(); }
      } };
  } catch (error) {
    if (server?.listening) await stopModernFrontendServer(server);
    await removeJournal();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const fixture = await serveFaultFixture();
    const shutdown = () => {
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
      fixture.close().catch(error => {
        process.exitCode = 1;
        console.error('Fault fixture shutdown failed: ' + error.message);
      });
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    console.log('RA08 synthetic fault fixture at ' + fixture.origin + '/app/?source=RESEARCH&fixture=healthy#retailaction');
  } catch (error) {
    process.exitCode = 1;
    console.error('RA08 fault fixture failed: ' + error.message);
  }
}
