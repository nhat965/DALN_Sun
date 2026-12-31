import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { serialize } from 'node:v8';

const root = fileURLToPath(new URL('../', import.meta.url));
const report = 'reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1';
const manifestPath = report + '_manifest.json';
const receiptPath = report + '_receipt.json';
const reportPath = report + '_report.md';
const json = name => JSON.parse(readFileSync(join(root, name), 'utf8'));
const git = (args, options = {}) => execFileSync('git', args, { cwd: root, ...options });
const revision = ref => git(['rev-parse', '--verify', ref]).toString().trim();
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const scriptName = 'test:operational-vertical-slice';
const branchFeatures = [
  {
    label: 'handoff metadata', requiredBy: 'PR #11',
    files: ['packages/retail_dashboard/pilot_preflight.mjs', 'tests/retail_handoff_metadata.test.mjs',
      'schemas/pilot-handoff-metadata-1.0.0.schema.json'],
  },
  {
    label: 'vertical slice', requiredBy: 'PR #8', script: scriptName,
    files: ['packages/retail_dashboard/operational_vertical_slice.mjs', 'tests/retail_operational_vertical_slice.test.mjs'],
  },
  { label: 'zone evidence', requiredBy: 'PR #12', files: ['tests/retail_operational_zone.test.mjs'] },
  { label: 'decision evidence', requiredBy: 'PR #13', files: ['tests/retail_operational_decision_evidence.test.mjs'] },
  { label: 'ShopMap canonical suite', requiredBy: 'canonical checkout', files: ['tests/shopmap.test.mjs'] },
];

// Only the current tree participates. A partial feature is an error, never an optional skip.
export function verificationPlan(paths, scripts, required, requiredFeatures = []) {
  const files = new Set(paths);
  const expected = new Set(required);
  const optional = [];
  for (const { label, requiredBy, script, files: group } of branchFeatures) {
    const declared = script && Object.hasOwn(scripts, script);
    const present = group.some(path => files.has(path)) || declared || requiredFeatures.includes(label);
    if (present) {
      for (const path of group) expected.add(path);
      if (script) assert.ok(declared && scripts[script].trim(), 'Missing required npm script ' + script);
    } else {
      optional.push({ label, status: 'NOT_RUN', reason: 'Absent on checked revision, belongs to ' + requiredBy, files: group });
    }
  }
  const missing = [...expected].filter(path => !files.has(path));
  assert.deepEqual(missing, [], 'Missing required paths ' + missing.join(', '));
  return {
    syntax: [...expected].filter(path => path.endsWith('.mjs')).sort(),
    optional,
    additionalTests: branchFeatures.filter(f => !f.script).flatMap(f => f.files)
      .filter(path => files.has(path) && path.endsWith('.test.mjs')),
  };
}

export function checkScope(expected, actual) {
  assert.equal(new Set(expected).size, expected.length, 'Repeated manifest path');
  assert.deepEqual([...actual].sort(), [...expected].sort(), 'Changed paths must match the approved manifest');
}

