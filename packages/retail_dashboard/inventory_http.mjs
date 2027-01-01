// In the public HTTP server a Set D projection can block unrelated requests for tens of
// milliseconds. Keep a single request on the existing reader. Share bursts with one worker.
import { availableParallelism } from 'node:os';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { createInventoryQuery, inventoryBase } from './inventory_api.mjs';

const paths = new Set(['overview', 'catalog', 'products', 'anomalies', 'work-queue', 'inspection']
  .map(route => inventoryBase + route + '.json'));
const unavailable = code => ({ status: 503, body: { version: 'inventory.api.1', status: 'UNAVAILABLE', code } });

if (workerData?.name === 'inventory.listings.1' && parentPort) {
  const api = createInventoryQuery(workerData.root, null, 2);
  parentPort.on('message', request => {
    if (request === null) {
      api.close();
      parentPort.close();
    } else {
      parentPort.postMessage(api.query(request.path, request.raw));
    }
  });
  // Verify the worker's own SQLite handle. Normal queries recheck the marker on every use.
  api.query(inventoryBase + 'stores.json', 'dataset=set-d');
  parentPort.postMessage('ready');
}

function secondReader(root) {
  const thread = new Worker(new URL(import.meta.url), {
    workerData: { name: 'inventory.listings.1', root }, execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 },
  });
  const inflight = [];
  let ready = false, stopped = false, timer;
  function stop(force = false) {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    for (const item of inflight.splice(0)) item(unavailable('INDEX_NOT_READY'));
    if (force) void thread.terminate();
    else thread.postMessage(null);
  }
  function watch() {
    clearTimeout(timer);
    timer = inflight.length ? setTimeout(() => stop(true), 8000) : setTimeout(() => stop(), 60000);
    timer.unref();
  }
  thread.on('error', () => stop(true));
  thread.on('exit', () => stop(true));
  thread.on('message', result => {
    if (stopped) return;
    if (result === 'ready') ready = true;
    else inflight.shift()(result);
    watch();
  });
  watch();
  return {
    stop, get stopped() { return stopped; }, get ready() { return ready && !stopped; },
    get load() { return inflight.length; },
    submit(request, resolve) {
      inflight.push(resolve);
      thread.postMessage(request);
      watch();
    },
  };
}

// This adapter neither listens on a port nor accepts paths from the caller. Version pinning,
// validation, as-of cutoff and the entire response contract are the same on both readers.
export function inventoryHttpQuery(root, serial = false) {
  if (serial || availableParallelism() < 2) return createInventoryQuery(root);
  const api = createInventoryQuery(root, null, 2);
  let worker, local = 0, closed = false, directOnly = false;
  const counts = { local: 0, offloaded: 0, starts: 0, busy: 0, cancelled: 0 };
  const cancelledResult = () => { counts.cancelled++; return unavailable('CANCELLED'); };
  return {
    query(path, raw, body, cancelled = () => false) {
      if (closed) return unavailable('INDEX_NOT_READY');
      if (cancelled()) return cancelledResult();
      if (!paths.has(path) || raw.length > 768) return api.query(path, raw, body);
      const args = new URLSearchParams(raw);
      if (args.get('dataset') !== 'set-d') return api.query(path, raw, body);
      if (local + (worker?.load ?? 0) >= 10) {
        counts.busy++;
        return unavailable('INVENTORY_BUSY');
      }
      return new Promise(resolve => {
        if (worker?.ready && worker.load < local) {
          counts.offloaded++;
          worker.submit({ path, raw }, resolve);
          return;
        }
        local++;
        setImmediate(() => {
          local--;
          if (closed || cancelled()) return resolve(cancelledResult());
          counts.local++;
          const result = api.query(path, raw, body);
          resolve(result);
          if (result.status === 200 && !directOnly && (!worker || worker.stopped)) {
            // This optimization is optional on runtimes with restricted worker creation.
            try { worker = secondReader(root); counts.starts++; } catch { directOnly = true; }
          }
        });
      });
    },
    stats: () => ({ ...counts, directOnly }),
    close() {
      closed = true;
      api.close();
      worker?.stop();
    },
  };
}
