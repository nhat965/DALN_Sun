// Benchmark the same hourly path used in the dashboard, never the v1 holdout.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs';
import { cpus, arch, platform, tmpdir, totalmem } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';
import { allocationRoot, openAllocationIndex, selectorSha256, studyFolds } from '../packages/retail_dashboard/allocation_index.mjs';
import { runAllocationCursor } from '../packages/retail_dashboard/allocation_cursor.mjs';
import { createAllocationStream } from '../packages/retail_dashboard/allocation_replay.mjs';
import { openReadOnly } from '../packages/retail_dashboard/retail_history.mjs';

const { values: args } = parseArgs({ options: {
  fold: { type: 'string', default: '35' }, stores: { type: 'string', default: '898' },
  rounds: { type: 'string', default: '3' }, samples: { type: 'string', default: '120' },
  previous: { type: 'boolean' }, help: { type: 'boolean' },
} });
if (args.help) {
  console.log('--fold 35 --stores 898 --rounds 3 --samples 120 [--previous with SMARTSTORE_PREVIOUS_POLICY_ROOT]');
  process.exit(0);
}
const fold = Number(args.fold), count = Number(args.stores), rounds = Number(args.rounds), samples = Number(args.samples);
assert.ok(studyFolds.includes(fold) && Number.isInteger(count) && count > 0 && count <= 898 &&
  Number.isInteger(rounds) && rounds > 0 && rounds <= 7 && Number.isInteger(samples) && samples > 0 && samples <= 500);
const deadline = process.env.RETAIL_JOB_END ? Date.parse(process.env.RETAIL_JOB_END) : Date.now() + 300_000;
function guard() { assert.ok(Date.now() < deadline - 5000, 'Stopped before deadline'); }
const root = allocationRoot();
const ms = x => Number(x.toFixed(5));
const meter = () => ({ cpu: process.cpuUsage(), tic: performance.now() });
function elapsed(start) {
  const cpu = process.cpuUsage(start.cpu);
  const wallMs = performance.now() - start.tic;
  const cpuMs = (cpu.user + cpu.system) / 1000;
  return { wallMs: ms(wallMs), cpuMs, cpuCores: ms(cpuMs / wallMs), peakProcessBytes: process.resourceUsage().maxRSS * 1024 };
}
function summary(values) {
  const list = [...values].sort((a, b) => a - b);
  const q = p => ms(list[Math.ceil(p * list.length) - 1]);
  const total = list.reduce((a, b) => a + b, 0);
  return { n: list.length, p50: q(.50), p95: q(.95), p99: list.length >= 100 ? q(.99) : null, mean: ms(total / list.length) };
}

function openReader(dir) {
  const start = meter();
  const index = openAllocationIndex(dir, fold);
  return { dir, index, verification: elapsed(start) };
}

// Only the two ordered SQLite reads are timed. Read-only handles, alternating
// arm order, identical bytes checked outside timers. OS cache is not emptied.
function layout(readers) {
  const timings = readers.map(() => []);
  const results = readers.map(({ index, verification }) => ({
    bytes: index.meta.index.bytes, indexSha256: index.meta.index.sha256, verification,
  }));
  let vectors;
  for (const { index } of readers) {
    const base = readers[0].index.meta;
    for (const k of ['modelSha256', 'protocolSha256', 'blocksSha256', 'threshold', 'dataSha256', 'fold']) {
      assert.equal(base[k], index.meta[k]);
    }
  }
  for (let r = 0; r < rounds; r++) {
    for (let a = 0; a < readers.length; a++) {
      guard();
      const i = (a + r) % readers.length;
      const { dir, index } = readers[i];
      const db = openReadOnly(dir, index.meta.index, 'd' + fold + '.sqlite');
      const digest = createHash('sha256');
      try {
        results[i].pageBytes = db.prepare('PRAGMA page_size').get().page_size;
        const find = db.prepare('SELECT slots FROM series WHERE store=? ORDER BY product');
        const history = db.prepare('SELECT scores FROM prior WHERE store=? ORDER BY product');
        for (const { store, products } of index.stores.slice(0, count)) {
          const tic = performance.now();
          const week = find.all(store);
          const prior = history.all(store);
          timings[i].push(performance.now() - tic);
          assert.equal(week.length, products);
          assert.equal(prior.length, products);
          for (const row of week) digest.update(row.slots);
          for (const row of prior) digest.update(row.scores);
        }
      } finally { db.close(); }
      const hash = digest.digest('hex');
      if (vectors) assert.equal(hash, vectors);
      vectors = hash;
    }
  }
  return { rounds, vectors, readers: results.map((x, i) => ({ ...x, readStoreMs: summary(timings[i]) })) };
}

function hourly(index) {
  const start = meter();
  const times = [], plans = [], checkpoint = [], resume = [];
  const hash = createHash('sha256');
  let cells = 0, issued = 0;
  const checkpoints = [];
  for (const { store, products } of index.stores.slice(0, count)) {
    guard();
    const tic = performance.now();
    index.read(store);
    plans.push(performance.now() - tic);
    for (const date of index.week) {
      const scope = { store, date, policy: 'P2' };
      let stream = createAllocationStream(index, scope);
      for (let h = 6; h <= 18; h++) {
        const t = performance.now();
        stream.next();
        times.push(performance.now() - t);
        cells += products;
        if (h === 12) {
          const t0 = performance.now();
          const saved = JSON.stringify(stream.checkpoint());
          const t1 = performance.now();
          stream = createAllocationStream(index, scope, JSON.parse(saved));
          const t2 = performance.now();
          checkpoint.push(t1 - t0);
          resume.push(t2 - t1);
        }
      }
      const receipt = stream.checkpoint();
      issued += receipt.used;
      hash.update(receipt.checksum);
    }
    if ([1, 10, 100, count].includes(plans.length)) {
      const run = elapsed(start);
      checkpoints.push({ stores: plans.length, cells, ...run, cellsPerSec: Math.round(1000 * cells / run.wallMs) });
    }
  }
  return { policy: 'P2', days: count*7, issued, trace: hash.digest('hex'), checkpoints,
    storeAndPlanMs: summary(plans), storeHourMs: summary(times), checkpointMs: summary(checkpoint), restoreMs: summary(resume) };
}

