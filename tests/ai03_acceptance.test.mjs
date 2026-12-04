import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {createHash} from 'node:crypto';
import {EventEmitter, once} from 'node:events';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import path from 'node:path';
import {PassThrough} from 'node:stream';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import * as api from '../packages/physicalai_detection/index.mjs';
import {evaluate, PINS, publishPreparedPrediction, ROOT} from '../packages/physicalai_detection/index.mjs';

const MiB = 1024 * 1024;
const sha256 = data => createHash('sha256').update(data).digest('hex');
const scope = {
  dataset_id:'synthetic-d1-detection-fixture', dataset_revision:'1.0.0', site_id:'synthetic-d1-site',
  scene_id:'synthetic-d1-scene', session_id:'synthetic-d1-session',
};
const generated = path.join(ROOT, 'reports', 'generated');
const budgetLock = path.join(generated, '.physicalai-budget-lock');
const hasGrants = typeof api.sealBundle === 'function';
const requiresGrants = {skip: hasGrants ? false : 'NOT_RUN: requires AI-03A phase grants and sealBundle'};
const windowsPublication = {
  skip: process.platform !== 'win32' || !process.env.SystemRoot
    ? 'NOT_RUN: baseline publication requires Windows Directory.Move' : false,
};

function workspace(t) {
  fs.mkdirSync(generated, {recursive:true});
  const directory = fs.mkdtempSync(path.join(generated, 'ai03-qa-'));
  t.after(() => fs.rmSync(directory, {recursive:true, force:true, maxRetries:3}));
  return directory;
}

function integrity(bytes, recordCount) {
  return {status:'VERIFIED', size_bytes:bytes.length, record_count:recordCount, sha256:sha256(bytes)};
}

function fixtureBundle(directory, marker = 'run-manifest.json', evidenceClass = 'SYNTHETIC_FIXTURE',
  selection = 'FIXTURE') {
  fs.mkdirSync(path.join(directory, 'shards'), {recursive:true});
  const camera = 'camera_0361';
  const relative = 'shards/camera_0361-000.jsonl';
  fs.writeFileSync(path.join(directory, relative), '');
  const coverage = Buffer.from(JSON.stringify({
    schema_version:'1.0.0', dataset_scope:scope, camera_id:camera, source_frame_index:0,
    timestamp:{status:'AVAILABLE', source:'PRESENTATION_TIMESTAMP', ticks:0,
      timebase:{numerator:1, denominator:15360, unit:'second'}},
    status:'PROCESSED_EMPTY', prediction_count:0, prediction_ids_sha256:sha256(''), reason:null,
  }) + '\n');
  fs.writeFileSync(path.join(directory, 'coverage.jsonl'), coverage);
  const pins = Object.fromEntries(['protocol', 'producer', 'source_policy', 'manifest', 'model']
    .map(key => [`${key}_sha256`, PINS[`${key}_sha256`]]));
  const manifest = Buffer.from(JSON.stringify({
    schema_version:'1.0.0', status:'COMPLETE', evidence_class:evidenceClass, dataset_scope:scope,
    selection:{kind:selection, camera_ids:[camera], start:0, end_exclusive:1, stride:1},
    ...pins,
    coverage:{relative_path:'coverage.jsonl', integrity:integrity(coverage, 1)},
    shards:[{
      schema_version:'1.2.0', artifact_id:'synthetic:ai03:empty-shard',
      record_schema_id:'https://smartstore.local/schemas/prediction-record-1.2.0.schema.json',
      record_schema_version:'1.2.0', record_type:'DETECTION', data_mode:'PREDICTED',
      dataset_scope:scope, media_type:'application/x-ndjson', relative_path:relative,
      artifact_status:'COMPLETE', integrity:integrity(Buffer.alloc(0), 0),
      producer:{producer_id:'synthetic:deterministic-stub', kind:'FIXTURE',
        revision_status:'KNOWN', revision:'1.0.0', artifact_status:'NOT_APPLICABLE',
        license_status:'NOT_APPLICABLE'},
      write_policy:{partial_write_handling:'TEMPORARY_FILE_THEN_ATOMIC_RENAME',
        ordering:'SOURCE_FRAME_THEN_RECORD_ID'},
    }],
  }) + '\n');
  fs.writeFileSync(path.join(directory, marker), manifest);
  return sha256(manifest);
}

