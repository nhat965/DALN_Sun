// Freeze every as-of schedule in the requested research window before opening the outcome readers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { compareReminders, reminderRules } from '../frontend/src/intelligence/inventory/reminders.ts';
import { transferDates as clientDates } from '../frontend/src/intelligence/inventory/intradayCalendar.ts';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { openIntraday, transferDates } from '../packages/dataset_manifest/inventory_nhi.mjs';
import { reviewSchedules } from './inventory_reminder_metrics.mjs';
import { writeStudy } from './inventory_output.mjs';

const protocolFile = 'configs/research/inventory-nhi-reminders-v1.json';
const transferFile = 'configs/research/inventory-nhi-transfer-protocol-v1.json';
const hash = data => createHash('sha256').update(data).digest('hex');
const read = path => readFileSync(new URL('../' + path,import.meta.url), 'utf8').replaceAll('\r\n','\n');
const protocol = JSON.parse(read(protocolFile));
const transfer = process.argv[2] === '--transfer';
assert.deepEqual(process.argv.slice(2),transfer ? ['--transfer'] : []);
const registration = transfer ? JSON.parse(read(transferFile)) : protocol;
const implementations = () => Object.fromEntries([protocolFile, 'configs/research/inventory-nhi-v1.json',
  'frontend/src/intelligence/inventory/reminders.ts', 'frontend/src/intelligence/inventory/intradayCalendar.ts',
  'packages/dataset_manifest/inventory_nhi.mjs', 'packages/retail_dashboard/inventory_intraday_api.mjs',
  'packages/retail_dashboard/inventory_api.mjs', 'scripts/measure_inventory_reminders.mjs',
  'scripts/inventory_reminder_metrics.mjs', ...(transfer ? [transferFile,'configs/research/inventory-nhi-transfer-v1.json'] : [])
].map(f => [f,hash(read(f))]));
const signatures = implementations();
assert.equal(signatures[protocolFile],'c614f6271650f82b0a37f9933a3c4998a5f1854e7daca49e0a2ec566bdd1b968');
assert.equal(signatures['configs/research/inventory-nhi-v1.json'],protocol.sourceManifest);
assert.deepEqual(Object.keys(protocol.rules),reminderRules);
if (transfer) {
  assert.equal(signatures[transferFile],'51f56dca7e5ae35c086b26183e2c800ca0a1d6c7c422ceac15992c5fe99056aa');
  assert.equal(signatures['scripts/inventory_reminder_metrics.mjs'],registration.sourceSHA256['scripts/inventory_reminder_metrics.mjs']);
  assert.deepEqual(registration.dates.map(d => d.date),transferDates);
  assert.deepEqual(transferDates,clientDates);
  assert.equal(registration.model.sha256,protocol.referenceRun.model);
}
const { dataset,revision } = registration;
const started = performance.now(), cpu = process.cpuUsage();
const digest = schedules => hash(JSON.stringify(schedules));
async function freeze(query,date) {
  const schedules = [];
  let previous, reference = transfer ? null : protocol.referenceRun;
  const last = new Map();
  for (let step = 0; step < protocol.steps; step++) {
    const { status, body } = query.query(inventoryBase+'intraday-catalog.json',
      new URLSearchParams({ dataset, date, step, sku: 'MASK-A' }).toString());
    assert.equal(status,200);
    assert.equal(body.protocol,transfer ? signatures[transferFile] : protocol.forecastProtocol);
    assert.equal(body.revision,revision);
    assert.equal(body.data.date,date);
    assert.equal(body.data.step,step);
    reference ??= { index: body.index, model: registration.model.sha256, scores: body.data.scoreIndex };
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
  const proposals = schedules.reduce((n,p) => n+p.rows.length,0);
  if (transfer) reference = { ...reference, proposals, pairs: last.size };
  assert.equal(last.size,reference.pairs);
  assert.equal(proposals,reference.proposals);
  return { date, schedules, reference, scheduleSha256: digest(schedules) };
}

function review({ date,schedules,reference,scheduleSha256 }) {
  const reader = openIntraday(defaultStudy(),date);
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
    assert.equal(digest(schedules),scheduleSha256);
    assert.ok(reader.unchanged());
    assert.deepEqual(signatures,implementations());
    console.log(date,scheduleSha256);
    console.table(reminderRules.map(rule => {
      const m = metrics.cohorts.pooled[rule], t = m.publications;
      return { rule, issued: m.issued, changedSkipped: m.changedSkipped, eligible: t.eligible, hits: t.hits,
        lost: t.lost, shorter: t.shortened, distinctLost: m.distinctReadings.lost };
    }));
    return { date, reference, scheduleSha256, publicationOutputChecksums: schedules.map(p => p.outputChecksum), ...metrics };
  } finally { reader.close(); }
}

const query = createInventoryQuery();
const frozen = [];
try {
  for (const date of transfer ? transferDates : [protocol.date]) frozen.push(await freeze(query,date));
} finally { query.close(); }
const lockedAt = performance.now();
console.log('Locked',frozen.map(row => row.scheduleSha256));
const days = Object.fromEntries(frozen.map(row => [row.date,review(row)]));
const spent = process.cpuUsage(cpu);
const result = { schema: transfer ? 'inventory.nhi.reminders.transfer.1' : 'inventory.nhi.reminders.1',
  status: registration.status, scenario: protocol.scenario, release: registration.release, dataset, revision,
  implementations: signatures, ...(transfer ? { days } : days[protocol.date]),
  performance: { asOfSeconds: (lockedAt-started)/1000, reviewSeconds: (performance.now()-lockedAt)/1000,
    cpuSeconds: (spent.user+spent.system)/1e6, peakRss: process.resourceUsage().maxRSS*1024 },
  gate: registration.gate };
writeStudy(transfer ? 'nhi-reminders-transfer' : 'nhi-reminders',result);
console.log(JSON.stringify(result.performance));
