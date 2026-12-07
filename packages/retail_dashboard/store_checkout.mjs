import { simulateQueue } from './whatif_operations.mjs';

const scopeKeys = ['mode', 'classification', 'storeId', 'floorId', 'layoutVersion', 'clockId', 'startSeconds', 'endSeconds'];
const binSeconds = 60;

export class StoreCheckoutInputError extends Error {}

function checkOptions(counters, serviceSeconds) {
  if (!Number.isInteger(counters) || counters < 1 || counters > 4 ||
    !Number.isInteger(serviceSeconds) || serviceSeconds < 10 || serviceSeconds > 120) {
    throw new StoreCheckoutInputError('Chọn 1–4 quầy và 10–120 giây phục vụ mỗi lượt.');
  }
}

export function readCheckoutOptions(params) {
  const keys = [...params.keys()];
  if (keys.some(key => !['counters', 'serviceSeconds'].includes(key)) || new Set(keys).size !== keys.length) {
    throw new StoreCheckoutInputError('Chỉ nhận số quầy và thời gian phục vụ.');
  }
  const counters = params.get('counters') ?? '2';
  const serviceSeconds = params.get('serviceSeconds') ?? '45';
  const options = { counters: /^[1-9]\d{0,2}$/u.test(counters) ? Number(counters) : NaN,
    serviceSeconds: /^[1-9]\d{0,2}$/u.test(serviceSeconds) ? Number(serviceSeconds) : NaN };
  checkOptions(options.counters, options.serviceSeconds);
  return options;
}

export function compareStoreCheckout(scope, source, { counters, serviceSeconds, includeProfile = false }) {
  checkOptions(counters, serviceSeconds);
  const { startSeconds, endSeconds } = scope;
  const horizonSeconds = endSeconds - startSeconds;
  if (scope.mode !== 'SIMULATION' || scope.classification !== 'SIMULATED_DATA' ||
    !scopeKeys.every(key => scope[key] !== undefined && scope[key] === source?.scope?.[key]) ||
    source.coverage !== 'COMPLETE_FIXTURE_WINDOW' || source.zoneId !== 'checkout' ||
    !Number.isSafeInteger(source.seed) || source.seed < 0 || source.seed > 0xFFFFFFFF ||
    !['front', 'rear'].includes(source.placement) ||
    !Number.isSafeInteger(startSeconds) || startSeconds < 0 || !Number.isSafeInteger(endSeconds) ||
    horizonSeconds <= 0 || horizonSeconds > 3600 || !Array.isArray(source.events) || source.events.length > 10_000) {
    throw new TypeError('Checkout handoff source is incompatible or incomplete');
  }
  const ids = new Set();
  const bins = Array.from({ length: Math.ceil(horizonSeconds / binSeconds) }, (_, index) => ({
    startSeconds: startSeconds + index * binSeconds,
    endSeconds: Math.min(endSeconds, startSeconds + (index + 1) * binSeconds),
    arrivals: 0,
  }));
  const arrivals = source.events.map(event => {
    const { id, arrivalSeconds } = event ?? {};
    if (typeof id !== 'string' || !id || ids.has(id) || !Number.isFinite(arrivalSeconds) ||
      arrivalSeconds < startSeconds || arrivalSeconds >= endSeconds) {
      throw new TypeError('Invalid checkout handoff event');
    }
    ids.add(id);
    const seconds = arrivalSeconds - startSeconds;
    bins[Math.floor(seconds / binSeconds)].arrivals += 1;
    return seconds;
  }).sort((a, b) => a - b);
  const peakCount = Math.max(...bins.map(bin => bin.arrivals));
  const run = count => {
    const { metrics, events } = simulateQueue({ arrivals, horizonSeconds, counters: count, serviceSeconds });
    return { counters: count, metrics, ...(includeProfile && { profile: queueProfile(events, horizonSeconds) }) };
  };
  return {
    schemaVersion: 1,
    scope: { ...scope },
    source: { zoneId: source.zoneId, kind: 'SIMULATED_CHECKOUT_HANDOFF', coverage: source.coverage,
      generator: 'whatif_spatial.simulateSpatial', seed: source.seed, placement: source.placement },
    arrivals: { total: arrivals.length, binSeconds, bins, peakWindows: peakCount ? bins.filter(bin => bin.arrivals === peakCount) : [] },
    assumptions: { serviceSeconds, initialQueue: 0, discipline: 'FCFS', waitingStatistics: 'STARTED_SERVICE_ONLY' },
    baseline: run(1),
    alternative: run(counters),
  };
}

function queueProfile(events, horizon) {
  const times = new Set([0, horizon]);
  for (const event of events) {
    times.add(event.arrivalSeconds);
    if (event.startSeconds !== null) times.add(event.startSeconds);
    if (event.endSeconds !== null) times.add(event.endSeconds);
  }
  return [...times].sort((a, b) => a - b).map(seconds => {
    let waiting = 0;
    let completed = 0;
    let inService = 0;
    for (const { arrivalSeconds, startSeconds, endSeconds } of events) {
      if (arrivalSeconds > seconds) continue;
      if (endSeconds !== null && endSeconds <= seconds) completed += 1;
      else if (startSeconds !== null && startSeconds <= seconds) inService += 1;
      else waiting += 1;
    }
    return { seconds, waiting, completed, inService };
  });
}