function watchEvaluationInputs(t, files) {
  const accesses = [];
  function key(file) {
    if (file instanceof URL) file = fileURLToPath(file);
    if (Buffer.isBuffer(file)) file = file.toString();
    if (typeof file !== 'string') return null;
    const absolute = path.resolve(file);
    return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
  }
  const guarded = new Map(files.map(file => [key(file), path.basename(file)]));
  function watch(target, name, operation = name) {
    const original = target[name];
    t.mock.method(target, name, function (file, ...args) {
      const input = guarded.get(key(file));
      if (input) accesses.push({operation, input});
      return original.call(this, file, ...args);
    });
  }
  watch(fs.realpath, 'native', 'realpath.native');
  watch(fs.realpathSync, 'native', 'realpathSync.native');
  for (const name of ['lstat', 'realpath', 'stat', 'open', 'readFile']) {
    watch(fs.promises, name, `promises.${name}`);
    watch(fs, name);
    watch(fs, `${name}Sync`);
  }
  watch(fs, 'existsSync');
  watch(fs, 'createReadStream');
  return accesses;
}

function evaluationFixture(t, {claimedFull = false} = {}) {
  const directory = workspace(t);
  const bundleDirectory = path.join(directory, 'synthetic-predictions');
  // Keep all canaries in the inventory reached by aggregate resource accounting.
  const inputs = fs.mkdtempSync(path.join(directory, 'ai03-inputs-'));
  const gtPath = path.join(inputs, 'synthetic-gt.json');
  const availabilityPath = path.join(inputs, 'synthetic-availability.jsonl');
  const outputDirectory = path.join(directory, 'evaluation');
  const manifestDigest = claimedFull
    ? fixtureBundle(bundleDirectory, 'run-manifest.json', 'MODEL_PREDICTION', 'FULL')
    : fixtureBundle(bundleDirectory);
  const guarded = [gtPath, `${gtPath}.manifest.json`, availabilityPath, `${availabilityPath}.manifest.json`];
  for (const file of guarded) fs.writeFileSync(file, 'synthetic evaluation input canary\n');
  const relative = path.relative(generated, inputs);
  assert.ok(relative && !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..',
    'HARNESS: canaries must be below the resource accounting root');
  return {directory, manifestDigest, accesses:watchEvaluationInputs(t, guarded),
    options:{bundleDirectory, gtPath, availabilityPath, outputDirectory, tempDirectory:directory}};
}

