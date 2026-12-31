import assert from 'node:assert/strict';
import test from 'node:test';
import { checkScope, verificationPlan, verifyReceipt } from '../scripts/verify_evidence_state.mjs';

const engine = 'packages/retail_dashboard/evidence_state_engine.mjs';
const pilot = 'packages/retail_dashboard/pilot_preflight.mjs';
const metadata = 'tests/retail_handoff_metadata.test.mjs';
const schema = 'schemas/pilot-handoff-metadata-1.0.0.schema.json';
const vertical = 'packages/retail_dashboard/operational_vertical_slice.mjs';
const verticalTest = 'tests/retail_operational_vertical_slice.test.mjs';

test('a branch without the pilot feature records NOT_RUN and never invokes missing files', () => {
  const plan = verificationPlan([engine, 'frontend/dist/index.html'], {}, [engine]);
  assert.deepEqual(plan.syntax, [engine]);
  assert.deepEqual(plan.additionalTests, []);
  assert.ok(plan.optional.every(row => row.status === 'NOT_RUN' && row.reason));
  assert.match(plan.optional.find(row => row.files.includes(pilot)).reason, /PR #11/);
  assert.ok(plan.optional.some(row => row.files.includes(verticalTest)));
});

test('partial or required feature files fail preflight, including a missing shared engine or npm script', () => {
  for (const paths of [[pilot], [metadata], [schema], [pilot, metadata], [vertical], [vertical, verticalTest]]) {
    assert.throws(() => verificationPlan([engine, ...paths], {}, [engine]), /Missing required/);
  }
  assert.throws(() => verificationPlan([], {}, [engine]), /Missing required/);
  assert.throws(() => verificationPlan([engine], {}, [engine], ['handoff metadata']), /pilot_preflight/);
  assert.throws(() => verificationPlan([engine], { 'test:operational-vertical-slice': 'node --test' }, [engine]),
    /retail_operational_vertical_slice/);
  const complete = verificationPlan([engine, pilot, metadata, schema], {}, [engine], ['handoff metadata']);
  assert.deepEqual(complete.syntax, [engine, pilot, metadata].sort());
  assert.deepEqual(complete.additionalTests, [metadata]);
});

test('scope equality fails for omissions, extras, duplicates and unrelated evidence', () => {
  const allowed = [engine, 'tests/evidence_state_engine.test.mjs'];
  checkScope(allowed, [...allowed].reverse());
  assert.throws(() => checkScope(allowed, [engine]), /manifest/);
  assert.throws(() => checkScope(allowed, [...allowed, 'report.json']), /manifest/);
  assert.throws(() => checkScope([engine, engine], [engine, engine]), /Repeated/);
  assert.throws(() => checkScope(allowed, [engine, 'different']), /manifest/);
});

test('receipt rejects different lineage, release gates and incomplete evidence before trusting hashes', async () => {
  const expected = { baseSha: 'a'.repeat(40), branch: 'feature', release: { realDataReplay: 'NOT_RUN' } };
  const envelope = { ...expected, stage: 'VERIFIED_SYNTHETIC', sourceCommit: 'invalid' };
  for (const change of [
    { baseSha: 'b'.repeat(40) }, { branch: 'other' }, { stage: 'REVALIDATION' },
    { release: { realDataReplay: 'PASS' } }, { sourceCommit: 'HEAD' },
  ]) await assert.rejects(verifyReceipt({ ...envelope, ...change }, expected), assert.AssertionError);
});
