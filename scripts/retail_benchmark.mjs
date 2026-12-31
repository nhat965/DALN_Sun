import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { createRetailObservation, dates, publicRetail } from '../packages/contracts/retail_observation.mjs';
import { createRetailSession } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { openPublicStore, publicRetailRoot, readPublicJson } from '../packages/retail_dashboard/retail_history.mjs';
import { availabilityEvents } from '../packages/retail_dashboard/temporal_availability.mjs';

const { values } = parseArgs({ options: { quick: { type: 'boolean' }, http: { type: 'boolean' } } });
const root = publicRetailRoot();
const cwd = fileURLToPath(new URL('../', import.meta.url));
const result = { schemaVersion: 'retail.performance.v1', mode: publicRetail.evidenceClass, revision: publicRetail.revision,
  node: process.versions.node, platform: process.platform, cpu: cpus()[0].model.trim(), threads: cpus().length,
  ramBytes: totalmem(), quick: Boolean(values.quick) };
const now = () => performance.now();
function distribution(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const at = p => sorted[Math.ceil(p * sorted.length) - 1];
  return { n: sorted.length, p50: at(.5), p95: at(.95), p99: at(.99), max: sorted.at(-1) };
}

function scan() {
  const worker = spawnSync(process.execPath, ['scripts/retail_intelligence.mjs', 'scan'], { cwd, encoding: 'utf8' });
  if (worker.status !== 0) throw new Error('Parquet scan failed: ' + worker.stderr);
  return JSON.parse(worker.stdout);
}

function measuredReplay(series, size) {
  let n = 0, adapter = 0, reducerAndEvents = 0, events = 0, peak = 0, starts = 0, out = 0;
  const cpu = process.cpuUsage(), begin = now();
  outer: for (const x of series) {
    const session = createRetailSession(x);
    for (let d = 0; d < dates.length; d++) {
      for (let h = 6; h <= 21; h++) {
        const t0 = now();
        const observation = createRetailObservation(x.hour(d, h));
        const t1 = now();
        const step = session.append(observation);
        adapter += t1 - t0;
        reducerAndEvents += now() - t1;
        events += step.events.length;
        if (step.frame.value === 'OUT_OF_STOCK') {
          out++;
          if (step.frame.duration === 1) starts++;
        }
        if (++n === size) break outer;
      }
      if (n % 1600 === 0) peak = Math.max(peak, process.memoryUsage.rss());
    }
  }
  const ms = now() - begin;
  const usage = process.cpuUsage(cpu);
  assert.equal(n, size);
  return { n, ms, obsPerSec: n / ms * 1000, adapterMs: adapter, reduceAndEmitMs: reducerAndEvents,
    peakRss: Math.max(peak, process.memoryUsage.rss()), cpuMs: (usage.user + usage.system) / 1000, events, starts, out };
}

function micro(series) {
  const adapter = [], append = [], emit = [], eventful = [], checkpoint = [], restore = [], verifyHash = [];
  let matched = 0;
  for (const x of series.slice(0, 100)) {
    const session = createRetailSession(x);
    for (const day of [0, 30, 60, 90]) {
      let prior = null;
      for (let h = 6; h <= 21; h++) {
        const t0 = now();
        const row = createRetailObservation(x.hour(day, h));
        const t1 = now();
        const { frame, events } = session.append(row);
        const t2 = now();
        const repeated = availabilityEvents(frame, prior);
        const t3 = now();
        assert.deepEqual(repeated, events);
        adapter.push((t1 - t0) * 1000);
        append.push((t2 - t1) * 1000);
        emit.push((t3 - t2) * 1000);
        if (events.length) eventful.push((t3 - t2) * 1000);
        prior = frame;
      }
      const start = now();
      const saved = session.checkpoint();
      checkpoint.push((now() - start) * 1000);
      const { checksum, ...snapshot } = JSON.parse(JSON.stringify(saved));
      const t = now();
      const second = evidenceChecksum(snapshot);
      verifyHash.push((now() - t) * 1000);
      assert.equal(checksum, second);
      const resume = now();
      const restored = createRetailSession(x, { ...snapshot, checksum });
      restore.push((now() - resume) * 1000);
      assert.equal(restored.asOf(prior.watermark).currentStateChecksum, prior.currentStateChecksum);
      matched++;
    }
  }
  return { unit: 'microseconds', matched, adapter: distribution(adapter), stateUpdateWithEvents: distribution(append),
    emitAgain: distribution(emit), nonemptyEmitAgain: distribution(eventful), checkpoint: distribution(checkpoint),
    restore: distribution(restore), checkpointChecksum: distribution(verifyHash) };
}

