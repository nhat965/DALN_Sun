import test from 'node:test';
import assert from 'node:assert/strict';
import { createRetailObservation, publicHour } from '../packages/contracts/retail_observation.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { createRetailSession } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { openPublicStore, publicRetailRoot } from '../packages/retail_dashboard/retail_history.mjs';

const scope = { storeId: 0, productId: 38 };
const hour = (h, stock = 0, sale = 0) => publicHour(0, 0, 38, 1, h, stock, sale);
const start = () => createRetailSession(scope);
const types = item => item.events.map(e => e.eventType);

test('diagnostic hour uses logical end-of-hour availability and cannot assert physical gates', () => {
  const input = hour(20);
  const row = createRetailObservation(input);
  input.stock = 1;
  assert.deepEqual([row.eventTime, row.ingestTime], ['2024-03-29T20:00', '2024-03-29T21:00']);
  assert.equal(row.payload.value, 'IN_STOCK');
  assert.equal(row.clockQuality.status, 'UNVERIFIED');
  assert.equal(row.geometryVersion, null);
  assert.equal(row.releaseState, 'BLOCKED_PREFLIGHT');
  assert.throws(() => { row.payload.sale = 42; });
  assert.ok(Object.isFrozen(row.lineage.gates));
  for (const change of [{ row: 2 }, { split: 'eval' }, { mode: 'SIMULATION' }, { sourceVersion: 'main' },
    { sale: NaN }, { stock: 2 }, { hour: 24 }, { privacyClass: 'SYNTHETIC' }, { pii: 'unexpected' }]) {
    assert.throws(() => createRetailObservation({ ...input, ...change }));
  }
  let called = false;
  assert.throws(() => createRetailObservation({ mode: 'PILOT', get stock() { called = true; } }));
  assert.equal(called, false);
});

test('ordinary transitions, prolonged and recurrent episodes never use zero sales as a label', () => {
  const items = start().batch([hour(6), hour(7, 1), hour(8, 1), hour(9, 1), hour(10), hour(11, 1, .1)]);
  assert.deepEqual(items.map(types), [[], ['STOCKOUT_STARTED'], ['STOCKOUT_CONTINUED'],
    ['STOCKOUT_CONTINUED', 'PROLONGED_STOCKOUT'], ['AVAILABILITY_RECOVERED'],
    ['STOCKOUT_STARTED', 'REPEATED_STOCKOUT', 'SALES_WITHOUT_STOCK_CONFIRMATION']]);
  assert.equal(items[1].frame.episodeId, items[3].frame.episodeId);
  assert.notEqual(items[1].frame.episodeId, items[5].frame.episodeId);
  assert.equal(items[4].events[0].episodeId, items[1].frame.episodeId);
  assert.equal(items[5].frame.conflicts.length, 0);
});

test('a single finalized interval uses shared conflict semantics independent of input order', () => {
  const a = hour(8), b = hour(8, 1);
  const left = start().batch([b, hour(7), a, a]);
  assert.deepEqual(left, start().batch([hour(7), a, b]));
  assert.equal(left.length, 2);
  assert.equal(left[1].frame.value, 'HOLD_FOR_REVIEW');
  assert.equal(left[1].frame.conflicts[0].reasonCode, 'SOURCE_VALUE_CONFLICT');
  assert.equal(left[1].frame.evidenceReferences.length, 2);
  assert.deepEqual(types(left[1]), ['SOURCE_CONFLICT_HOLD_FOR_REVIEW']);
});

test('not observed, unknown, stale, missing, late, delayed, expired and duplicate are distinct', () => {
  const s = start();
  assert.equal(s.append(hour(5, 1)).frame.value, 'NOT_OBSERVED');
  assert.deepEqual(types(s.append(hour(6, null, null))), ['DATA_GAP']);
  assert.deepEqual(types(s.append(hour(7, null))), ['STOCK_STATUS_UNKNOWN']);
  const old = s.append({ ...hour(8, 1), delayMinutes: 60 });
  assert.equal(old.frame.value, 'UNKNOWN');
  const result = s.append(hour(10, 1));
  assert.deepEqual(types(result), ['DATA_GAP', 'STOCKOUT_STARTED']);
  assert.equal(result.frame.leftCensored, true);
  assert.equal(s.asOf(result.frame.watermark + 1), null);
  const id = s.checkpoint().checksum;
  assert.equal(s.append(hour(9)).reason, 'LATE_REPLAY_REQUIRED');
  assert.equal(s.append(hour(10, 1)).reason, 'DUPLICATE_OBSERVATION');
  assert.equal(s.checkpoint().checksum, id);
  assert.equal(s.append(hour(11, 1)).frame.duration, 2);
  assert.equal(s.append(hour(22, 1)).frame.value, 'NOT_OBSERVED');
});

