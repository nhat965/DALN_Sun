import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import path from 'node:path';
import {PassThrough} from 'node:stream';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SCRATCH = path.join(ROOT, 'reports', 'generated', 'm5-qa-02');
const PY_TEST = path.join(ROOT, 'tests', 'python', 'test_ai02_acceptance.py');
const INSTRUMENTED_WORKER = [
  'import runpy, sys',
  'from pathlib import Path',
  'from packages.physicalai_detection import authority, worker',
  'worker.main = authority.authorized_worker_main',
  'script, directory, scenario, gt = sys.argv[1:]',
  'harness = runpy.run_path(script)',
  'raise SystemExit(harness["instrument_worker"](scenario, Path(directory), Path(gt)))',
].join('\n');
const LIMIT = 64 * 1024 * 1024;
const originalSpawn = childProcess.spawn;
const originalSpawnSync = childProcess.spawnSync;
const originalTimeout = globalThis.setTimeout;
const python = process.env.SMARTSTORE_PYTHON;
const api = await import('../packages/physicalai_detection/index.mjs');
const windowsRequired = (process.platform !== 'win32' || !process.env.SystemRoot) &&
  'NOT_RUN: candidate publication uses Windows Directory.Move';
const pythonRequired = !python && 'NOT_RUN: SMARTSTORE_PYTHON must point to canonical Python';
const integration = {skip: windowsRequired || pythonRequired};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));

let suite, active, move;

function bytesBelow(root) {
  let bytes = 0;
  for (const entry of fs.readdirSync(root, {withFileTypes:true})) {
    const target = path.join(root, entry.name);
    assert.ok(!entry.isSymbolicLink());
    bytes += entry.isDirectory() ? bytesBelow(target) : fs.statSync(target).size;
  }
  return bytes;
}

function pythonEnv(directory) {
  return {...process.env, PYTHONPATH:ROOT, PYTHONDONTWRITEBYTECODE:'1',
    TMP:directory, TEMP:directory, TMPDIR:directory};
}

function pythonTool(...args) {
  try {
    return childProcess.execFileSync(python, ['-B', PY_TEST, ...args], {
      cwd:ROOT, env:pythonEnv(suite), encoding:'utf8', timeout:30000, maxBuffer:65536,
    }).trim();
  } catch (error) {
    throw new Error(`HARNESS: Python ${args[0]} command failed: ${error.message}`, {cause:error});
  }
}

before(() => {
  assert.equal(process.env.SMARTSTORE_NVIDIA_DETECTION_EXECUTION, undefined);
  if (integration.skip) return;
  for (const name of ['evaluate', 'validateBundle', 'publishPreparedPrediction']) {
    assert.equal(typeof api[name], 'function', `PRODUCTION: missing public entrypoint ${name}`);
  }
  api.safePath(SCRATCH, false);
  fs.mkdirSync(SCRATCH, {recursive:true});
  assert.ok(bytesBelow(SCRATCH) < LIMIT);
  suite = fs.mkdtempSync(path.join(SCRATCH, 'node-'));
  childProcess.spawn = function (executable, args, options) {
    assert.ok(active, 'HARNESS: evaluation worker must have a test case');
    assert.equal(executable, python, 'HARNESS: unexpected worker executable');
    assert.equal(args?.[0], '-B', 'HARNESS: unexpected worker launcher');
    assert.equal(args[1], '-c', 'HARNESS: expected the authorized evaluation worker launcher');
    assert.ok(options.env.SQLITE_TMPDIR, 'HARNESS: worker scratch path missing');
    const c = active;
    c.workers++;
    c.events.push('SPAWN');
    const launched = originalSpawn.call(this, executable,
      ['-B', '-c', INSTRUMENTED_WORKER, PY_TEST, c.directory, c.scenario, c.gt],
      {...options, env:{...options.env, PYTHONPATH:ROOT}});
    c.workerScratch = options.env.SQLITE_TMPDIR;
    if (c.onProof) {
      const stdout = launched.stdout;
      const stalled = new PassThrough();
      launched.stdout = stalled;
      stdout.once('data', c.onProof);
      launched.once('close', () => stalled.end());
    }
    if (c.scenario === 'gt-deadline') {
      const end = launched.stdin.end;
      launched.stdin.end = function (chunk, ...args) {
        if (Buffer.isBuffer(chunk) || typeof chunk === 'string') c.events.push('CONTINUATION_SENT');
        return end.call(this, chunk, ...args);
      };
    }
    launched.once('close', () => {
      c.closed = true;
      if (c.onProof || c.scenario === 'gt-deadline') {
        c.scratchAtExit = fs.existsSync(c.workerScratch);
      }
    });
    return launched;
  };
  childProcess.spawnSync = function (executable, args, options) {
    if (move && options?.env?.SMARTSTORE_MOVE_TO === move.destination) {
      move.calls++;
      const stage = options.env.SMARTSTORE_MOVE_FROM;
      assert.ok(path.relative(suite, stage).startsWith(path.basename(move.caseDir) + path.sep));
      assert.deepEqual(fs.readdirSync(stage).sort(),
        ['evaluation-manifest.json', 'results.json', 'scalar-results.jsonl']);
      assert.equal(json(path.join(stage, 'evaluation-manifest.json')).status, 'COMPLETE');
      assert.ok(!fs.existsSync(move.destination));
      if (move.collision) {
        fs.mkdirSync(move.destination);
        fs.writeFileSync(path.join(move.destination, 'owner.txt'), 'other invocation');
      }
      const result = originalSpawnSync.call(this, executable, args, options);
      if (!move.collision) {
        assert.equal(result.status, 0);
        assert.ok(!fs.existsSync(stage));
        assert.deepEqual(fs.readdirSync(move.destination).sort(),
          ['evaluation-manifest.json', 'results.json', 'scalar-results.jsonl']);
      }
      return result;
    }
    return originalSpawnSync.call(this, executable, args, options);
  };
  syncBuiltinESMExports();
});