async function httpBenchmark(series) {
  const t = now();
  const { server, url } = await startModernFrontend({ args: ['--public-retail'],
    env: { SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_PUBLIC_RETAIL_ROOT: root } });
  const bootMs = now() - t;
  const base = new URL('/retail/intelligence/', url);
  async function get(resource) {
    const start = now();
    const response = await fetch(new URL(resource, base));
    const bytes = await response.arrayBuffer();
    const body = JSON.parse(Buffer.from(bytes));
    assert.equal(response.status, 200);
    assert.equal(body.revision, publicRetail.revision);
    return { ms: now() - start, bytes: bytes.byteLength, checksum: body.replayChecksum ?? body.reviewChecksum };
  }
  try {
    const open = await get('overview.json');
    const selected = 'replay.json?store=0&product=6&date=2024-06-26&hour=16';
    const first = await get(selected);
    const warm = [], varied = [];
    const samples = values.quick ? 12 : 120;
    let peakResponseBytes = 0;
    for (let i = 0; i < samples; i++) {
      const row = await get(selected);
      assert.equal(row.checksum, first.checksum);
      warm.push(row.ms);
    }
    for (let i = 0; i < samples; i++) {
      const item = series[i];
      const response = await get('replay.json?store=' + item.storeId + '&product=' + item.productId +
        '&date=' + dates[90 + i % 7] + '&hour=' + (i % 16 + 6) + '&view=review');
      peakResponseBytes = Math.max(peakResponseBytes, response.bytes);
      varied.push(response.ms);
    }
    // Same rotating store panel, now reviewing all seven evaluation days per SKU.
    // Keep this pass separate so it cannot warm the measured replay queries.
    const weekly = [];
    let weeklyPeakBytes = 0;
    for (const { storeId, productId } of series.slice(0, samples)) {
      const response = await get('stockouts.json?view=review&from=2024-06-26&date=2024-07-02&hour=21&capacity=10' +
        '&store=' + storeId + '&product=' + productId);
      assert.match(response.checksum, /^[a-f0-9]{64}$/);
      weekly.push(response.ms);
      weeklyPeakBytes = Math.max(weeklyPeakBytes, response.bytes);
    }
    return { bootMs, open, first, repeatedMs: distribution(warm), rotatingStoresMs: distribution(varied), peakResponseBytes,
      stockouts: { rotatingStoresMs: distribution(weekly), peakResponseBytes: weeklyPeakBytes } };
  } finally { await stopModernFrontendServer(server); }
}

if (!values.http) result.parquet = scan();
const t = now();
const history = openPublicStore(root);
result.indexOpenMs = now() - t;
try {
  const decode = [], warm = [];
  const series = history.stores.map(({ store }) => {
    const { product } = history.products(store)[0];
    const t = now();
    const value = history.read(store, product);
    decode.push(1000 * (now() - t));
    const start = now();
    const second = history.read(store, product);
    warm.push(1000 * (now() - start));
    assert.equal(second, value);
    return value;
  });
  result.sqliteMicroseconds = { first: distribution(decode), cached: distribution(warm), ...history.meter };
  if (!values.http) {
    result.warmup = measuredReplay(series, 10000);
    result.trials = (values.quick ? [1000, 10000] : [1000, 10000, 100000, 1000000, 1000000, series.length * 97 * 16])
      .map(n => measuredReplay(series, n));
    result.costs = micro(series);
  }
  result.http = await httpBenchmark(series);
  const study = readPublicJson(root, 'evaluation.json');
  result.inference = study.horizons['3'].inference[study.horizons['3'].chosen];
  const sidecar = existsSync(path.join(root, 'explanations.json')) ? ['explanations.json', 'explanations.sqlite'] : [];
  result.logicalBytes = Object.fromEntries([...sidecar, 'train.parquet', 'eval.parquet', 'observations.sqlite', 'risk.sqlite',
    'models.json', 'profile.json', 'training.json', 'verified.json', 'evaluation.json', 'policy.json'].map(file =>
    [file, statSync(path.join(root, file)).size]));
  result.peakRss = process.resourceUsage().maxRSS * 1024;
  result.measurement = [
    ...(values.http ? ['HTTP and series lookups only. Parquet scan, replay throughput and microbenchmarks not rerun.'] : []),
    'No system cache flush. Two independent decoder passes, 16384 daily rows per PyArrow batch.',
    'Replay predecodes the lowest numeric SKU of each store, then visits [06,22) in ascending store and business day order.',
    'Adapter includes packed record lookup. State update includes events and a new immutable frame. Separate emission times repeat that work.',
    'Checkpoint creation includes its digest. Restore excludes JSON parsing. Peak RSS is process-wide, not incremental memory.',
    'HTTP loopback includes transport and JSON parsing. Rotating stores are postmortem queries. Inference is from the original locked scoring pass.',
  ];
  console.log(JSON.stringify(result, null, 2));
} finally { history.close(); }
