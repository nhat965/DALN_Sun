import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import fs from 'node:fs';
import test from 'node:test';
import { evidenceChecksum, evidenceId, prepareEvidenceEvaluation } from '../packages/contracts/evidence_state.mjs';
import { selectAction } from '../packages/retail_dashboard/evidence_state_reducer.mjs';
import * as syntheticAdapter from '../packages/retail_dashboard/evidence_state_simulation.mjs';
import {
  buildOperationalBundle,
  buildSyntheticObservations,
  buildSyntheticOperationalBundle,
  createObservationEnvelope,
  evaluateEvidence,
  reduceObservations,
  rollbackSnapshot,
  verifySnapshot,
  verifySyntheticReplay,
} from '../packages/retail_dashboard/evidence_state_engine.mjs';

const { buildEvidenceStore, syntheticSource } = syntheticAdapter;
const schema = name => JSON.parse(fs.readFileSync(new URL('../schemas/evidence-aware-' + name + '-1.0.0.schema.json', import.meta.url)));
const observationSchema = schema('observation');
const snapshotSchema = schema('state-snapshot');
const ajv = new Ajv2020({ strict: true, allErrors: true, formats: { 'date-time': value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value } });
const validateObservation = ajv.compile(observationSchema);
const validateSnapshot = ajv.compile(snapshotSchema);

function fixture(overrides = {}) {
  return {
    storeId: 'synthetic-store', sessionId: 'synthetic-session', sourceId: 'inventory-v1', sourceType: 'INVENTORY', sourceVersion: '1.0.0',
    eventTime: '2026-12-01T00:00:01.000Z', ingestTime: '2026-12-01T00:00:05.000Z', timezone: 'Asia/Bangkok',
    clockQuality: { status: 'SIMULATED', clockId: 'sim-clock-v1' }, geometryVersion: 'geometry-v1', calibrationVersion: 'calibration-v1',
    lineage: { manifestId: 'manifest-v1', sourcePath: 'fixtures/synthetic.json', gates: { privacyReviewed: true, geometryAuthorized: true, calibrationKnown: true, independentEvidencePresent: false } },
    freshness: { status: 'FRESH', ageSeconds: 1, maxAgeSeconds: 60 }, evidenceStatus: 'SYNTHETIC', confidence: 0.5, privacyClass: 'SYNTHETIC',
    mode: 'SIMULATION', releaseState: 'CANDIDATE_OR_BLOCKED', payload: { statePath: 'shelf.a.stockStatus', value: 'LOW_STOCK' }, ...overrides,
  };
}

test('canonical observation envelope is deterministic, immutable and schema-valid', () => {
  const input = fixture();
  const envelope = createObservationEnvelope(input);
  assert.equal(envelope.observationId, createObservationEnvelope(input).observationId);
  assert.equal(validateObservation(envelope), true, JSON.stringify(validateObservation.errors));
  assert.ok(Object.isFrozen(envelope));
  assert.ok(Object.isFrozen(envelope.payload));
  assert.throws(() => { envelope.payload.value = 'IN_STOCK'; }, TypeError);
  assert.equal(input.observationId, undefined);
});

test('the portable observation contract matches the runtime for shelf and equipment readings', () => {
  const domains = [
    ['shelf.a.stockStatus', ['LOW_STOCK', 'IN_STOCK', 'OUT_OF_STOCK']],
    ['equipment.a.status', ['AVAILABLE', 'UNAVAILABLE', 'NEEDS_SERVICE']],
  ];
  for (const [statePath, allowed] of domains) {
    for (const status of ['FRESH', 'STALE', 'MISSING', 'UNKNOWN']) {
      const missing = status === 'MISSING' || status === 'UNKNOWN';
      for (const value of [...domains.flatMap(([, codes]) => codes), null, 'NOT_A_READING']) {
        const input = fixture({
          sourceType: 'MANUAL_REVIEW', payload: { statePath, value },
          freshness: { status, ageSeconds: missing ? null : 1, maxAgeSeconds: 60 },
        });
        const fields = { schemaVersion: '1.0.0', ...input };
        const envelope = { ...fields, observationId: evidenceId('observation', fields) };
        const valid = allowed.includes(value) || (missing && value === null);
        assert.equal(validateObservation(envelope), valid, [statePath, status, value].join(' / '));
        if (valid) {
          assert.deepEqual(createObservationEnvelope(input), envelope);
          if (missing) assert.deepEqual(reduceObservations([input]).observationsApplied, []);
        } else {
          const code = value === 'NOT_A_READING' ? 'INVALID_OBSERVATION' : 'INVALID_PAYLOAD';
          assert.throws(() => createObservationEnvelope(input), { code });
          assert.throws(() => reduceObservations([input]), { code });
        }
      }
    }
  }
});

test('snapshot entries use the domain of their own path while a joint review can span both domains', () => {
  const shelf = fixture();
  const equipment = fixture({ sourceType: 'EQUIPMENT', sourceId: 'unit',
    payload: { statePath: 'equipment.a.status', value: 'AVAILABLE' } });
  for (const [row, alternate, invalid] of [
    [shelf, 'IN_STOCK', 'AVAILABLE'], [equipment, 'NEEDS_SERVICE', 'OUT_OF_STOCK'],
  ]) {
    const { statePath } = row.payload;
    const first = reduceObservations([row]);
    const held = reduceObservations([{ ...row, sourceId: 'other', payload: { statePath, value: alternate } }], first);
    assert.deepEqual(rollbackSnapshot(held, first), first);
    for (const [snapshot, field] of [[first, 'value'], [held, 'retainedValue']]) {
      assert.equal(validateSnapshot(snapshot), true);
      for (const target of ['entry', 'observation']) {
        const copy = structuredClone(snapshot);
        if (target === 'entry') copy.observedState[statePath][field] = invalid;
        else copy.observations[0].payload.value = invalid;
        assert.equal(validateSnapshot(copy), false, statePath + ' ' + target + ' ' + field);
        assert.throws(() => buildOperationalBundle(copy), { code: 'INVALID_SNAPSHOT' });
      }
    }
  }
  const joint = reduceObservations([shelf, { ...equipment, geometryVersion: 'geometry-v2' }]);
  assert.equal(validateSnapshot(joint), true);
  assert.deepEqual(new Set(joint.conflicts[0].values), new Set([shelf.payload.value, equipment.payload.value]));
  assert.equal(buildOperationalBundle(joint).workItem.state, 'HOLD_FOR_REVIEW');
});

function reverseFields(value) {
  if (Array.isArray(value)) return value.map(reverseFields);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reverseFields(item)]));
}

test('equivalent duplicates keep the same canonical envelope and snapshot through JSON', () => {
  const [stock, camera] = buildSyntheticObservations();
  const samples = [
    row => { row.tick = -0; }, row => { row.confidence = -0; },
    row => { row.freshness.ageSeconds = -0; }, row => { row.freshness.maxAgeSeconds = -0; },
    () => {},
  ];
  for (const edit of samples) {
    const original = structuredClone(stock);
    edit(original);
    const copy = reverseFields(JSON.parse(JSON.stringify(original)));
    copy.eventTime = '2026-12-01T07:04:00+07:00';
    const before = structuredClone([original, copy]);
    const first = createObservationEnvelope(original);
    const second = createObservationEnvelope(copy);
    assert.equal(first.observationId, second.observationId);
    assert.deepEqual(first, second);
    assert.equal(JSON.stringify(first), JSON.stringify(second));
    const a = reduceObservations([original, copy, camera]);
    const b = reduceObservations([camera, copy, original]);
    assert.equal(a.observationsRejected.filter(r => r.reasonCode === 'DUPLICATE_OBSERVATION').length, 1);
    assert.deepEqual(a, b);
    assert.equal(JSON.stringify(a), JSON.stringify(b));
    assert.deepEqual(a, JSON.parse(JSON.stringify(a)));
    assert.deepEqual(buildOperationalBundle(a), buildOperationalBundle(b));
    assert.deepEqual([original, copy], before);
    assert.equal(Object.isFrozen(original.freshness), false);
  }
});

test('verified legacy snapshots resume and roll back without carrying input key order or signed zeros', () => {
  const rows = buildSyntheticObservations({ conflict: true });
  rows[0].freshness.ageSeconds = 0;
  const first = reduceObservations([...rows, rows[0]]);
  const legacy = reverseFields(first);
  legacy.observations[0].freshness.ageSeconds = -0;
  const original = structuredClone(legacy);
  verifySnapshot(legacy);
  const resumed = reduceObservations([rows[1]], legacy);
  const expected = reduceObservations([rows[1]], first);
  assert.equal(resumed.checksum, expected.checksum);
  assert.deepEqual(resumed, expected);
  assert.equal(JSON.stringify(resumed), JSON.stringify(expected));
  const restored = rollbackSnapshot(JSON.parse(JSON.stringify(resumed)), legacy);
  assert.deepEqual(restored, first);
  assert.equal(JSON.stringify(restored), JSON.stringify(first));
  assert.ok(Object.isFrozen(restored.conflicts[0]) && Object.isFrozen(resumed.observations[0]));
  assert.deepEqual(legacy, original);
  assert.equal(Object.isFrozen(legacy.conflicts[0]), false);
  legacy.observations[0].payload.value = 'IN_STOCK';
  assert.deepEqual(restored, first);
  assert.deepEqual(resumed, expected);
});

test('missing source lineage, privacy, evidence or source id fails closed', () => {
  for (const overrides of [
    { sourceId: undefined },
    { lineage: undefined },
    { privacyClass: undefined },
    { evidenceStatus: undefined },
    { payload: { value: 'LOW_STOCK' } },
  ]) assert.throws(() => createObservationEnvelope(fixture(overrides)), /Observation|missing|required/i);
});

test('evidence evaluator never upgrades synthetic or stale evidence', () => {
  const synthetic = evaluateEvidence(fixture());
  assert.equal(synthetic.status, 'CANDIDATE');
  assert.ok(synthetic.reasons.includes('SYNTHETIC_ONLY'));
  const stale = evaluateEvidence(fixture({ freshness: { status: 'STALE', ageSeconds: 999 } }));
  assert.equal(stale.status, 'BLOCKED');
  assert.ok(stale.reasons.includes('SOURCE_STALE'));
});

test('reducer ordering is deterministic and permutation invariant', () => {
  const rows = [fixture({ sourceId: 'camera', eventTime: '2026-12-01T00:00:03.000Z', payload: { statePath: 'shelf.a.stockStatus', value: 'LOW_STOCK' } }), fixture({ sourceId: 'inventory' })];
  const first = reduceObservations(rows);
  const second = reduceObservations([...rows].reverse());
  assert.equal(first.checksum, second.checksum);
  assert.deepEqual(first.observationsApplied, second.observationsApplied);
  assert.equal(first.lineage[0].eventTime, '2026-12-01T00:00:01.000Z');
});

test('reducer remains invariant across repeated permutations and accounts for duplicates', () => {
  const rows = [
    fixture({ sourceId: 'source-c', eventTime: '2026-12-01T00:00:03.000Z', payload: { statePath: 'shelf.c.stockStatus', value: 'IN_STOCK' } }),
    fixture({ sourceId: 'source-a', eventTime: '2026-12-01T00:00:01.000Z', payload: { statePath: 'shelf.a.stockStatus', value: 'LOW_STOCK' } }),
    fixture({ sourceId: 'source-b', eventTime: '2026-12-01T00:00:02.000Z', payload: { statePath: 'shelf.b.stockStatus', value: 'IN_STOCK' } }),
  ];
  const checksums = new Set();
  for (let offset = 0; offset < rows.length; offset += 1) {
    const rotated = rows.map((_, index) => rows[(index + offset) % rows.length]);
    checksums.add(reduceObservations(rotated).checksum);
  }
  assert.equal(checksums.size, 1);
  const duplicate = reduceObservations([rows[0], rows[0]]);
  assert.equal(duplicate.observationsApplied.length, 1);
  assert.equal(duplicate.observationsRejected[0].reasonCode, 'DUPLICATE_OBSERVATION');
});

test('stale and missing sources are rejected without imputation', () => {
  const snapshot = reduceObservations([fixture({ freshness: { status: 'STALE', ageSeconds: 100 } }), fixture({ sourceId: 'camera', freshness: { status: 'MISSING', ageSeconds: null } })]);
  assert.equal(snapshot.observationsApplied.length, 0);
  assert.equal(snapshot.observationsRejected.length, 2);
  assert.deepEqual(snapshot.observedState, {});
});

test('value, source-version, geometry, calibration and clock conflicts hold for review', () => {
  const base = fixture();
  const cases = [
    [fixture({ sourceId: 'camera', payload: { statePath: base.payload.statePath, value: 'IN_STOCK' } }), 'SOURCE_VALUE_CONFLICT'],
    [fixture({ sourceId: 'camera', sourceVersion: '2.0.0' }), 'SOURCE_VERSION_MISMATCH'],
    [fixture({ sourceId: 'camera', geometryVersion: 'geometry-v2' }), 'GEOMETRY_VERSION_MISMATCH'],
    [fixture({ sourceId: 'camera', calibrationVersion: 'calibration-v2' }), 'CALIBRATION_VERSION_MISMATCH'],
    [fixture({ sourceId: 'camera', clockQuality: { status: 'VERIFIED', clockId: 'sim-clock-v1' } }), 'CLOCK_MISMATCH'],
  ];
  for (const [other, reason] of cases) {
    const snapshot = reduceObservations([base, other]);
    assert.equal(snapshot.releaseState, 'HOLD_FOR_REVIEW');
    assert.equal(snapshot.conflicts[0].reasonCode, reason);
    assert.equal(snapshot.observedState[base.payload.statePath].status, 'HOLD_FOR_REVIEW');
  }
});

