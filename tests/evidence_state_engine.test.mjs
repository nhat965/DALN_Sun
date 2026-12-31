import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildOperationalBundle,
  buildSyntheticObservations,
  buildSyntheticOperationalBundle,
  createObservationEnvelope,
  evaluateEvidence,
  reduceObservations,
  rollbackSnapshot,
} from '../packages/retail_dashboard/evidence_state_engine.mjs';

const root = path.resolve(import.meta.dirname, '..');
const observationSchema = JSON.parse(fs.readFileSync(path.join(root, 'schemas/evidence-aware-observation-1.0.0.schema.json')));
const snapshotSchema = JSON.parse(fs.readFileSync(path.join(root, 'schemas/evidence-aware-state-snapshot-1.0.0.schema.json')));
const ajv = new Ajv2020({ strict: false, allErrors: true, formats: { 'date-time': true } });
const validateObservation = ajv.compile(observationSchema);
const validateSnapshot = ajv.compile(snapshotSchema);

function fixture(overrides = {}) {
  return {
    storeId: 'synthetic-store', sessionId: 'synthetic-session', sourceId: 'inventory-v1', sourceType: 'INVENTORY', sourceVersion: '1.0.0',
    eventTime: '2026-12-01T00:00:01.000Z', ingestTime: '2026-12-01T00:00:02.000Z', timezone: 'Asia/Bangkok',
    clockQuality: { status: 'UNVERIFIED' }, geometryVersion: 'geometry-v1', calibrationVersion: 'calibration-v1',
    lineage: { manifestId: 'manifest-v1', sourcePath: 'fixtures/synthetic.json', gates: { geometryAuthorized: true, calibrationKnown: true, independentEvidencePresent: false } },
    freshness: { status: 'FRESH', ageSeconds: 0 }, evidenceStatus: 'SYNTHETIC', confidence: 0.5, privacyClass: 'SYNTHETIC',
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
    [fixture({ sourceId: 'camera', clockQuality: { status: 'VERIFIED' } }), 'CLOCK_MISMATCH'],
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
  const bundle = buildSyntheticOperationalBundle();
  assert.equal(bundle.replay.deterministic, true);
  assert.equal(bundle.replay.observedBeforeChecksum, bundle.replay.observedAfterChecksum);
  assert.equal(bundle.replay.simulatedChecksum, bundle.replay.observedBeforeChecksum);
  assert.equal(bundle.releaseLimitation.realDataReplay, 'NOT_RUN');
  assert.equal(bundle.releaseLimitation.groundTruthRelease, 'BLOCKED');
  assert.equal(bundle.releaseLimitation.businessImpactRelease, 'CANDIDATE_OR_BLOCKED');
});

test('malformed payload and unsupported release state are rejected', () => {
  assert.throws(() => createObservationEnvelope(fixture({ payload: { value: 'LOW_STOCK' } })), /statePath/i);
  assert.throws(() => createObservationEnvelope(fixture({ releaseState: 'VERIFIED' })), /release state/i);
});