export function checkAttestation(receipt, manifest) {
  assert.equal(receipt.baseSha, manifest.baseSha, 'Base revision mismatch');
  assert.equal(receipt.branch, manifest.branch, 'Source branch mismatch');
  assert.deepEqual(receipt.release, manifest.release, 'Release limitation mismatch');
  assert.equal(receipt.stage, 'VERIFIED_SYNTHETIC', 'Unverified receipt');
  assert.match(receipt.sourceCommit, /^[a-f0-9]{40}$/, 'Expected immutable source revision');
  assert.equal(receipt.ci?.sourceCommit, receipt.sourceCommit, 'Run revision mismatch');
  assert.equal(receipt.ci?.event, 'pull_request', 'Expected direct pull request CI');
  assert.equal(receipt.ci?.conclusion, 'success', 'Source CI failed');
  assert.match(receipt.ci?.mergeRef ?? '', /^[a-f0-9]{40}$/, 'Missing merge ref');
  assert.match(receipt.ci?.url ?? '', /^https:\/\/github\.com\/nhat965\/DALN_Sun\/actions\/runs\/[0-9]+$/, 'Missing CI evidence');
  assert.equal(receipt.targetBranch, manifest.targetBranch, 'Target branch mismatch');
  assert.equal(receipt.rollback, manifest.rollback, 'Rollback instructions differ');
  assert.equal(receipt.profile?.replayChecksum, receipt.replay?.replayChecksum, 'Benchmark input drift');
  for (const key of ['reducer', 'snapshotHash', 'doubleReplay', 'http']) {
    const sample = receipt.profile?.[key];
    assert.ok(sample && Number.isInteger(sample.samples) && sample.samples > 0 && Number.isFinite(sample.p50Ms) &&
      Number.isFinite(sample.p95Ms) && sample.p50Ms >= 0 && sample.p95Ms >= sample.p50Ms, 'Missing timing for ' + key);
  }
  assert.equal(receipt.profile?.mode, 'SIMULATION_ONLY', 'Unqualified benchmark');
  for (const key of ['ci', 'frontend-ci', 'focused', 'preflight', 'contracts', 'manifest', 'compat', 'replay',
    'semantic', 'frontend', 'build', 'rollback', 'profile', 'diff']) {
    const suite = receipt.checks?.[key];
    assert.equal(suite?.exitCode, 0, 'Missing or failed check ' + key);
    assert.ok(typeof suite.command === 'string' && suite.command.trim(), 'Missing command for ' + key);
    if (['focused', 'preflight', 'contracts', 'compat', 'replay', 'semantic', 'frontend'].includes(key)) {
      assert.ok(Number.isSafeInteger(suite.total) && suite.total > 0 && suite.passed === suite.total, 'Incomplete tests for ' + key);
    }
  }
  assert.deepEqual(receipt.routes, { nominal: '200 CANDIDATE', conflict: '200 HOLD_FOR_REVIEW', stale: '200 BLOCKED' });
}