test('snapshot is immutable, carries checksums, lineage, freshness and rollback chain', () => {
  const first = reduceObservations([fixture()]);
  const second = reduceObservations([fixture({ eventTime: '2026-12-01T00:00:04.000Z', payload: { statePath: 'shelf.b.stockStatus', value: 'IN_STOCK' } })], first);
  assert.equal(validateSnapshot(second), true, JSON.stringify(validateSnapshot.errors));
  assert.equal(second.previousStateChecksum, first.currentStateChecksum);
  assert.ok(Object.isFrozen(second));
  assert.ok(Object.isFrozen(second.observedState));
  assert.deepEqual(rollbackSnapshot(second, first), first);
  assert.throws(() => rollbackSnapshot({ ...second, currentStateChecksum: 'bad' }, first), /checksum/i);
});

test('decision, alert and work queue preserve traceability and fail-closed state', () => {
  const snapshot = reduceObservations(buildSyntheticObservations({ conflict: true }));
  const bundle = buildOperationalBundle(snapshot);
  assert.equal(bundle.decision.state, 'HOLD_FOR_REVIEW');
  assert.equal(bundle.decision.reasonCode, 'SOURCE_CONFLICT_HOLD_FOR_REVIEW');
  assert.equal(bundle.alert.decisionReference, bundle.decision.decisionId);
  assert.equal(bundle.alert.lifecycle, 'OPEN');
  assert.equal(bundle.workItem.alertReference, bundle.alert.alertId);
  assert.equal(bundle.decision.sourceManifestReferences[0], 'synthetic-state-engine-v1');
  assert.match(bundle.workItem.replayReference, /^replay:/u);
  assert.equal(bundle.workItem.status, 'OPEN');
  assert.equal(bundle.workItem.simulationOnly, true);
});

test('deterministic replay keeps observed state unchanged and checksums stable', () => {
  const store = buildEvidenceStore();
  const sourceBefore = structuredClone(store);
  const bundle = buildSyntheticOperationalBundle({}, store);
  const { replay, snapshot, observedState, simulatedState, decision, alert, workItem } = bundle;
  assert.deepEqual(store, sourceBefore);
  assert.equal(replay.deterministic, true);
  assert.equal(replay.runs, 2);
  assert.deepEqual(replay.timeline, { mode: 'SYNTHETIC', timeline_id: 'sim-clock-v1', frames: [240], index: 0 });
  assert.equal(replay.replayId, workItem.replayReference);
  assert.equal(snapshot.checksum, replay.snapshotChecksum);
  assert.equal(replay.observedBeforeChecksum, replay.observedAfterChecksum);
  assert.equal(replay.observedAfterChecksum, evidenceChecksum(observedState));
  assert.equal(simulatedState.parentStateChecksum, snapshot.currentStateChecksum);
  assert.notEqual(replay.simulatedChecksum, replay.observedBeforeChecksum);
  assert.equal(replay.simulatedChecksum, evidenceChecksum(simulatedState));
  assert.equal(replay.decisionChecksum, evidenceChecksum(decision));
  assert.equal(replay.alertChecksum, evidenceChecksum(alert));
  assert.equal(replay.workQueueChecksum, evidenceChecksum(workItem));
  assert.equal(observedState[decision.objectReference].value, 'OUT_OF_STOCK');
  assert.equal(simulatedState.projection[decision.objectReference].value, 'IN_STOCK');
  assert.equal(simulatedState.projection[decision.objectReference].status, 'PROJECTED');
  assert.equal(simulatedState.horizonDays, 7);
  assert.equal(simulatedState.baseline.etaDays, 1);
  assert.equal(simulatedState.candidate.etaDays, 0);
  assert.deepEqual([simulatedState.baseline.stockoutDays, simulatedState.candidate.stockoutDays], [1, 0]);
  assert.deepEqual([simulatedState.baseline.orderedUnits, simulatedState.candidate.orderedUnits], [8, 16]);
  assert.throws(() => { simulatedState.projection[decision.objectReference].value = 'UNKNOWN'; }, TypeError);
  assert.throws(() => { observedState[decision.objectReference].status = 'PROJECTED'; }, TypeError);
  assert.deepEqual(bundle, buildSyntheticOperationalBundle());
  assert.equal(verifySyntheticReplay(JSON.parse(JSON.stringify(bundle))), true);
  assert.equal(bundle.releaseLimitation.realDataReplay, 'NOT_RUN');
  assert.equal(bundle.releaseLimitation.groundTruthRelease, 'BLOCKED');
  assert.equal(bundle.releaseLimitation.businessImpactRelease, 'CANDIDATE_OR_BLOCKED');
});

test('the replay receipt binds all eight checksums, per-object content, timeline and release limits', () => {
  const original = buildSyntheticOperationalBundle();
  for (const key of ['inputChecksum', 'observedBeforeChecksum', 'observedAfterChecksum', 'simulatedChecksum',
    'decisionChecksum', 'alertChecksum', 'workQueueChecksum', 'replayChecksum']) {
    const changed = structuredClone(original);
    assert.match(changed.replay[key], /^[a-f0-9]{64}$/);
    changed.replay[key] = '0'.repeat(64);
    assert.throws(() => verifySyntheticReplay(changed), { code: 'REPLAY_RECEIPT_INVALID' });
  }
  for (const change of [
    b => { b.snapshot.geometrySummary[0] = 'wrong'; }, b => { b.replay.timeline.frames[0]++; },
    b => { b.observedState[b.decision.objectReference].value = 'IN_STOCK'; },
    b => { b.simulatedState.candidate.orderedUnits--; }, b => { b.workItem.status = 'CLOSED'; },
    b => { b.alert.lifecycle = 'CLOSED'; }, b => { b.decision.state = 'VERIFIED'; },
    b => { b.releaseLimitation.businessImpactRelease = 'VERIFIED'; },
  ]) {
    const changed = structuredClone(original);
    change(changed);
    assert.throws(() => verifySyntheticReplay(changed), { code: 'REPLAY_RECEIPT_INVALID' });
  }
  // A trusted fixture may change between reads. Fault the command feed after
  // the first pass, independently of validation of the caller's option flags.
  const store = buildEvidenceStore();
  const { alerts } = store.command;
  let reads = 0;
  Object.defineProperty(store.command, 'alerts', { get() { return ++reads === 1 ? alerts : []; } });
  assert.throws(() => buildSyntheticOperationalBundle({}, store), { code: 'REPLAY_MISMATCH' });
  assert.equal(reads, 2);
});

test('blocked and conflicting inputs replay deterministically without running a replenishment forecast', () => {
  const nominal = buildSyntheticOperationalBundle();
  for (const options of [{ conflict: true }, { stale: true }, { stale: true, conflict: true }]) {
    const bundle = buildSyntheticOperationalBundle(options);
    assert.equal(verifySyntheticReplay(bundle, options), true);
    assert.equal(bundle.simulatedState.status, 'WITHHELD');
    assert.equal(bundle.simulatedState.candidate, undefined);
    assert.notEqual(bundle.replay.inputChecksum, nominal.replay.inputChecksum);
    assert.notEqual(bundle.replay.replayChecksum, nominal.replay.replayChecksum);
    assert.equal(bundle.replay.observedBeforeChecksum, bundle.replay.observedAfterChecksum);
    assert.equal(bundle.decision?.state ?? null, options.conflict ? 'HOLD_FOR_REVIEW' : null);
  }
});

test('only the pinned replay path can project a shelf, never a supplied snapshot or decision', () => {
  const rows = buildSyntheticObservations();
  const candidate = buildOperationalBundle(reduceObservations(rows)).decision;
  const rejected = structuredClone(rows);
  rejected[1].lineage.gates.privacyReviewed = false;
  const snapshot = reduceObservations(rejected);
  assert.equal(buildOperationalBundle(snapshot).decision, null);
  const decision = { ...candidate, stateReference: snapshot.snapshotId, snapshotChecksum: snapshot.checksum };
  // The forecast operation must remain private to replay. It used to accept this pair.
  assert.equal(Object.hasOwn(syntheticAdapter, 'simulateShelf'), false);
  for (const options of [
    { snapshot, decision }, { decision }, { snapshot }, { observations: rows }, { mode: 'REAL_STORE' },
    { conflict: '0' }, { stale: 0 }, { stale: null }, [], null,
  ]) {
    assert.throws(() => buildSyntheticOperationalBundle(options), { code: 'INCOMPATIBLE_SIMULATION' });
  }
  const store = buildEvidenceStore();
  for (const key of ['physicalSync', 'realBusinessClaims']) {
    const altered = structuredClone(store);
    altered.context.quality[key] = 'VERIFIED';
    assert.throws(() => buildSyntheticOperationalBundle({}, altered), { code: 'INCOMPATIBLE_SIMULATION' });
  }
  const result = buildSyntheticOperationalBundle({}, store);
  assert.deepEqual(result.decision, candidate);
  assert.equal(result.simulatedState.parentStateChecksum, result.snapshot.currentStateChecksum);
});

test('malformed payload and unsupported release state are rejected', () => {
  assert.throws(() => createObservationEnvelope(fixture({ payload: { value: 'LOW_STOCK' } })), /statePath/i);
  assert.throws(() => createObservationEnvelope(fixture({ releaseState: 'VERIFIED' })), /release state/i);
});

test('normalizes explicit offsets, rejects impossible dates and never relies on the host timezone', () => {
  const utc = createObservationEnvelope(fixture());
  assert.deepEqual(createObservationEnvelope(fixture({ eventTime: '2026-12-01T07:00:01+07:00' })), utc);
  for (const eventTime of ['2026-02-29T00:00:00Z', '2026-12-01', '2026-12-01T24:00:00Z',
    '2026-12-01T00:00:01', '2026-12-01T00:00:01-00:00', '2026-12-01T00:00:01+14:01']) {
    assert.throws(() => createObservationEnvelope(fixture({ eventTime })), { code: 'INVALID_TIME' });
  }
  const inverted = evaluateEvidence(fixture({ ingestTime: '2026-11-30T23:59:59Z' }));
  assert.equal(inverted.status, 'BLOCKED');
  assert.ok(inverted.reasons.includes('CLOCK_INVERTED'));
});

test('the inclusive freshness window survives fractional seconds, restoration and rollback', () => {
  const [stock, camera] = buildSyntheticObservations();
  const time = ms => new Date(Date.parse(stock.eventTime) + ms).toISOString();
  const sample = (row, offset, age = offset / 1000, limit = 0.3) => ({
    ...row, ingestTime: time(offset), freshness: { status: 'FRESH', ageSeconds: age, maxAgeSeconds: limit },
  });
  const first = reduceObservations([sample(stock, 100)]);
  const atLimit = reduceObservations([sample(camera, 300)], first);
  assert.deepEqual(atLimit.freshnessSummary.map(row => row.status), ['FRESH', 'FRESH']);
  assert.equal(buildOperationalBundle(JSON.parse(JSON.stringify(atLimit))).decision.state, 'CANDIDATE');
  const expired = reduceObservations([sample(camera, 301)], atLimit);
  assert.ok(expired.freshnessSummary.every(row => row.status === 'STALE'));
  assert.equal(buildOperationalBundle(expired).decision, null);
  assert.deepEqual(rollbackSnapshot(expired, atLimit), atLimit);
  assert.deepEqual(rollbackSnapshot(atLimit, first), first);
});

test('both measured latency and declared age obey the exact limit without a grace period', () => {
  const [row] = buildSyntheticObservations();
  const time = ms => new Date(Date.parse(row.eventTime) + ms).toISOString();
  for (const [latency, ageSeconds, maxAgeSeconds, deadline] of [
    [1, 0, 0.009, 9], [100, 0.1, 0.3, 300], [1, 0.2, 0.3, 101],
    [1, 0.2001, 0.3001, 101], [0, 1e-7, 0.0010001, 1],
    [0, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 0],
  ]) {
    const input = { ...row, ingestTime: time(latency), freshness: { status: 'FRESH', ageSeconds, maxAgeSeconds } };
    assert.equal(evaluateEvidence(input, time(deadline)).freshness, 'FRESH');
    assert.equal(evaluateEvidence(input, time(deadline + 1)).freshness, 'STALE');
  }
  const input = { ...row, ingestTime: time(0),
    freshness: { status: 'FRESH', ageSeconds: 0.20000000000000004, maxAgeSeconds: 0.3 } };
  assert.equal(evaluateEvidence(input, time(100)).freshness, 'STALE');
});

test('a prepared observation uses the full gate at each watermark without retaining a caller reference', () => {
  const input = fixture({ ingestTime: '2026-12-01T00:00:01.100Z',
    freshness: { status: 'FRESH', ageSeconds: 0.125, maxAgeSeconds: 1.125 } });
  const saved = structuredClone(input);
  const at = prepareEvidenceEvaluation(input);
  assert.deepEqual(input, saved);
  input.lineage.gates.privacyReviewed = false;
  input.freshness.maxAgeSeconds = 600;
  input.clockQuality.status = 'UNKNOWN';
  input.payload.value = 'IN_STOCK';
  const atLimit = '2026-12-01T00:00:02.100Z';
  const expired = '2026-12-01T00:00:02.101Z';
  for (const time of [null, atLimit, expired, saved.ingestTime, expired, '2026-12-01T07:00:02.100+07:00']) {
    const result = at(time);
    assert.deepEqual(result, evaluateEvidence(saved, time));
    assert.equal(result.freshness, time === expired ? 'STALE' : 'FRESH');
    assert.ok(Object.isFrozen(result) && Object.isFrozen(result.reasons));
  }
  for (const invalid of ['2026-12-01T00:00:01.099Z', '2026-12-01T00:00:02.1001Z', 'invalid']) {
    assert.throws(() => at(invalid), { code: 'INVALID_WATERMARK' });
  }
  assert.deepEqual(at(), evaluateEvidence(saved));
  assert.equal(prepareEvidenceEvaluation(input)().status, 'BLOCKED');
});