test('snapshot roundtrip, rollback, resume, partition isolation and the v1 batch bound', () => {
  const a = start();
  a.append(hour(7));
  const earlier = JSON.parse(JSON.stringify(a.checkpoint()));
  const later = a.append(hour(8, 1)).frame;
  const b = createRetailSession(scope, JSON.parse(JSON.stringify(a.checkpoint())));
  b.rollback(earlier);
  assert.deepEqual(b.append(hour(8, 1)).frame, later);
  assert.deepEqual(b.append(hour(9)), a.append(hour(9)));
  assert.throws(() => a.rollback(earlier), { code: 'NOT_PREDECESSOR' });
  const altered = structuredClone(earlier);
  altered.current.value = 'OUT_OF_STOCK';
  assert.throws(() => createRetailSession(scope, altered), { code: 'CHECKPOINT_MISMATCH' });
  for (const change of [{ storeId: 33 }, { productId: 134 }]) {
    assert.throws(() => a.append({ ...hour(10), ...change }), { code: 'SCOPE_MISMATCH' });
    assert.throws(() => createRetailSession({ ...scope, ...change }, earlier), { code: 'SCOPE_MISMATCH' });
  }
  assert.throws(() => a.batch(Array(1001).fill(hour(10))), { code: 'SESSION_LIMIT' });
});

test('checkpoint restore and rollback rederive replay links and conflicts after an outer rehash', () => {
  const session = start();
  session.batch([hour(7), hour(7, 1)]);
  const valid = session.checkpoint();
  assert.deepEqual(createRetailSession(scope, structuredClone(valid)).checkpoint(), valid);
  session.append(hour(8));
  for (const mutate of [
    f => { f.replayReference = f.replayReference.replace(':38:', ':12:'); },
    f => { f.conflicts[0].values[0] = 'ALTERED'; },
    f => { f.additionalClaims[0].payload.sale = 12; },
    f => { f.extra = 2; },
    f => { f.conflicts[0].resolutionState = 'RESOLVED'; },
  ]) {
    const { checksum, ...saved } = structuredClone(valid);
    mutate(saved.current);
    const fake = { ...saved, checksum: evidenceChecksum(saved) };
    assert.throws(() => createRetailSession(scope, fake), { code: 'CHECKPOINT_MISMATCH' });
    assert.throws(() => session.rollback(fake), { code: 'CHECKPOINT_MISMATCH' });
  }
  session.rollback(valid);
  assert.equal(session.checkpoint().checksum, valid.checksum);
});

test('unknown between outages cannot confirm repeated stockout without an available label', () => {
  const s = start();
  s.append(hour(6, 1));
  s.append(hour(7, null, 0));
  const result = s.append(hour(8, 1));
  assert.deepEqual(types(result), ['STOCKOUT_STARTED']);
  assert.equal(result.frame.leftCensored, true);
  assert.equal(result.frame.duration, 1);
});

test('a night is not a gap, but skipped business slots on either side of midnight are', () => {
  const next = h => publicHour(0, 0, 38, 2, h, 1, 0);
  for (const [last, first, gap] of [[21, 6, false], [20, 6, true], [21, 7, true], [6, 6, true], [23, 6, false]]) {
    const s = start();
    s.append(hour(last, 1));
    const step = s.append(next(first));
    assert.equal(step.frame.gap, gap);
    assert.equal(types(step).includes('DATA_GAP'), gap);
    assert.equal(step.frame.duration, 1);
    assert.equal(step.frame.leftCensored, true);
    assert.equal(createRetailSession(scope, s.checkpoint()).checkpoint().checksum, s.checkpoint().checksum);
  }
  const s = start();
  s.append(hour(19, 1));
  assert.deepEqual(types(s.append(hour(22))), ['DATA_GAP']);
  const resumed = createRetailSession(scope, s.checkpoint());
  assert.deepEqual(types(resumed.append(next(6))), ['STOCKOUT_STARTED']);
});

test('pinned full series crosses 1000 slots and matches the independent day counts',
  { skip: process.env.SMARTSTORE_TEST_PUBLIC !== '1' && 'requires local public index' }, () => {
    const db = openPublicStore(publicRetailRoot());
    try {
      const d = db.read(0, 38);
      const s = start();
      let runs = 0, count = 0, last;
      for (let day = 0; day < 97; day++) {
        for (let h = 0; h < 24; h++) {
          last = s.append(d.hour(day, h));
          if (types(last).includes('STOCKOUT_STARTED')) runs++;
          if (last.frame.value === 'OUT_OF_STOCK') count++;
        }
      }
      assert.deepEqual([runs, count, last.frame.stateVersion], [35, 236, 2328]);
      assert.equal(last.frame.conflicts.length, 0);
      // The optimized tuple digest must still resume the original v1 checkpoint.
      assert.equal(s.checkpoint().checksum, 'c3183ae981951914d8bd8e295ce8e5fbff0819fee0128430dcfb2c08ff5f54ce');
      assert.ok(JSON.stringify(s.checkpoint()).length < 4000);
    } finally { db.close(); }
  });