after(() => {
  childProcess.spawn = originalSpawn;
  childProcess.spawnSync = originalSpawnSync;
  syncBuiltinESMExports();
  globalThis.setTimeout = originalTimeout;
  if (suite) {
    try { assert.ok(bytesBelow(SCRATCH) <= LIMIT); }
    finally { fs.rmSync(suite, {recursive:true}); }
  }
});

function fixture(scenario) {
  const directory = fs.mkdtempSync(path.join(suite, 'case-'));
  const generated = JSON.parse(pythonTool('fixture', directory));
  const c = {directory, scenario, gt:generated.gt, bundle:generated.bundle,
    destination:path.join(directory, 'published'), workers:0, events:[],
    trace:path.join(directory, scenario + '.trace')};
  return c;
}

function trace(c) {
  return fs.existsSync(c.trace) ? fs.readFileSync(c.trace, 'utf8').trim().split(/\r?\n/) : [];
}

async function watchGroundTruth(t, c, operation) {
  const watches = [];
  c.gtAccesses = [];
  for (const [target, names] of [
    [fs, ['openSync', 'readFileSync', 'createReadStream', 'statSync', 'lstatSync', 'existsSync']],
    [fs.promises, ['stat', 'lstat', 'realpath', 'open', 'readFile']],
  ]) {
    for (const name of names) {
      const original = target[name];
      const watch = t.mock.method(target, name, function (file, ...args) {
        if (file === c.gt) {
          const admitted = trace(c).includes('ADMITTED');
          c.gtAccesses.push({name, admitted});
          assert.ok(admitted, 'PRODUCTION: Node accessed GT before Python admission');
          if (['openSync', 'readFileSync', 'createReadStream', 'open', 'readFile'].includes(name)) {
            c.events.push('NODE_GT_READ');
          }
        }
        return original.call(this, file, ...args);
      });
      watches.push(watch.mock);
    }
  }
  try {
    return await operation();
  } finally {
    for (const watch of watches.reverse()) watch.restore();
  }
}

async function evaluate(c, options = {}) {
  // Node starts the worker only after its own prediction scan.
  active = c;
  try {
    return await api.evaluate({bundleDirectory:c.bundle, gtPath:c.gt,
      outputDirectory:c.destination, tempDirectory:c.directory, ...options});
  } finally {
    if (active === c) active = undefined;
  }
}

function expectAbsent(c) {
  assert.ok(!fs.existsSync(c.destination));
  assert.ok(bytesBelow(SCRATCH) <= LIMIT);
}

