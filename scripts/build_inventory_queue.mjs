// Only the existing ledger projection can assign work ranks. Each worker reads the
// same immutable partition. The single writer receives stores in catalog order.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { availableParallelism, freemem } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { deflateRawSync } from 'node:zlib';
import { shiftDay } from '../packages/contracts/inventory_source.mjs';
import { openInventory } from '../packages/dataset_manifest/inventory_reader.mjs';
import { liveFrame, queueContract } from '../packages/retail_dashboard/inventory_queue_view.mjs';

// Set C has one balance per recorded day and no intervals. Fetch five overlapping
// windows at once (at most 140 days x products). Trim the roster, balance seed
// and all activity at *each* historical cutoff, including missing days.
function dailyReader(reader, item) {
  if (reader.dataset !== 'set-c' || item.products * 140 > 32000) return reader;
  let start, end, groups;
  return { ...reader, *listingSeries(store, first, last) {
    assert.equal(store, item.store);
    if (!groups || first < start || last > end) {
      start = shiftDay(first, -112);
      end = last;
      groups = [...reader.storeSeries(store, start, end)];
    }
    for (const group of groups) {
      if (group.record.first > last) continue;
      const previous = group.lines.findLast(r => r.day < first && r.stock !== null)?.day ?? group.previous;
      yield { record: group.record, intervals: [], previous,
        lines: group.lines.filter(r => r.day >= first && r.day <= last) };
    }
  } };
}

function compute(reader, index) {
  const item = reader.stores[index];
  const source = dailyReader(reader, item);
  const { store, first, products } = item;
  const lines = [];
  let tasks = 0, rss = 0, size = 0;
  for (let date = reader.summary.last; date >= first; date = shiftDay(date, -1)) {
    const frame = liveFrame(source, store, date);
    const bytes = deflateRawSync(JSON.stringify({ store, ...frame }), { level: 4 });
    const line = store + ' ' + date + ' ' + bytes.toString('base64') + '\n';
    size += line.length;
    assert.ok(bytes.length <= 1_000_000 && size <= 8_000_000 && lines.length < 1100);
    tasks += frame.jobs.length;
    rss += process.memoryUsage.rss();
    lines.push(line);
  }
  assert.ok(reader.unchanged());
  return { body: lines.join(''), rss, stats: { store, products, days: lines.length, tasks } };
}

function workerCount(remaining) {
  const setting = process.env.SMARTSTORE_INVENTORY_BUILD_WORKERS ?? '3';
  assert.match(setting, /^[1-3]$/);
  // Leave at least 1 GB of available physical memory outside the pool.
  const room = Math.floor((freemem() - 1_000_000_000) / 480_000_000);
  return Math.max(1, Math.min(remaining, availableParallelism() - 1, Number(setting), room));
}

async function* projectStores(reader, contract, offset, workers) {
  const count = reader.stores.length;
  if (workers === 1) {
    for (let i = offset; i < count; i++) yield compute(reader, i);
    return;
  }
  // Never queue more than one bounded store result per worker. Dispatch another
  // store only once that worker's result is handed to the writer.
  const pool = [];
  const pending = [];
  let next = offset;
  function submit(thread) {
    const answer = Promise.withResolvers();
    const index = next++;
    const done = value => {
      clearTimeout(timer);
      thread.off('message', done);
      thread.off('error', done);
      thread.off('exit', exited);
      answer.resolve(value);
    };
    const exited = () => done(new Error('Queue reader exited before publishing its store'));
    const timer = setTimeout(() => done(new Error('Queue reader timed out')), 180_000);
    thread.once('message', done);
    thread.once('error', done);
    thread.once('exit', exited);
    thread.postMessage(index);
    pending.push({ thread, index, reply: answer.promise });
  }
  try {
    for (let i = 0; i < workers; i++) {
      const thread = new Worker(new URL(import.meta.url), { workerData: contract, execArgv: [],
        resourceLimits: { maxOldGenerationSizeMb: 320, maxYoungGenerationSizeMb: 24 } });
      pool.push(thread);
      submit(thread);
    }
    while (pending.length) {
      const { thread, index, reply } = pending.shift();
      const value = await reply;
      if (value instanceof Error) throw value;
      assert.equal(value.stats.store, reader.stores[index].store);
      if (next < count) submit(thread);
      yield value;
    }
  } finally {
    await Promise.all(pool.map(thread => thread.terminate()));
  }
}

async function build(reader, contract, offset) {
  assert.ok(Number.isInteger(offset) && offset >= 0 && offset <= reader.stores.length);
  const start = performance.now();
  let days = 0, tasks = 0, rss = 0, products = 0;
  const workers = workerCount(reader.stores.length - offset);
  for await (const { body, stats, rss: memory } of projectStores(reader, contract, offset, workers)) {
    if (!process.stdout.write(body + JSON.stringify(stats) + '\n')) await once(process.stdout, 'drain');
    days += stats.days;
    tasks += stats.tasks;
    products += stats.products;
    rss += memory;
    console.error(reader.dataset, stats.store, days, 'store-days', tasks, 'due', Math.round((performance.now()-start)/1000), 's');
  }
  assert.ok(reader.unchanged());
  assert.equal(products + reader.stores.slice(0, offset).reduce((n, s) => n + s.products, 0), reader.summary.pairs);
  const cpu = process.cpuUsage();
  console.log(JSON.stringify({ days, tasks, workers, offset, seconds: (performance.now()-start)/1000,
    cpuSeconds: (cpu.system+cpu.user)/1e6, peakRSS: process.resourceUsage().maxRSS * 1024,
    meanRSS: days ? Math.round(rss/days) : null }));
}

if (!isMainThread) {
  const reader = openInventory(workerData.dataset);
  assert.deepEqual(queueContract(reader), workerData);
  parentPort.on('message', index => parentPort.postMessage(compute(reader, index)));
} else {
  const [dataset, command, offset = '0'] = process.argv.slice(2);
  const reader = openInventory(dataset);
  try {
    const contract = queueContract(reader);
    console.log(JSON.stringify(contract));
    if (command === 'build') await build(reader, contract, Number(offset));
    else assert.equal(command, 'contract');
  } finally { reader.close(); }
}