test('preparing retrospective evidence validates the source before any historical lookup', () => {
  let reads = 0;
  const trap = () => { reads++; throw new Error('unexpected payload access'); };
  const badId = { ...fixture(), observationId: 'observation:' + '0'.repeat(32) };
  for (const [input, code] of [
    [badId, 'OBSERVATION_ID_NOT_DETERMINISTIC'],
    [{ ...fixture(), mode: 'REAL_STORE', get payload() { return trap(); } }, 'INVALID_MODE'],
    [{ ...fixture(), privacyClass: 'PRIVATE', get payload() { return trap(); } }, 'INVALID_PRIVACY_CLASS'],
    [{ ...fixture(), get payload() { return trap(); } }, 'INVALID_DATA'],
    [new Proxy(fixture(), { get: trap, getOwnPropertyDescriptor: trap }), 'INVALID_DATA'],
  ]) assert.throws(() => prepareEvidenceEvaluation(input), { code });
  assert.equal(reads, 0);
});

test('observation batches and simulation options reject executable input before reading it', () => {
  let reads = 0;
  const trap = () => { reads++; throw new Error('synthetic accessor'); };
  const item = fixture();
  const accessor = Object.defineProperty([item], 0, { get: trap });
  const iterator = Object.defineProperty([item], Symbol.iterator, { get: trap });
  const proxy = new Proxy([item], { get: trap, getPrototypeOf: trap });
  for (const batch of [accessor, iterator, proxy, Array(1)]) {
    assert.throws(() => reduceObservations(batch), { code: 'INVALID_OBSERVATIONS' });
  }
  for (const row of [
    new Proxy(item, { getOwnPropertyDescriptor: trap }),
    { ...item, payload: new Proxy(item.payload, { ownKeys: trap }) },
  ]) assert.throws(() => reduceObservations([row]), { code: 'INVALID_DATA' });
  for (const options of [
    { get conflict() { return trap(); } },
    Object.defineProperty({}, 'stale', { enumerable: true, get: trap }),
    new Proxy({ conflict: true }, { getPrototypeOf: trap, get: trap }),
  ]) assert.throws(() => buildSyntheticOperationalBundle(options), { code: 'INCOMPATIBLE_SIMULATION' });
  assert.equal(reads, 0);
});

test('observation validation rejects unsafe fields and does not echo values or invoke getters', () => {
  let reads = 0;
  const marker = 'SENSITIVE_FIXTURE_SENTINEL';
  for (const mode of ['REAL_STORE', 'SIMULATION']) {
    const input = fixture({ mode });
    Object.defineProperty(input, 'payload', { get() { reads++; throw new Error(marker); } });
    assert.throws(() => createObservationEnvelope(input), { code: mode === 'REAL_STORE' ? 'INVALID_MODE' : 'INVALID_DATA' });
  }
  assert.equal(reads, 0);
  const { payload, lineage } = fixture();
  const forged = createObservationEnvelope(fixture());
  for (const overrides of [
    { extra: marker }, { payload: { ...payload, opaque: marker } }, { payload: { ...payload, value: marker } },
    { payload: { ...payload, statePath: '__proto__' } }, { payload: { ...payload, value: 'NEEDS_SERVICE' } },
    { payload: { ...payload, value: null } }, { evidenceStatus: 'VERIFIED' }, { observationId: '' },
    { sourceId: '' }, { sourceId: '   ' }, { schemaVersion: '2.0.0' }, { sourceType: 'OTHER' },
    { lineage: { ...lineage, sourcePath: '../' + marker } }, { lineage: { ...lineage, manifestId: '' } },
    { confidence: Number.NaN }, { confidence: Infinity }, { confidence: 1.01 }, { privacyClass: 'PRIVATE' },
    { ...forged, sourceVersion: 'forged' },
  ]) assert.throws(() => createObservationEnvelope(fixture(overrides)),
    error => error.name === 'EvidenceStateError' && !error.message.includes(marker));
});

test('gate preserves source restrictions and treats all self-reported evidence as unverified', () => {
  const { lineage } = fixture();
  for (const key of ['privacyReviewed', 'geometryAuthorized', 'calibrationKnown']) {
    const gates = { ...lineage.gates };
    delete gates[key];
    const result = evaluateEvidence(fixture({ lineage: { ...lineage, gates } }));
    assert.equal(result.status, 'BLOCKED');
    assert.equal(result.releaseState, 'BLOCKED_PREFLIGHT');
    assert.equal(result[key], false);
  }
  for (const overrides of [
    { releaseState: 'BLOCKED_PREFLIGHT' }, { evidenceStatus: 'BLOCKED' }, { evidenceStatus: 'UNKNOWN' },
    { freshness: { status: 'FRESH', ageSeconds: 5 } }, { freshness: { status: 'FRESH', ageSeconds: null, maxAgeSeconds: 7 } },
    { freshness: { status: 'FRESH', ageSeconds: 12, maxAgeSeconds: 10 } },
    { freshness: { status: 'FRESH', ageSeconds: 1, maxAgeSeconds: 2 } },
    { freshness: { status: 'UNKNOWN', ageSeconds: null } },
  ]) assert.equal(evaluateEvidence(fixture(overrides)).status, 'BLOCKED');
  assert.equal(evaluateEvidence(fixture({ releaseState: 'HOLD_FOR_REVIEW' })).status, 'HOLD_FOR_REVIEW');
  const diagnostic = evaluateEvidence(fixture({
    mode: 'RESEARCH', privacyClass: 'RESEARCH_AGGREGATE', evidenceStatus: 'DIAGNOSTIC',
    clockQuality: { status: 'VERIFIED', clockId: 'diagnostic-clock' },
    lineage: { ...lineage, gates: { ...lineage.gates, independentEvidencePresent: true } },
  }));
  assert.equal(diagnostic.independentEvidencePresent, false);
  assert.equal(diagnostic.status, 'DIAGNOSTIC');
  assert.ok(diagnostic.reasons.includes('RESEARCH_ONLY'));
  assert.ok(diagnostic.reasons.includes('INDEPENDENT_EVIDENCE_UNVERIFIED'));
});

test('a reducer cannot combine stores, sessions or modes in a batch or across versions', () => {
  const original = reduceObservations([fixture()]);
  for (const wrong of [
    { storeId: 'other' }, { sessionId: 'other' },
    { mode: 'RESEARCH', privacyClass: 'RESEARCH_AGGREGATE', evidenceStatus: 'RESEARCH' },
  ]) {
    assert.throws(() => reduceObservations([fixture(), fixture(wrong)]), { code: 'SCOPE_MISMATCH' });
    assert.throws(() => reduceObservations([fixture(wrong)], original), { code: 'SCOPE_MISMATCH' });
  }
  assert.deepEqual(original, reduceObservations([fixture()]));
});

test('incremental replay preserves prior observations, duplicates, unresolved holds and unrelated paths', () => {
  const input = fixture({ tick: 1 });
  const first = reduceObservations([input]);
  const second = reduceObservations([input, fixture({
    sourceId: 'camera', sourceType: 'CAMERA', tick: 2, eventTime: '2026-12-01T00:00:02Z',
    payload: { ...input.payload, value: 'IN_STOCK' },
  })], first);
  const third = reduceObservations([fixture({
    eventTime: '2026-12-01T00:00:03Z', tick: 3, payload: { statePath: 'shelf.b.stockStatus', value: 'IN_STOCK' },
  })], second);
  assert.equal(second.observationsRejected[0].reasonCode, 'DUPLICATE_OBSERVATION');
  assert.equal(third.observationsApplied.length, 3);
  assert.equal(third.observationsRejected.length, 1);
  assert.equal(third.tick, 3);
  assert.equal(third.previousSnapshotChecksum, second.checksum);
  assert.equal(third.observedState['shelf.b.stockStatus'].value, 'IN_STOCK');
  assert.equal(third.observedState[input.payload.statePath].retainedValue, input.payload.value);
  assert.equal(third.observedState[input.payload.statePath].status, 'HOLD_FOR_REVIEW');
  assert.deepEqual(third.conflicts, second.conflicts);
  assert.equal(third.releaseState, 'HOLD_FOR_REVIEW');
  assert.equal(buildOperationalBundle(third).decision.objectReference, input.payload.statePath);
  assert.deepEqual(rollbackSnapshot(rollbackSnapshot(third, second), first), first);
  assert.deepEqual(reduceObservations([], third).conflicts, second.conflicts);
  assert.equal(first.observedState[input.payload.statePath].status, 'OBSERVED');
});

test('late claims cannot replace the observed value and all conflict tuples preserve alignment', () => {
  const a = fixture({ sourceId: 'a', eventTime: '2026-12-01T00:00:04Z', tick: 4 });
  const first = reduceObservations([a]);
  const b = fixture({ sourceId: 'z', sourceType: 'MANUAL_REVIEW', sourceVersion: '3.1.0', tick: 1,
    geometryVersion: 'another-layout', calibrationVersion: 'another-calibration',
    clockQuality: { status: 'SIMULATED', clockId: 'another-clock' },
    payload: { ...a.payload, value: 'IN_STOCK' }, freshness: { status: 'STALE', ageSeconds: 901 } });
  const held = reduceObservations([b], first);
  assert.deepEqual(held.observationsApplied, first.observationsApplied);
  assert.equal(held.observedState[a.payload.statePath].retainedValue, 'LOW_STOCK');
  assert.deepEqual(held.observationsRejected.map(row => row.reasonCode), ['OUT_OF_ORDER_OBSERVATION', 'SOURCE_STALE']);
  assert.deepEqual(held.conflicts.map(row => row.reasonCode), [
    'SOURCE_VALUE_CONFLICT', 'STALE_SOURCE_CONFLICT', 'SOURCE_VERSION_MISMATCH',
    'GEOMETRY_VERSION_MISMATCH', 'CALIBRATION_VERSION_MISMATCH', 'CLOCK_MISMATCH', 'OUT_OF_ORDER_OBSERVATION',
  ]);
  for (const record of held.conflicts) {
    assert.deepEqual(record.sourceIds, ['z', 'a']);
    assert.deepEqual(record.values, ['IN_STOCK', 'LOW_STOCK']);
    assert.deepEqual(record.sourceVersions, [b.sourceVersion, a.sourceVersion]);
    assert.deepEqual(record.freshnessStatuses, ['STALE', 'FRESH']);
    assert.deepEqual(record.observationIds, [b, a].map(row => createObservationEnvelope(row).observationId));
    assert.equal(record.resolutionState, 'HOLD_FOR_REVIEW');
    assert.match(record.reviewReference, /^review:/);
  }
  assert.equal(new Set(held.conflicts.map(row => row.conflictId)).size, held.conflicts.length);
});

test('each modeled source disagreement opens review without selecting a winner', () => {
  for (const [left, right, statePath, a, b] of [
    ['POS', 'INVENTORY', 'shelf.a.stockStatus', 'IN_STOCK', 'LOW_STOCK'],
    ['INVENTORY', 'MANUAL_REVIEW', 'shelf.a.stockStatus', 'OUT_OF_STOCK', 'IN_STOCK'],
    ['EQUIPMENT', 'MAINTENANCE', 'equipment.cooler.status', 'AVAILABLE', 'NEEDS_SERVICE'],
    ['CAMERA', 'OPERATIONAL', 'shelf.a.stockStatus', 'LOW_STOCK', 'IN_STOCK'],
  ]) {
    const rows = [fixture({ sourceId: 'a', sourceType: left, payload: { statePath, value: a } }),
      fixture({ sourceId: 'b', sourceType: right, payload: { statePath, value: b } })];
    const state = reduceObservations(rows);
    assert.deepEqual(reduceObservations([...rows].reverse()), state);
    assert.equal(state.releaseState, 'HOLD_FOR_REVIEW');
    assert.equal(state.observedState[statePath].value, undefined);
    const { decision, alert, workItem } = buildOperationalBundle(state);
    assert.equal(decision.releaseState, 'HOLD_FOR_REVIEW');
    assert.equal(alert.lifecycle, 'OPEN');
    assert.equal(workItem.status, 'OPEN');
  }
});