function corrupt(c) {
  const manifest = json(path.join(c.bundle, 'run-manifest.json'));
  const member = manifest.shards.find(item => item.integrity.record_count > 0);
  const file = path.join(c.bundle, member.relative_path);
  fs.appendFileSync(file, '\n');
  assert.equal(fs.statSync(file).size, member.integrity.size_bytes + 1);
}

function prepareSameSizeMutation(c) {
  const manifestPath = path.join(c.bundle, 'run-manifest.json');
  const manifest = json(manifestPath);
  const shard = manifest.shards.find(item => item.integrity.record_count > 0);
  assert.equal(shard.relative_path, 'shards/camera_0361-000.jsonl');
  const file = path.join(c.bundle, shard.relative_path);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  assert.equal(lines.at(-1), '');
  const last = lines.at(-2);

  // The Python worker replaces this box with [5,0,15,10]. Keep the original
  // coordinates but use integer spellings so both encodings have the same size.
  const normalized = last.replace('"values":[0.0,0.0,10.0,10.0]', '"values":[0,0,10,10]');
  assert.notEqual(normalized, last);
  assert.deepEqual(JSON.parse(normalized), JSON.parse(last));
  lines[lines.length - 2] = normalized;
  const bytes = Buffer.from(lines.join('\n'));
  Object.assign(shard.integrity, {size_bytes:bytes.length, sha256:sha(bytes)});
  fs.writeFileSync(file, bytes);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest) + '\n');
  return {file, size:bytes.length, digest:shard.integrity.sha256};
}

function publication(c, response) {
  const marker = json(path.join(c.destination, 'evaluation-manifest.json'));
  const reportBytes = fs.readFileSync(path.join(c.destination, 'results.json'));
  const scalarBytes = fs.readFileSync(path.join(c.destination, 'scalar-results.jsonl'));
  const report = JSON.parse(reportBytes);
  const scalars = scalarBytes.toString('utf8').trimEnd().split('\n').map(JSON.parse);
  assert.deepEqual(marker, {status:'COMPLETE', ...response,
    results_sha256:sha(reportBytes), scalar_sha256:sha(scalarBytes)});
  assert.equal(report.semantic_sha256, response.semantic_sha256);
  assert.equal(report.semantic_sha256,
    pythonTool('semantic', c.directory, path.join(c.destination, 'results.json')));
  assert.equal(report.input_bundle_byte_sha256, sha(fs.readFileSync(path.join(c.bundle, 'run-manifest.json'))));
  assert.equal(report.provenance.gt_sha256, sha(fs.readFileSync(c.gt)));
  assert.equal(report.scientific_evaluation, 'NOT_EVALUATED');
  assert.deepEqual(report.results.eligible_images_by_camera, {'0':1, '1':1});
  const policies = ['B_IMAGE_CLIPPED', 'A_RAW_GT_SAME_PREDICTIONS'];
  const scopes = [['POOLED', 'None', 2], ['CAMERA', 0, 1], ['CAMERA', 1, 1], ['MACRO', 'None', 2]];
  const metrics = ['precision', 'recall', 'f1', 'ap50', 'ap50_95'];
  assert.equal(scalars.length, 40);
  assert.equal(response.scalar_count, 40);
  assert.deepEqual(scalars.map(s => [s.evaluation_id, s.sample_count]),
    policies.flatMap(policy => scopes.flatMap(([scope, camera, count]) =>
      metrics.map(metric => ['detection:' + [policy, scope, camera, metric].join(':'), count]))));
  for (const policy of policies) {
    const actual = report.results.policies[policy];
    const counts = ['GT', 'predictions', 'TP', 'FP', 'FN'];
    assert.deepEqual(counts.map(k => actual.per_camera['0'].counts[k]), [1,1,1,0,0]);
    assert.deepEqual(counts.map(k => actual.per_camera['1'].counts[k]), [9,0,0,0,9]);
    assert.deepEqual(counts.map(k => actual.pooled.counts[k]), [10,1,1,0,9]);
    assert.ok(Math.abs(actual.pooled.metrics.ap50.value - 11 / 101) < 1e-14);
    assert.equal(actual.macro.ap50.value, .5);
    assert.equal(actual.per_camera['1'].metrics.precision.value, null);
  }
  for (const row of scalars) {
    assert.equal(row.detection_context.semantic_sha256, response.semantic_sha256);
    assert.equal(row.prediction_artifact.sha256, report.input_bundle_byte_sha256);
    assert.equal(row.ground_truth_artifact.sha256, report.provenance.gt_sha256);
    const [, policy, scope, camera, name] = row.evaluation_id.split(':');
    const data = report.results.policies[policy];
    const block = scope === 'CAMERA' ? data.per_camera[camera] : data.pooled;
    const metric = scope === 'MACRO' ? data.macro[name] : block.metrics[name];
    assert.deepEqual(row.detection_context.counts, block.counts);
    assert.equal(row.status, metric.status);
    if (metric.value === null) {
      assert.ok(!Object.hasOwn(row, 'value') && row.reason);
    } else {
      assert.equal(row.value, metric.value);
    }
  }
}


