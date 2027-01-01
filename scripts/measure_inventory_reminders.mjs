// Freeze the full sequence of as-of comparisons before opening the outcome reader.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { compareReminders, reminderRules } from '../frontend/src/intelligence/inventory/reminders.ts';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { openIntraday } from '../packages/dataset_manifest/inventory_nhi.mjs';
import { reviewSchedules } from './inventory_reminder_metrics.mjs';
import { writeStudy } from './inventory_output.mjs';

const protocolFile = 'configs/research/inventory-nhi-reminders-v1.json';
const hash = data => createHash('sha256').update(data).digest('hex');
const read = path => readFileSync(new URL('../' + path,import.meta.url), 'utf8').replaceAll('\r\n','\n');
const protocol = JSON.parse(read(protocolFile));
const implementations = () => Object.fromEntries([protocolFile, 'configs/research/inventory-nhi-v1.json',
  'frontend/src/intelligence/inventory/reminders.ts', 'packages/dataset_manifest/inventory_nhi.mjs',
  'packages/retail_dashboard/inventory_intraday_api.mjs', 'packages/retail_dashboard/inventory_api.mjs',
  'scripts/measure_inventory_reminders.mjs', 'scripts/inventory_reminder_metrics.mjs'].map(f => [f,hash(read(f))]));
const signatures = implementations();
assert.equal(signatures[protocolFile],'c614f6271650f82b0a37f9933a3c4998a5f1854e7daca49e0a2ec566bdd1b968');
assert.equal(signatures['configs/research/inventory-nhi-v1.json'],protocol.sourceManifest);
assert.deepEqual(Object.keys(protocol.rules),reminderRules);
const { dataset,date,revision,referenceRun: reference } = protocol;
const started = performance.now(), cpu = process.cpuUsage();
const query = createInventoryQuery();
const schedules = [];
try {
  let previous;
  const last = new Map();
  for (let step = 0; step < protocol.steps; step++) {
    const { status, body } = query.query(inventoryBase+'intraday-catalog.json',
      new URLSearchParams({ dataset, date, step, sku: 'MASK-A' }).toString());
    assert.equal(status,200);
    assert.equal(body.protocol,protocol.forecastProtocol);
    assert.equal(body.revision,revision);
    assert.equal(body.data.step,step);
    assert.equal(body.index,reference.index);
    assert.equal(body.data.watch.model,reference.model);
    assert.equal(body.data.scoreIndex,reference.scores);
    assert.ok(!Object.hasOwn(body.data,'review'));
    const plan = await compareReminders(body,previous);
    for (const row of plan.rows) {
      const key = row.store + '/' + row.sku;
      const t = last.get(key);
      assert.equal(row.previous,t >= step-5 ? t : null);
      last.set(key,step);
    }
    schedules.push(plan);
    previous = body;
  }
  assert.equal(last.size,reference.pairs);
} finally { query.close(); }
const digest = () => hash(JSON.stringify(schedules));
const scheduleSha256 = digest();
const lockedAt = performance.now();
const reader = openIntraday(defaultStudy());
try {
  assert.equal(reader.sha256,reference.index);
  const roster = new Set();
  for (let page = 1; page <= 750; page++) {
    const part = reader.list({ date, step: 60, sku: 'MASK-A', filter: 'all', q: '', page });
    for (const { store } of part.items) {
      assert.ok(!roster.has(store));
      roster.add(store);
    }
    if (page*part.size >= part.total) {
      assert.equal(roster.size,part.total);
      break;
    }
  }
  const metrics = reviewSchedules(schedules,roster,reader,date);
  assert.equal(metrics.reviewed,reference.proposals);
  assert.equal(digest(),scheduleSha256);
  assert.ok(reader.unchanged());
  assert.deepEqual(signatures,implementations());
  const spent = process.cpuUsage(cpu);
  const result = { schema: 'inventory.nhi.reminders.1', status: protocol.status, scenario: protocol.scenario,
    release: protocol.release, dataset, date, revision, reference, implementations: signatures, scheduleSha256,
    publicationOutputChecksums: schedules.map(p => p.outputChecksum), ...metrics,
    performance: { asOfSeconds: (lockedAt-started)/1000, reviewSeconds: (performance.now()-lockedAt)/1000,
      cpuSeconds: (spent.user+spent.system)/1e6, peakRss: process.resourceUsage().maxRSS*1024 },
    gate: protocol.gate };
  writeStudy('nhi-reminders',result);
  console.table(reminderRules.map(rule => {
    const m = metrics.cohorts.pooled[rule], t = m.publications;
    return { rule, issued: m.issued, changedSkipped: m.changedSkipped, eligible: t.eligible, hits: t.hits,
      lost: t.lost, shorter: t.shortened, distinctLost: m.distinctReadings.lost };
  }));
  console.log(JSON.stringify({ scheduleSha256, performance: result.performance }));
} finally { reader.close(); }