test('prior hash, whole snapshot and version must match before rollback or downstream use', () => {
  const one = reduceObservations([fixture()]);
  const two = reduceObservations([], one);
  const three = reduceObservations([], two);
  assert.equal(rollbackSnapshot(one), null);
  assert.throws(() => rollbackSnapshot(two), { code: 'ROLLBACK_CHAIN_INVALID' });
  assert.throws(() => rollbackSnapshot(three, one), { code: 'ROLLBACK_CHAIN_INVALID' });
  assert.equal(one.currentStateChecksum, two.currentStateChecksum);
  assert.notEqual(one.checksum, two.checksum);
  const copy = structuredClone(one);
  const rolled = rollbackSnapshot(two, copy);
  assert.ok(Object.isFrozen(rolled.observations[0].lineage));
  reduceObservations([], copy);
  assert.equal(Object.isFrozen(copy.observations[0]), false);
  for (const mutate of [
    s => { s.stateVersion++; }, s => { s.lineage[0].manifestId = 'other'; },
    s => { s.observedState['shelf.a.stockStatus'].value = 'IN_STOCK'; },
    s => { s.decisionReferences.push('decision:' + 'a'.repeat(32)); },
    s => { s.observations[0].confidence = 1; }, s => { s.clockSummary[0] = 'VERIFIED'; },
    s => { s.evidenceSummary.status = 'BLOCKED'; }, s => { s.tick = 5; },
  ]) {
    const changed = structuredClone(one);
    mutate(changed);
    assert.throws(() => rollbackSnapshot(two, changed), /checksum/i);
    assert.throws(() => reduceObservations([], changed), /checksum/i);
    assert.throws(() => buildOperationalBundle(changed), /checksum/i);
  }
});

// Model a faulty snapshot writer that emits valid identifiers over inconsistent
// derived fields. A digest alone cannot verify the observation-to-state projection.
function serializeProjection(snapshot, change) {
  const { checksum, snapshotId, decisionReferences, ...body } = structuredClone(snapshot);
  change(body);
  body.currentStateChecksum = evidenceChecksum(body.observedState);
  const id = evidenceId('snapshot', body);
  const action = selectAction({ ...body, snapshotId: id });
  const identified = { ...body, snapshotId: id, decisionReferences: action ? [action.decisionId] : [] };
  return JSON.parse(JSON.stringify({ ...identified, checksum: evidenceChecksum(identified) }));
}

test('restoration counts deliveries separately from evidence rejections and replays the first batch in order', () => {
  const pair = buildSyntheticObservations();
  const full = reduceObservations([...pair, ...Array(998).fill(pair[0])]);
  const repeat = { observationId: full.observations[0].observationId, reasonCode: 'DUPLICATE_OBSERVATION' };
  assert.equal(full.observationsRejected.length, 998);
  assert.equal(buildOperationalBundle(JSON.parse(JSON.stringify(full))).decision.state, 'CANDIDATE');
  const next = reduceObservations(Array(1000).fill(pair[1]), full);
  assert.deepEqual(rollbackSnapshot(next, full), full);
  for (const valid of [full, next]) {
    const impossible = serializeProjection(valid, body => body.observationsRejected.unshift(repeat));
    for (const consume of [verifySnapshot, buildOperationalBundle, s => reduceObservations([], s)]) {
      assert.throws(() => consume(impossible), { code: 'SNAPSHOT_PROJECTION_INVALID' });
    }
  }

  const expired = buildSyntheticObservations({ stale: true });
  const stale = reduceObservations([...expired, ...Array(998).fill(expired[0])]);
  // There are 1,000 deliveries and two additional expiry reasons for the distinct observations.
  assert.equal(stale.observationsRejected.length, 1000);
  assert.equal(rollbackSnapshot(stale), null);
  for (const edit of [
    rows => rows.reverse(),
    rows => rows.push(rows.at(-1)),
    rows => rows.push({ ...rows.at(-1), reasonCode: 'SYNTHETIC_ONLY' }),
    rows => rows.push({ ...rows.at(-1), reasonCode: 'INDEPENDENT_EVIDENCE_MISSING' }),
  ]) {
    const invalid = serializeProjection(stale, body => edit(body.observationsRejected));
    assert.throws(() => rollbackSnapshot(invalid), { code: 'SNAPSHOT_PROJECTION_INVALID' });
  }
});

test('later rejection records require a possible first blocker, expiry and policy order for that source', () => {
  const [stock, camera] = buildSyntheticObservations();
  stock.lineage.gates.privacyReviewed = false;
  const original = reduceObservations([stock]);
  const later = { ...camera, tick: 360, eventTime: '2026-12-01T00:06:00Z', ingestTime: '2026-12-01T00:06:01Z' };
  const expired = reduceObservations([later, stock], original);
  const changed = { ...stock, tick: 360, eventTime: later.eventTime, ingestTime: later.ingestTime,
    freshness: { ...stock.freshness, maxAgeSeconds: 120 } };
  const latest = reduceObservations([changed], expired);
  const id = original.observations[0].observationId;
  const previous = latest.observationsRejected.filter(row => row.observationId === id);
  assert.deepEqual(previous.map(row => row.reasonCode),
    ['PRIVACY_UNREVIEWED', 'DUPLICATE_OBSERVATION', 'SOURCE_STALE', 'FRESHNESS_POLICY_MISMATCH']);
  assert.deepEqual(rollbackSnapshot(latest, expired), expired);
  assert.equal(buildOperationalBundle(latest).decision, null);
  for (const edit of [
    rows => { rows[0].reasonCode = 'SYNTHETIC_ONLY'; },
    rows => { rows[0].reasonCode = 'INDEPENDENT_EVIDENCE_MISSING'; },
    rows => { rows[0].reasonCode = 'SOURCE_STALE'; },
    rows => { [rows[0], rows[2]] = [rows[2], rows[0]]; },
    rows => rows.push({ observationId: id, reasonCode: 'SOURCE_STALE' }),
  ]) {
    const inconsistent = serializeProjection(latest, body => edit(body.observationsRejected));
    assert.throws(() => verifySnapshot(inconsistent), { code: 'SNAPSHOT_PROJECTION_INVALID' });
  }
});

test('a late observation cannot consume first-batch capacity or record a second gate transition in its arrival batch', () => {
  const [stock, camera] = buildSyntheticObservations();
  stock.lineage.gates.privacyReviewed = false;
  const initial = reduceObservations([{ ...camera, tick: 360,
    eventTime: '2026-12-01T00:06:00Z', ingestTime: '2026-12-01T00:06:01Z' }]);
  const late = reduceObservations([stock], initial);
  const full = reduceObservations(Array(1000).fill(stock), initial);
  const duplicate = { observationId: late.observations[0].observationId, reasonCode: 'DUPLICATE_OBSERVATION' };
  assert.deepEqual(late.observationsRejected.map(row => row.reasonCode), ['OUT_OF_ORDER_OBSERVATION', 'SOURCE_STALE']);
  assert.deepEqual(rollbackSnapshot(full, initial), initial);
  const repeated = reduceObservations([stock], late);
  assert.deepEqual(rollbackSnapshot(repeated, late), late);
  const afterEmptyBatch = reduceObservations([], late);
  // Even with an extra version, this late observation was already stale
  // at the earliest possible arrival after the only newer event.
  for (const [state, edit] of [
    [full, rows => rows.splice(1, 0, duplicate)],
    [reduceObservations([], full), rows => rows.splice(1, 0, duplicate)],
    [late, rows => rows.push(duplicate)],
    [late, rows => rows.splice(1, 0, { ...duplicate, reasonCode: 'PRIVACY_UNREVIEWED' })],
    [afterEmptyBatch, rows => rows.splice(1, 0, { ...duplicate, reasonCode: 'PRIVACY_UNREVIEWED' })],
  ]) {
    const invalid = serializeProjection(state, body => edit(body.observationsRejected));
    assert.throws(() => verifySnapshot(invalid), { code: 'SNAPSHOT_PROJECTION_INVALID' });
  }
  const newer = { ...camera, tick: 241, eventTime: '2026-12-01T00:04:01Z', ingestTime: '2026-12-01T00:04:02Z' };
  const beforeExpiry = reduceObservations([stock], reduceObservations([newer]));
  const aged = reduceObservations(initial.observations, beforeExpiry);
  assert.deepEqual(rollbackSnapshot(aged, beforeExpiry), beforeExpiry);
  assert.deepEqual(rollbackSnapshot(reduceObservations([stock], full), full), full);
});

test('restored projections must agree with canonical values, references, gates and lineage before use', () => {
  const stocked = buildSyntheticObservations();
  for (const row of stocked) row.payload.value = 'IN_STOCK';
  const path = stocked[0].payload.statePath;
  const first = reduceObservations([stocked[0]]);
  for (const state of [reduceObservations(stocked), reduceObservations([stocked[1]], first)]) {
    assert.equal(buildOperationalBundle(JSON.parse(JSON.stringify(state))).decision, null);
    for (const change of [
      body => { body.observedState[path].value = 'OUT_OF_STOCK'; },
      body => { body.observedState[path].sourceReferences.pop(); },
      body => { body.observationsApplied.shift(); },
      body => { body.freshnessSummary[0].status = 'MISSING'; },
      body => { body.lineage[0].manifestId = 'unrelated'; },
      body => { body.clockSummary = ['VERIFIED']; },
      body => { body.geometrySummary = ['other']; },
      body => { body.calibrationSummary = ['other']; },
      body => { body.evidenceSummary.reasons = []; },
      body => { body.releaseState = 'HOLD_FOR_REVIEW'; },
    ]) {
      const inconsistent = serializeProjection(state, change);
      assert.equal(validateSnapshot(inconsistent), true);
      for (const consume of [verifySnapshot, buildOperationalBundle, s => reduceObservations([], s),
        s => rollbackSnapshot(s, state.stateVersion > 1 ? first : null)]) {
        assert.throws(() => consume(inconsistent), { code: 'SNAPSHOT_PROJECTION_INVALID' }, change.toString());
      }
    }
  }
});

test('restoration cannot omit a privacy restriction or present an expired channel as current', () => {
  const rows = buildSyntheticObservations();
  const approved = reduceObservations(rows);
  const path = rows[0].payload.statePath;
  for (const changed of [
    row => { row.lineage.gates.privacyReviewed = false; },
    row => { row.freshness.ageSeconds = 999; },
  ]) {
    const blocked = structuredClone(rows);
    changed(blocked[1]);
    const state = reduceObservations(blocked);
    const inconsistent = serializeProjection(state, body => {
      const ids = body.observations.map(row => row.observationId);
      body.observedState[path].sourceReferences = ids;
      body.observationsApplied = ids;
      body.observationsRejected = [];
      for (const item of body.freshnessSummary) item.status = 'FRESH';
      body.evidenceSummary = approved.evidenceSummary;
      body.releaseState = approved.releaseState;
    });
    assert.throws(() => buildOperationalBundle(inconsistent), { code: 'SNAPSHOT_PROJECTION_INVALID' });
    assert.equal(buildOperationalBundle(state).workItem, null);
  }
});

test('restored review records bind the exact claims and their immutable references across versions', () => {
  const rows = buildSyntheticObservations({ conflict: true });
  const prior = reduceObservations([rows[0]]);
  const held = reduceObservations([rows[1]], prior);
  assert.deepEqual(buildOperationalBundle(JSON.parse(JSON.stringify(held))), buildOperationalBundle(held));
  for (const change of [
    s => { s.conflicts[0].values.reverse(); },
    s => { s.conflicts[0].sourceVersions[1] = 'different'; },
    s => { s.conflicts[0].reviewReference = 'review:' + '0'.repeat(32); },
    s => { s.conflicts[0].observationIds.shift(); },
    s => { s.conflicts[0].previousConflictId = s.conflicts[0].conflictId; },
    s => { s.conflicts = []; },
    s => { s.observedState[rows[0].payload.statePath].retainedValue = 'LOW_STOCK'; },
  ]) {
    const inconsistent = serializeProjection(held, change);
    assert.throws(() => buildOperationalBundle(inconsistent), { code: 'SNAPSHOT_PROJECTION_INVALID' });
  }
});

test('retained values cannot originate from late, explicitly held or later contradictory evidence', () => {
  const first = fixture({ eventTime: '2026-12-01T00:00:02Z' });
  const { statePath } = first.payload;
  const prior = reduceObservations([first]);
  const claim = { ...first, sourceId: 'camera', sourceType: 'CAMERA', payload: { statePath, value: 'IN_STOCK' } };
  for (const change of [
    { eventTime: '2026-12-01T00:00:01Z' },
    { releaseState: 'HOLD_FOR_REVIEW' },
    { eventTime: '2026-12-01T00:00:03Z' },
    { ingestTime: '2026-12-01T00:00:06Z' },
  ]) {
    const held = reduceObservations([{ ...claim, ...change }], prior);
    assert.equal(held.observedState[statePath].retainedValue, first.payload.value);
    assert.deepEqual(rollbackSnapshot(held, prior), prior);
    const invalid = serializeProjection(held, body => {
      body.observedState[statePath].retainedValue = claim.payload.value;
    });
    assert.equal(validateSnapshot(invalid), true);
    for (const consume of [verifySnapshot, buildOperationalBundle, s => reduceObservations([], s),
      s => rollbackSnapshot(s, prior)]) {
      assert.throws(() => consume(invalid), { code: 'SNAPSHOT_PROJECTION_INVALID' }, JSON.stringify(change));
    }
  }
});

test('a retained claim must be eligible at the earliest possible session time with its prior policy and scope', () => {
  const first = fixture();
  const { statePath } = first.payload;
  const other = { ...first, eventTime: '2026-12-01T00:00:00Z',
    payload: { statePath: 'shelf.b.stockStatus', value: 'IN_STOCK' } };
  const dispute = { ...first, sourceId: 'camera', sourceType: 'CAMERA', payload: { statePath, value: 'IN_STOCK' } };
  for (const earlier of [
    { ...other, ingestTime: '2026-12-01T00:02:00Z' },
    { ...other, calibrationVersion: 'calibration-v2' },
    { ...other, payload: first.payload, freshness: { status: 'FRESH', ageSeconds: null, maxAgeSeconds: 30 } },
  ]) {
    const prior = reduceObservations([earlier]);
    const held = reduceObservations([first, dispute], prior);
    assert.equal(held.observedState[statePath].retainedValue, undefined);
    assert.deepEqual(rollbackSnapshot(held, prior), prior);
    const invalid = serializeProjection(held, body => {
      body.observedState[statePath].retainedValue = first.payload.value;
    });
    assert.throws(() => verifySnapshot(invalid), { code: 'SNAPSHOT_PROJECTION_INVALID' });
  }
});

