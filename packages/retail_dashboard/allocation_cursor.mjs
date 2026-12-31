// Durable research cursors. Only this CLI opens the small position database
// for writes. The weekly indexes and the dashboard remain read-only.
import { existsSync, lstatSync, readdirSync, realpathSync, statfsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkAllocation as check, policies } from './allocation.mjs';
import { selectorSha256 } from './allocation_index.mjs';
import { createWorkProjection, createAllocationStream } from './allocation_replay.mjs';

const version = 'retail.public.cursor.v2';
const applicationId = 0x52544332; // RTC2
const dbName = 'allocation-cursors.sqlite';
const dbLimit = 32 * 1024 * 1024;
const writeMargin = 512 * 1024;

// Same external staging allowance and free-space reserve as freshretail.py.
// Refuse to create the cursor in a checkout or a linked directory.
function checkStaging(root) {
  check(path.isAbsolute(root) && path.basename(root) === 'study' && root === realpathSync.native(root));
  for (let p = root; ; p = path.dirname(p)) {
    check(!existsSync(path.join(p, '.git')) && !lstatSync(p).isSymbolicLink());
    if (p === path.dirname(p)) break;
  }
  let bytes = 0;
  for (const name of readdirSync(root)) {
    const st = lstatSync(path.join(root, name));
    check(st.isFile() && !st.isSymbolicLink());
    if (name.startsWith(dbName + '-')) check(st.nlink === 1);
    if (name === dbName) check(st.nlink === 1 && st.size > 0 && st.size <= dbLimit);
    bytes += st.size;
  }
  const { bavail, bsize } = statfsSync(root);
  check(bytes + writeMargin <= 2_000_000_000 && bavail * bsize >= 1_500_000_000 + writeMargin);
}

function openLedger(root) {
  checkStaging(root);
  const file = path.join(root, dbName);
  const existing = existsSync(file);
  const db = new DatabaseSync(file, { allowExtension: false, timeout: 3000 });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL;');
    if (existing) check(db.prepare('PRAGMA application_id').get().application_id === applicationId);
    else {
      db.exec('BEGIN IMMEDIATE; PRAGMA application_id=' + applicationId + '; ' +
        'CREATE TABLE cursor_v2 (key TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT; COMMIT;');
    }
    // A complete transaction per observed hour. Reuse the write-ahead log
    // instead of opening and deleting a rollback journal for every tick.
    check(db.prepare('PRAGMA journal_mode=WAL').get().journal_mode === 'wal');
    db.exec('PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=32;');
    const size = db.prepare('PRAGMA page_size').get().page_size;
    db.exec('PRAGMA max_page_count=' + Math.floor(dbLimit / size));
    return db;
  } catch (error) { db.close(); throw error; }
}

function envelope(stream, project, previous, tick, trace) {
  const state = stream.checkpoint();
  const work = project(state);
  const workItemIds = work.map(w => w.workItemId);
  check(workItemIds.length === state.used && new Set(workItemIds).size === workItemIds.length &&
    work.every(w => w.executable === false && w.queue === 'RESEARCH_ONLY' && w.outcome === null));
  const traceSha256 = evidenceChecksum([previous, tick, trace]);
  const fields = { version, selectorSha256, state, traceSha256, workItemIds };
  return { receipt: { ...fields, checksum: evidenceChecksum(fields) }, work };
}

function advance(stream, project, previous, missing) {
  const trace = [];
  const tick = stream.next((row, reason, before, floor, rank) => {
    trace.push([row.product, row.stock, row.score, reason, before, floor, rank]);
    if (reason === 'MISSING') {
      check(row.sale === null && row.score === null);
      if (missing) missing.count++;
    }
  });
  return envelope(stream, project, previous, tick, trace);
}