// Match the actual Node 24 summaries on this checkout. Logs stay in runner temp.
export function checkExecutionEvidence(receipt, outputs, sha) {
  const lines = key => stripVTControlCharacters(outputs[key]).split(/\r?\n/);
  for (const key of ['focused', 'frontend', 'preflight']) {
    const { passed, total } = receipt.checks[key];
    const summary = lines(key).filter(line => /^(ℹ|#) (tests|pass|fail|cancelled|skipped|todo) /.test(line));
    assert.deepEqual(summary.map(line => line.slice(2)), [
      'tests ' + total, 'pass ' + passed, 'fail 0', 'cancelled 0', 'skipped 0', 'todo 0',
    ], 'Inconsistent or incomplete ' + key + ' output');
  }
  const { passed, total } = receipt.checks.contracts;
  const contracts = lines('contracts');
  assert.ok(contracts.includes('Commit: ' + sha), 'Contract checkout differs');
  assert.deepEqual(contracts.filter(line => line.startsWith('contracts: ')),
    ['contracts: ' + passed + '/' + total + ' passed, 0 failed, 0 skipped, 0 blocked, exit 0'], 'Contract results differ');
  const preflight = lines('preflight');
  assert.ok(preflight.includes('Checked revision ' + sha), 'Preflight checkout differs');
  assert.equal(receipt.checks.preflight.syntaxChecks, receipt.branchPlan.syntax.length, 'Syntax count differs');
  assert.deepEqual(preflight.filter(line => line.startsWith('node --check ')),
    receipt.branchPlan.syntax.map(file => 'node --check ' + file + ' exit 0'), 'Syntax paths differ');
  for (const [label, checksum] of [
    ['Synthetic replay checksum', receipt.replay.replayChecksum],
    ['Observed before and after', receipt.replay.observedBeforeChecksum],
    ['Separate simulation', receipt.replay.simulatedChecksum],
  ]) assert.ok(preflight.includes(label + ' ' + checksum), label + ' differs');
  const smoke = lines('focused').filter(line => /^(ℹ|#) GET \/store\/evidence-state\.json/.test(line));
  const { nominal, conflict, stale } = receipt.routes;
  assert.deepEqual(smoke.map(line => line.slice(2)), [
    'GET /store/evidence-state.json HTTP ' + nominal,
    'GET /store/evidence-state.json?conflict=1 HTTP ' + conflict,
    'GET /store/evidence-state.json?stale=1 HTTP ' + stale,
  ], 'HTTP outcomes differ');
}

function say(line) {
  console.log(line);
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, '- ' + line + '\n');
  }
}

export function currentPlan() {
  const manifest = json(manifestPath);
  const paths = git(['ls-files', '-z', '--', 'frontend', 'packages/retail_dashboard', 'packages/contracts',
    'schemas', 'tests', 'scripts', '.github/workflows', 'package.json', manifestPath, reportPath, receiptPath,
    'docs/ADR_EVIDENCE_AWARE_STATE_V1.md']).toString().split('\0').filter(path => path && existsSync(join(root, path)));
  return verificationPlan(paths, json('package.json').scripts, manifest.allowedFiles, ['handoff metadata']);
}

async function verify() {
  const plan = currentPlan();
  say('Checked revision ' + revision('HEAD'));
  for (const row of plan.optional) say(row.label + ' ' + row.status + ' (' + row.reason + ')');
  for (const file of plan.syntax) {
    execFileSync(process.execPath, ['--check', file], { cwd: root, stdio: 'inherit' });
    say('node --check ' + file + ' exit 0');
  }
  if (plan.additionalTests.length) {
    execFileSync(process.execPath, ['--test', ...plan.additionalTests], { cwd: root, stdio: 'inherit' });
    say('node --test ' + plan.additionalTests.join(' ') + ' exit 0');
  }
  const { buildSyntheticOperationalBundle, verifySyntheticReplay } = await import('../packages/retail_dashboard/evidence_state_engine.mjs');
  const { syntheticSource } = await import('../packages/retail_dashboard/evidence_state_simulation.mjs');
  const manifest = json(manifestPath);
  assert.deepEqual(manifest.source, syntheticSource);
  const bundle = buildSyntheticOperationalBundle();
  assert.equal(verifySyntheticReplay(bundle), true);
  assert.deepEqual({ mode: bundle.mode, ...bundle.releaseLimitation }, manifest.release);
  say('Synthetic replay checksum ' + bundle.replay.replayChecksum);
  say('Observed before and after ' + bundle.replay.observedBeforeChecksum);
  say('Separate simulation ' + bundle.replay.simulatedChecksum);
}

export function changedArtifacts(base, ref, allowed) {
  const changes = git(['diff', '--no-renames', '--name-only', '-z', base, ref, '--']).toString().split('\0').filter(Boolean);
  checkScope(allowed, changes);
  return changes.filter(path => path !== receiptPath).map(path => {
    const bytes = git(['cat-file', 'blob', ref + ':' + path]);
    return { path, sha256: sha256(bytes), bytes: bytes.length };
  });
}

// Inverse check uses only the index created in our private temporary directory.
export function verifyRollback(base, ref, allowed) {
  changedArtifacts(base, ref, allowed);
  const folder = mkdtempSync(join(tmpdir(), 'smartstore-state-rollback-'));
  const env = { ...process.env, GIT_INDEX_FILE: join(folder, 'index') };
  try {
    const input = git(['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--full-index', '--binary',
      '--no-color', '--diff-algorithm=myers', '--src-prefix=a/', '--dst-prefix=b/', base, ref, '--', ...allowed]);
    git(['read-tree', ref], { env });
    git(['apply', '--reverse', '--cached', '--check', '-'], { env, input });
    git(['apply', '--reverse', '--cached', '-'], { env, input });
    const restored = git(['write-tree'], { env }).toString().trim();
    assert.equal(restored, revision(base + '^{tree}'));
    return { base, ref, restored, patchSha256: sha256(input), result: 'PASS' };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// Bind a publication to the draft that was tested. Only the just-tested
// stage lacks a commit and file list when the source is written.
export function checkReceiptLineage(receipt, manifest, { history, sourceManifest, draft, readReceipt }) {
  assert.deepEqual(manifest, sourceManifest, 'Published manifest differs from the tested source manifest');
  assert.equal(draft.stage, 'REVALIDATION', 'Expected a source draft');
  assert.equal(draft.baseSha, manifest.baseSha);
  assert.equal(draft.branch, manifest.branch);
  assert.deepEqual(receipt.previousVerifications, draft.previousVerifications, 'Source receipt history changed');
  const last = receipt.stages.at(-1);
  assert.equal(last.commit, receipt.sourceCommit, 'Final stage must name the tested source');
  assert.deepEqual(receipt.stages.slice(0, -1), draft.stages.slice(0, -1), 'Source stage history changed');
  assert.deepEqual(last, { ...draft.stages.at(-1), commit: last.commit, files: last.files }, 'Source stage results changed');

  // Read objects only by commit IDs returned by Git. A changed receipt may
  // be a working draft, so check its state before counting it as published.
  let stageIndex = 0;
  let published = 0;
  for (const revision of history) {
    const blob = revision.files.includes(receiptPath) ? readReceipt(revision.commit) : null;
    const saved = blob && JSON.parse(blob);
    const recorded = receipt.stages[stageIndex];
    if (recorded?.commit === revision.commit) {
      assert.notEqual(saved?.stage, 'VERIFIED_SYNTHETIC', 'An earlier publication cannot be a source stage');
      assert.equal(recorded.parent, revision.parent, 'Stage predecessor differs from Git');
      checkScope(recorded.files, revision.files);
      stageIndex++;
      continue;
    }
    if (saved?.stage !== 'VERIFIED_SYNTHETIC') continue;
    const entry = receipt.previousVerifications[published];
    assert.equal(entry?.head, revision.commit, 'Missing or reordered receipt publication');
    assert.equal(entry.receiptSha256, sha256(blob), 'Archived receipt digest differs');
    assert.equal(entry.source, revision.parent, 'Archived source differs from the publication parent');
    assert.equal(saved.sourceCommit, entry.source, 'Archived receipt names another source');
    assert.equal(saved.baseSha, manifest.baseSha);
    assert.equal(saved.branch, manifest.branch);
    assert.deepEqual(saved.previousVerifications ?? [], receipt.previousVerifications.slice(0, published),
      'Earlier publication history changed');
    assert.deepEqual(saved.stages, receipt.stages.slice(0, stageIndex), 'Earlier stage evidence changed');
    published++;
  }
  assert.equal(stageIndex, receipt.stages.length, 'Missing or unordered source stages');
  assert.equal(published, receipt.previousVerifications.length, 'Unknown receipt publication');
}

function sourceLineage(base, source) {
  const log = git(['log', '--first-parent', '--reverse', '--no-renames', '--format=%x1e%H %P',
    '--name-only', base + '..' + source, '--']).toString();
  const history = log.split('\x1e').slice(1).map(block => {
    const [ids, ...files] = block.trim().split(/\n+/);
    const [commit, parent] = ids.split(' ');
    return { commit, parent, files };
  });
  const readReceipt = ref => git(['cat-file', 'blob', ref + ':' + receiptPath]);
  return {
    history, readReceipt, draft: JSON.parse(readReceipt(source)),
    sourceManifest: JSON.parse(git(['cat-file', 'blob', source + ':' + manifestPath])),
  };
}

// The replay reads working files. Checking HEAD alone cannot verify local
// copies of the pinned inputs or the active suites (including their schemas).
export function checkVerifiedCheckout(manifest, plan, run = git) {
  const skipped = new Set(plan.optional.map(row => row.label));
  const active = branchFeatures.filter(row => !skipped.has(row.label)).flatMap(row => row.files);
  const paths = [...new Set([...manifest.allowedFiles, ...manifest.sourceInputs.map(row => row.path), ...active])].sort();
  const inspect = (...args) => run(['--no-optional-locks', '--literal-pathspecs', ...args, '-z', '--', ...paths])
    .toString().split('\0').filter(Boolean);
  // Lowercase tags and S can hide working edits from git status.
  assert.deepEqual(inspect('ls-files', '-v').sort(), paths.map(path => 'H ' + path),
    'Receipt inputs must be tracked and visible to Git');
  assert.deepEqual(inspect('status', '--porcelain=v1', '--no-renames', '--untracked-files=no'), [],
    'Check the receipt from an unmodified feature checkout and index');
}

export async function verifyReceipt(receipt, manifest) {
  checkAttestation(receipt, manifest);
  assert.equal(manifest.finalScope.scopeStatus, 'EXACT');
  assert.equal(manifest.finalScope.prFiles, manifest.allowedFiles.length);
  assert.deepEqual(receipt.branchPlan, currentPlan(), 'Branch-local checks differ from the report');
  checkVerifiedCheckout(manifest, receipt.branchPlan);
  git(['merge-base', '--is-ancestor', manifest.baseSha, receipt.sourceCommit]);
  git(['merge-base', '--is-ancestor', receipt.sourceCommit, 'HEAD']);
  checkReceiptLineage(receipt, manifest, sourceLineage(manifest.baseSha, receipt.sourceCommit));
  const files = changedArtifacts(manifest.baseSha, 'HEAD', manifest.allowedFiles);
  assert.deepEqual(files, receipt.files, 'Evidence Git blobs differ from the receipt');
  const runtime = files.filter(({ path }) => !path.startsWith('reports/'));
  for (const { path, sha256: digest } of runtime) {
    assert.equal(sha256(git(['cat-file', 'blob', receipt.sourceCommit + ':' + path])), digest, 'Source drift at ' + path);
  }
  for (const { path, gitBlob } of manifest.sourceInputs) {
    assert.equal(revision(manifest.baseSha + ':' + path), gitBlob, 'Unpinned dependency ' + path);
    assert.equal(revision('HEAD:' + path), gitBlob, 'Baseline dependency changed ' + path);
  }
  const { buildSyntheticOperationalBundle } = await import('../packages/retail_dashboard/evidence_state_engine.mjs');
  const { syntheticSource } = await import('../packages/retail_dashboard/evidence_state_simulation.mjs');
  assert.deepEqual(manifest.source, syntheticSource);
  const bundle = buildSyntheticOperationalBundle();
  assert.deepEqual({ mode: bundle.mode, ...bundle.releaseLimitation }, receipt.release);
  assert.deepEqual(receipt.replay, bundle.replay, 'Replay receipt does not match the current synthetic output');
  assert.deepEqual(receipt.operationIds, [bundle.decision.decisionId, bundle.alert.alertId, bundle.workItem.workItemId]);
  for (const flag of ['conflict', 'stale']) {
    assert.deepEqual(receipt.failureReplay?.[flag], buildSyntheticOperationalBundle({ [flag]: true }).replay,
      flag + ' replay drift');
  }
  assert.deepEqual(receipt.rollbackProof, verifyRollback(manifest.baseSha, receipt.sourceCommit, manifest.allowedFiles));
  return true;
}

function distribution(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const percentile = p => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(5));
  return { samples: sorted.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95) };
}

// Sample retained output before serving HTTP. Closing request buffers can otherwise
// obscure the heap delta. These are process observations, not per-object byte counts.
function retainedHeap(replay) {
  const batches = [];
  const retained = [];
  for (let index = 0; index < 3; index++) {
    global.gc();
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < 100; i++) retained.push(replay());
    global.gc();
    const { heapUsed: after, rss } = process.memoryUsage();
    batches.push({ before, after, delta: after - before, rss });
  }
  assert.ok(retained.every(bundle => bundle.replay.replayChecksum === retained[0].replay.replayChecksum));
  return { retainedPerBatch: 100, cumulative: true, batches };
}

async function profile() {
  assert.equal(typeof global.gc, 'function', 'Run Node with --expose-gc for a measured heap sample.');
  const { buildSyntheticObservations, buildSyntheticOperationalBundle, reduceObservations } =
    await import('../packages/retail_dashboard/evidence_state_engine.mjs');
  const { buildEvidenceStore } = await import('../packages/retail_dashboard/evidence_state_simulation.mjs');
  const { evidenceChecksum } = await import('../packages/contracts/evidence_state.mjs');
  const { createModernFrontendServer, stopModernFrontendServer } = await import('../frontend/start.mjs');
  const store = buildEvidenceStore();
  const rows = buildSyntheticObservations({}, store);
  const reduce = () => reduceObservations(rows);
  const snapshot = reduce();
  const replay = () => buildSyntheticOperationalBundle({}, store);
  const measure = async (iterations, operation) => {
    for (let i = 0; i < 10; i++) await operation();
    const timings = [];
    for (let i = 0; i < iterations; i++) {
      const start = performance.now();
      await operation();
      timings.push(performance.now() - start);
    }
    return distribution(timings);
  };
  const folder = mkdtempSync(join(tmpdir(), 'smartstore-state-profile-'));
  let server;
  try {
    mkdirSync(join(folder, 'assets'));
    writeFileSync(join(folder, 'index.html'), '<title>Synthetic fixture</title>');
    server = createModernFrontendServer(folder, folder);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port + '/store/evidence-state.json';
    const checksum = replay().replay.replayChecksum;
    const reducer = await measure(500, reduce);
    const snapshotHash = await measure(1000, () => evidenceChecksum(snapshot));
    const doubleReplay = await measure(200, replay);
    const heap = retainedHeap(replay);
    const http = await measure(100, async () => {
      const response = await fetch(url);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).replay.replayChecksum, checksum);
    });
    return {
      mode: 'SIMULATION_ONLY', node: process.version, platform: process.platform, arch: process.arch,
      observations: rows.length, warmupPerOperation: 10, reducer, snapshotHash, doubleReplay, http,
      heapBytes: heap, v8SerializedObservationBytes: serialize(rows).length,
      v8SerializedSnapshotBytes: serialize(snapshot).length,
      bundleJsonBytes: Buffer.byteLength(JSON.stringify(replay())), replayChecksum: checksum,
    };
  } finally {
    if (server?.listening) await stopModernFrontendServer(server);
    rmSync(folder, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const operation = process.argv[2] ?? '--check';
  if (operation === '--check') await verify();
  else if (operation === '--profile') console.log(JSON.stringify(await profile(), null, 2));
  else if (operation === '--receipt') {
    const receipt = json(receiptPath);
    await verifyReceipt(receipt, json(manifestPath));
    if (process.argv[3] === '--ci') {
      const output = key => readFileSync(join(process.env.RUNNER_TEMP, 'state-' + key + '.log'), 'utf8');
      checkExecutionEvidence(receipt, {
        focused: output('tests'), frontend: output('frontend'), preflight: output('preflight'), contracts: output('contracts'),
      }, revision('HEAD'));
      say('Published receipt matches executed test totals, syntax paths, replay and HTTP outcomes');
    }
    say('Receipt, scope and rollback PASS at ' + revision('HEAD'));
  } else if (operation === '--rollback') {
    const { baseSha, allowedFiles } = json(manifestPath);
    console.log(JSON.stringify(verifyRollback(baseSha, revision('HEAD'), allowedFiles)));
  } else throw new Error('Expected --check, --profile, --rollback or --receipt');
}
