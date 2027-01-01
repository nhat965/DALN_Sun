import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { policies } from '../packages/retail_dashboard/allocation.mjs';
import { runAllocationCursor, interruptedDelivery } from '../packages/retail_dashboard/allocation_cursor.mjs';
import { allocationRoot, openAllocationIndex } from '../packages/retail_dashboard/allocation_index.mjs';
import { openPublishedAllocation } from '../packages/retail_dashboard/allocation_api.mjs';
import { allocationReplay, createAllocationStream } from '../packages/retail_dashboard/allocation_replay.mjs';

const real = { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'requires a verified development index' };

function withLedger(t) {
  const base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'allocation-cursor-')));
  const root = path.join(base, 'study');
  const index = openAllocationIndex(allocationRoot(), 35);
  mkdirSync(root);
  const file = path.join(root, 'allocation-cursors.sqlite');
  t.after(() => { index.close(); unlinkSync(file); rmdirSync(root); rmdirSync(base); });
  return { index, root, file, scope: { policy: 'P2', store: 0, date: index.week[0] } };
}

test('the CLI and API both require publication with the current selector', real, t => {
  const base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'allocation-cli-')));
  const root = path.join(base, 'study');
  mkdirSync(root);
  const filename = 'development-published.json';
  const file = path.join(root, filename);
  t.after(() => { unlinkSync(file); rmdirSync(root); rmdirSync(base); });
  assert.throws(() => openPublishedAllocation(root, 35), { code: 'INVALID_ALLOCATION' });
  const { publicationSha256, ...fields } = JSON.parse(readFileSync(path.join(allocationRoot(), filename)));
  assert.equal(publicationSha256, evidenceChecksum(fields));
  fields.selectorSha256 = '0'.repeat(64);
  writeFileSync(file, JSON.stringify({ ...fields, publicationSha256: evidenceChecksum(fields) }));
  assert.throws(() => openPublishedAllocation(root, 35), { code: 'INVALID_ALLOCATION' });
  const index = openPublishedAllocation(allocationRoot(), 35);
  assert.equal(index.meta.fold, 35);
  index.close();
});

test('a caller cannot erase cooldowns or mutate a restored work prefix', real, t => {
  const index = openAllocationIndex(allocationRoot(), 35);
  t.after(() => index.close());
  const scope = { store: 0, date: index.week[0], policy: 'P0' };
  const original = createAllocationStream(index, scope);
  while (original.cursor < 17 && original.checkpoint().active.length === 0) original.next();
  const saved = structuredClone(original.checkpoint());
  assert.ok(saved.active.length > 0);
  const { checksum, ...changed } = saved;
  changed.active = [];
  assert.notEqual(evidenceChecksum(changed), checksum);
  assert.throws(() => createAllocationStream(index, scope, { ...changed, checksum: evidenceChecksum(changed) }));
  const restored = createAllocationStream(index, scope, saved);
  saved.issued[0].score = -1;
  saved.active.length = 0;
  restored.next();
  original.next();
  assert.deepEqual(restored.checkpoint(), original.checkpoint());
});

test('durable per-hour cursor resumes with the same work IDs as replay, never reissues', real, t => {
  const { index, root, scope } = withLedger(t);
  for (const policy of policies) {
    const p = { ...scope, policy };
    const first = runAllocationCursor(index, p, { through: 12, root });
    assert.throws(() => runAllocationCursor(index, p, { through: 18, root }), /already exists/);
    const end = runAllocationCursor(index, p, { through: 18, root, resume: true });
    const again = runAllocationCursor(index, p, { through: 18, root, resume: true });
    const continuous = runAllocationCursor(index, p, { through: 18 });
    const ui = allocationReplay(index, { ...p, compare: policy === 'P0' ? 'P2' : 'P0', hour: 18, product: 6 });
    assert.equal(first.state.cursor, 12);
    assert.equal(end.from, 12);
    assert.equal(end.checksum, continuous.checksum);
    assert.equal(end.checksum, again.checksum);
    assert.deepEqual(again.newlyIssued, []);
    assert.deepEqual([...first.newlyIssued, ...end.newlyIssued], continuous.newlyIssued);
    assert.deepEqual(continuous.newlyIssued, ui.allocations[0].work);
    assert.equal(ui.allocations[0].checkpointSha256, end.state.checksum);
    assert.equal(new Set(end.workItemIds).size, 10 - end.state.remaining);
    assert.throws(() => runAllocationCursor(index, p, { through: 17, root, resume: true }));
  }
});

test('scope, version and rehashed trace changes cannot consume another slot', real, t => {
  const { index, root, file, scope } = withLedger(t);
  const save = runAllocationCursor(index, scope, { root, through: 12 });
  for (const change of [{ store: 1 }, { date: index.week[1] }, { policy: 'P3' }]) {
    assert.throws(() => runAllocationCursor(index, { ...scope, ...change }, { through: 18, root, resume: true }), /No saved/);
  }
  for (const key of ['modelSha256', 'dataSha256', 'protocolSha256', 'foldSha256']) {
    const changed = { ...index, meta: { ...index.meta, [key]: '0'.repeat(64) } };
    assert.throws(() => runAllocationCursor(changed, scope, { through: 13, root, resume: true }));
  }
  const db = new DatabaseSync(file);
  try {
    const { checksum, ...fields } = JSON.parse(db.prepare('SELECT body FROM cursor_v2').get().body);
    assert.equal(checksum, save.checksum);
    fields.traceSha256 = '0'.repeat(64);
    db.prepare('UPDATE cursor_v2 SET body=?').run(JSON.stringify({ ...fields, checksum: evidenceChecksum(fields) }));
  } finally { db.close(); }
  assert.throws(() => runAllocationCursor(index, scope, { through: 13, root, resume: true }));
});

test('simulated forecast channel gap stays missing, late and repeated frames cannot issue work', real, t => {
  const index = openAllocationIndex(allocationRoot(), 35);
  t.after(() => index.close());
  for (const policy of policies) {
    const scope = { policy, store: 0, date: index.week[0] };
    const stream = createAllocationStream(index, scope);
    assert.throws(() => stream.receive(8));
    assert.equal(stream.cursor, 5);
    stream.next();
    stream.next();
    const observed = stream.checkpoint();
    assert.equal(stream.receive(6, assert.fail).status, 'LATE_REPLAY_REQUIRED');
    assert.equal(stream.receive(7, assert.fail).status, 'DUPLICATE_FRAME');
    assert.deepEqual(stream.checkpoint(), observed);
    const result = interruptedDelivery(index, scope, 13);
    assert.equal(result.missing, index.read(0).series.length);
    assert.equal(result.late, 'LATE_REPLAY_REQUIRED');
    assert.equal(result.duplicate, 'DUPLICATE_FRAME');
    assert.equal(result.used + result.remaining, 10);
    assert.equal(result.final, result.continuous);
  }
});