function installWorker(t, {deferClose = false} = {}) {
  const child = new EventEmitter();
  for (const stream of ['stdin', 'stdout', 'stderr']) child[stream] = new PassThrough();
  child.exitCode = null;
  child.signalCode = null;
  const state = {requests:[], signals:[]};
  child.stdin.on('data', data => state.requests.push(JSON.parse(data)));
  function finish() {
    state.scratchAtClose = fs.existsSync(state.scratch);
    child.stderr.end();
    child.emit('close', null, child.signalCode);
  }
  child.kill = signal => {
    state.signals.push(signal);
    child.signalCode = signal;
    child.stdout.end();
    child.emit('kill-requested', signal);
    if (!deferClose) queueMicrotask(finish);
    return true;
  };
  t.mock.method(childProcess, 'spawn', (_exe, args, options) => {
    if (hasGrants) {
      assert.deepEqual(args.slice(0, 2), ['-B', '-c']);
      assert.match(args[2], /authorized_worker_main/);
      state.owner = options.env.SMARTSTORE_PHYSICALAI_BUDGET_OWNER;
    } else {
      assert.deepEqual(args, ['-B', '-m', 'packages.physicalai_detection.worker']);
    }
    assert.equal(state.scratch, undefined, 'single worker per evaluation');
    state.scratch = options.env.SQLITE_TMPDIR;
    assert.ok(fs.existsSync(state.scratch));
    fs.writeFileSync(path.join(state.scratch, 'synthetic-worker-sentinel'), 'synthetic');
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return {child, state, finish};
}

function assertRejectedSession(fixture, state) {
  assert.deepEqual(state.requests, [{
    mode:'ADMIT_PREDICTIONS', bundle_directory:fixture.options.bundleDirectory,
    temp_directory:state.scratch, authorization:null, manifest_sha256:fixture.manifestDigest,
  }]);
  assert.equal(fs.existsSync(fixture.options.outputDirectory), false);
  assert.equal(fs.existsSync(state.scratch), false);
  assert.deepEqual(fixture.accesses, [], 'PRODUCTION: GT or availability I/O before prediction admission');
}

const pendingGates = [
  ['D separate synthetic availability with wrong checksum is denied',
    'model-free production admission for separate availability with a valid control and an independent checksum pin'],
  ['D separate synthetic availability with wrong scope is denied',
    'model-free production admission for separate availability with valid checksums and a scope check'],
];
for (const [name, dependency] of pendingGates) {
  test(name, {skip:`NOT_RUN: requires ${dependency}`});
}

function forbidProcess(t) {
  for (const method of ['spawn', 'spawnSync']) {
    t.mock.method(childProcess, method, () => assert.fail(`unexpected ${method} past grant gate`));
  }
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
}

function phasePin(t, phase, digest) {
  const name = `SMARTSTORE_NVIDIA_DETECTION_${phase}_AUTHORIZATION_SHA256`;
  const previous = process.env[name];
  if (digest === undefined) delete process.env[name];
  else process.env[name] = digest;
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}

function writeGrant(t, directory, phase, fields) {
  const file = path.join(directory, 'synthetic-grant.json');
  const bytes = Buffer.from(JSON.stringify({schema_version:'1.0.0', phase, ...fields}) + '\n');
  fs.writeFileSync(file, bytes);
  phasePin(t, phase, sha256(bytes));
  return {file, digest:sha256(bytes)};
}

test('A a phase-pinned SMOKE grant cannot authorize FULL production', requiresGrants, async t => {
  const directory = workspace(t);
  const outputDirectory = path.join(directory, 'synthetic-full');
  forbidProcess(t);
  const grant = writeGrant(t, directory, 'SMOKE', {bundle_directory:outputDirectory, execution:{}});
  // Even placing the same digest in the FULL slot cannot change the JSON phase.
  phasePin(t, 'FULL', grant.digest);
  await assert.rejects(api.produce({outputDirectory, selectionKind:'FULL', authorization:grant.file}),
    {message:'AUTHORIZATION_PHASE'});
  assert.equal(fs.existsSync(outputDirectory), false);
});

test('A changing pinned grant bytes denies production before a worker starts', requiresGrants, async t => {
  const directory = workspace(t);
  const outputDirectory = path.join(directory, 'synthetic-smoke');
  forbidProcess(t);
  const grant = writeGrant(t, directory, 'SMOKE', {bundle_directory:outputDirectory, execution:{}});
  fs.appendFileSync(grant.file, ' ');
  await assert.rejects(api.produce({outputDirectory, selectionKind:'SMOKE', authorization:grant.file}),
    {message:'NVIDIA_STAGE_D2_AUTHORIZATION_DIGEST'});
  assert.equal(fs.existsSync(outputDirectory), false);
});

test('A scoring without separate authorization rejects before worker or GT access',
  requiresGrants, async t => {
    const fixture = evaluationFixture(t, {claimedFull:true});
    forbidProcess(t);
    const grant = writeGrant(t, fixture.directory, 'SEAL', {full_receipt:{}});
    phasePin(t, 'SCORING');
    await assert.rejects(evaluate({...fixture.options, authorization:grant.file}),
      {message:'NVIDIA_EXECUTION_REQUIRES_SEPARATE_STAGE_D2_AUTHORIZATION'});
    assert.equal(fs.existsSync(fixture.options.outputDirectory), false);
  assert.deepEqual(fixture.accesses, [], 'PRODUCTION: GT or availability I/O before scoring authorization');
  });

test('A trusted synthetic publication cannot relabel a schema-valid fixture as MODEL_PREDICTION',
  windowsPublication, async t => {
    const directory = workspace(t);
    const outputDirectory = path.join(directory, 'claimed-model-output');
    let prepared = false;
    await assert.rejects(publishPreparedPrediction({
      outputDirectory,
      prepare({bundleDirectory}) {
        prepared = true;
        fixtureBundle(bundleDirectory, 'run-manifest.pending.json', 'MODEL_PREDICTION');
      },
    }), /PREPARED_EVIDENCE_CLASS/);
    assert.equal(prepared, true);
    assert.equal(fs.existsSync(outputDirectory), false);
  });

for (const [group, fault] of [['A', 'digest'], ['D', 'scope']]) {
  test(`${group} wrong ${fault} in prediction proof forbids GT and availability metadata and reads`,
    {timeout:5000}, async t => {
      const fixture = evaluationFixture(t);
      const {child, state} = installWorker(t);
      const requested = once(child.stdin, 'data');
      const attempt = assert.rejects(evaluate(fixture.options), /PREDICTION_ADMISSION_BINDING/);
      await Promise.race([requested, attempt.then(() => assert.fail('worker request not sent'))]);
      child.stdout.write(JSON.stringify({
        status:'PREDICTIONS_ADMITTED', challenge:'1'.repeat(32),
        manifest_sha256:fault === 'digest' ? sha256('other synthetic bundle') : fixture.manifestDigest,
        dataset_scope:fault === 'scope' ? {...scope, site_id:'synthetic-other-site'} : scope,
      }) + '\n');
      await attempt;
      assertRejectedSession(fixture, state);
    });
}

test('B failed publication retains bounded evidence and omits a diagnostic one byte over its cap',
  windowsPublication, async t => {
    const directory = workspace(t);
    const outputDirectory = path.join(directory, 'failed-prediction');
    let stage;
    await assert.rejects(publishPreparedPrediction({
      outputDirectory,
      prepare({stageDirectory, bundleDirectory}) {
        stage = stageDirectory;
        fs.mkdirSync(bundleDirectory);
        fs.writeFileSync(path.join(bundleDirectory, 'coverage.jsonl.partial'), '');
        fs.truncateSync(path.join(bundleDirectory, 'coverage.jsonl.partial'), 4 * MiB + 1);
        fs.writeFileSync(path.join(stage, 'checkpoint.jsonl'), 'synthetic checkpoint\n');
        fs.writeFileSync(path.join(bundleDirectory, 'run-manifest.pending.json'), 'synthetic marker');
        throw new Error('synthetic preparation interrupted');
      },
    }), /synthetic preparation interrupted; PREDICTION_FAILURE_EVIDENCE PARTIAL/);
    const bundle = path.join(stage, 'bundle');
    assert.deepEqual(fs.readdirSync(bundle), ['FAILED.json']);
    assert.deepEqual(fs.readdirSync(stage).sort(), ['bundle', 'checkpoint.jsonl', 'failure-evidence.json']);
    const failurePath = path.join(stage, 'failure-evidence.json');
    const summary = JSON.parse(fs.readFileSync(failurePath));
    assert.equal(summary.status, 'FAILED');
    assert.deepEqual(summary.omitted, {markers:1, unexpected:0, budget:1});
    const retained = fs.statSync(path.join(stage, 'checkpoint.jsonl')).size;
    assert.equal(summary.retained_bytes, retained);
    assert.ok(retained + fs.statSync(failurePath).size + fs.statSync(path.join(bundle, 'FAILED.json')).size <= 65536);
    assert.equal(fs.existsSync(outputDirectory), false);
    assert.deepEqual(fs.readdirSync(directory), [path.basename(stage)]);
  });

test('C worker deadline kills a stalled worker and waits for close before scratch cleanup',
  {timeout:5000}, async t => {
    const fixture = evaluationFixture(t);
    const {child, state, finish} = installWorker(t, {deferClose:true});
    const realSetTimeout = globalThis.setTimeout;
    let expire;
    t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => {
      if (delay !== 300000) return realSetTimeout(callback, delay, ...args);
      expire = callback;
      return realSetTimeout(() => assert.fail('test did not drive worker deadline'), delay).unref();
    });
    const requested = once(child.stdin, 'data');
    const attempt = assert.rejects(evaluate(fixture.options), /WORKER_TIMEOUT/);
    await Promise.race([requested, attempt.then(() => assert.fail('worker request not sent'))]);
    assert.equal(typeof expire, 'function');
    let settled = false;
    void attempt.then(() => { settled = true; }, () => { settled = true; });
    try {
      expire();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(settled, false);
      assert.equal(fs.existsSync(state.scratch), true);
    } finally {
      finish();
    }
    await attempt;
    assert.deepEqual(state.signals, ['SIGKILL']);
    assert.equal(state.scratchAtClose, true);
    assert.equal(child.stdin.destroyed, true);
    assertRejectedSession(fixture, state);
  });

test('B shared aggregate budget blocks a second invocation until the first worker closes',
  {...requiresGrants, timeout:5000}, async t => {
    const first = evaluationFixture(t);
    const secondDirectory = path.join(first.directory, 'second');
    fs.mkdirSync(secondDirectory);
    const secondBundle = path.join(secondDirectory, 'predictions');
    fixtureBundle(secondBundle);
    const {child, state, finish} = installWorker(t, {deferClose:true});
    const request = once(child.stdin, 'data');
    const killed = once(child, 'kill-requested');
    const attempt = assert.rejects(evaluate(first.options), /PREDICTION_ADMISSION_BINDING/);
    await Promise.race([request, attempt.then(() => assert.fail('first worker request not sent'))]);
    try {
      assert.match(state.owner, /^[a-f0-9]{64}$/);
      const marker = path.join(budgetLock, `owner-${state.owner}`);
      assert.equal(fs.statSync(marker).size, 0);
      await assert.rejects(evaluate({
        ...first.options, bundleDirectory:secondBundle, tempDirectory:secondDirectory,
        outputDirectory:path.join(secondDirectory, 'evaluation'),
      }), {message:'PHYSICALAI_RESOURCE_BUDGET_BUSY'});
      assert.equal(fs.statSync(marker).size, 0);
      assert.deepEqual(fs.readdirSync(secondDirectory), ['predictions']);
      child.stdout.write('{}\n');
      assert.deepEqual(await killed, ['SIGKILL']);
      assert.ok(fs.existsSync(state.scratch));
      assert.ok(fs.existsSync(budgetLock));
    } finally {
      // Also unblock the first worker if a contention assertion fails.
      if (!child.signalCode) child.stdout.end('{}\n');
      await killed;
      finish();
      await attempt;
    }
    assertRejectedSession(first, state);
    assert.equal(fs.existsSync(budgetLock), false);
  });