function rejectPrepared(c) {
  const prepared = {stage:undefined, calls:0};
  const run = () => api.publishPreparedPrediction({
    outputDirectory:c.destination,
    prepare({stageDirectory, bundleDirectory}) {
      prepared.calls++;
      prepared.stage = stageDirectory;
      assert.equal(path.dirname(stageDirectory), c.directory);
      assert.equal(path.dirname(bundleDirectory), stageDirectory);
      assert.ok(!fs.existsSync(c.destination));
      fs.cpSync(c.bundle, bundleDirectory, {recursive:true, errorOnExist:true, force:false});
      const manifest = path.join(bundleDirectory, 'run-manifest.json');
      const pending = path.join(bundleDirectory, 'run-manifest.pending.json');
      fs.renameSync(manifest, pending);
      const receipt = {status:'PREPARED', manifest_sha256:sha(fs.readFileSync(pending)),
        images:6, records:3, shards:2};
      const shard = json(pending).shards.find(s => s.integrity.record_count > 0);
      // The worker has produced the correct proof, but its staged bytes change before Node accepts it.
      fs.appendFileSync(path.join(bundleDirectory, shard.relative_path), '\n');
      return receipt;
    },
  });
  return {prepared, run};
}

test('AI-R01 / PUB-1 Node rejects after PREPARED and retains only bounded diagnostics',
  integration, async () => {
    const c = fixture('prepared-reject');
    const attempt = rejectPrepared(c);
    await assert.rejects(attempt.run(), /ARTIFACT_SIZE|JSONL_INTEGRITY/);
    assert.equal(attempt.prepared.calls, 1);
    const stage = attempt.prepared.stage;
    const summary = json(path.join(stage, 'failure-evidence.json'));
    assert.equal(summary.status, 'FAILED');
    assert.ok(summary.reason.length <= 1000);
    assert.ok(bytesBelow(stage) <= LIMIT);
    for (const marker of ['run-manifest.json','run-manifest.pending.json']) {
      assert.ok(!fs.existsSync(path.join(stage, 'bundle', marker)));
    }
    assert.ok(!fs.readdirSync(c.directory).some(name => name.startsWith('.physicalai-reservation-')));
    expectAbsent(c);
  });

test('AI-R01 retention failure discards unverified staging and keeps only a bounded fallback',
  integration, async t => {
    const c = fixture('retention-failure');
    const attempt = rejectPrepared(c);
    const write = fs.writeFileSync;
    let injected = false;
    t.mock.method(fs, 'writeFileSync', function (file, ...args) {
      if (attempt.prepared.stage && file === path.join(attempt.prepared.stage, 'failure-evidence.json')) {
        injected = true;
        throw Object.assign(new Error('synthetic retention write failure'), {code:'EIO'});
      }
      return write.call(this, file, ...args);
    });
    await assert.rejects(attempt.run(), error =>
      /ARTIFACT_SIZE|JSONL_INTEGRITY/.test(error.message) &&
      /INCOMPLETE.*synthetic retention write failure/s.test(error.message));
    assert.equal(attempt.prepared.calls, 1);
    assert.ok(injected, 'fault must hit original retention summary write');
    assert.ok(!fs.existsSync(attempt.prepared.stage), 'failed retention left the original stage');
    const remaining = fs.readdirSync(c.directory).filter(name => name.startsWith('.physicalai-'));
    assert.equal(remaining.length, 1);
    assert.ok(remaining[0].startsWith('.physicalai-stage-'));
    const fallback = path.join(c.directory, remaining[0]);
    assert.deepEqual(fs.readdirSync(fallback), ['failure-evidence.json']);
    const summary = json(path.join(fallback, 'failure-evidence.json'));
    assert.equal(summary.retention, 'INCOMPLETE');
    assert.equal(summary.status, 'FAILED');
    assert.equal(summary.staging_cleanup_failed, false);
    assert.match(summary.reason, /ARTIFACT_SIZE|JSONL_INTEGRITY/);
    assert.match(summary.retention_error, /synthetic retention write failure/);
    assert.ok(summary.reason.length <= 1000 && summary.retention_error.length <= 1000);
    expectAbsent(c);
  });

