// A reported tonne is an aggregate at licensed primary elevators, never a retail unit.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check, isDay, dayDistance, shiftDay } from '../contracts/inventory_source.mjs';
import { openInventoryArtifact } from './inventory_reader.mjs';

export const commercialId = 'cgc-primary';
const path = name => new URL(name, import.meta.url);
const digest = data => createHash('sha256').update(data).digest('hex');
const pinned = '3993e36294e0220fb75933ed73faf54d71a4866de0d2be4b7bfd8f8f4cf59e70';
const measures = { Stocks: 'InventorySnapshot', Deliveries: 'StockReceipt', Shipments: 'Dispatch' };
const issued = new WeakSet(), selections = new WeakSet();
export const isCommercialCell = cell => issued.has(cell);
export const isCommercialSelection = s => selections.has(s);
const registered = value => check(value, 'INVALID_INDEX');
const code = grain => grain.toUpperCase().replaceAll(' ', '_');
const validMass = value => value === null || (Number.isSafeInteger(value) && value >= 0 && value % 100 === 0);

function registration() {
  const bytes = readFileSync(path('../../configs/research/inventory-commercial-flow-v1.json'));
  registered(digest(bytes) === pinned);
  const doc = freezeEvidence(JSON.parse(bytes));
  const protocol = readFileSync(path('../../configs/research/inventory-commercial-flow-study-v1.json'));
  registered(digest(protocol) === doc.protocol && doc.id === commercialId);
  const plan = freezeEvidence(JSON.parse(protocol));
  const contract = { schema: 'inventory.commercial.index.1', dataset: commercialId, revision: doc.revision,
    manifest: pinned, source: doc.file.sha256, protocol: doc.protocol,
    adapter: digest(readFileSync(path('inventory_commercial.py'))),
    transformation: digest(readFileSync(path('../dataset_validation/inventory_commercial.py'))),
    configuration: doc.configuration };
  return { doc, plan, contract };
}

function periods(db, doc, plan) {
  const rows = db.prepare('SELECT * FROM periods ORDER BY week LIMIT 53').all();
  registered(rows.length === 52);
  return rows.map((r, i) => {
    const spec = doc.weeks[i];
    registered(r.week === i+1 && spec.ending === r.day && [r.csv_day,r.start,r.stop,r.day].every(isDay) &&
      r.start <= r.stop && [0,1].includes(r.deferred) && !!r.deferred === (r.week === plan.calendarSensitivity.deferred));
    const prior = rows[i-1];
    const issues = [];
    if (r.day !== r.csv_day || r.stop !== r.day) issues.push('REPORT_DATE_CONFLICT');
    if (r.deferred) issues.push('REPORT_DEFERRED');
    if (prior && shiftDay(prior.day, 1) !== r.start) issues.push('REPORT_WINDOW_CONFLICT');
    return freezeEvidence({ week: r.week, day: r.day, csvDay: r.csv_day, start: r.start, stop: r.stop,
      days: dayDistance(r.start, r.stop)+1, deferred: Boolean(r.deferred), issues, workbook: spec.name,
      ...(r.deferred && { deferral: { file: spec.name, sha256: spec.sha256, cell: 'Primary!A1' } }) });
  });
}

// The week 52 heading covers the full 11 days. This explicit optional contrast does
// not change the ordinary week 51 or 52 selection or impute any day in between.
function combinedWindow(week, calendar, plan) {
  const rule = plan.calendarSensitivity;
  check(week === rule.combined, 'INVALID_QUERY');
  const final = calendar[week-1], deferred = calendar[rule.deferred-1], opening = calendar[rule.openingWeek-1];
  check(final.issues.length === 1 && final.issues[0] === 'REPORT_WINDOW_CONFLICT' &&
    deferred.deferred && deferred.issues.length === 1 && opening.issues.length === 0 &&
    deferred.start === rule.start && final.start === rule.start && final.stop === rule.end &&
    shiftDay(opening.day,1) === final.start, 'BLOCKED_EVIDENCE');
  return opening;
}

