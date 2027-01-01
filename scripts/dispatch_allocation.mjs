// Reproducible, bounded Node pass for independent verification by Python.
// Each store contains ordered SKU ids, the prior-only P2/P3 tables, then
// [policy, day, slot, SKU, 2] uint8 cells: 8*usedBefore + reason, outcome.
// A separate postmortem pass writes outcomes only for issued work.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { advanceAllocation, allocationFrame, arms, checkAllocation as check, policies, reasons,
  startAllocation } from '../packages/retail_dashboard/allocation.mjs';
import { allocationRoot, allocationScope, allocationTag, openAllocationIndex,
  selectorSha256 } from '../packages/retail_dashboard/allocation_index.mjs';
import { indexHash } from '../packages/retail_dashboard/retail_history.mjs';
import { reviewAllocation } from '../packages/retail_dashboard/allocation_review.mjs';

const digest = b => createHash('sha256').update(b).digest('hex');
const code = ['./dispatch_allocation.mjs', '../packages/retail_dashboard/allocation_index.mjs',
  '../packages/retail_dashboard/allocation_review.mjs'].map(p =>
  digest(readFileSync(new URL(p, import.meta.url), 'utf8').replaceAll('\r\n', '\n')));
const times = [];
const start = performance.now();
const initialCPU = process.cpuUsage();

function atomic(file, data) {
  const tmp = file + '.' + randomUUID() + '.part';
  writeFileSync(tmp, data, { flag: 'wx', flush: true });
  renameSync(tmp, file);
}

function traceStore(index, store, variants) {
  const { series, plans } = index.read(store);
  const n = series.length;
  const header = Buffer.alloc(16 + n * 4 + 14 + 13 * 10 * 4);
  [store, n, plans.signals, plans.daySkus, ...series.map(r => r.productId)].forEach((v, i) =>
    header.writeUInt32LE(v, 4 * i));
  const offset = 16 + n * 4;
  header.set(plans.P2.schedule, offset);
  header[offset + 13] = Number(Boolean(plans.P3.fallback));
  plans.P3.reserve?.flat().forEach((v, i) => header.writeFloatLE(v, offset + 14 + 4 * i));
  const body = Buffer.alloc(variants.length * 7 * 13 * n * 2, 255);
  const issued = [];
  for (let day = 0; day < 7; day++) {
    const scope = allocationScope(index.meta, store, index.week[day]);
    const states = variants.map(arm => startAllocation(scope, plans, arm));
    for (let hour = 6; hour <= 18; hour++) {
      const tic = performance.now();
      const rows = series.map(item => item.origin(day, hour));
      const frame = allocationFrame(hour, rows);
      const auxiliary = index.meta.auxiliary ? allocationFrame(hour, rows, true) : null;
      for (const [a, state] of states.entries()) {
        const off = ((a * 7 + day) * 13 + hour - 6) * n;
        advanceAllocation(state, a < 4 ? frame : auxiliary, (row, reason, before) => {
          const i = (off + row.index) * 2;
          body[i] = 8 * before + reasons[reason];
          if (reason === 'ISSUED') issued.push({ a, day, hour, series: series[row.index], i });
        });
      }
      times.push(performance.now() - tic);
    }
  }
  const credited = new Set();
  for (const item of issued) {
    const { a, day, hour, series: sku, i } = item;
    const { lead } = reviewAllocation(h => sku.stockAt(day, h), hour);
    if (lead) {
      const key = [a, day, hour + lead, sku.productId].join(':');
      check(!credited.has(key));
      credited.add(key);
    }
    body[i + 1] = lead ?? 254;
  }
  return Buffer.concat([header, body]);
}

function metrics(n) {
  const cpu = process.cpuUsage(initialCPU);
  times.sort((a, b) => a - b);
  const percentile = p => times[Math.ceil(p * times.length) - 1] ?? null;
  return { storesProcessed: n, frames: times.length, elapsedMs: performance.now() - start,
    cpuMs: (cpu.user + cpu.system) / 1000, peakRSS: process.resourceUsage().maxRSS * 1024,
    hourMs: { p50: percentile(.5), p95: percentile(.95), p99: percentile(.99) },
    node: process.version, coresUsed: 1 };
}

function dispatch(root, index, tag) {
  const { meta, stores } = index;
  const variants = meta.auxiliary ? arms : policies;
  const signature = evidenceChecksum([meta.foldSha256, selectorSha256, variants, code]);
  const checkpoint = path.join(root, tag + '-dispatch.json');
  const result = { schemaVersion: 'allocation.dispatch.v2', inputSha256: signature,
    selectorSha256, foldSha256: meta.foldSha256, variants, reasons, chunks: [], complete: false };
  const size = 64;
  const n = Math.ceil(stores.length / size);
  if (existsSync(checkpoint)) {
    check(lstatSync(checkpoint).isFile() && lstatSync(checkpoint).size < 100_000);
    const saved = JSON.parse(readFileSync(checkpoint, 'utf8'));
    check(saved.inputSha256 === signature && saved.chunks.length <= n);
    result.chunks = saved.chunks;
  }
  let processed = 0;
  for (let part = 0; part < n; part++) {
    if (process.env.RETAIL_JOB_END) check(Date.now() + 5000 < Date.parse(process.env.RETAIL_JOB_END));
    const group = stores.slice(part * size, (part + 1) * size);
    const name = tag + '-trace-' + part + '.bin';
    const file = path.join(root, name);
    const prior = result.chunks[part];
    if (prior) {
      check(lstatSync(file).isFile() && name === prior.name && prior.stores === group.length &&
        lstatSync(file).size === prior.bytes && prior.sha256 === indexHash(file));
      continue;
    }
    const data = Buffer.concat(group.map(({ store }) => traceStore(index, store, variants)));
    const sha256 = digest(data);
    if (existsSync(file)) check(lstatSync(file).isFile() && indexHash(file) === sha256);
    else atomic(file, data);
    processed += group.length;
    result.chunks.push({ name, stores: group.length, bytes: data.length, sha256 });
    atomic(checkpoint, JSON.stringify(result));
    console.log(tag, 'stores', Math.min(stores.length, (part + 1) * size), '/', stores.length);
  }
  result.complete = true;
  result.traceSha256 = evidenceChecksum(result.chunks);
  if (processed) {
    result.performance = metrics(processed);
    atomic(checkpoint, JSON.stringify(result));
  } else {
    const saved = JSON.parse(readFileSync(checkpoint, 'utf8'));
    if (!saved.complete) atomic(checkpoint, JSON.stringify(result));
    else check(saved.traceSha256 === result.traceSha256);
  }
  console.log(JSON.stringify({ tag, trace: result.traceSha256, performance: result.performance }));
}

const [flag, value, ...others] = process.argv.slice(2);
check(flag === '--fold' && !others.length && /^(?:[0-9]{2}|lt)$/.test(value));
const fold = value === 'lt' ? value : Number(value);
const root = allocationRoot();
const tag = allocationTag(fold);
const index = openAllocationIndex(root, fold);
try { dispatch(root, index, tag); } finally { index.close(); }