test('PUB-1 publication is atomic and never replaces a late-arriving directory', integration, async () => {
  for (const collision of [false, true]) {
    const c = fixture('atomic');
    move = {caseDir:c.directory, destination:c.destination, collision, calls:0};
    try {
      if (collision) {
        await assert.rejects(evaluate(c), /FRESH_OUTPUT_REQUIRED/);
        assert.deepEqual(fs.readdirSync(c.destination), ['owner.txt']);
        assert.equal(fs.readFileSync(path.join(c.destination, 'owner.txt'), 'utf8'), 'other invocation');
      } else {
        publication(c, await evaluate(c));
      }
      assert.ok(trace(c).includes('PREPARED'));
      assert.equal(move.calls, 1);
    } finally { move = undefined; }
  }
});

test('PUB-2 public reader rejects partial, failed and corrupt bundles', integration, async () => {
  for (const kind of ['partial','failed','failed-coverage','corrupt']) {
    const c = fixture(kind);
    const manifest = path.join(c.bundle, 'run-manifest.json');
    if (kind === 'partial') fs.renameSync(manifest, path.join(c.bundle, 'run-manifest.pending.json'));
    if (kind === 'failed') {
      fs.unlinkSync(manifest);
      fs.writeFileSync(path.join(c.bundle, 'FAILED.json'), '{"status":"FAILED"}\n');
    }
    if (kind === 'failed-coverage') {
      const run = json(manifest);
      const file = path.join(c.bundle, 'coverage.jsonl');
      const rows = fs.readFileSync(file, 'utf8').trimEnd().split('\n').map(JSON.parse);
      Object.assign(rows.at(-1), {status:'FAILED', reason:'synthetic failure'});
      const bytes = Buffer.from(rows.map(row => JSON.stringify(row) + '\n').join(''));
      fs.writeFileSync(file, bytes);
      Object.assign(run.coverage.integrity, {sha256:sha(bytes), size_bytes:bytes.length});
      fs.writeFileSync(manifest, JSON.stringify(run) + '\n');
    }
    if (kind === 'corrupt') corrupt(c);
    const error = {
      partial: /PATH_MISSING|UNEXPECTED_RUN_INVENTORY/,
      failed: /PATH_MISSING|INCOMPLETE_RUN/,
      'failed-coverage': /COVERAGE_SCOPE_OR_STATUS|CONTRACT_detection_coverage/,
      corrupt: /ARTIFACT_SIZE|JSONL_INTEGRITY/,
    };
    await assert.rejects(api.validateBundle(c.bundle, {tempDirectory:c.directory}), error[kind]);
    expectAbsent(c);
  }
});

test('ADM-1 both runtimes admit predictions before reading synthetic GT/eligibility', integration, async t => {
  const c = fixture('order');
  await watchGroundTruth(t, c, () => evaluate(c));
  assert.deepEqual(c.events, ['SPAWN', 'NODE_GT_READ']);
  assert.deepEqual(trace(c), ['FIRST_REQUEST', 'ADMITTED', 'CONTINUATION', 'GT_AFTER', 'GT_AFTER', 'PREPARED']);
});