test('unknown readings, exact time ties and later expiry preserve possible pre-dispute evidence', () => {
  for (const mode of [{}, {
    mode: 'RESEARCH', privacyClass: 'RESEARCH_AGGREGATE', evidenceStatus: 'DIAGNOSTIC',
    clockQuality: { status: 'VERIFIED', clockId: 'diagnostic-clock' },
  }]) {
    const first = fixture({ ...mode, sourceId: 'z', eventTime: '2026-12-01T00:00:02Z' });
    const { statePath } = first.payload;
    const other = { ...first, sourceId: 'a', payload: { statePath, value: 'IN_STOCK' } };
    const unknown = { ...other, eventTime: '2026-12-01T00:00:01Z', freshness: { ...first.freshness, ageSeconds: null } };
    const prior = reduceObservations([unknown, first]);
    const held = reduceObservations([other], prior);
    const after = reduceObservations([{ ...first, eventTime: '2026-12-01T00:02:00Z',
      ingestTime: '2026-12-01T00:02:01Z', freshness: { ...first.freshness, maxAgeSeconds: 120 } }], held);
    const restored = JSON.parse(JSON.stringify(after));
    assert.equal(restored.observedState[statePath].retainedValue, first.payload.value);
    assert.equal(restored.evidenceSummary.status, 'HOLD_FOR_REVIEW');
    assert.deepEqual(rollbackSnapshot(restored, held), held);
    assert.deepEqual(rollbackSnapshot(held, prior), prior);
    const bundle = buildOperationalBundle(restored);
    if (mode.mode === 'RESEARCH') assert.equal(bundle.decision, null);
    else assert.equal(bundle.workItem.status, 'OPEN');
  }
});

test('a saved review cannot mark an already expired claim fresh beside a later reading', () => {
  const [stock, camera] = buildSyntheticObservations({ conflict: true });
  const prior = reduceObservations([stock]);
  const held = reduceObservations([{
    ...camera, tick: 360, eventTime: '2026-12-01T00:06:00Z', ingestTime: '2026-12-01T00:06:01Z',
  }], prior);
  assert.deepEqual(held.conflicts[0].freshnessStatuses, ['STALE', 'FRESH']);
  assert.deepEqual(rollbackSnapshot(held, prior), prior);
  const impossible = serializeProjection(held, body => {
    for (const record of body.conflicts) record.freshnessStatuses[0] = 'FRESH';
  });
  assert.equal(validateSnapshot(impossible), true);
  for (const consume of [verifySnapshot, buildOperationalBundle, s => reduceObservations([], s),
    s => rollbackSnapshot(s, prior)]) {
    assert.throws(() => consume(impossible), { code: 'SNAPSHOT_PROJECTION_INVALID' });
  }

  const aged = reduceObservations([{
    ...camera, tick: 480, eventTime: '2026-12-01T00:08:00Z', ingestTime: '2026-12-01T00:08:01Z',
    payload: { ...camera.payload, statePath: 'shelf.other.stockStatus' },
  }], held);
  assert.ok(aged.conflicts.some(record => record.reasonCode === 'STALE_SOURCE_CONFLICT'));
  assert.deepEqual(rollbackSnapshot(aged, held), held);
  // The clock now permits two expired readings, but that pair cannot explain
  // a dispute between a fresh and a stale source at the time of review.
  const impossibleReason = serializeProjection(aged, body => {
    for (const record of body.conflicts) record.freshnessStatuses.fill('STALE');
  });
  assert.throws(() => verifySnapshot(impossibleReason), { code: 'SNAPSHOT_PROJECTION_INVALID' });
});

test('expiry cannot erase or reorder a mixed-freshness review when the local readings stay the same', () => {
  const [stock, camera] = buildSyntheticObservations({ conflict: true });
  const prior = reduceObservations([stock]);
  const held = reduceObservations([{
    ...camera, tick: 360, eventTime: '2026-12-01T00:06:00Z', ingestTime: '2026-12-01T00:06:01Z',
  }], prior);
  const aged = reduceObservations([{
    ...stock, tick: 480, eventTime: '2026-12-01T00:08:00Z', ingestTime: '2026-12-01T00:08:01Z',
    payload: { ...stock.payload, statePath: 'shelf.other.stockStatus' },
  }], held);
  assert.deepEqual(aged.conflicts.map(row => row.reasonCode), ['SOURCE_VALUE_CONFLICT', 'STALE_SOURCE_CONFLICT']);
  assert.deepEqual(buildOperationalBundle(aged).decision.reviewReferences, held.conflicts.map(row => row.reviewReference));
  assert.deepEqual(rollbackSnapshot(JSON.parse(JSON.stringify(aged)), held), held);
  for (const change of [
    body => {
      body.conflicts.pop();
      body.evidenceSummary.reasons = body.evidenceSummary.reasons.filter(code => code !== 'STALE_SOURCE_CONFLICT');
    },
    body => body.conflicts.reverse(),
  ]) {
    const incomplete = serializeProjection(aged, change);
    assert.equal(validateSnapshot(incomplete), true);
    for (const consume of [verifySnapshot, buildOperationalBundle, s => reduceObservations([], s),
      s => rollbackSnapshot(s, held)]) {
      assert.throws(() => consume(incomplete), { code: 'SNAPSHOT_PROJECTION_INVALID' });
    }
  }
});

test('revising a shelf dispute cannot discard the matching late delivery or source hold review', () => {
  const [stock, camera] = buildSyntheticObservations({ conflict: true });
  const prior = reduceObservations([stock]);
  const held = reduceObservations([{
    ...camera, releaseState: 'HOLD_FOR_REVIEW', tick: 239,
    eventTime: '2026-12-01T00:03:59Z', ingestTime: '2026-12-01T00:04:00Z',
  }], prior);
  const revision = reduceObservations([{ ...stock, sourceId: 'other-stock' }], held);
  assert.deepEqual(held.conflicts.map(row => row.reasonCode),
    ['SOURCE_VALUE_CONFLICT', 'OUT_OF_ORDER_OBSERVATION', 'SOURCE_HOLD_FOR_REVIEW']);
  assert.deepEqual(rollbackSnapshot(revision, held), held);
  for (const { conflictId } of held.conflicts) {
    const dropped = serializeProjection(revision, body => {
      body.conflicts = body.conflicts.filter(row => row.conflictId !== conflictId);
      const successor = body.conflicts.find(row => row.previousConflictId === conflictId);
      delete successor.previousConflictId;
    });
    assert.equal(validateSnapshot(dropped), true);
    assert.throws(() => buildOperationalBundle(dropped), { code: 'SNAPSHOT_PROJECTION_INVALID' });
  }
});

test('a review on a second shelf can prove a later freshness dispute, an ingestion timestamp alone cannot', () => {
  const pair = buildSyntheticObservations({ conflict: true });
  pair[0].freshness.maxAgeSeconds = 10;
  const other = (row, seconds) => ({
    ...row, tick: row.tick + seconds,
    eventTime: new Date(Date.parse(row.eventTime) + 1000 * seconds).toISOString(),
    ingestTime: new Date(Date.parse(row.ingestTime) + 1000 * seconds).toISOString(),
    payload: { ...row.payload, statePath: 'shelf.other.stockStatus' },
  });
  const start = reduceObservations(pair);
  const middle = reduceObservations(pair.map(row => other(row, 25)), start);
  const end = reduceObservations([other(pair[1], 100)], middle);
  const reason = 'STALE_SOURCE_CONFLICT';
  const stale = middle.conflicts.find(row => row.reasonCode === reason);
  assert.equal(stale.statePath, pair[0].payload.statePath);
  assert.ok(middle.conflicts.some(row => row.statePath !== stale.statePath && row.createdAt === stale.createdAt));
  assert.deepEqual(rollbackSnapshot(end, middle), middle);
  const missing = serializeProjection(end, body => {
    body.conflicts = body.conflicts.filter(row => row.conflictId !== stale.conflictId);
    if (!body.conflicts.some(row => row.reasonCode === reason)) {
      body.evidenceSummary.reasons = body.evidenceSummary.reasons.filter(code => code !== reason);
    }
  });
  assert.equal(validateSnapshot(missing), true);
  assert.throws(() => verifySnapshot(missing), { code: 'SNAPSHOT_PROJECTION_INVALID' });

  // The same event times can all arrive together after both sources have expired.
  const grouped = reduceObservations([...pair.map(row => other(row, 25)), other(pair[1], 100)], start);
  assert.ok(!grouped.conflicts.some(row => row.reasonCode === reason && row.statePath === stale.statePath));
  assert.deepEqual(rollbackSnapshot(grouped, start), start);
});

test('linked reviews share feasible session times and cannot skip a predecessor or reverse expiry', () => {
  const claim = (sourceId, second, value, statePath = 'shelf.a.stockStatus') => fixture({
    sourceId, payload: { statePath, value },
    eventTime: new Date(Date.UTC(2026, 11, 1, 0, 0, second)).toISOString(),
    ingestTime: new Date(Date.UTC(2026, 11, 1, 0, 0, second + 1)).toISOString(),
  });
  const pair = [claim('a', 1, 'LOW_STOCK'), claim('b', 2, 'IN_STOCK')];
  const start = reduceObservations(pair);
  const second = reduceObservations([claim('c', 3, 'LOW_STOCK')], start);
  const third = reduceObservations([claim('d', 4, 'IN_STOCK')], second);
  const other = claim('e', 125, 'IN_STOCK', 'shelf.b.stockStatus');
  const aged = reduceObservations([other], third);
  assert.deepEqual(aged.conflicts, third.conflicts);
  assert.deepEqual(aged.conflicts[0].freshnessStatuses, ['FRESH', 'FRESH']);
  assert.deepEqual(rollbackSnapshot(JSON.parse(JSON.stringify(aged)), third), third);
  assert.deepEqual(buildOperationalBundle(aged).decision.reviewReferences,
    third.conflicts.map(row => row.reviewReference));

  // The unrelated shelf can also arrive in the original batch and advance its watermark.
  const simultaneous = reduceObservations([...pair, other]);
  assert.deepEqual(simultaneous.conflicts[0].freshnessStatuses, ['STALE', 'STALE']);
  verifySnapshot(JSON.parse(JSON.stringify(reduceObservations([], simultaneous))));
  for (const change of [
    body => { body.conflicts[0].freshnessStatuses.fill('STALE'); },
    body => { body.conflicts[1].freshnessStatuses[0] = 'STALE'; },
    body => { delete body.conflicts[1].previousConflictId; },
    body => { body.conflicts[2].previousConflictId = body.conflicts[0].conflictId; },
  ]) {
    const impossible = serializeProjection(aged, change);
    assert.throws(() => buildOperationalBundle(impossible), { code: 'SNAPSHOT_PROJECTION_INVALID' }, String(change));
  }
});

function checkRequiredReviewVersions(snapshot, previous) {
  const restored = JSON.parse(JSON.stringify(snapshot));
  assert.deepEqual(rollbackSnapshot(restored, previous), previous);
  assert.equal(buildOperationalBundle(restored).workItem.state, 'HOLD_FOR_REVIEW');
  const compressed = serializeProjection(restored, body => { body.stateVersion--; });
  assert.equal(validateSnapshot(compressed), true);
  for (const consume of [verifySnapshot, buildOperationalBundle, s => reduceObservations([], s),
    s => rollbackSnapshot(s, previous)]) {
    assert.throws(() => consume(compressed), { code: 'SNAPSHOT_PROJECTION_INVALID' });
  }
}

test('review revisions consume distinct versions and respect an earlier observed value or late arrival', () => {
  const [stock, camera] = buildSyntheticObservations({ conflict: true });
  const third = { ...stock, sourceId: 'other-stock' };
  // All clocks tie. The predecessor link still requires a distinct transition.
  const initial = reduceObservations([stock, camera]);
  const updated = reduceObservations([third], initial);
  checkRequiredReviewVersions(reduceObservations([{ ...camera, sourceId: 'other-camera' }], updated), updated);
  const observed = reduceObservations([stock]);
  const retained = reduceObservations([camera], observed);
  checkRequiredReviewVersions(reduceObservations([third], retained), retained);

  const earlier = { ...camera, tick: 239, eventTime: '2026-12-01T00:03:59Z', ingestTime: '2026-12-01T00:04:00Z' };
  const late = reduceObservations([earlier], observed);
  checkRequiredReviewVersions(reduceObservations([third], late), late);
  // A later delivery cannot disqualify the first review on that same shelf.
  assert.deepEqual(rollbackSnapshot(reduceObservations([earlier], initial), initial), initial);
});

