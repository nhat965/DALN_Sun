import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  checkAttestation, checkExecutionEvidence, checkReceiptLineage, checkScope, checkVerifiedCheckout, verificationPlan,
} from '../scripts/verify_evidence_state.mjs';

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

test('publication checks local, staged and hidden changes to pinned and active branch inputs only', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'smartstore-receipt-checkout-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  // A separate repository with no inherited index, working tree, template or signing hooks.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const run = args => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.hooksPath=' + join(cwd, 'no-hooks'),
    ...args], { cwd, env });
  run(['init', '--quiet', '--template=']);
  const lock = 'frontend/package-lock.json';
  const extra = 'unrelated.txt';
  const write = (path, value) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), value);
  };
  const paths = [engine, pilot, metadata, schema, lock, extra];
  for (const path of paths) write(path, 'base\n');
  run(['add', '--', ...paths]);
  run(['-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', 'commit', '--no-gpg-sign', '-qm', 'fixture']);

  const plan = verificationPlan(paths, {}, [engine], ['handoff metadata']);
  const manifest = { allowedFiles: [engine], sourceInputs: [{ path: lock }] };
  const verify = () => checkVerifiedCheckout(manifest, plan, run);
  write(extra, 'out of scope\n');
  verify();
  for (const file of [engine, lock, schema]) {
    write(file, 'modified\n');
    assert.throws(verify, /unmodified/, file);
    write(file, 'base\n');
  }
  for (const flag of ['assume-unchanged', 'skip-worktree']) {
    run(['update-index', '--' + flag, '--', lock]);
    assert.throws(verify, /visible/, flag);
    run(['update-index', '--no-' + flag, '--', lock]);
  }
  verify();
  write(lock, 'staged\n');
  run(['add', '--', lock]);
  write(lock, 'base\n');
  assert.throws(verify, /unmodified/);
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

test('published evidence must preserve the source pins, stage changes and earlier receipt chain', () => {
  const baseSha = 'a'.repeat(40);
  const source = 'b'.repeat(40);
  const head = 'c'.repeat(40);
  const sourceCommit = 'd'.repeat(40);
  const file = 'reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_receipt.json';
  const manifest = { baseSha, branch: 'feature', sourceInputs: [{ path: pilot, gitBlob: 'e'.repeat(40) }] };
  const first = { stage: 'Reducer', commit: source, parent: baseSha, files: [engine, file] };
  const last = { stage: 'Verification', parent: head, results: { focused: '1/1' } };
  const history = [
    { commit: source, parent: baseSha, files: [file, engine] },
    { commit: head, parent: source, files: [file] },
    { commit: sourceCommit, parent: head, files: [file, 'scripts/verify_evidence_state.mjs'] },
  ];
  const prior = JSON.stringify({ stage: 'VERIFIED_SYNTHETIC', baseSha, branch: manifest.branch,
    sourceCommit: source, stages: [first], previousVerifications: [] });
  const previousVerifications = [{ head, source, receiptSha256: createHash('sha256').update(prior).digest('hex') }];
  const draft = { stage: 'REVALIDATION', baseSha, branch: manifest.branch, stages: [first, last], previousVerifications };
  const receipt = { ...draft, stage: 'VERIFIED_SYNTHETIC', sourceCommit,
    stages: [first, { ...last, commit: sourceCommit, files: history.at(-1).files }] };
  const validate = (r, m, recorded = draft, blob = prior) => checkReceiptLineage(r, m, {
    history, sourceManifest: manifest, draft: recorded,
    readReceipt: ref => {
      if (ref === head) return Buffer.from(blob);
      assert.ok(ref === source || ref === sourceCommit);
      return Buffer.from(JSON.stringify({ stage: 'REVALIDATION' }));
    },
  });
  validate(receipt, manifest);
  for (const change of [
    row => { row.previousVerifications[0].receiptSha256 = '0'.repeat(64); },
    row => { row.previousVerifications[0].source = baseSha; },
    row => { row.previousVerifications = []; },
    row => { row.stages[0].files[0] = pilot; },
    row => { row.stages[0].commit = sourceCommit; },
    row => { row.stages[1].results.focused = '7/7'; },
    row => { row.stages.reverse(); },
  ]) {
    const altered = structuredClone(receipt);
    change(altered);
    assert.throws(() => validate(altered, manifest), { name: 'AssertionError' }, String(change));
  }
  assert.throws(() => validate(receipt, { ...manifest, sourceInputs: [] }), /manifest/i);
  assert.throws(() => validate(receipt, manifest, draft, prior + '\n'), /digest/i);
  // Even when both documents omit the same prior publication, Git still has it.
  assert.throws(() => validate({ ...receipt, previousVerifications: [] }, manifest,
    { ...draft, previousVerifications: [] }), /history|publication/i);
  const disguise = document => ({ ...document, previousVerifications: [],
    stages: [first, { ...history[1], stage: 'Verification' }, document.stages.at(-1)] });
  assert.throws(() => validate(disguise(receipt), manifest, disguise(draft)), /publication/i);
  const alias = structuredClone(receipt);
  alias.stages.at(-1).files[1] = pilot;
  assert.throws(() => validate(alias, manifest), /manifest|paths/i);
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