export function openCommercial(root) {
  const { doc, plan, contract } = registration();
  const valid = meta => evidenceChecksum(meta.contract) === evidenceChecksum(contract) &&
    meta.summary?.matchedCells === doc.weeks.length * doc.grains.length * Object.keys(doc.regions).length * 3;
  return openInventoryArtifact(root, commercialId, valid, db => {
    const calendar = periods(db, doc, plan);
    const products = freezeEvidence(Object.fromEntries(doc.grains.map(g => [code(g), g])));
    const query = db.prepare('SELECT week,metric,line,tonnes,cell,checked FROM quantities ' +
      'WHERE region=? AND grain=? AND week BETWEEN ? AND ? ORDER BY week,metric LIMIT 157');
    function select(region, sku, week, { combined = false, history = false } = {}) {
      check(typeof combined === 'boolean' && typeof history === 'boolean', 'INVALID_QUERY');
      check(typeof region === 'string' && Object.hasOwn(doc.regions, region), 'REGION_NOT_FOUND');
      check(typeof sku === 'string' && Object.hasOwn(products, sku), 'PRODUCT_NOT_FOUND');
      check(Number.isInteger(week) && week >= 1 && week <= 52, 'DATE_OUT_OF_RANGE');
      const opening = combined ? combinedWindow(week, calendar, plan) : null;
      const first = history ? 1 : opening?.week ?? Math.max(1,week-1);
      const scope = freezeEvidence({ datasetId: doc.id, sourceRevision: doc.revision, locationId: region,
        storeId: null, productId: sku, categoryId: 'GRAIN', channelId: 'PRIMARY', timePrecision: 'WEEK',
        entityScope: doc.configuration.scope, namespace: [doc.id, doc.revision, region, sku, 'PRIMARY'].join(':') });
      const rows = query.all(region, products[sku], first, week);
      registered(rows.length === (week-first+1)*3);
      const groups = new Map();
      for (const row of rows) {
        registered(Object.hasOwn(measures,row.metric) && validMass(row.tonnes) && validMass(row.checked) &&
          /^[B-E][1-9][0-9]{0,2}$/.test(row.cell) && Number.isSafeInteger(row.line) &&
          row.line >= 2 && row.line <= doc.file.rows + doc.file.blankRows + 1);
        const period = calendar[row.week-1];
        const book = doc.weeks[row.week-1];
        const sample = freezeEvidence({ scope, kind: measures[row.metric], metric: row.metric, file: doc.file,
          line: row.line, quantity: row.tonnes, period, knownAt: doc.verifiedOn,
          corroboration: { file: book.name, sha256: book.sha256, cell: 'Primary!'+row.cell, quantity: row.checked } });
        issued.add(sample);
        if (!groups.has(row.week)) groups.set(row.week, []);
        groups.get(row.week).push(sample);
      }
      for (const g of groups.values()) registered(g.length === 3 && new Set(g.map(r => r.kind)).size === 3);
      return calendar.slice(history ? 0 : week-1, week).map(period => {
        const joined = combined && period.week === week;
        const prior = joined ? opening : calendar[period.week-2];
        const cells = [...groups.get(period.week)];
        if (prior) cells.push(groups.get(prior.week).find(cell => cell.metric === 'Stocks'));
        const selection = freezeEvidence({ scope, cells, period, prior: prior ?? null, combined: joined,
          ...(joined && { deferral: calendar[plan.calendarSensitivity.deferred-1].deferral }),
          calendarSha256: doc.archiveCalendar.metadataSha256, protocol: doc.protocol,
          stepTonnes: doc.configuration.displayStepTonnes, knownAt: doc.verifiedOn });
        selections.add(selection);
        return selection;
      });
    }
    return { doc, products, select };
  }, 8_000_000);
}