test('a review uses the session clock that aged its claims, preserving earlier disputes and source event time', () => {
  const pair = buildSyntheticObservations({ conflict: true });
  pair[0].freshness.maxAgeSeconds = 10;
  const advance = { ...pair[1], tick: 260, eventTime: '2026-12-01T00:04:20Z', ingestTime: '2026-12-01T00:04:21Z',
    payload: { ...pair[1].payload, statePath: 'shelf.other.stockStatus' } };
  const watermark = createObservationEnvelope(advance).ingestTime;
  const first = reduceObservations(pair);
  const later = reduceObservations([advance], first);
  assert.deepEqual(later.conflicts.slice(0, 1), first.conflicts);
  assert.equal(later.conflicts.length, 2);
  assert.equal(later.conflicts[1].reasonCode, 'STALE_SOURCE_CONFLICT');
  assert.equal(later.conflicts[1].createdAt, watermark);
  assert.deepEqual(rollbackSnapshot(JSON.parse(JSON.stringify(later)), first), first);
  const together = reduceObservations([...pair, advance]);
  assert.deepEqual(together, reduceObservations([advance, ...pair.toReversed()]));
  assert.ok(together.conflicts.every(record => record.createdAt === watermark));
  for (const snapshot of [later, together]) {
    for (const review of snapshot.conflicts) {
      const readings = review.observationIds.map(id => snapshot.observations.find(row => row.observationId === id));
      assert.deepEqual(review.freshnessStatuses, readings.map(row => evaluateEvidence(row, review.createdAt).freshness));
    }
    const { decision, alert, workItem } = buildOperationalBundle(snapshot);
    assert.equal(decision.createdEventTime, createObservationEnvelope(pair[1]).eventTime);
    assert.deepEqual(decision.reviewReferences, snapshot.conflicts.map(row => row.reviewReference));
    assert.equal(decision.evidenceReferences.length, 2);
    assert.equal(alert.lifecycle, 'OPEN');
    assert.equal(workItem.state, 'HOLD_FOR_REVIEW');
    assert.equal(workItem.status, 'OPEN');
  }
  const unchanged = reduceObservations([advance], later);
  assert.deepEqual(unchanged.conflicts, later.conflicts);
  assert.deepEqual(rollbackSnapshot(unchanged, later), later);
});

test('an empty later batch cannot legitimize a review before the only possible prior delivery', () => {
  const pair = buildSyntheticObservations({ conflict: true });
  const ahead = { ...pair[0], tick: 360, eventTime: '2026-12-01T00:06:00Z', ingestTime: '2026-12-01T00:06:01Z',
    payload: { ...pair[0].payload, statePath: 'shelf.other.stockStatus' } };
  const prior = reduceObservations([ahead]);
  const disputed = reduceObservations(pair, prior);
  const resumed = reduceObservations([], disputed);
  assert.deepEqual(rollbackSnapshot(resumed, disputed), disputed);
  assert.deepEqual(rollbackSnapshot(disputed, prior), prior);
  const localTime = createObservationEnvelope(pair[0]).ingestTime;
  for (const change of [
    record => { record.createdAt = localTime; record.freshnessStatuses.fill('FRESH'); },
    record => { record.createdAt = localTime; },
    record => { record.createdAt = '2026-12-01T00:05:59.000Z'; },
    record => { record.createdAt = '2026-12-01T00:06:01.001Z'; },
    record => { record.freshnessStatuses.fill('FRESH'); },
  ]) {
    const invalid = serializeProjection(resumed, body => body.conflicts.forEach(change));
    assert.equal(validateSnapshot(invalid), true);
    for (const consume of [verifySnapshot, buildOperationalBundle, s => reduceObservations([], s),
      s => rollbackSnapshot(s, disputed)]) {
      assert.throws(() => consume(invalid), { code: 'SNAPSHOT_PROJECTION_INVALID' }, String(change));
    }
  }
});

test('a complete shelf review cannot borrow its clock from a claim only present in its next revision', () => {
  const pair = buildSyntheticObservations({ conflict: true });
  const extra = { ...pair[0], sourceId: 'other-stock', tick: 247,
    eventTime: '2026-12-01T00:04:07Z', ingestTime: '2026-12-01T00:04:08Z' };
  const first = reduceObservations(pair);
  const revised = reduceObservations([extra], first);
  const borrow = snapshot => serializeProjection(snapshot, body => {
    body.conflicts[0].createdAt = body.conflicts[1].createdAt;
  });
  assert.throws(() => verifySnapshot(borrow(revised)), { code: 'SNAPSHOT_PROJECTION_INVALID' });
  // A different shelf can advance the first clock when both events tie.
  const clock = { ...extra, payload: { ...extra.payload, statePath: 'shelf.other.stockStatus' } };
  const simultaneous = reduceObservations([...pair, clock]);
  const delayed = reduceObservations([extra], simultaneous);
  assert.deepEqual(rollbackSnapshot(delayed, simultaneous), simultaneous);
  assert.equal(delayed.conflicts[0].createdAt, delayed.conflicts[1].createdAt);
  // An event with a strictly later event time would require the missing
  // nonlate delivery to have been present already, even at the same clock.
  const after = { ...clock, tick: 248, eventTime: '2026-12-01T00:04:08Z' };
  const extended = reduceObservations([after], revised);
  assert.deepEqual(rollbackSnapshot(extended, revised), revised);
  assert.throws(() => verifySnapshot(borrow(extended)), { code: 'SNAPSHOT_PROJECTION_INVALID' });

  // Only a late claim has this ingestion time. It cannot have advanced the
  // clock in version 1 when the linked revision already occupies version 2.
  const late = { ...clock, tick: 239, eventTime: '2026-12-01T00:03:59Z', ingestTime: '2026-12-01T00:04:10Z' };
  const withLateClock = reduceObservations([extra, late], first);
  assert.deepEqual(rollbackSnapshot(withLateClock, first), first);
  assert.throws(() => verifySnapshot(borrow(withLateClock)), { code: 'SNAPSHOT_PROJECTION_INVALID' });
});

test('review batches share a possible watermark and leave room for the final session clock', () => {
  const shelf = (name, seconds) => buildSyntheticObservations({ conflict: true }).map(row => ({
    ...row, tick: row.tick + seconds,
    eventTime: new Date(Date.parse(row.eventTime) + seconds * 1000).toISOString(),
    ingestTime: new Date(Date.parse(row.ingestTime) + seconds * 1000).toISOString(),
    payload: { ...row.payload, sku: name, statePath: 'shelf.' + name + '.stockStatus' },
  }));
  const start = reduceObservations(shelf('a', 0));
  const disputed = reduceObservations(shelf('b', 70), start);
  checkRequiredReviewVersions(reduceObservations(shelf('c', 140), disputed), disputed);
  // The last batch ages both earlier disputes without creating another one.
  checkRequiredReviewVersions(reduceObservations([shelf('c', 140)[0]], disputed), disputed);

  const siblings = reduceObservations([...shelf('a', 0), ...shelf('b', 15), ...shelf('c', 30)]);
  const revised = reduceObservations([...shelf('a', 31), ...shelf('b', 32), ...shelf('c', 33)], siblings);
  assert.equal(revised.conflicts.length, 6);
  assert.deepEqual(rollbackSnapshot(JSON.parse(JSON.stringify(revised)), siblings), siblings);
});

test('rollback requires a reproducible transition including duplicates and retained values', () => {
  const [left, right] = buildSyntheticObservations({ conflict: true });
  const prior = reduceObservations([left, left]);
  const held = reduceObservations([right, left, right], prior);
  assert.deepEqual(rollbackSnapshot(JSON.parse(JSON.stringify(held)), prior), prior);
  const wrongRetained = serializeProjection(held, body => {
    body.observedState[left.payload.statePath].retainedValue = right.payload.value;
  });
  const lostPrior = serializeProjection(reduceObservations([right]), body => {
    body.previousStateChecksum = prior.currentStateChecksum;
    body.previousSnapshotChecksum = prior.checksum;
    body.stateVersion = prior.stateVersion + 1;
  });
  for (const state of [wrongRetained, lostPrior]) {
    assert.throws(() => rollbackSnapshot(state, prior), { code: 'ROLLBACK_CHAIN_INVALID' });
  }
});

test('empty, stale, withheld, research and healthy inputs never manufacture an operational action', () => {
  const source = buildSyntheticObservations()[0];
  for (const rows of [
    [], buildSyntheticObservations({ stale: true }), [{ ...source, releaseState: 'BLOCKED_PREFLIGHT' }],
    [{ ...source, freshness: { status: 'MISSING', ageSeconds: null }, payload: { ...source.payload, value: null } }],
    [{ ...source, payload: { ...source.payload, value: 'IN_STOCK' } }],
    [{ ...source, mode: 'RESEARCH', evidenceStatus: 'RESEARCH', privacyClass: 'RESEARCH_AGGREGATE',
      clockQuality: { status: 'VERIFIED', clockId: 'research-clock' } }],
    [fixture({ payload: { statePath: 'equipment.cooler.status', value: 'AVAILABLE' } })],
  ]) {
    const state = reduceObservations(rows);
    assert.deepEqual(buildOperationalBundle(state), { decision: null, alert: null, workItem: null });
    assert.deepEqual(state.decisionReferences, []);
  }
  assert.equal(reduceObservations([]).releaseState, 'BLOCKED_PREFLIGHT');
  assert.equal(reduceObservations(buildSyntheticObservations({ stale: true })).evidenceSummary.status, 'BLOCKED');
  assert.equal(reduceObservations([fixture({ releaseState: 'HOLD_FOR_REVIEW' })]).releaseState, 'HOLD_FOR_REVIEW');
});

test('all permutations respect event, ingest, source and ID tie breaks with immutable transitions', () => {
  const observations = [
    fixture({ sourceId: 'a', confidence: 0.2 }), fixture({ sourceId: 'a', confidence: 0.9 }),
    fixture({ sourceId: 'A' }), fixture({ sourceId: 'z', ingestTime: '2026-12-01T00:00:04Z' }),
  ];
  function* permutations(rows) {
    if (!rows.length) yield [];
    for (const [i, row] of rows.entries()) {
      for (const rest of permutations(rows.filter((_, k) => k !== i))) yield [row, ...rest];
    }
  }
  const saved = structuredClone(observations);
  const basis = reduceObservations(observations);
  assert.deepEqual(basis.lineage.map(row => row.sourceId), ['z', 'A', 'a', 'a']);
  assert.ok(basis.lineage[2].observationId < basis.lineage[3].observationId);
  for (const batch of permutations(observations)) {
    assert.deepEqual(reduceObservations(batch), basis);
    assert.deepEqual(rollbackSnapshot(reduceObservations(batch, basis), basis), basis);
  }
  assert.deepEqual(observations, saved);
});

test('a new shelf cannot hide a session geometry or clock split', () => {
  for (const overrides of [
    { geometryVersion: 'other' }, { clockQuality: { status: 'SIMULATED', clockId: 'alternate' } },
    { sourceVersion: '2.0.0' }, { calibrationVersion: 'other' },
  ]) {
    const state = reduceObservations([fixture(), fixture({
      payload: { statePath: 'shelf.b.stockStatus', value: 'IN_STOCK' }, ...overrides,
    })]);
    assert.equal(state.releaseState, 'HOLD_FOR_REVIEW');
    assert.equal(state.conflicts.length, 1);
    assert.equal(state.conflicts[0].observationIds.length, 2);
    assert.ok(Object.values(state.observedState).every(entry => entry.status === 'HOLD_FOR_REVIEW'));
  }
});

test('modeled shelf risk binds the command alert, geometry and source manifest to one open review queue', () => {
  const store = buildEvidenceStore();
  const alertSource = store.command.alerts.find(row => row.kind === 'stock');
  const rows = buildSyntheticObservations({}, store);
  assert.equal(rows[0].lineage.sourceReference, alertSource.id);
  assert.ok(rows.every(row => row.privacyClass === 'SYNTHETIC' && !row.lineage.gates.independentEvidencePresent));
  for (const path of [...rows.map(row => row.lineage.sourcePath), syntheticSource.generator]) {
    assert.ok(fs.statSync(new URL('../' + path, import.meta.url)).isFile());
  }
  const path = rows[0].payload.statePath;
  assert.equal(path, 'shelf.specialty-shelf.stockStatus');
  assert.equal(rows[1].calibrationVersion, store.context.geometry.cameras.find(c => c.id === rows[1].sourceId).calibrationRef);
  rows[1].confidence = 0.25;
  const unrelated = { ...rows[0], sourceId: 'modeled-other', lineage: { ...rows[0].lineage, manifestId: 'other' },
    payload: { statePath: 'shelf.another.stockStatus', value: 'IN_STOCK' } };
  const state = reduceObservations([unrelated, ...rows]);
  const { decision, alert, workItem } = buildOperationalBundle(state);
  assert.equal(decision.objectReference, path);
  assert.equal(decision.confidence, 0.25);
  assert.equal(decision.state, 'CANDIDATE');
  assert.equal(decision.snapshotChecksum, state.checksum);
  assert.deepEqual(state.decisionReferences, [decision.decisionId]);
  assert.deepEqual(decision.evidenceReferences, state.observedState[path].sourceReferences);
  assert.deepEqual(decision.sourceManifestReferences, [syntheticSource.manifestId]);
  assert.equal(decision.createdEventTime, rows[0].eventTime);
  assert.equal(alert.reasonCode, decision.reasonCode);
  assert.equal(workItem.priority, decision.priority);
  assert.equal(workItem.ownerGroup, null);
  for (const entry of [alert, workItem]) {
    assert.equal(entry.decisionReference, decision.decisionId);
    assert.equal(entry.snapshotReference, state.snapshotId);
    assert.equal(entry.zoneId, alertSource.zoneId);
    assert.equal(entry.sku, alertSource.sku);
    assert.equal(entry.floorId, store.context.scope.floorId);
    assert.equal(entry.simulationOnly, true);
    assert.ok(Object.isFrozen(entry));
  }
});

