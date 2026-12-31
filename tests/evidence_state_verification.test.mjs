import assert from 'node:assert/strict';
import test from 'node:test';
import { checkAttestation, checkExecutionEvidence, checkScope, verificationPlan } from '../scripts/verify_evidence_state.mjs';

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

test('receipt rejects different lineage, release gates and incomplete evidence before trusting hashes', () => {
  const expected = { baseSha: 'a'.repeat(40), branch: 'feature', release: { realDataReplay: 'NOT_RUN' } };
  const sourceCommit = 'b'.repeat(40);
  const ci = { sourceCommit, event: 'pull_request', conclusion: 'success' };
  const envelope = { ...expected, stage: 'VERIFIED_SYNTHETIC', sourceCommit, ci };
  for (const [change, expectedError] of [
    [{ baseSha: sourceCommit }, /Base revision/], [{ branch: 'other' }, /Source branch/],
    [{ stage: 'REVALIDATION' }, /Unverified receipt/], [{ release: { realDataReplay: 'PASS' } }, /Release limitation/],
    [{ sourceCommit: 'HEAD' }, /immutable source/], [{ ci: { ...ci, sourceCommit: expected.baseSha } }, /Run revision/],
    [{ ci: { ...ci, event: 'push' } }, /direct pull request/], [{ ci: { ...ci, conclusion: 'failure' } }, /Source CI failed/],
    [{ ci }, /Missing merge ref/],
  ]) assert.throws(() => checkAttestation({ ...envelope, ...change }, expected), expectedError);
});

test('published totals, receipt digests and route outcomes must match this checkout’s test output', () => {
  const sha = 'c'.repeat(40);
  const receipt = {
    checks: { focused: { passed: 4, total: 4 }, frontend: { passed: 2, total: 2 },
      preflight: { passed: 1, total: 1, syntaxChecks: 1 }, contracts: { passed: 3, total: 3 } },
    branchPlan: { syntax: [engine] },
    routes: { nominal: '200 CANDIDATE', conflict: '200 HOLD_FOR_REVIEW', stale: '200 BLOCKED' },
    replay: { replayChecksum: 'a'.repeat(64), observedBeforeChecksum: 'b'.repeat(64), simulatedChecksum: 'd'.repeat(64) },
  };
  const summary = n => ['ℹ tests ' + n, 'ℹ pass ' + n, 'ℹ fail 0', 'ℹ cancelled 0', 'ℹ skipped 0', 'ℹ todo 0'].join('\r\n');
  const logs = {
    focused: [summary(4), 'ℹ GET /store/evidence-state.json HTTP 200 CANDIDATE',
      'ℹ GET /store/evidence-state.json?conflict=1 HTTP 200 HOLD_FOR_REVIEW',
      'ℹ GET /store/evidence-state.json?stale=1 HTTP 200 BLOCKED'].join('\n'),
    frontend: summary(2),
    preflight: [summary(1), 'Checked revision ' + sha, 'node --check ' + engine + ' exit 0',
      'Synthetic replay checksum ' + receipt.replay.replayChecksum,
      'Observed before and after ' + receipt.replay.observedBeforeChecksum,
      'Separate simulation ' + receipt.replay.simulatedChecksum].join('\n'),
    contracts: 'Commit: ' + sha + '\ncontracts: 3/3 passed, 0 failed, 0 skipped, 0 blocked, exit 0',
  };
  checkExecutionEvidence(receipt, logs, sha);
  for (const change of [
    l => { l.focused = l.focused.replace('stale=1', 'stale=0'); },
    l => { l.focused += '\n' + summary(4); }, l => { l.frontend = summary(1); },
    l => { l.preflight = l.preflight.replace('skipped 0', 'skipped 1'); },
    l => { l.preflight = l.preflight.replace(engine, pilot); },
    l => { l.preflight = l.preflight.replace(receipt.replay.replayChecksum, 'b'.repeat(64)); },
    l => { l.contracts = l.contracts.replace(sha, '9'.repeat(40)); },
    l => { l.contracts = l.contracts.replace('3/3', '2/3'); },
  ]) {
    const output = { ...logs };
    change(output);
    assert.throws(() => checkExecutionEvidence(receipt, output, sha), { name: 'AssertionError' }, String(change));
  }
});