// used, cooldowns, selector, references and the compact ordered trace all
// survive a restart. A stale writer cannot commit over a newer watermark.
export function runAllocationCursor(index, scope, { through, root, session = 'default', resume = false }) {
  const { store, date, policy } = scope;
  check(index.meta.split === 'train' && index.week.includes(date) && index.stores.some(s => s.store === store) &&
    policies.includes(policy) && typeof session === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(session) &&
    Number.isSafeInteger(through) && through >= 6 && through <= 18 && (root || !resume));
  const key = evidenceChecksum([store, date, policy, session]);
  const db = root && openLedger(root);
  try {
    const read = db?.prepare('SELECT body FROM cursor_v2 WHERE key=?');
    let raw = read?.get(key)?.body;
    if (Boolean(raw) !== resume) {
      throw Error(raw ? 'Position already exists. Use --resume or another --session.' : 'No saved position in this scope.');
    }
    let stream = createAllocationStream(index, scope);
    const project = createWorkProjection(index, scope);
    let receipt, work;
    if (raw) {
      const saved = JSON.parse(raw);
      const { checksum, ...fields } = saved;
      check(checksum === evidenceChecksum(fields) && saved.version === version && saved.selectorSha256 === selectorSha256 &&
        saved.state.cursor >= 6 && saved.state.cursor <= through);
      const restored = createAllocationStream(index, scope, saved.state);
      // At most 13 frames. Re-derive the prefix to detect even a rehashed
      // change to cooldowns or receipts before allowing another issue.
      while (stream.cursor < restored.cursor) {
        ({ receipt, work } = advance(stream, project, receipt?.traceSha256 ?? null));
      }
      check(saved.checksum === receipt.checksum);
      stream = restored;
    }
    const from = stream.cursor;
    const used = receipt?.state.used ?? 0;
    const insert = db?.prepare('INSERT INTO cursor_v2 (key, body) VALUES (?,?)');
    const replace = db?.prepare('UPDATE cursor_v2 SET body=? WHERE key=? AND body=?');
    while (stream.cursor < through) {
      ({ receipt, work } = advance(stream, project, receipt?.traceSha256 ?? null));
      if (db) {
        const body = JSON.stringify(receipt);
        const commit = raw ? replace.run(body, key, raw) : insert.run(key, body);
        check(commit.changes === 1);
        raw = body;
      }
    }
    return freezeEvidence({ ...receipt, from, persisted: Boolean(db), newlyIssued: work.slice(used) });
  } finally { db?.close(); }
}

// Deliberate delivery interruption after forecasts have been produced, not a
// new forecast experiment. Only the selector misses this frame. Later frames
// come from the intact upstream process. No synthetic row enters the index.
export function interruptedDelivery(index, scope, gap) {
  check(Number.isSafeInteger(gap) && gap >= 6 && gap < 18);
  const series = index.read(scope.store);
  const masked = { ...index, read(store) {
    check(store === scope.store);
    return { ...series, series: series.series.map(sku => ({ ...sku, origin(day, hour) {
      if (hour !== gap) return sku.origin(day, hour);
      return { store, date: scope.date, product: sku.productId, hour,
        sale: null, stock: null, score: null, early: null };
    } })) };
  } };
  const missing = { count: 0 };
  let stream = createAllocationStream(masked, scope);
  const project = createWorkProjection(masked, scope);
  let receipt;
  const next = () => {
    ({ receipt } = advance(stream, project, receipt?.traceSha256 ?? null, missing));
  };
  while (stream.cursor < gap) next();
  check(missing.count === series.series.length && !receipt.state.issued.some(w => w.hour === gap));
  const interrupted = receipt.checksum;
  stream = createAllocationStream(masked, scope, JSON.parse(JSON.stringify(receipt.state)));
  next();
  const before = stream.checkpoint().checksum;
  const duplicate = stream.receive(gap + 1).status;
  const late = stream.receive(gap).status;
  check(before === stream.checkpoint().checksum);
  while (stream.cursor < 18) next();
  const uninterrupted = runAllocationCursor(masked, scope, { through: 18 });
  check(receipt.checksum === uninterrupted.checksum);
  return freezeEvidence({ simulation: 'FORECAST_DELIVERY_INTERRUPTION', gap, missing: missing.count,
    late, duplicate, interrupted, final: receipt.checksum, continuous: uninterrupted.checksum,
    used: receipt.state.used, remaining: receipt.state.remaining, workItemIds: receipt.workItemIds });
}