test('a modeled stock alert needs one agreeing product summary in both dashboard views', () => {
  const store = buildEvidenceStore();
  const alert = store.command.alerts.find(row => row.kind === 'stock');
  for (const summaries of [s => s.command.products, s => s.context.metrics.skuRows]) {
    for (const change of [
      (rows, product) => { rows.splice(rows.indexOf(product), 1); },
      (rows, product) => { rows.push({ ...product }); },
      (_, product) => { product.endingStock = 1; },
      (_, product) => { product.zoneId = 'another'; },
    ]) {
      const copy = structuredClone(store);
      const rows = summaries(copy);
      change(rows, rows.find(row => row.sku === alert.sku));
      const before = structuredClone(copy);
      assert.throws(() => buildSyntheticOperationalBundle({}, copy), { code: 'INCOMPATIBLE_SIMULATION' });
      assert.deepEqual(copy, before);
    }
  }
  const missing = structuredClone(store);
  missing.command.alerts = [];
  missing.command.products = [];
  assert.equal(buildSyntheticOperationalBundle({}, missing).decision, null);
});

test('zone and calibration must match the read-only projection and verified placement window', () => {
  const baseline = buildEvidenceStore();
  for (const change of [
    s => { s.context.scope.mode = 'REAL_STORE'; },
    s => { s.command.scope.clockId = 'other'; },
    s => { s.context.scope.floorId = 'other'; },
    s => { s.context.placements.find(row => row.sku === 'VN-MAT-01').toSeconds--; },
    s => { s.command.alerts[0].endingStock = 1; },
    s => { s.command.alerts[0].zoneId = 'product-featured'; },
    s => { s.context.geometry.scope.layoutVersion = 'new-layout'; },
    s => { s.context.geometry.cameras[1].calibrationRef = 'unknown'; },
    s => { s.context.geometry.cameras[1].zoneCoverage.find(row => row.zoneId === 'product-low').fraction = 0; },
    s => { s.context.layout.zones.find(row => row.id === 'product-low').vertices[0][0]++; },
  ]) {
    const changed = structuredClone(baseline);
    change(changed);
    assert.throws(() => buildSyntheticObservations({}, changed), { code: 'INCOMPATIBLE_SIMULATION' });
  }
  const withoutAlert = structuredClone(baseline);
  withoutAlert.command.alerts = [];
  assert.deepEqual(buildSyntheticObservations({}, withoutAlert), []);
  assert.equal(buildSyntheticOperationalBundle({}, withoutAlert).workItem, null);
});

test('the active shelf must share its floor frame, zone and placement with the source fixture', () => {
  const { context, fixture, command } = buildEvidenceStore();
  const alert = command.alerts.find(row => row.kind === 'stock');
  const state = buildSyntheticOperationalBundle({}, { context, fixture, command });
  for (const key of ['context', 'fixture']) {
    for (const change of [
      source => { source.layout.coordinateUnit = 'unknown'; },
      source => { delete source.layout.bounds; },
      source => { source.layout.bounds = [0, 0, 1, 1]; },
      source => { source.layout.zones = source.layout.zones.filter(row => row.id !== alert.zoneId); },
      source => { source.placements.find(row => row.sku === alert.sku).toSeconds--; },
    ]) {
      const source = key === 'fixture' ? fixture : context;
      // Detach only the spatial metadata. The normal builder shares these references.
      const metadata = structuredClone({ layout: source.layout, placements: source.placements });
      change(metadata);
      const sample = { context, fixture, command, [key]: { ...source, ...metadata } };
      const before = structuredClone(metadata);
      assert.throws(() => buildSyntheticOperationalBundle({}, sample), { code: 'INCOMPATIBLE_SIMULATION' });
      assert.deepEqual(metadata, before);
    }
  }
  const reordered = { ...fixture, placements: fixture.placements.toReversed() };
  assert.deepEqual(buildSyntheticOperationalBundle({}, { context, fixture: reordered, command }), state);
});

test('modeled coverage for the selected zone must match the projection before issuing work', () => {
  const store = buildEvidenceStore();
  const nominal = buildSyntheticOperationalBundle({}, store);
  const { zoneId } = nominal.decision;
  const cameraId = nominal.snapshot.lineage.find(row => row.sourceType === 'CAMERA').sourceId;
  const read = cameraZones => buildSyntheticOperationalBundle({}, {
    ...store, context: { ...store.context, cameraZones },
  });
  const rows = store.context.cameraZones;
  const active = rows.find(row => row.cameraId === cameraId && row.zoneId === zoneId);
  const others = rows.filter(row => row !== active);
  for (const altered of [
    undefined, others, [...rows, active], [...others, { ...active, cameraId: 'not-registered' }],
    [...others, { ...active, coverageRatio: 0 }], [...others, { ...active, coveredAreaSquareMetres: 0 }],
    rows.map(row => row.cameraId !== cameraId && row.zoneId === zoneId ? { ...row, coverageRatio: 1 } : row),
  ]) assert.throws(() => read(altered), { code: 'INCOMPATIBLE_SIMULATION' });
  assert.deepEqual(read(rows.toReversed()), nominal);
});

test('conflicts request human review without assigning a person or claiming an ambiguous zone', () => {
  const rows = buildSyntheticObservations({ conflict: true });
  rows[1].payload.zoneId = 'disputed';
  const state = reduceObservations(rows);
  const { decision, alert, workItem } = buildOperationalBundle(state);
  assert.deepEqual(decision.reviewReferences, state.conflicts.map(row => row.reviewReference));
  assert.equal(decision.confidence, 0);
  assert.equal(workItem.ownerGroup, null);
  for (const item of [decision, alert, workItem]) {
    assert.equal(item.zoneId, null);
    assert.equal(item.state, 'HOLD_FOR_REVIEW');
  }
});

test('session time ages evidence across shelves and regressing ticks hold every affected path', () => {
  const initial = reduceObservations(buildSyntheticObservations());
  const other = tick => fixture({
    ...buildSyntheticObservations()[1], tick,
    payload: { statePath: 'shelf.b.stockStatus', value: 'IN_STOCK', sku: 'B' },
  });
  const aged = reduceObservations([{ ...other(360), eventTime: '2026-12-01T00:06:00Z',
    ingestTime: '2026-12-01T00:06:01Z' }], initial);
  assert.deepEqual(aged.freshnessSummary.map(row => row.status), ['STALE', 'STALE', 'FRESH']);
  assert.ok(aged.evidenceSummary.reasons.includes('SOURCE_STALE'));
  assert.equal(aged.observationsRejected.filter(row => row.reasonCode === 'SOURCE_STALE').length, 2);
  assert.equal(buildOperationalBundle(aged).workItem, null);
  assert.equal(initial.freshnessSummary[0].status, 'FRESH');
  const backwards = reduceObservations([{ ...other(10), eventTime: '2026-12-01T00:04:01Z',
    ingestTime: '2026-12-01T00:04:02Z' }], initial);
  assert.equal(backwards.conflicts[0].reasonCode, 'CLOCK_MISMATCH');
  assert.equal(backwards.releaseState, 'HOLD_FOR_REVIEW');
  assert.equal(buildOperationalBundle(backwards).decision.state, 'HOLD_FOR_REVIEW');
});

test('a candidate requires distinct, completely bound and current inventory and camera claims', () => {
  const [a, b] = buildSyntheticObservations();
  for (const rows of [
    [a], [b], [a, { ...b, sourceId: a.sourceId }], [a, { ...b, sourceType: 'INVENTORY' }],
    [a, { ...b, confidence: 0 }], [a, { ...b, payload: { statePath: b.payload.statePath, value: b.payload.value } }],
    [a, { ...b, calibrationVersion: 'unknown' }], [a, { ...b, geometryVersion: 'UNKNOWN' }],
  ]) {
    const bundle = buildOperationalBundle(reduceObservations(rows));
    assert.notEqual(bundle.decision?.state, 'CANDIDATE');
    if (bundle.decision) assert.equal(bundle.decision.state, 'HOLD_FOR_REVIEW');
  }
});

test('new evidence on a held path appends a linked conflict revision without losing the original', () => {
  const [a, b] = buildSyntheticObservations({ conflict: true });
  const first = reduceObservations([a, b]);
  const second = reduceObservations([{ ...a, sourceType: 'MANUAL_REVIEW', sourceId: 'review',
    payload: { ...a.payload, value: 'LOW_STOCK' } }], first);
  assert.deepEqual(second.conflicts[0], first.conflicts[0]);
  assert.equal(second.conflicts[1].previousConflictId, first.conflicts[0].conflictId);
  assert.equal(second.conflicts[1].sourceIds.length, 3);
  assert.ok(second.conflicts[1].values.includes('LOW_STOCK'));
  assert.deepEqual(reduceObservations([], second).conflicts, second.conflicts);
  assert.ok(buildOperationalBundle(second).decision.reviewReferences.includes(second.conflicts[1].reviewReference));
});

test('a late change of anchor keeps the entire linked review and excludes unrelated shelf disputes', () => {
  const [source] = buildSyntheticObservations();
  const shelf = (id, offset) => ({
    ...source, tick: source.tick + offset, calibrationVersion: 'calibration-' + id,
    eventTime: new Date(Date.parse(source.eventTime) + offset * 1000).toISOString(),
    ingestTime: new Date(Date.parse(source.ingestTime) + offset * 1000).toISOString(),
    payload: { ...source.payload, sku: id, statePath: 'shelf.' + id + '.stockStatus' },
  });
  const unrelated = buildSyntheticObservations({ conflict: true }).map(row => ({
    ...row, sourceId: 'other-' + row.sourceId,
    payload: { ...row.payload, sku: 'other', statePath: 'shelf.other.stockStatus' },
  }));
  const initial = reduceObservations([shelf('A', 0), shelf('B', 1), ...unrelated]);
  const revised = reduceObservations([shelf('C', -1)], initial);
  const latest = reduceObservations([shelf('D', -2)], revised);
  const revisions = latest.conflicts.filter(record => record.reasonCode === 'CALIBRATION_VERSION_MISMATCH');
  assert.deepEqual(revisions.map(r => r.statePath), ['A', 'C', 'D'].map(id => 'shelf.' + id + '.stockStatus'));
  assert.deepEqual(revisions.slice(1).map(r => r.previousConflictId), revisions.slice(0, 2).map(r => r.conflictId));
  const related = latest.conflicts.filter(record => record.statePath !== 'shelf.other.stockStatus');
  const { decision, alert, workItem } = buildOperationalBundle(latest);
  assert.equal(decision.objectReference, 'shelf.A.stockStatus');
  assert.equal(decision.state, 'HOLD_FOR_REVIEW');
  assert.equal(decision.sku, null);
  assert.deepEqual(decision.reviewReferences, related.map(r => r.reviewReference));
  assert.deepEqual(decision.evidenceReferences, latest.observations
    .filter(row => row.sourceId === source.sourceId).map(row => row.observationId));
  assert.equal(alert.decisionReference, decision.decisionId);
  assert.equal(workItem.alertReference, alert.alertId);
  assert.deepEqual(reduceObservations([], latest).conflicts, latest.conflicts);
  assert.deepEqual(rollbackSnapshot(latest, revised), revised);
  const detached = serializeProjection(latest, body => {
    delete body.conflicts.find(record => record.conflictId === revisions[1].conflictId).previousConflictId;
  });
  assert.throws(() => buildOperationalBundle(detached), { code: 'SNAPSHOT_PROJECTION_INVALID' });
});

test('a held decision follows a cited observation into a review anchored at another shelf', () => {
  const [stock, camera] = buildSyntheticObservations();
  for (const field of ['sourceVersion', 'calibrationVersion']) {
    const reading = (row, shelf, offset, version) => ({
      ...row, [field]: version, tick: row.tick + offset,
      eventTime: new Date(Date.parse(row.eventTime) + offset * 1000).toISOString(),
      ingestTime: new Date(Date.parse(row.ingestTime) + offset * 1000).toISOString(),
      lineage: { ...row.lineage, manifestId: shelf === 'C' ? 'another' : 'original' },
      payload: { ...row.payload, statePath: 'shelf.' + shelf + '.stockStatus',
        ...(shelf === 'C' && { sku: 'another-sku', zoneId: 'another-zone' }) },
    });
    const first = reduceObservations([reading(camera, 'A', 0, 'v1'), reading(camera, 'B', 1, 'v2')]);
    for (const [shelf, version] of [['A', 'v1'], ['B', 'v2']]) {
      // The second dispute starts at C. Only a stock reading at the selected
      // shelf A connects it to the decision. Sharing B alone is insufficient.
      const batch = [reading(stock, 'C', 2, 'v3'), reading(stock, shelf, 3, version)];
      const next = reduceObservations(batch, first);
      const linked = shelf === 'A';
      const { decision, alert, workItem } = buildOperationalBundle(JSON.parse(JSON.stringify(next)));
      assert.equal(decision.objectReference, 'shelf.A.stockStatus');
      assert.deepEqual(next.conflicts.map(row => row.statePath), ['shelf.A.stockStatus', 'shelf.C.stockStatus']);
      const expected = linked ? next : first;
      assert.deepEqual(decision.reviewReferences, expected.conflicts.map(row => row.reviewReference));
      assert.deepEqual(decision.evidenceReferences, expected.observations.map(row => row.observationId));
      assert.deepEqual(decision.sourceManifestReferences, linked ? ['another', 'original'] : ['original']);
      assert.equal(decision.createdEventTime, expected.observations.at(-1).eventTime);
      for (const item of [decision, alert, workItem]) {
        assert.equal(item.state, 'HOLD_FOR_REVIEW');
        assert.equal(item.sku, linked ? null : stock.payload.sku);
        assert.equal(item.zoneId, linked ? null : stock.payload.zoneId);
        assert.equal(item.floorId, stock.payload.floorId);
      }
      assert.equal(alert.lifecycle, 'OPEN');
      assert.equal(workItem.status, 'OPEN');
      assert.deepEqual(reduceObservations(batch.toReversed(), first), next);
      assert.deepEqual(rollbackSnapshot(next, first), first);

      const revised = reduceObservations([reading(stock, 'C', 4, 'v3')], next);
      const review = buildOperationalBundle(revised).decision;
      const relevant = linked ? revised : first;
      assert.deepEqual(review.reviewReferences, relevant.conflicts.map(row => row.reviewReference));
      assert.equal(review.createdEventTime, relevant.observations.at(-1).eventTime);
      assert.deepEqual(rollbackSnapshot(revised, next), next);
    }
  }
});