function ledger(index) {
  const base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'smartstore-position-')));
  const folder = path.join(base, 'study');
  const file = path.join(folder, 'allocation-cursors.sqlite');
  mkdirSync(folder);
  const write = [], recover = [];
  const start = meter();
  const digest = createHash('sha256');
  try {
    for (let i = 0; i < Math.min(samples, count * 7); i++) {
      guard();
      const scope = { store: index.stores[i % count].store, date: index.week[Math.floor(i / count)], policy: 'P2' };
      const t0 = performance.now();
      const prefix = runAllocationCursor(index, scope, { root: folder, through: 12 });
      const t1 = performance.now();
      const last = runAllocationCursor(index, scope, { root: folder, resume: true, through: 18 });
      write.push(t1 - t0);
      recover.push(performance.now() - t1);
      assert.equal(prefix.newlyIssued.length + last.newlyIssued.length, last.state.used);
      digest.update(last.checksum);
    }
    return { ...elapsed(start), trace: digest.digest('hex'), writeTo12Ms: summary(write), resumeTo18Ms: summary(recover) };
  } finally {
    if (existsSync(file)) unlinkSync(file);
    rmdirSync(folder);
    rmdirSync(base);
  }
}

async function http(index) {
  const started = meter();
  const { server, url } = await startModernFrontend({ args: ['--public-retail'], env: {
    SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_POLICY_ROOT: root,
  } });
  const appStart = elapsed(started);
  try {
    const origin = new URL(url).origin;
    async function get(route, args) {
      const t = performance.now();
      const res = await fetch(origin + '/retail/intelligence/' + route + '.json?' + new URLSearchParams(args),
        { signal: AbortSignal.timeout(10000) });
      const text = await res.text();
      const body = JSON.parse(text);
      const duration = performance.now() - t;
      assert.equal(res.status, 200, body.code);
      return { body, duration, bytes: Buffer.byteLength(text) };
    }
    const first = index.read(index.stores[0].store).series[0];
    const base = { store: first.storeId, product: first.productId, date: index.week[0], hour: 13 };
    const cold = await get('allocation', base);
    const misses = [], hits = [], review = [], sizes = [];
    const digest = createHash('sha256');
    const start = meter();
    for (let i = 0; i < Math.min(samples, count * 7 * 13); i++) {
      guard();
      const store = index.stores[i % count].store;
      const date = index.week[Math.floor(i / count) % 7];
      const hour = 6 + (i % (7*count) + 1 + Math.floor(i/(7*count))) % 13;
      const product = index.read(store).series[0].productId;
      const q = { store, product, date, hour, policy: 'P0', compare: 'P2', size: '7' };
      const r = await get('allocation', q);
      const cached = await get('allocation', q);
      const audited = await get('allocation', { ...q, view: 'review' });
      assert.ok(!r.body.review && audited.body.review);
      assert.equal(r.body.positionChecksum, cached.body.positionChecksum);
      assert.equal(r.body.positionChecksum, audited.body.positionChecksum);
      misses.push(r.duration);
      hits.push(cached.duration);
      review.push(audited.duration);
      sizes.push(r.bytes, audited.bytes);
      digest.update(r.body.positionChecksum);
    }
    return { appStart, coldOpenMs: ms(cold.duration), ...elapsed(start), uniqueReplayMs: summary(misses),
      cacheHitMs: summary(hits), reviewMs: summary(review), maxResponseBytes: Math.max(...sizes),
      positions: digest.digest('hex') };
  } finally { await stopModernFrontendServer(server); }
}

const start = meter();
const readers = [openReader(root)];
try {
  if (args.previous) {
    const env = process.env.SMARTSTORE_PREVIOUS_POLICY_ROOT;
    assert.ok(env, 'Set SMARTSTORE_PREVIOUS_POLICY_ROOT for a paired comparison');
    const prev = allocationRoot({ SMARTSTORE_POLICY_ROOT: env });
    assert.notEqual(prev, root);
    readers.push(openReader(prev));
  }
  const index = readers[0].index;
  const { foldSha256, protocolSha256, dataSha256, modelSha256, blocksSha256 } = index.meta;
  const report = {
    schemaVersion: 'retail.allocation.performance.v2', fold, stores: count, foldSha256, protocolSha256, dataSha256,
    modelSha256, selectorSha256, blocksSha256, platform: platform(), arch: arch(), cpu: cpus()[0].model.trim(),
    logicalCpus: cpus().length, totalMemory: totalmem(), node: process.version, sqlite: process.versions.sqlite,
    layout: layout(readers), hourly: hourly(index), ledger: ledger(index), http: await http(index), total: elapsed(start),
  };
  console.log(JSON.stringify(report, null, 2));
} finally { for (const { index } of readers) index.close(); }
