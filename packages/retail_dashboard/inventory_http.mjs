// In the public HTTP server a Set D projection can block unrelated requests for tens of
// milliseconds. Keep a single request on the existing reader. Share bursts with one worker.
import { availableParallelism } from 'node:os';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { createInventoryQuery, inventoryBase } from './inventory_api.mjs';

const paths = new Set(['overview', 'catalog', 'products', 'anomalies', 'work-queue', 'inspection', 'inspection-review', 'queue-comparison', 'inspection-plan']
  .map(route => inventoryBase + route + '.json'));
const unavailable = code => ({ status: 503, body: { version: 'inventory.api.1', status: 'UNAVAILABLE', code } });

if (workerData?.name === 'inventory.listings.1' && parentPort) {
  const api = createInventoryQuery(workerData.root, null, 2);
  parentPort.on('message', request => {
    if (request === null) {
      api.close();
      parentPort.close();
    } else if (request.abort && Atomics.load(request.abort, 0)) {
      parentPort.postMessage('cancelled');
    } else {
      parentPort.postMessage(api.query(request.path, request.raw));
    }
  });
  // Verify the worker's own SQLite handle. Normal queries recheck the marker on every use.
  const check = api.query(inventoryBase + 'stores.json', 'dataset=set-d');
  parentPort.postMessage(check.status === 200 ? 'ready' : 'unavailable');
}

function secondReader(root, counts, cancelledResult) {
  const thread = new Worker(new URL(import.meta.url), {
    workerData: { name: 'inventory.listings.1', root }, execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 },
  });
  // Keep at most one successor behind the synchronous worker read. Otherwise
  // the worker idles while the main event loop reduces a large store. The
  // successor checks a shared cancellation flag before starting SQLite.
  const waiting = [], sent = [];
  const startup = Promise.withResolvers();
  let ready = false, stopped = false, timer;
  function stop(force = false) {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    startup.resolve(false);
    for (const item of sent.splice(0)) {
      item.abort?.();
      item.detach?.();
      item.resolve(unavailable('INDEX_NOT_READY'));
    }
    for (const item of waiting.splice(0)) item.resolve(unavailable('INDEX_NOT_READY'));
    if (force) void thread.terminate();
    else thread.postMessage(null);
  }
  function watch() {
    clearTimeout(timer);
    timer = sent.length || !ready ? setTimeout(() => stop(true), 8000) : setTimeout(() => stop(), 60000);
    timer.unref();
  }
  function dispatch() {
    if (stopped) return;
    while (waiting.length && sent.length < 2) {
      // A caller with only a polling callback must stay on this thread
      // until the preceding query is done so that cancellation stays observable.
      if (sent.length && !waiting[0].subscribeClose) break;
      const item = waiting.shift();
      if (item.cancelled()) {
        item.resolve(cancelledResult());
        continue;
      }
      if (sent.length) {
        const abort = new Int32Array(new SharedArrayBuffer(4));
        item.request.abort = abort;
        item.abort = () => Atomics.store(abort, 0, 1);
        item.detach = item.subscribeClose(item.abort);
      }
      sent.push(item);
      counts.offloaded++;
      thread.postMessage(item.request);
    }
  }
  thread.on('error', () => stop(true));
  thread.on('exit', () => stop(true));
  thread.on('message', result => {
    if (stopped) return;
    if (result === 'unavailable') return stop();
    if (result === 'ready') {
      ready = true;
      startup.resolve(true);
    } else {
      const item = sent.shift();
      if (!item) return stop(true);
      item.detach?.();
      item.resolve(result === 'cancelled' ? cancelledResult() : result);
    }
    dispatch();
    watch();
  });
  watch();
  return {
    startup: startup.promise,
    stop, get stopped() { return stopped; }, get ready() { return ready && !stopped; },
    get load() { return waiting.length + sent.length; },
    submit(request, resolve, cancelled, subscribeClose) {
      const idle = !sent.length;
      waiting.push({ request, resolve, cancelled, subscribeClose });
      dispatch();
      // An arrival behind an active read must never extend its deadline.
      if (idle && sent.length) watch();
    },
  };
}

// This adapter neither listens on a port nor accepts paths from the caller. Version pinning,
// validation, as-of cutoff and the entire response contract are the same on both readers.
export function inventoryHttpQuery(root, serial = false) {
  if (serial || availableParallelism() < 2) return createInventoryQuery(root);
  const api = createInventoryQuery(root, null, 2);
  let worker, closed = false, directOnly = false;
  const local = [];
  const counts = { local: 0, offloaded: 0, starts: 0, busy: 0, cancelled: 0 };
  const cancelledResult = () => { counts.cancelled++; return unavailable('CANCELLED'); };
  // Run at most one synchronous listing per event-loop turn. This leaves a
  // poll phase for disconnected clients and the worker's next dispatch.
  function nextLocal() {
    const item = local.shift();
    if (local.length) setImmediate(nextLocal);
    if (closed || item.cancelled()) return item.resolve(cancelledResult());
    counts.local++;
    const result = api.query(item.path, item.raw, item.body);
    item.resolve(result);
    if (result.status === 200 && !directOnly && (!worker || worker.stopped)) {
      try { worker = secondReader(root, counts, cancelledResult); counts.starts++; } catch { directOnly = true; }
    }
  }
  return {
    query(path, raw, body, cancelled = () => false, subscribeClose) {
      if (closed) return unavailable('INDEX_NOT_READY');
      if (cancelled()) return cancelledResult();
      if (!paths.has(path) || raw.length > 768) return api.query(path, raw, body);
      const args = new URLSearchParams(raw);
      if (args.get('dataset') !== 'set-d') return api.query(path, raw, body);
      if (local.length + (worker?.load ?? 0) >= 10) {
        counts.busy++;
        return unavailable('INVENTORY_BUSY');
      }
      return new Promise(resolve => {
        if (worker?.ready && worker.load < local.length) {
          worker.submit({ path, raw }, resolve, cancelled, subscribeClose);
          return;
        }
        local.push({ path, raw, body, resolve, cancelled });
        if (local.length === 1) setImmediate(nextLocal);
      });
    },
    // Acknowledge startup only after SQLite validation or a bounded fallback.
    whenReady: () => worker && !worker.stopped ? worker.startup : Promise.resolve(false),
    stats: () => ({ ...counts, directOnly }),
    close() {
      closed = true;
      api.close();
      worker?.stop();
    },
  };
}