test('moving a cross-shelf dispute cannot reissue an existing local review ID', () => {
  const [stock, camera] = buildSyntheticObservations();
  const shelf = (row, name, offset, calibrationVersion) => ({
    ...row, tick: row.tick + offset, calibrationVersion,
    eventTime: new Date(Date.parse(row.eventTime) + offset * 1000).toISOString(),
    ingestTime: new Date(Date.parse(row.ingestTime) + offset * 1000).toISOString(),
    payload: { ...row.payload, statePath: 'shelf.' + name + '.stockStatus' },
  });
  const local = reduceObservations([shelf(stock, 'A', 0, 'c0'), shelf(camera, 'A', 1, 'c1')]);
  const combined = reduceObservations([shelf(camera, 'B', 2, 'c2')], local);
  const moved = reduceObservations([shelf(camera, 'C', -1, 'c3')], combined);
  const ids = moved.conflicts.map(record => record.conflictId);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(moved.conflicts.slice(0, combined.conflicts.length), combined.conflicts);
  const restored = JSON.parse(JSON.stringify(moved));
  const { decision, alert, workItem } = buildOperationalBundle(restored);
  assert.equal(decision.state, 'HOLD_FOR_REVIEW');
  assert.deepEqual(decision.reviewReferences, moved.conflicts.map(record => record.reviewReference));
  assert.equal(decision.evidenceReferences.length, 4);
  assert.equal(alert.lifecycle, 'OPEN');
  assert.equal(workItem.status, 'OPEN');
  assert.deepEqual(reduceObservations([], restored).conflicts, moved.conflicts);
  assert.deepEqual(rollbackSnapshot(restored, combined), combined);
});

test('concurrent cross-shelf revisions retain every implicated source in the same review', () => {
  const original = buildSyntheticObservations();
  const prior = reduceObservations(original);
  for (const [field, reason] of [
    ['calibrationVersion', 'CALIBRATION_VERSION_MISMATCH'],
    ['sourceVersion', 'SOURCE_VERSION_MISMATCH'],
  ]) {
    const changes = original.map(row => ({
      ...row, [field]: 'revision-two', tick: 242,
      eventTime: '2026-12-01T00:04:02Z', ingestTime: '2026-12-01T00:04:03Z',
      payload: { ...row.payload, statePath: 'shelf.second.stockStatus', sku: 'SECOND' },
    }));
    const snapshot = reduceObservations(changes, prior);
    const decision = buildOperationalBundle(snapshot).decision;
    const conflicts = snapshot.conflicts.filter(row => row.reasonCode === reason);
    const ids = snapshot.observations.map(row => row.observationId);
    assert.equal(decision.state, 'HOLD_FOR_REVIEW');
    assert.equal(decision.sku, null);
    assert.deepEqual([...new Set(conflicts.flatMap(row => row.observationIds))], ids);
    assert.deepEqual(decision.evidenceReferences, ids);
    assert.deepEqual(decision.reviewReferences, conflicts.map(row => row.reviewReference));
    assert.ok(Object.values(snapshot.observedState).every(entry => entry.status === 'HOLD_FOR_REVIEW'));
    assert.deepEqual(reduceObservations(changes.toReversed(), prior), snapshot);
    assert.deepEqual(reduceObservations([], snapshot).conflicts, snapshot.conflicts);
    assert.deepEqual(rollbackSnapshot(snapshot, prior), prior);
    const partial = reduceObservations([changes[0]], prior);
    const completed = reduceObservations([changes[1]], partial);
    assert.equal(completed.conflicts.at(-1).previousConflictId, partial.conflicts[0].conflictId);
    assert.deepEqual(completed.conflicts.at(-1).observationIds, ids);
  }
});

test('one source identifier cannot change its channel and still justify a candidate', () => {
  const rows = buildSyntheticObservations();
  const prior = reduceObservations(rows);
  const drift = { ...rows[1], sourceType: 'INVENTORY' };
  for (const snapshot of [reduceObservations([...rows, drift]), reduceObservations([drift], prior)]) {
    const { decision, alert, workItem } = buildOperationalBundle(snapshot);
    assert.equal(snapshot.releaseState, 'HOLD_FOR_REVIEW');
    assert.equal(snapshot.conflicts[0].reasonCode, 'SOURCE_TYPE_MISMATCH');
    assert.equal(snapshot.conflicts[0].observationIds.length, 2);
    assert.deepEqual(new Set(snapshot.conflicts[0].sourceIds), new Set([drift.sourceId]));
    assert.equal(decision.state, 'HOLD_FOR_REVIEW');
    assert.equal(decision.confidence, 0);
    assert.equal(alert.state, 'HOLD_FOR_REVIEW');
    assert.equal(workItem.priority, 'REVIEW');
  }
  assert.equal(buildOperationalBundle(prior).decision.state, 'CANDIDATE');
});

test('placeholder bindings never qualify as a source, version, clock, shelf or action target', () => {
  for (const change of [
    row => { row.sourceVersion = 'UNKNOWN'; }, row => { row.clockQuality.clockId = 'unknown'; },
    row => { row.lineage.manifestId = 'none'; }, row => { row.storeId = 'unknown'; },
    row => { row.sessionId = 'null'; }, row => { row.sourceId = 'missing'; },
    row => { row.payload.sku = 'UNAVAILABLE'; }, row => { row.payload.zoneId = 'UNKNOWN'; },
    row => { row.payload.floorId = 'UNVERIFIED'; }, row => { row.payload.statePath = 'shelf.unknown.stockStatus'; },
  ]) {
    const rows = buildSyntheticObservations();
    rows.forEach(change);
    const snapshot = reduceObservations(rows);
    assert.equal(snapshot.releaseState, 'BLOCKED_PREFLIGHT', String(change));
    assert.equal(buildOperationalBundle(snapshot).workItem, null);
  }
});

test('fresh observations from the identical source can replace expired support but cannot clear a dispute', () => {
  const first = reduceObservations(buildSyntheticObservations());
  const next = buildSyntheticObservations().map(row => ({
    ...row, eventTime: '2026-12-01T00:06:00Z', ingestTime: '2026-12-01T00:06:01Z', tick: 360,
  }));
  const partial = reduceObservations([next[0]], first);
  assert.equal(buildOperationalBundle(partial).decision, null);
  const renewed = reduceObservations([next[1]], partial);
  const action = buildOperationalBundle(renewed);
  assert.equal(action.decision.state, 'CANDIDATE');
  assert.deepEqual(renewed.freshnessSummary.map(row => row.status), ['STALE', 'STALE', 'FRESH', 'FRESH']);
  assert.equal(renewed.observationsRejected.length, 2);
  assert.deepEqual(action.decision.evidenceReferences, renewed.observationsApplied);
  assert.ok(action.decision.evidenceReferences.every(id => !first.observationsApplied.includes(id)));
  const disputed = reduceObservations(buildSyntheticObservations({ conflict: true }));
  assert.equal(reduceObservations(next, disputed).releaseState, 'HOLD_FOR_REVIEW');
  const unreviewed = buildSyntheticObservations();
  unreviewed[0].lineage.gates.privacyReviewed = false;
  assert.equal(buildOperationalBundle(reduceObservations(next, reduceObservations(unreviewed))).decision, null);
  const changedSource = structuredClone(next);
  changedSource[0].lineage.manifestId = 'another';
  assert.equal(buildOperationalBundle(reduceObservations(changedSource, first)).decision, null);
});

test('a refresh cannot lengthen its own freshness window to revive an expired shelf', () => {
  const rows = buildSyntheticObservations();
  const first = reduceObservations(rows);
  const later = rows.map(row => ({
    ...row, eventTime: '2026-12-01T00:06:00Z', ingestTime: '2026-12-01T00:06:01Z', tick: 360,
    freshness: { status: 'FRESH', ageSeconds: 999, maxAgeSeconds: 1200 },
  }));
  const renewed = reduceObservations(later, first);
  assert.equal(renewed.evidenceSummary.status, 'BLOCKED');
  assert.ok(renewed.evidenceSummary.reasons.includes('SOURCE_STALE'));
  assert.equal(buildOperationalBundle(renewed).workItem, null);
  assert.deepEqual(rollbackSnapshot(renewed, first), first);
});

test('an overlapping reading cannot relax the same source policy before the original expires', () => {
  const pair = buildSyntheticObservations();
  const prior = reduceObservations([pair[0]]);
  const changed = pair.map(row => ({
    ...row, tick: row.tick + 3,
    eventTime: '2026-12-01T00:04:03Z', ingestTime: '2026-12-01T00:04:04Z',
    freshness: { status: 'FRESH', ageSeconds: 999, maxAgeSeconds: 1200 },
  }));
  const original = structuredClone(changed);
  const incremental = reduceObservations(changed, prior);
  for (const state of [incremental, reduceObservations([pair[0], ...changed].toReversed())]) {
    assert.equal(state.evidenceSummary.status, 'BLOCKED');
    assert.ok(state.evidenceSummary.reasons.includes('FRESHNESS_POLICY_MISMATCH'));
    assert.equal(state.releaseState, 'BLOCKED_PREFLIGHT');
    assert.equal(buildOperationalBundle(state).workItem, null);
    assert.ok(!state.observationsApplied.includes(createObservationEnvelope(changed[0]).observationId));
  }
  assert.deepEqual(rollbackSnapshot(incremental, prior), prior);
  assert.deepEqual(changed, original);
  const differentChannel = structuredClone(pair);
  differentChannel[1].freshness.maxAgeSeconds = 30;
  assert.equal(buildOperationalBundle(reduceObservations(differentChannel)).decision.state, 'CANDIDATE');
});

test('different event instants cannot reuse a tick or inherit a missing one during refresh', () => {
  const rows = buildSyntheticObservations();
  const first = reduceObservations(rows);
  const later = rows.map(row => ({
    ...row, eventTime: '2026-12-01T00:06:00Z', ingestTime: '2026-12-01T00:06:01Z',
  }));
  const unticked = later.map(({ tick, ...row }) => row);
  for (const batch of [later, unticked, [later[0], unticked[1]]]) {
    const state = reduceObservations(batch, first);
    assert.ok(state.conflicts.some(c => c.reasonCode === 'CLOCK_MISMATCH'));
    assert.equal(state.releaseState, 'HOLD_FOR_REVIEW');
    assert.equal(buildOperationalBundle(state).workItem.priority, 'REVIEW');
    assert.deepEqual(rollbackSnapshot(state, first), first);
  }
  const sequence = reduceObservations(unticked, reduceObservations(rows.map(({ tick, ...row }) => row)));
  assert.equal(sequence.conflicts.length, 0);
  assert.equal(Object.hasOwn(sequence, 'tick'), false);
});

test('the session bound counts distinct observations and retains history through rejection and rollback', () => {
  const pair = buildSyntheticObservations();
  const batch = Array.from({ length: 500 }, (_, i) => pair.map(row => ({
    ...row, tick: row.tick + i,
    eventTime: new Date(Date.parse(row.eventTime) + i * 1000).toISOString(),
    ingestTime: new Date(Date.parse(row.ingestTime) + i * 1000).toISOString(),
  }))).flat();
  const full = reduceObservations(batch);
  assert.equal(full.lineage.length, 1000);
  // Each channel contributes 60 readings within its 60s policy, including the ingestion delay.
  assert.equal(full.observationsApplied.length, 120);
  assert.equal(full.observationsRejected.length, 880);
  assert.ok(full.observationsRejected.every(row => row.reasonCode === 'SOURCE_STALE'));
  assert.equal(reduceObservations(batch.toReversed()).checksum, full.checksum);
  const extra = { ...batch.at(-1), confidence: 0.4 };
  assert.throws(() => reduceObservations([extra], full), { code: 'SESSION_LIMIT' });
  assert.throws(() => reduceObservations([...batch, extra]), { code: 'INVALID_OBSERVATIONS' });
  const duplicate = reduceObservations([batch[0]], full);
  assert.equal(duplicate.observationsRejected.at(-1).reasonCode, 'DUPLICATE_OBSERVATION');
  assert.equal(duplicate.lineage.length, full.lineage.length);
  assert.deepEqual(rollbackSnapshot(duplicate, full), full);
});