test('ADM-2 rejects mutation before/during admission and preserves the admitted index', integration, async t => {
  const baseline = fixture('baseline');
  const expected = await watchGroundTruth(t, baseline, () => evaluate(baseline));
  for (const phase of ['before-node', 'before-python', 'during-python', 'after']) {
    const c = fixture(phase);
    if (phase === 'before-node') corrupt(c);
    const sameSize = phase === 'during-python' ? prepareSameSizeMutation(c) : undefined;
    if (phase === 'after') {
      assert.deepEqual(await watchGroundTruth(t, c, () => evaluate(c)), expected);
      assert.ok(c.gtAccesses.some(access => access.name === 'createReadStream'));
      const report = json(path.join(c.destination, 'results.json'));
      assert.equal(report.results.policies.B_IMAGE_CLIPPED.pooled.counts.TP, 1);
      assert.notEqual(report.input_bundle_byte_sha256, sha(fs.readFileSync(path.join(c.bundle, 'run-manifest.json'))));
      assert.ok(trace(c).includes('GT_AFTER'));
      continue;
    }
    const expectedError = {
      'before-node': /ARTIFACT_SIZE/,
      'before-python': /PREDICTION_ADMISSION_FAILED.*RUN_MANIFEST_BINDING/s,
      'during-python': /PREDICTION_ADMISSION_FAILED.*ADMISSION_ARTIFACT_CHANGED/s,
    };
    await assert.rejects(watchGroundTruth(t, c, () => evaluate(c)), expectedError[phase]);
    assert.deepEqual(c.gtAccesses, []);
    assert.deepEqual(c.events, phase === 'before-node' ? [] : ['SPAWN']);
    assert.deepEqual(trace(c), phase === 'before-node' ? [] : phase === 'before-python'
      ? ['FIRST_REQUEST'] : ['FIRST_REQUEST', 'MUTATED_DURING_ADMISSION']);
    if (sameSize) {
      const mutated = fs.readFileSync(sameSize.file);
      assert.equal(mutated.length, sameSize.size, 'mutation must preserve shard byte length');
      assert.notEqual(sha(mutated), sameSize.digest, 'mutation must change the shard SHA-256');
    }
    expectAbsent(c);
  }
});

test('AI-R02 rejects camera population errors with valid totals and resealed artifacts', integration, async () => {
  for (const scenario of ['eligible','gt-one','gt-both','pred-one','pred-both']) {
    const c = fixture(scenario);
    await assert.rejects(evaluate(c), scenario === 'eligible' ? /REPORT_CAMERA_POPULATION/ : /REPORT_CAMERA_COUNTS/);
    assert.deepEqual(trace(c).slice(-1), ['PREPARED']);
    expectAbsent(c);
  }
});

test('ADM-1 separate availability artifact', {
  skip:'NOT_RUN: the synthetic contract encodes availability in the GT fixture',
}, () => {});

test('AI-R04 closes the timed-out worker before removing only its SQLite scratch', integration, async () => {
  const c = fixture('stalled-proof');
  const proof = new Promise(resolve => { c.onProof = resolve; });
  const neighbor = fs.mkdtempSync(path.join(suite, '.physicalai-sqlite-neighbor-'));
  const sentinel = path.join(neighbor, 'sentinel');
  const siblingDb = path.join(neighbor, 'neighbor.sqlite');
  fs.writeFileSync(sentinel, 'neighbor');
  childProcess.execFileSync(python, ['-B', '-c',
    'import sqlite3, sys; sqlite3.connect(sys.argv[1]).execute("CREATE TABLE neighbor (id INTEGER)")', siblingDb],
  {cwd:ROOT, env:pythonEnv(suite), timeout:30000});
  const siblingDigest = sha(fs.readFileSync(siblingDb));
  let expire, watchdog;
  try {
    globalThis.setTimeout = (callback, delay, ...args) => {
      if (delay !== 300000) return originalTimeout(callback, delay, ...args);
      expire = () => callback(...args);
      watchdog = originalTimeout(expire, 15000);
      return watchdog;
    };
    const rejection = assert.rejects(evaluate(c, {tempDirectory:suite}), /WORKER_TIMEOUT/);
    // The aggregate lock permits one live worker; preserve another invocation's scratch on disk.
    try {
      await Promise.race([
        proof,
        rejection.then(() => assert.fail('HARNESS: deadline fired before the worker sent its proof')),
      ]);
      assert.deepEqual(trace(c), ['FIRST_REQUEST', 'ADMITTED']);
      assert.ok(fs.existsSync(c.workerScratch));
      expire();
      await rejection;
      assert.ok(c.closed && c.scratchAtExit);
      assert.ok(!fs.existsSync(c.workerScratch));
      assert.equal(sha(fs.readFileSync(siblingDb)), siblingDigest);
    } finally {
      expire?.();
      await rejection;
    }
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'neighbor');
    expectAbsent(c);
  } finally {
    clearTimeout(watchdog);
    globalThis.setTimeout = originalTimeout;
  }
  const retry = fixture('timeout-retry');
  publication(retry, await evaluate(retry, {tempDirectory:suite}));
});


test('AI-R04 deadline at the GT continuation prevents reservation and late worker input',
  integration, async t => {
    const c = fixture('gt-deadline');
    const stat = fs.promises.stat, mkdir = fs.mkdirSync, stream = fs.createReadStream;
    let expire, releaseStat, watchdog;
    let statCalls = 0, fired = false, statResumed = false;
    const effects = [];
    const pendingStat = new Promise(resolve => { releaseStat = resolve; });
    t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => {
      if (delay !== 300000) return originalTimeout(callback, delay, ...args);
      expire = () => {
        fired = true;
        callback(...args);
      };
      return originalTimeout(expire, 15000);
    });
    t.mock.method(fs.promises, 'stat', async function (file, ...args) {
      if (file !== c.gt) return stat.call(this, file, ...args);
      statCalls++;
      assert.ok(trace(c).includes('ADMITTED'));
      assert.equal(typeof expire, 'function', 'evaluation deadline must already be armed');
      const entry = await stat.call(this, file, ...args);
      queueMicrotask(expire);
      // Keep the GT read pending until the caller has observed worker exit and cleanup.
      await pendingStat;
      statResumed = true;
      return entry;
    });
    t.mock.method(fs, 'mkdirSync', function (file, ...args) {
      if (fired && typeof file === 'string' && path.dirname(file) === c.directory &&
          path.basename(file).startsWith('.physicalai-reservation-')) effects.push('RESERVATION');
      return mkdir.call(this, file, ...args);
    });
    t.mock.method(fs, 'createReadStream', function (file, ...args) {
      if (file === c.gt) effects.push('GT_STREAM');
      return stream.call(this, file, ...args);
    });
    const evaluation = evaluate(c);
    const watchdogFailure = new Promise((_, reject) => {
      watchdog = originalTimeout(() => reject(new Error('QA evaluation did not settle')), 20000);
    });
    try {
      await assert.rejects(Promise.race([evaluation, watchdogFailure]), /WORKER_TIMEOUT/);
      assert.equal(statCalls, 1, 'GT stat hook must be reached exactly once');
      assert.ok(fired && c.closed && c.scratchAtExit);
      assert.ok(!fs.existsSync(c.workerScratch), 'scratch survived evaluation rejection');
      assert.equal(statResumed, false, 'evaluation waited for the blocked GT stat');
    } finally {
      clearTimeout(watchdog);
      releaseStat();
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.ok(statResumed);
    assert.deepEqual(effects, [], 'GT streaming or publication reservation ran after timeout');
    assert.ok(!c.events.includes('CONTINUATION_SENT'));
    assert.ok(!trace(c).includes('CONTINUATION'));
    assert.ok(!fs.readdirSync(c.directory).some(name => name.startsWith('.physicalai-')));
    expectAbsent(c);
  });

test('EVAL-1 report, ordered scalars, hashes, counts and replay digest agree', integration, async () => {
  const c = fixture('control');
  const response = await evaluate(c);
  publication(c, response);
  const second = {...c, destination:path.join(c.directory, 'replay')};
  const replay = await evaluate(second);
  publication(second, replay);
  assert.deepEqual(replay, response);
  for (const [scenario, diagnostic] of [
    ['scalar-order', /SCALAR_REPORT_BINDING/],
    ['bad-hash', /JSONL_INTEGRITY/],
    ['semantic', /REPORT_BINDING/],
  ]) {
    const altered = fixture(scenario);
    await assert.rejects(evaluate(altered), diagnostic);
    assert.deepEqual(trace(altered).slice(-1), ['PREPARED']);
    expectAbsent(altered);
  }
});

