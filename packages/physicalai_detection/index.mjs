import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { validateContract } from '../contracts/index.mjs';
import { assertAnnotationAvailability } from '../physicalai_source/index.mjs';
import { validatePhysicalaiScene041Profile } from '../dataset_validation/profiles/physicalai_scene041.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const GENERATED = path.join(ROOT, 'reports', 'generated');
const PRIVATE_PREFIX = '.physicalai-stage-';
const MAX_ARTIFACT = 64 * 1024 * 1024;
const MAX_RESULT = 4 * 1024 * 1024;
const MAX_JSON = 1024 * 1024;
const MAX_REQUEST = 32768;
const MAX_OUTPUT = 2500000000;
const MAX_AGGREGATE = 12000000000n;
const FREE_RESERVE = 1000000000n;
const ALLOCATION_ROOM = 16n * 1024n * 1024n;
const EVALUATION_ROOM = 16 * 1024 * 1024;
const BUDGET_LOCK = path.join(GENERATED, '.physicalai-budget-lock');
const RESOURCE_LOG = 'producer-resources.jsonl';
const MAX_TELEMETRY = MAX_JSON;
const SCRATCH_PREFIX = '.physicalai-scratch-';
const FIXTURE_SCOPE = {
  dataset_id:'synthetic-d1-detection-fixture', dataset_revision:'1.0.0', site_id:'synthetic-d1-site',
  scene_id:'synthetic-d1-scene', session_id:'synthetic-d1-session',
};
const RUN_MANIFEST = 'run-manifest.json';
const RUN_PENDING = 'run-manifest.pending.json';
const EVALUATION_PENDING = 'evaluation.pending.json';
const EVALUATION_MANIFEST = 'evaluation-manifest.json';
const SCALAR_POLICIES = ['B_IMAGE_CLIPPED', 'A_RAW_GT_SAME_PREDICTIONS'];
const SCALAR_METRICS = ['precision', 'recall', 'f1', 'ap50', 'ap50_95'];
const PHASE_IMAGES = Object.freeze({SMOKE:30, FULL:3000});
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const equal = isDeepStrictEqual;
export function requireThat(ok, code) { if (!ok) throw new Error(code); }
export function executionGate(authorization, phase) {
  const pin = process.env[`SMARTSTORE_NVIDIA_DETECTION_${phase}_AUTHORIZATION_SHA256`];
  requireThat(typeof authorization === 'string' && /^[a-f0-9]{64}$/.test(pin ?? ''),
    'NVIDIA_EXECUTION_REQUIRES_SEPARATE_STAGE_D2_AUTHORIZATION');
  const file = safePath(authorization);
  const bytes = readBytes(file, MAX_REQUEST);
  requireThat(sha256(bytes) === pin, 'NVIDIA_STAGE_D2_AUTHORIZATION_DIGEST');
  const grant = parseJson(bytes);
  requireThat(grant?.schema_version === '1.0.0' && grant.phase === phase, 'AUTHORIZATION_PHASE');
  return {token:{path:file, sha256:pin}, grant};
}
export function safePath(value, exists=true) {
  requireThat(typeof value === 'string' && !value.split(/[\\/]/).includes('..'), 'TRAVERSAL');
  const absolute=path.resolve(value);
  let current=absolute;
  while (true) {
    if (fs.existsSync(current) || (()=>{ try{return fs.lstatSync(current).isSymbolicLink();}catch{return false;} })()) {
      requireThat(!fs.lstatSync(current).isSymbolicLink() && fs.realpathSync.native(current).toLowerCase() === current.toLowerCase(),'LINK_FORBIDDEN');
    }
    const parent=path.dirname(current); if(parent===current) break; current=parent;
  }
  if(exists) requireThat(fs.existsSync(absolute),'PATH_MISSING');
  return absolute;
}
export function child(root, relative) {
  requireThat(typeof relative==='string' && /^[A-Za-z0-9_./-]{1,180}$/.test(relative) && relative.split('/').every(p=>p && p!=='.' && p!=='..') && !relative.startsWith('/'),'RELATIVE_PATH_INVALID');
  const result=safePath(path.join(root,relative));
  requireThat(path.relative(root,result) && !path.relative(root,result).startsWith('..') && fs.statSync(result).isFile(),'OUTSIDE_ROOT');
  return result;
}
function parseJson(bytes, members) {
  const source = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(bytes);
  const whitespace = /[\x20\t\r\n]*/y;
  const string = /"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
  const literal = /true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  let offset = 0;
  const token = pattern => {
    pattern.lastIndex = offset;
    const match = pattern.exec(source);
    if (match) offset = pattern.lastIndex;
    return match?.[0];
  };
  function scan(depth) {
    requireThat(depth <= 100, 'JSON_DEPTH');
    token(whitespace);
    const opening = source[offset];
    if (opening !== '{' && opening !== '[') {
      if (opening === '"') requireThat(token(string), 'JSON_STRING');
      else {
        const value = token(literal);
        requireThat(value && (!/^[-\d]/.test(value) || Number.isFinite(Number(value))), 'JSON_LITERAL');
      }
      return;
    }
    const object = opening === '{', closing = object ? '}' : ']';
    const keys = new Set();
    offset++;
    token(whitespace);
    if (source[offset] !== closing) {
      do {
        token(whitespace);
        const start = offset;
        let key;
        if (object) {
          const encoded = token(string);
          requireThat(encoded, 'JSON_KEY');
          key = JSON.parse(encoded);
          requireThat(!keys.has(key), 'DUPLICATE_JSON_KEY');
          keys.add(key);
          token(whitespace);
          requireThat(source[offset++] === ':', 'JSON_COLON');
        }
        scan(depth + 1);
        if (depth === 0 && members && object) members.set(key, source.slice(start, offset));
        token(whitespace);
        if (source[offset] !== ',') break;
        offset++;
      } while (true);
    }
    requireThat(source[offset++] === closing, 'JSON_CLOSING_TOKEN');
  }
  scan(0);
  token(whitespace);
  requireThat(offset === source.length, 'JSON_TRAILING_BYTES');
  return JSON.parse(source);
}
function readBytes(file, limit) {
  const absolute = safePath(file);
  requireThat(fs.statSync(absolute).isFile(), 'JSON_SIZE');
  const fd = fs.openSync(absolute, 'r');
  try {
    const stat = fs.fstatSync(fd);
    requireThat(stat.isFile() && stat.size <= limit, 'JSON_SIZE');
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const n = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!n) break;
      offset += n;
    }
    requireThat(offset === stat.size, 'JSON_SIZE');
    return bytes.subarray(0, offset);
  } finally { fs.closeSync(fd); }
}
export function readJson(file, maxBytes=MAX_JSON) {
  return parseJson(readBytes(file, maxBytes));
}
export const PINS = Object.freeze(readJson(path.join(ROOT, 'configs/evaluation/physicalai-detection-pins-1.0.0.json')));

function readPinnedJson(relative, name) {
  const bytes = readBytes(path.join(ROOT, relative), MAX_JSON);
  requireThat(sha256(bytes) === PINS[`${name}_sha256`], `FROZEN_${name.toUpperCase()}`);
  return parseJson(bytes);
}
export function assertContract(kind,value) {
  const result = validateContract(kind, value);
  if (!result.ok) throw new Error(`CONTRACT_${kind}: ${JSON.stringify(result)}`);
  return value;
}
async function* boundedStream(file, maxBytes, deadline) {
  deadline?.check();
  const stat = await fs.promises.stat(file);
  deadline?.check();
  requireThat(stat.isFile() && stat.size <= maxBytes, 'ARTIFACT_SIZE');
  let bytes=0;
  for await(const chunk of fs.createReadStream(file, {signal:deadline?.signal})) {
    deadline?.check();
    bytes+=chunk.length; requireThat(bytes<=maxBytes,'ARTIFACT_SIZE'); yield chunk;
  }
  deadline?.check();
}
async function validateJsonl(file, integrity, maxRecords, validate, maxBytes=MAX_ARTIFACT, deadline) {
  requireThat(integrity.size_bytes <= maxBytes && integrity.record_count <= maxRecords, 'ARTIFACT_BOUND');
  const hash=crypto.createHash('sha256'); let buffer=Buffer.alloc(0),count=0,size=0;
  for await(const chunk of boundedStream(file, integrity.size_bytes, deadline)) {
    hash.update(chunk);size+=chunk.length;buffer=Buffer.concat([buffer,chunk]);
    let end;
    while((end=buffer.indexOf(10))>=0) {
      requireThat(end+1<=16384,'LINE_SIZE');
      const line=buffer.subarray(0,end);buffer=buffer.subarray(end+1);
      requireThat(++count <= integrity.record_count, 'ARTIFACT_COUNT');
      validate(parseJson(line), count - 1);
    }
    requireThat(buffer.length<=16384,'LINE_SIZE');
  }
  requireThat(buffer.length===0 && count===integrity.record_count && size===integrity.size_bytes && hash.digest('hex')===integrity.sha256,'JSONL_INTEGRITY');
}
function workerOptions(scratch, budget) {
  const python=process.env.SMARTSTORE_PYTHON ?? path.join(ROOT,'.tools/python-embed/python.exe');
  return [python, ['-B','-c',
    'from packages.physicalai_detection.authority import authorized_worker_main; raise SystemExit(authorized_worker_main())'], {
    cwd:ROOT, windowsHide:true, env:{...process.env,PYTHONUTF8:'1',PYTHONDONTWRITEBYTECODE:'1',
      SMARTSTORE_PHYSICALAI_BUDGET_OWNER:budget?.owner ?? '',
      ...(scratch ? {SQLITE_TMPDIR:scratch, TMPDIR:scratch, TMP:scratch, TEMP:scratch} : {})},
  }];
}
function requestFrame(request) {
  const bytes = Buffer.from(JSON.stringify(request) + '\n');
  requireThat(bytes.length <= MAX_REQUEST, 'WORKER_REQUEST_BOUND');
  return bytes;
}
function runWorker(request, timeout, scratch, budget, telemetry) {
  const [python, args, options] = workerOptions(scratch, budget);
  let result;
  try {
    result = spawnSync(python, args, {
      ...options, input:requestFrame(request), timeout, killSignal:'SIGKILL', maxBuffer:MAX_JSON,
    });
  } catch (error) {
    telemetry?.discard();
    throw error;
  }
  let stderr = result.stderr;
  if (telemetry) {
    try { stderr = telemetry.capture(stderr ?? Buffer.alloc(0)); }
    catch (error) {
      if (!result.error && result.status === 0) throw error;
      stderr = `PRODUCER_TELEMETRY_FAILED: ${error.message}`;
    }
  }
  requireThat(!result.error && result.status===0,`DETECTION_WORKER_FAILED: ${result.error?.message ?? ''} ${stderr}`);
  requireThat(result.stdout?.at(-1) === 10 && result.stdout.indexOf(10) === result.stdout.length - 1, 'WORKER_RESPONSE_FRAME');
  return parseJson(result.stdout);
}

export function worker(request, timeout=300000, scratch) {
  return runWorker(request, timeout, scratch);
}

async function* responseFrames(stdout) {
  let remaining = Buffer.alloc(0), total = 0;
  for await (const bytes of stdout) {
    total += bytes.length;
    requireThat(total <= MAX_JSON, 'WORKER_RESPONSE_BOUND');
    remaining = Buffer.concat([remaining, bytes]);
    let newline;
    while ((newline = remaining.indexOf(10)) !== -1) {
      const line = remaining.subarray(0, newline);
      remaining = remaining.subarray(newline + 1);
      yield parseJson(line);
    }
  }
  requireThat(!remaining.length, 'WORKER_RESPONSE_FRAME');
}

async function evaluationSession(request, readAdmission, prepareRequest, scratch, budget) {
  const first = requestFrame(request);
  const process = spawn(...workerOptions(scratch, budget));
  let failure, stderr = Buffer.alloc(0);
  const controller = new AbortController();
  const timeoutMs = 300000;
  const expires = performance.now() + timeoutMs;
  function expire() {
    if (controller.signal.aborted) return;
    const error = new Error('WORKER_TIMEOUT');
    failure ??= error;
    controller.abort(error);
    if (process.exitCode === null && process.signalCode === null) process.kill('SIGKILL');
  }
  const deadline = {
    signal:controller.signal,
    check() {
      if (performance.now() >= expires) expire();
      controller.signal.throwIfAborted();
    },
  };
  const closed = new Promise(resolve => process.once('close', resolve));
  process.on('error', error => { failure ??= error; });
  process.stdin.on('error', error => { failure ??= error; });
  process.stderr.on('data', bytes => {
    if (stderr.length + bytes.length > MAX_JSON) {
      failure ??= new Error('WORKER_RESPONSE_BOUND');
      process.kill('SIGKILL');
    } else stderr = Buffer.concat([stderr, bytes]);
  });
  const timer = setTimeout(expire, timeoutMs);
  const responses = responseFrames(process.stdout);
  try {
    process.stdin.write(first);
    const admission = await responses.next();
    deadline.check();
    requireThat(!admission.done, `PREDICTION_ADMISSION_FAILED: ${failure ?? ''} ${stderr}`);
    // Only read-only work may outlive cancellation of an OS metadata call.
    // Reservation and the second worker request remain in the owning session.
    let onAbort;
    const timeout = new Promise((_, reject) => {
      onAbort = () => reject(deadline.signal.reason);
      deadline.signal.addEventListener('abort', onAbort, {once:true});
    });
    let accepted;
    try {
      accepted = await Promise.race([readAdmission(admission.value, deadline), timeout]);
    } finally { deadline.signal.removeEventListener('abort', onAbort); }
    deadline.check();
    const next = requestFrame(prepareRequest(accepted));
    deadline.check();
    process.stdin.end(next);
    const preparation = await responses.next();
    deadline.check();
    requireThat(!preparation.done, `EVALUATION_PREPARATION_FAILED: ${failure ?? ''} ${stderr}`);
    requireThat((await responses.next()).done, 'EXTRA_WORKER_RESPONSE');
    const code = await closed;
    deadline.check();
    requireThat(!failure && code === 0, `DETECTION_WORKER_FAILED: ${failure ?? ''} ${stderr}`);
    return preparation.value;
  } finally {
    clearTimeout(timer);
    if (!controller.signal.aborted) controller.abort();
    process.stdin.destroy();
    if (process.exitCode === null && process.signalCode === null) process.kill('SIGKILL');
    process.stdout.destroy();
    await closed;
  }
}

function exactInventory(root, names, directories = []) {
  const expected = new Set([...names, ...directories]);
  requireThat(expected.size === names.length + directories.length, 'DUPLICATE_ARTIFACT_PATH');
  const dir = fs.opendirSync(safePath(root));
  try {
    let entry;
    while ((entry = dir.readSync()) !== null) {
      requireThat(expected.delete(entry.name), 'UNEXPECTED_RUN_INVENTORY');
      if (directories.includes(entry.name)) {
        requireThat(fs.statSync(safePath(path.join(root, entry.name))).isDirectory(), 'ARTIFACT_DIRECTORY');
      } else child(root, entry.name);
    }
    requireThat(!expected.size, 'MISSING_RUN_ARTIFACT');
  } finally { dir.closeSync(); }
}

function predictionInventory(root, marker, manifest) {
  exactInventory(root, [marker, 'coverage.jsonl'], ['shards']);
  const names = manifest.shards.map(shard => {
    requireThat(/^shards\/camera_\d{4}-\d{3}\.jsonl$/.test(shard.relative_path), 'SHARD_PATH');
    return path.basename(shard.relative_path);
  });
  exactInventory(path.join(root, 'shards'), names);
}

function selectedFrames(manifest, source) {
  const actual = manifest.evidence_class === 'MODEL_PREDICTION';
  const {camera_ids, start, end_exclusive, kind} = manifest.selection;
  requireThat(equal(manifest.dataset_scope, actual ? source.scope : FIXTURE_SCOPE) && end_exclusive > start &&
    equal(camera_ids, [...camera_ids].sort()) && camera_ids.every(camera => source.camera_ids.includes(camera)) &&
    (actual ? equal(camera_ids, source.camera_ids) && start === 0 &&
      ((kind === 'FULL' && end_exclusive === 300) || (kind === 'SMOKE' && end_exclusive === 3)) : kind === 'FIXTURE'),
  'RUN_SCOPE_OR_SELECTION');
  for (const key of ['protocol', 'producer', 'source_policy', 'manifest', 'model']) {
    requireThat(manifest[`${key}_sha256`] === PINS[`${key}_sha256`], 'RUN_HASH_PIN');
  }
  const frames = new Map();
  for (const camera of camera_ids) {
    for (let frame = start; frame < end_exclusive; frame++) {
      const shard = `shards/${camera}-${String(Math.floor(frame / 10)).padStart(3, '0')}.jsonl`;
      frames.set(`${camera}:${frame}`, {shard, count:0, digest:sha256('')});
    }
  }
  return frames;
}

async function scanBundle(directory, authorize, prepared=false, expectedEvidenceClass=null) {
  const root = safePath(directory);
  const privateStage = root.split(path.sep).some(part => part.toLowerCase().startsWith(PRIVATE_PREFIX));
  requireThat(privateStage === prepared, 'PRIVATE_STAGING');
  const marker = prepared ? RUN_PENDING : RUN_MANIFEST;
  const bytes = readBytes(child(root, marker), MAX_JSON);
  const manifest = assertContract('detection_run', parseJson(bytes));
  requireThat(expectedEvidenceClass === null || manifest.evidence_class === expectedEvidenceClass,
    'PREPARED_EVIDENCE_CLASS');
  const actual = manifest.evidence_class === 'MODEL_PREDICTION';
  const authorization = actual ? authorize(manifest, root) : null;
  const fixturePublication = expectedEvidenceClass === 'SYNTHETIC_FIXTURE';
  requireThat(manifest.status === 'COMPLETE', 'INCOMPLETE_RUN');
  const source = readPinnedJson('configs/sources/physicalai-scene041-1.0.0.json', 'source_policy');
  const selected = selectedFrames(manifest, source);
  requireThat(!actual || selected.size === PHASE_IMAGES[manifest.selection.kind], 'FIXED_SOURCE_SELECTION');
  const expectedShards = new Set([...selected.values()].map(frame => frame.shard));
  requireThat(expectedShards.size === manifest.shards.length &&
    manifest.shards.every(shard => expectedShards.delete(shard.relative_path)), 'SHARD_SET');
  predictionInventory(root, marker, manifest);
  let total = bytes.length + manifest.coverage.integrity.size_bytes, records = 0;
  const shardIds = new Set();
  for (const shard of manifest.shards) {
    assertContract('artifact', shard);
    requireThat(!fixturePublication || shard.producer.kind === 'FIXTURE', 'FIXTURE_SHARD_PRODUCER');
    requireThat(!actual || shard.producer.kind === 'MODEL', 'MODEL_SHARD_PRODUCER');
    requireThat(shard.artifact_status === 'COMPLETE' && !shardIds.has(shard.artifact_id) &&
      equal(shard.dataset_scope, manifest.dataset_scope) && shard.record_schema_version === '1.2.0' &&
      shard.record_type === 'DETECTION' && shard.data_mode === 'PREDICTED', 'SHARD_STATUS_OR_SCOPE');
    shardIds.add(shard.artifact_id);
    total += shard.integrity.size_bytes;
    requireThat(total <= MAX_OUTPUT, 'RUN_SIZE');
    const ids = new Set();
    const idsByFrame = new Map();
    await validateJsonl(child(root, shard.relative_path), shard.integrity, 3000, record => {
      assertContract('prediction', record);
      requireThat(!fixturePublication || (record.producer.kind === 'FIXTURE' &&
        record.provenance.classification === 'SYNTHETIC'), 'FIXTURE_RECORD_PRODUCER');
      requireThat(!actual || record.producer.kind === 'MODEL', 'MODEL_RECORD_PRODUCER');
      requireThat(record.schema_version === shard.record_schema_version && record.record_type === shard.record_type &&
        record.data_mode === shard.data_mode && equal(record.dataset_scope, shard.dataset_scope), 'SHARD_RECORD_BINDING');
      requireThat(!ids.has(record.record_id), 'DUPLICATE_RECORD_ID');
      ids.add(record.record_id);
      const frame = `${record.frame.camera_id}:${record.frame.source_frame_index}`;
      requireThat(selected.get(frame)?.shard === shard.relative_path, 'SHARD_FRAME_BINDING');
      if (!idsByFrame.has(frame)) idsByFrame.set(frame, []);
      const frameIds = idsByFrame.get(frame);
      requireThat(frameIds.length < 300, 'FRAME_PREDICTION_BOUND');
      frameIds.push(Buffer.from(record.record_id));
    });
    for (const [frame, frameIds] of idsByFrame) {
      const hash = crypto.createHash('sha256');
      for (const id of frameIds.sort(Buffer.compare)) hash.update(id).update('\n');
      Object.assign(selected.get(frame), {count:frameIds.length, digest:hash.digest('hex')});
    }
    records += shard.integrity.record_count;
  }
  const frames = new Set();
  await validateJsonl(child(root, 'coverage.jsonl'), manifest.coverage.integrity, 3000, row => {
    assertContract('detection_coverage', row);
    const key = `${row.camera_id}:${row.source_frame_index}`;
    const expected = selected.get(key);
    requireThat(expected && !frames.has(key) && equal(row.dataset_scope, manifest.dataset_scope) &&
      row.status === (expected.count ? 'PROCESSED_DETECTIONS' : 'PROCESSED_EMPTY') &&
      row.prediction_count === expected.count && row.prediction_ids_sha256 === expected.digest, 'COVERAGE_SCOPE_OR_STATUS');
    frames.add(key);
  });
  requireThat(frames.size === selected.size, 'INCOMPLETE_COVERAGE');
  return {root, manifest, manifest_sha256:sha256(bytes), images:frames.size, records, selected, authorization,
    cameraIds:source.camera_ids};
}

function predictionRequest(mode, admitted, scratch) {
  return {mode, bundle_directory:admitted.root, temp_directory:scratch,
    authorization:admitted.authorization, manifest_sha256:admitted.manifest_sha256};
}

async function validatePrediction(directory, {tempDirectory, authorization=null}, sealing) {
  const admission = await scanBundle(directory, manifest => {
    if (sealing) requireThat(manifest.selection.kind === 'FULL', 'FULL_SEAL_REQUIRED');
    const phase = manifest.selection.kind === 'SMOKE' ? 'SMOKE' : 'SEAL';
    return executionGate(authorization, phase).token;
  }, false, sealing ? 'MODEL_PREDICTION' : null);
  requireThat(admission.authorization || authorization === null, 'FIXTURE_ISOLATION');
  return withResourceBudget(budget => validateAdmittedPrediction(admission, tempDirectory, sealing, budget),
    {predictionAdmission:true});
}

function validateAdmittedPrediction(admission, tempDirectory, sealing, budget) {
  const {manifest_sha256, images, records} = admission;
  const scratch = reserveScratch(tempDirectory ?? path.dirname(admission.root), budget);
  try {
    const result = runWorker(predictionRequest(sealing ? 'SEAL' : 'VALIDATE', admission, scratch.directory),
      300000, scratch.directory, budget);
    const {seal, ...proof} = result;
    requireThat(equal(proof, {status:'VALIDATED', manifest_sha256, images, records}), 'PREDICTION_ADMISSION_BINDING');
    if (sealing) {
      requireThat(seal?.status === 'SEALED_FULL' && seal.full_receipt?.run_manifest_sha256 === manifest_sha256 &&
        seal.seal_authorization_sha256 === admission.authorization.sha256, 'FULL_SEAL_BINDING');
    } else requireThat(seal === undefined, 'UNEXPECTED_SEAL');
    budget.check();
    return sealing ? seal : {status:'VALIDATED', images, records};
  } finally { scratch.cleanup(); }
}

export async function validateBundle(directory, options={}) {
  return validatePrediction(directory, options, false);
}

export async function sealBundle(directory, options={}) {
  return validatePrediction(directory, options, true);
}

export function executionEvidence() {
  return worker({mode:'EXECUTION_EVIDENCE'});
}

function statIfPresent(file) {
  try { return fs.lstatSync(file, {bigint:true}); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

function sameEntry(left, right) {
  return Boolean(left && right && left.ino !== 0n && left.dev === right.dev && left.ino === right.ino);
}

function directoryBytes(directory) {
  let bytes = 0n;
  for (const entry of fs.readdirSync(directory, {withFileTypes:true})) {
    const item = path.join(directory, entry.name);
    if (entry.isFile()) bytes += fs.lstatSync(item, {bigint:true}).size;
    else if (entry.isDirectory()) bytes += directoryBytes(item);
  }
  return bytes;
}

async function withResourceBudget(operation, {predictionAdmission=false}={}) {
  const generated = safePath(GENERATED);
  function checkVolume(growth=0n) {
    const volume = fs.statfsSync(generated, {bigint:true});
    requireThat(volume.bavail * volume.bsize >= FREE_RESERVE + growth + ALLOCATION_ROOM, 'DATASET_DISK_BUDGET');
  }
  checkVolume();
  // A crashed owner leaves the lock behind; a worker may still be writing.
  try { fs.mkdirSync(BUDGET_LOCK, {mode:0o700}); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('PHYSICALAI_RESOURCE_BUDGET_BUSY');
    throw error;
  }
  const entry = statIfPresent(BUDGET_LOCK);
  const owner = crypto.randomBytes(32).toString('hex');
  // Admission can allocate filesystem metadata only. The nonce in the name
  // binds the worker to this lock without writing any logical file bytes.
  const marker = path.join(BUDGET_LOCK, predictionAdmission ? `owner-${owner}` : 'owner');
  function checkLock() {
    requireThat(sameEntry(entry, statIfPresent(BUDGET_LOCK)), 'RESOURCE_BUDGET_LOCK_IDENTITY');
  }
  function check(additional=0, stage=null) {
    checkLock();
    const raw = path.join(ROOT, 'datasets/raw/physicalai-smartspaces');
    const rawBytes = statIfPresent(raw) ? directoryBytes(safePath(raw)) : 0n;
    if (stage) {
      requireThat(directoryBytes(stage) + BigInt(additional) <= BigInt(MAX_OUTPUT), 'OUTPUT_RESOURCE_CAP');
    }
    const growth = BigInt(additional);
    requireThat(directoryBytes(generated) + rawBytes + growth <= MAX_AGGREGATE, 'DATASET_DISK_BUDGET');
    checkVolume(growth);
  }
  function checkScratch() {
    if (predictionAdmission) {
      checkLock();
      checkVolume();
    } else {
      check();
    }
  }
  try {
    if (!predictionAdmission) check(owner.length);
    fs.writeFileSync(marker, predictionAdmission ? '' : owner, {flag:'wx'});
    return await operation({owner, check, checkScratch, device:entry.dev});
  } finally {
    if (sameEntry(entry, statIfPresent(BUDGET_LOCK))) {
      try {
        if (statIfPresent(marker)) fs.unlinkSync(child(BUDGET_LOCK, path.basename(marker)));
        fs.rmdirSync(BUDGET_LOCK);
      } catch (error) { process.emitWarning(`PhysicalAI resource lock cleanup failed: ${error.message}`); }
    }
  }
}

function reserveTelemetry(stage, budget) {
  const file = path.join(stage, RESOURCE_LOG);
  budget.check(MAX_TELEMETRY, stage);
  const fd = fs.openSync(file, 'wx');
  const entry = statIfPresent(file);
  function discard() {
    if (sameEntry(entry, statIfPresent(file))) fs.unlinkSync(file);
  }
  try {
    try { fs.ftruncateSync(fd, MAX_TELEMETRY); }
    finally { fs.closeSync(fd); }
  } catch (error) {
    discard();
    throw error;
  }
  return {discard, capture(stderr=Buffer.alloc(0)) {
    const events = [], diagnostics = [];
    let offset = 0, length = 0;
    for (let end; (end = stderr.indexOf(10, offset)) !== -1; offset = end + 1) {
      const line = stderr.subarray(offset, end + 1);
      let event;
      try { event = parseJson(line)?.event; } catch { /* Ordinary worker stderr. */ }
      if (event === 'PRODUCER_RESOURCES' && length + line.length <= MAX_TELEMETRY) {
        events.push(line);
        length += line.length;
      } else if (event !== 'PRODUCER_RESOURCES') diagnostics.push(line);
    }
    if (offset < stderr.length) diagnostics.push(stderr.subarray(offset));
    requireThat(sameEntry(entry, statIfPresent(file)) && safePath(file) === file, 'TELEMETRY_IDENTITY');
    if (!length) discard();
    else {
      // Replace the charged bytes in place, including when the child exited on timeout.
      try {
        const output = fs.openSync(file, 'r+');
        try {
          const bytes = Buffer.concat(events, length);
          requireThat(fs.writeSync(output, bytes, 0, length, 0) === length, 'TELEMETRY_WRITE');
          fs.ftruncateSync(output, length);
        } finally { fs.closeSync(output); }
      } catch (error) {
        discard();
        throw error;
      }
    }
    return Buffer.concat(diagnostics);
  }};
}

function reserveScratch(directory, budget, insidePublication = false) {
  const parent = safePath(directory);
  const relative = path.relative(GENERATED, parent);
  const parts = relative.toLowerCase().split(path.sep);
  requireThat(!path.isAbsolute(relative) && parts[0] !== '..' && parts.every(part =>
    !part.startsWith('.physicalai-') || (insidePublication && part.startsWith(PRIVATE_PREFIX))) &&
    fs.statSync(parent).isDirectory() && statIfPresent(parent).dev === budget.device, 'AUTHORIZED_TEMP_REQUIRED');
  budget.checkScratch();
  const scratch = fs.mkdtempSync(path.join(parent, SCRATCH_PREFIX));
  const entry = statIfPresent(scratch);
  return {directory:scratch, cleanup() {
    try {
      requireThat(safePath(parent) === parent && sameEntry(entry, statIfPresent(scratch)), 'SCRATCH_IDENTITY');
      fs.rmSync(scratch, {recursive:true, maxRetries:3, retryDelay:100});
    } catch (error) { process.emitWarning(`PhysicalAI scratch cleanup failed (${scratch}): ${error.message}`); }
  }};
}

function moveDirectory(source, destination) {
  // Windows PowerShell uses .NET Framework Directory.Move, backed by Win32
  // MoveFile without replacement. Node's fs.rename does not give this contract.
  const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference = 'Stop'; [System.IO.Directory]::Move($env:SMARTSTORE_MOVE_FROM, $env:SMARTSTORE_MOVE_TO)"], {
    cwd:ROOT, windowsHide:true, timeout:15000, maxBuffer:65536,
    env:{...process.env, SMARTSTORE_MOVE_FROM:source, SMARTSTORE_MOVE_TO:destination},
  });
}

function verifyDirectoryMove(stage) {
  const source = path.join(stage, 'move-probe-source');
  const destination = path.join(stage, 'move-probe-target');
  fs.mkdirSync(source);
  fs.mkdirSync(destination);
  const sourceEntry = statIfPresent(source), destinationEntry = statIfPresent(destination);
  const collision = moveDirectory(source, destination);
  requireThat(!collision.error && collision.status === 1 &&
    sameEntry(sourceEntry, statIfPresent(source)) && sameEntry(destinationEntry, statIfPresent(destination)) &&
    fs.readdirSync(source).length === 0 && fs.readdirSync(destination).length === 0,
  'NO_REPLACE_PUBLICATION_UNAVAILABLE');
  fs.rmdirSync(destination);
  const moved = moveDirectory(source, destination);
  requireThat(!moved.error && moved.status === 0 && !statIfPresent(source) &&
    sameEntry(sourceEntry, statIfPresent(destination)), 'NO_REPLACE_PUBLICATION_UNAVAILABLE');
  fs.rmdirSync(destination);
}

function reservePublication(directory, budget) {
  const destination = safePath(directory, false);
  const relative = path.relative(GENERATED, destination);
  requireThat(relative && !path.isAbsolute(relative) && relative.split(path.sep).every(part =>
    part !== '..' && !/[<>:"|?*\x00-\x1f]/.test(part) && !/[. ]$/.test(part) &&
    !part.toLowerCase().startsWith('.physicalai-') &&
    !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)), 'FRESH_OUTPUT_REQUIRED');
  const parent = safePath(path.dirname(destination));
  requireThat(fs.statSync(parent).isDirectory() && statIfPresent(parent).dev === budget.device &&
    !statIfPresent(destination), 'FRESH_OUTPUT_REQUIRED');
  requireThat(process.platform === 'win32' && process.env.SystemRoot, 'NO_REPLACE_PUBLICATION_UNAVAILABLE');
  const lock = path.join(parent, `.physicalai-reservation-${sha256(path.basename(destination).toLowerCase())}`);
  try { fs.mkdirSync(lock, {mode:0o700}); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('DESTINATION_RESERVED');
    throw error;
  }
  const lockEntry = statIfPresent(lock);
  let stage, stageEntry;
  function cleanup(keepStage = false) {
    const failures = [];
    for (const [target, entry] of [[stage, stageEntry], [lock, lockEntry]]) {
      if (!target || !entry || (target === stage && keepStage)) continue;
      try {
        requireThat(path.dirname(target) === parent && safePath(parent) === parent, 'STAGING_CLEANUP_PATH');
        const current = statIfPresent(target);
        if (current) {
          requireThat(sameEntry(entry, current), 'STAGING_CLEANUP_IDENTITY');
          if (target === lock) fs.rmdirSync(target);
          else fs.rmSync(target, {recursive:true, maxRetries:3, retryDelay:100});
        }
      } catch (error) {
        failures.push(target);
        process.emitWarning(`PhysicalAI staging cleanup failed (${target}): ${error.message}`);
      }
    }
    return failures;
  }
  try {
    requireThat(!statIfPresent(destination), 'FRESH_OUTPUT_REQUIRED');
    stage = fs.mkdtempSync(path.join(parent, PRIVATE_PREFIX));
    stageEntry = statIfPresent(stage);
    requireThat(stageEntry.ino !== 0n && stageEntry.dev === statIfPresent(parent).dev, 'NO_REPLACE_PUBLICATION_UNAVAILABLE');
    verifyDirectoryMove(stage);
  } catch (error) { cleanup(); throw error; }

  const root = path.join(stage, 'bundle');
  function commit() {
    const entry = statIfPresent(safePath(root));
    requireThat(entry.isDirectory() && entry.ino !== 0n && entry.dev === stageEntry.dev, 'PUBLICATION_SOURCE_IDENTITY');
    const moved = moveDirectory(root, destination);
    // Observe the namespace even if the helper was interrupted after the move.
    if (!statIfPresent(root) && sameEntry(entry, statIfPresent(destination))) {
      if (moved.error || moved.status !== 0) process.emitWarning('PhysicalAI publication committed before the move helper exited');
      return;
    }
    requireThat(sameEntry(entry, statIfPresent(root)), 'PUBLICATION_COMMIT_STATE_UNKNOWN');
    requireThat(!statIfPresent(destination), 'FRESH_OUTPUT_REQUIRED');
    throw new Error(`PUBLICATION_PRE_COMMIT_FAILED: ${moved.error?.message ?? moved.stderr}`);
  }
  return {root, commit, cleanup, stage, stageEntry};
}

function retainPredictionFailure({root, stage, stageEntry}, reason, budget) {
  requireThat(safePath(stage) === stage && sameEntry(stageEntry, statIfPresent(stage)), 'DIAGNOSTIC_STAGE_IDENTITY');
  const omitted = {markers:0, unexpected:0, budget:0};
  const files = [];
  function collect(directory, allowFile, allowDirectory) {
    for (const name of fs.readdirSync(directory)) {
      const file = path.join(directory, name);
      const entry = fs.lstatSync(file);
      if (entry.isDirectory() && !entry.isSymbolicLink() && allowDirectory(name)) {
        safePath(file);
        continue;
      }
      if (entry.isFile() && allowFile(name)) {
        requireThat(files.length < 604, 'DIAGNOSTIC_INVENTORY_BOUND');
        files.push({file, size:entry.size});
        continue;
      }
      fs.rmSync(file, {recursive:entry.isDirectory() && !entry.isSymbolicLink(), force:true});
      omitted.unexpected++;
    }
  }
  const rootEntry = statIfPresent(root);
  if (rootEntry?.isDirectory() && !rootEntry.isSymbolicLink()) {
    safePath(root);
    for (const name of [RUN_MANIFEST, RUN_PENDING]) {
      const file = path.join(root, name);
      if (statIfPresent(file)) {
        fs.rmSync(file, {recursive:true, force:true});
        omitted.markers++;
      }
    }
  }
  collect(stage, name => ['checkpoint.jsonl', RESOURCE_LOG].includes(name), name => name === 'bundle');
  if (!statIfPresent(root)) fs.mkdirSync(root, {mode:0o700});
  collect(root, name => ['coverage.jsonl', 'coverage.jsonl.partial', 'FAILED.json'].includes(name),
    name => name === 'shards');
  const shards = path.join(root, 'shards');
  if (statIfPresent(shards)) collect(shards, name => /^camera_\d{4}-\d{3}\.jsonl(?:\.partial)?$/.test(name), () => false);

  // Keep checkpoint and coverage first, then closed shards, then partial shards.
  const metadataReserve = 65536;
  let retainedBytes = 0;
  const retained = new Map();
  const priority = file => path.dirname(file) !== shards ? 0 : file.endsWith('.partial') ? 2 : 1;
  files.sort((a, b) => priority(a.file) - priority(b.file));
  for (const {file, size} of files) {
    const limit = path.basename(file) === RESOURCE_LOG ? MAX_TELEMETRY :
      path.dirname(file) === shards ? MAX_ARTIFACT : MAX_RESULT;
    if (size > limit || retainedBytes + size > MAX_OUTPUT - metadataReserve) {
      fs.unlinkSync(file);
      omitted.budget++;
    } else {
      retained.set(file, size);
      retainedBytes += size;
    }
  }
  const failure = {status:'FAILED', reason:String(reason).slice(0, 1000), retained_bytes:retainedBytes,
    omitted, retention:omitted.budget || omitted.unexpected ? 'PARTIAL' : 'RETAINED'};
  const failurePath = path.join(root, 'FAILED.json');
  const summary = Buffer.from(JSON.stringify(failure) + '\n');
  const summaryPath = path.join(stage, 'failure-evidence.json');
  budget.check(summary.length * (retained.has(failurePath) ? 1 : 2), stage);
  if (!retained.has(failurePath)) {
    fs.writeFileSync(failurePath, summary, {flag:'wx'});
    retained.set(failurePath, summary.length);
  }
  fs.writeFileSync(summaryPath, summary, {flag:'wx'});
  retained.set(summaryPath, summary.length);

  // Verify the retained namespace and its current sizes, including new markers.
  const namesAt = directory => [...retained.keys()].filter(file => path.dirname(file) === directory).map(file => path.basename(file));
  const hasShards = Boolean(statIfPresent(shards));
  requireThat(sameEntry(stageEntry, statIfPresent(stage)), 'DIAGNOSTIC_STAGE_IDENTITY');
  exactInventory(stage, namesAt(stage), ['bundle']);
  exactInventory(root, namesAt(root), hasShards ? ['shards'] : []);
  if (hasShards) exactInventory(shards, namesAt(shards));
  let verifiedBytes = 0;
  for (const [file, size] of retained) {
    const entry = fs.lstatSync(file);
    requireThat(entry.isFile() && entry.size === size, 'DIAGNOSTIC_FILE_CHANGED');
    verifiedBytes += entry.size;
  }
  requireThat(verifiedBytes <= MAX_OUTPUT, 'DIAGNOSTIC_SIZE');
  return failure.retention;
}

function recordDiscardedDiagnostics(stage, reason, retentionError, cleanupFailures, budget) {
  const parent = safePath(path.dirname(stage));
  const directory = fs.mkdtempSync(path.join(parent, PRIVATE_PREFIX));
  try {
    const bytes = Buffer.from(JSON.stringify({
      status:'FAILED', retention:'INCOMPLETE', reason:String(reason).slice(0, 1000),
      retention_error:String(retentionError).slice(0, 1000), staging_cleanup_failed:cleanupFailures.includes(stage),
    }) + '\n');
    budget.check(bytes.length, directory);
    fs.writeFileSync(path.join(directory, 'failure-evidence.json'), bytes, {flag:'wx'});
    exactInventory(directory, ['failure-evidence.json']);
    requireThat(fs.statSync(path.join(directory, 'failure-evidence.json')).size === bytes.length, 'DIAGNOSTIC_SIZE');
    return directory;
  } catch (error) {
    fs.rmSync(directory, {recursive:true, maxRetries:3, retryDelay:100});
    throw error;
  }
}

function diagnosePredictionFailure(publication, reason, budget) {
  try {
    const retention = retainPredictionFailure(publication, reason, budget);
    return {keepStage:true, detail:`${retention}: ${publication.stage}`};
  } catch (error) {
    const failures = publication.cleanup();
    let detail = `INCOMPLETE: ${error.message}`;
    if (failures.includes(publication.stage)) detail += `; UNVERIFIED_STAGING_CLEANUP: ${publication.stage}`;
    try { detail += `; summary: ${recordDiscardedDiagnostics(publication.stage, reason, error.message, failures, budget)}`; }
    catch (summaryError) { detail += `; summary unavailable: ${summaryError.message}`; }
    return {keepStage:false, detail};
  }
}

function reconcileFile(root, name, expected, maxSize) {
  const fd = fs.openSync(child(root, name), 'r');
  try {
    const stat = fs.fstatSync(fd);
    requireThat(stat.isFile() && stat.size <= maxSize &&
      (expected.size_bytes === undefined || stat.size === expected.size_bytes), 'COMMIT_ARTIFACT_SIZE');
    const hash = crypto.createHash('sha256'), buffer = Buffer.alloc(1024 * 1024);
    let total = 0;
    for (let size; (size = fs.readSync(fd, buffer)) !== 0;) {
      total += size;
      requireThat(total <= stat.size, 'COMMIT_ARTIFACT_SIZE');
      hash.update(buffer.subarray(0, size));
    }
    requireThat(total === stat.size && hash.digest('hex') === expected.sha256, 'COMMIT_ARTIFACT_HASH');
  } finally { fs.closeSync(fd); }
}

async function publishPredictionRun({outputDirectory, evidenceClass, selectionKind, authorization, prepare}) {
  return withResourceBudget(budget => publishPredictionWithBudget({
    outputDirectory, evidenceClass, selectionKind, authorization, prepare, budget,
  }));
}

async function publishPredictionWithBudget({outputDirectory, evidenceClass, selectionKind, authorization, prepare, budget}) {
  // The legacy producer also asks for a whole run of space after telemetry is reserved.
  budget.check(MAX_OUTPUT + (evidenceClass === 'MODEL_PREDICTION' ? MAX_TELEMETRY : 0));
  const publication = reservePublication(outputDirectory, budget);
  const root = publication.root;
  let keepStage = false;
  try {
    const prepared = prepare({stageDirectory:publication.stage, bundleDirectory:root}, budget);
    requireThat(sameEntry(publication.stageEntry, statIfPresent(publication.stage)), 'PUBLICATION_STAGE_IDENTITY');
    budget.check(0, publication.stage);
    const {manifest, manifest_sha256, images, records} = await scanBundle(root, () => authorization, true, evidenceClass);
    const shards = manifest.shards.length;
    const {receipt, ...proof} = prepared;
    requireThat(equal(proof, {status:'PREPARED', manifest_sha256, images, records, shards}) &&
      manifest.selection.kind === selectionKind, 'PREPARED_RUN_BINDING');
    if (evidenceClass === 'MODEL_PREDICTION') {
      requireThat(receipt?.kind === selectionKind && receipt.images === images &&
        receipt.bundle_directory === safePath(outputDirectory, false) &&
        receipt.run_manifest_sha256 === manifest_sha256 && receipt.authorization_sha256 === authorization.sha256,
      'PRODUCTION_RECEIPT_BINDING');
    } else requireThat(receipt === undefined, 'FIXTURE_ISOLATION');
    fs.renameSync(child(root, RUN_PENDING), path.join(root, RUN_MANIFEST));
    predictionInventory(root, RUN_MANIFEST, manifest);
    for (const artifact of [...manifest.shards, manifest.coverage]) {
      reconcileFile(root, artifact.relative_path, artifact.integrity, MAX_ARTIFACT);
    }
    reconcileFile(root, RUN_MANIFEST, {sha256:manifest_sha256}, MAX_JSON);
    predictionInventory(root, RUN_MANIFEST, manifest);
    const resourceLog = path.join(publication.stage, RESOURCE_LOG);
    const hasTelemetry = evidenceClass === 'MODEL_PREDICTION' && Boolean(statIfPresent(resourceLog));
    budget.check(0, publication.stage);
    publication.commit();
    keepStage = hasTelemetry;
    return {status:'COMPLETE', images, shards, ...(receipt ? {receipt} : {}),
      ...(hasTelemetry ? {producer_resources_path:resourceLog} : {})};
  } catch (error) {
    const diagnostic = diagnosePredictionFailure(publication, error.message, budget);
    keepStage = diagnostic.keepStage;
    throw new Error(`${error.message}; PREDICTION_FAILURE_EVIDENCE ${diagnostic.detail}`, {cause:error});
  } finally { publication.cleanup(keepStage); }
}

// Trusted fixture setup gets staging paths. Node retains publication authority.
export async function publishPreparedPrediction(options) {
  requireThat(options && equal(Object.keys(options).sort(), ['outputDirectory', 'prepare']) &&
    typeof options.prepare === 'function', 'FIXTURE_PUBLICATION_ARGUMENTS');
  const {outputDirectory, prepare} = options;
  return publishPredictionRun({
    outputDirectory, prepare:paths => prepare(paths),
    evidenceClass:'SYNTHETIC_FIXTURE', selectionKind:'FIXTURE', authorization:null,
  });
}

export async function produce({outputDirectory,selectionKind,authorization}) {
  requireThat(Object.hasOwn(PHASE_IMAGES, selectionKind),'FIXED_SELECTION_REQUIRED');
  const {token, grant} = executionGate(authorization, selectionKind);
  requireThat(grant.bundle_directory === safePath(outputDirectory, false), 'AUTHORIZED_OUTPUT_BINDING');
  return publishPredictionRun({outputDirectory, evidenceClass:'MODEL_PREDICTION', selectionKind, authorization:token,
    prepare({stageDirectory, bundleDirectory}, budget) {
      const manifest = readPinnedJson('datasets/manifests/physicalai-smartspaces-scene041.json', 'manifest');
      const source = readPinnedJson('configs/sources/physicalai-scene041-1.0.0.json', 'source_policy');
      const authorizedRoot = safePath(path.join(ROOT, source.raw_root));
      const profile = validatePhysicalaiScene041Profile(manifest, {canonicalRoot:authorizedRoot});
      requireThat(profile.issues.every(issue => issue.severity === 'WARNING'), 'SOURCE_MANIFEST_GATE_FAILED');
      const extension = process.platform === 'win32' ? '.exe' : '';
      const toolchain = Object.fromEntries(['ffmpeg', 'ffprobe'].map(name =>
        [`${name}_path`, child(ROOT, `.tools/ffmpeg/bin/${name}${extension}`)]));
      const sourceRequest = {mode:'FRAMES', dataset_scope:source.scope, policy_sha256:PINS.source_policy_sha256,
        authorized_root:authorizedRoot, toolchain};
      const scratch = reserveScratch(stageDirectory, budget, true);
      try {
        const telemetry = reserveTelemetry(stageDirectory, budget);
        return runWorker({mode:'PRODUCE',source_request:sourceRequest,output_directory:bundleDirectory,
          selection_kind:selectionKind,authorization:token,temp_directory:scratch.directory},
        3630000, scratch.directory, budget, telemetry);
      } finally { scratch.cleanup(); }
    },
  });
}

async function safeEvaluationPath(value, deadline) {
  requireThat(typeof value === 'string' && !value.split(/[\\/]/).includes('..'), 'TRAVERSAL');
  const absolute = path.resolve(value);
  for (let current = absolute; ; current = path.dirname(current)) {
    deadline.check();
    try {
      const entry = await fs.promises.lstat(current);
      deadline.check();
      requireThat(!entry.isSymbolicLink(), 'LINK_FORBIDDEN');
      const canonical = await fs.promises.realpath(current);
      deadline.check();
      requireThat(canonical.toLowerCase() === current.toLowerCase(), 'LINK_FORBIDDEN');
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error('PATH_MISSING');
      throw error;
    }
    if (path.dirname(current) === current) break;
  }
  return absolute;
}

async function readEvaluationBytes(file, limit, deadline) {
  const chunks = [];
  for await (const chunk of boundedStream(file, limit, deadline)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function admitGroundTruth(gtPath, availabilityPath, {manifest, selected}, deadline) {
  const frames = new Map();
  const frameKey = (camera, index) => `${camera}:${index}`;
  if (manifest.evidence_class === 'SYNTHETIC_FIXTURE') {
    requireThat(availabilityPath === null, 'FIXTURE_ISOLATION');
    const gt_path = await safeEvaluationPath(gtPath, deadline);
    const bytes = await readEvaluationBytes(gt_path, MAX_RESULT, deadline);
    deadline.check();
    const fixture = assertContract('detection_fixture', parseJson(bytes));
    requireThat(equal(fixture.dataset_scope, manifest.dataset_scope), 'FIXTURE_SCOPE');
    const availability = fixture.images.map(row => {
      const key = frameKey(row.camera_id, row.source_frame_index);
      requireThat(selected.has(key) && !frames.has(key) && (row.eligible || row.gt.length === 0), 'FIXTURE_GT_KEY');
      frames.set(key, {eligible:row.eligible, gt:row.gt.length});
      return [row.camera_id, row.source_frame_index, row.eligible];
    });
    availability.sort(([ca, fa], [cb, fb]) => ca < cb ? -1 : ca > cb ? 1 : fa - fb);
    requireThat(frames.size === selected.size, 'MISSING_GT_AVAILABILITY');
    const gt_sha256 = sha256(bytes);
    return {gt_path, gt_sha256, availability_path:null, availability_sha256:null, raw_gt_sha256:gt_sha256,
      report_availability_sha256:sha256(JSON.stringify(availability)), frames};
  }
  const gt_path = await safeEvaluationPath(gtPath, deadline);
  const availability_path = await safeEvaluationPath(availabilityPath, deadline);
  const protocolPath = await safeEvaluationPath(path.join(ROOT, 'configs/evaluation/physicalai-detection-1.0.0.json'), deadline);
  const protocol = await readEvaluationBytes(protocolPath, MAX_JSON, deadline);
  deadline.check();
  requireThat(sha256(protocol) === PINS.protocol_sha256, 'FROZEN_PROTOCOL');
  const {source, eligibility} = parseJson(protocol);
  const gtCounts = new Map();
  const excluded = new Set(eligibility.excluded_source_indices);
  for (const [file, kind, hash] of [[gt_path, 'GT_OBSERVATIONS', source.normalized_gt_sha256],
    [availability_path, 'ANNOTATION_AVAILABILITY', source.availability_sha256]]) {
    const manifestPath = await safeEvaluationPath(`${file}.manifest.json`, deadline);
    const bytes = await readEvaluationBytes(manifestPath, MAX_JSON, deadline);
    deadline.check();
    const artifact = assertContract('physicalai_artifact', parseJson(bytes));
    requireThat(artifact.relative_path === path.basename(file) && artifact.artifact_kind === kind, 'GT_MANIFEST_PATH');
    requireThat(artifact.integrity.sha256 === hash, 'GT_AVAILABILITY_BINDING');
    const seen = new Set();
    await validateJsonl(file, artifact.integrity, 100000, row => {
      const gt = kind === 'GT_OBSERVATIONS';
      assertContract(gt ? 'physicalai_gt' : 'physicalai_availability', row);
      const frame = frameKey(row.frame.camera_id, row.frame.source_frame_index);
      const key = gt ? `${frame}:${row.publisher_object_id}` : frame;
      requireThat(selected.has(frame) && !seen.has(key) && equal(row.dataset_scope, manifest.dataset_scope),
        'GT_DUPLICATE_OR_SCOPE');
      seen.add(key);
      if (gt) {
        gtCounts.set(frame, (gtCounts.get(frame) ?? 0) + 1);
      } else {
        assertAnnotationAvailability(row);
        const count = gtCounts.get(frame) ?? 0;
        const eligible = !excluded.has(row.frame.source_frame_index);
        requireThat(count === row.observed_annotation_count && (count > 0) === eligible &&
          row.annotation_status === (eligible ? 'ANNOTATION_PRESENT_COMPLETENESS_UNRESOLVED' :
            'ANNOTATION_ABSENT_COMPLETENESS_UNRESOLVED'), 'AVAILABILITY_GT_RECONCILIATION');
        frames.set(frame, {eligible, gt:count});
      }
    }, MAX_ARTIFACT, deadline);
  }
  requireThat(frames.size === selected.size && [...frames.values()].filter(frame => frame.eligible).length ===
    eligibility.primary_scoring_camera_frames, 'PINNED_ELIGIBILITY');
  return {gt_path, gt_sha256:source.normalized_gt_sha256, availability_path,
    availability_sha256:source.availability_sha256, report_availability_sha256:source.availability_sha256,
    raw_gt_sha256:source.raw_gt_sha256, frames};
}

function verifyReport(report, members, preparation, admission, gt) {
  const content = ['implementation_version', 'limitations', 'provenance', 'results', 'scientific_evaluation'];
  requireThat(members.size === content.length + 2 && content.every(key => members.has(key)), 'REPORT_FIELDS');
  // Use the canonical members as written by Python, including their number
  // spellings. JS reserialization would change some Python float encodings.
  const semantic = sha256(`{${content.map(key => members.get(key)).join(',')}}`);
  const proof = report.provenance;
  const actual = admission.manifest.evidence_class === 'MODEL_PREDICTION';
  requireThat(report.semantic_sha256 === semantic && preparation.semantic_sha256 === semantic &&
    report.input_bundle_byte_sha256 === admission.manifest_sha256 &&
    report.implementation_version === '1.0.0' &&
    report.scientific_evaluation === (actual ? 'ANNOTATION_RELATIVE_EVALUATED' : 'NOT_EVALUATED') &&
    proof.evidence_class === admission.manifest.evidence_class && equal(proof.dataset_scope, admission.manifest.dataset_scope) &&
    proof.gt_sha256 === gt.gt_sha256 && proof.availability_sha256 === gt.report_availability_sha256 &&
    proof.raw_gt_sha256 === gt.raw_gt_sha256 &&
    ['protocol', 'producer', 'source_policy', 'manifest', 'model'].every(name =>
      proof[`${name}_sha256`] === PINS[`${name}_sha256`]), 'REPORT_BINDING');
}

function* reportScalars(report, admission, gt) {
  const {camera_ids, start, end_exclusive} = admission.manifest.selection;
  const {policies, eligible_images_by_camera:eligible, exclusions, exclusions_by_camera:byCamera} = report.results;
  const cameras = camera_ids.map(camera => String(admission.cameraIds.indexOf(camera)));
  requireThat(Object.keys(policies).length === SCALAR_POLICIES.length &&
    SCALAR_POLICIES.every(policy => Object.hasOwn(policies, policy)) &&
    equal(Object.keys(eligible), cameras) && equal(Object.keys(byCamera), cameras), 'REPORT_SCOPE');
  const population = camera_ids.map((cameraId, i) => {
    let images = 0, truth = 0, predictions = 0;
    const excluded = {images:0, predictions:0, gt:0};
    for (let frame = start; frame < end_exclusive; frame++) {
      const key = `${cameraId}:${frame}`;
      const input = gt.frames.get(key), count = admission.selected.get(key).count;
      if (input.eligible) {
        images++;
        truth += input.gt;
        predictions += count;
      } else {
        excluded.images++;
        excluded.gt += input.gt;
        excluded.predictions += count;
      }
    }
    requireThat(eligible[cameras[i]] === images && equal(byCamera[cameras[i]], excluded), 'REPORT_CAMERA_POPULATION');
    return {images, truth, predictions};
  });
  const allImages = population.reduce((sum, camera) => sum + camera.images, 0);
  requireThat(report.results.image_count === admission.images && allImages + exclusions.images === admission.images &&
    ['images', 'predictions', 'gt'].every(key =>
      exclusions[key] === cameras.reduce((sum, camera) => sum + byCamera[camera][key], 0)), 'REPORT_POPULATION');
  for (const policy of SCALAR_POLICIES) {
    const data = policies[policy];
    requireThat(equal(Object.keys(data.per_camera), cameras), 'REPORT_CAMERA_SCOPE');
    requireThat(cameras.every((camera, i) => data.per_camera[camera].counts.GT === population[i].truth &&
      data.per_camera[camera].counts.predictions === population[i].predictions), 'REPORT_CAMERA_COUNTS');
    requireThat(data.pooled.counts.predictions + exclusions.predictions === admission.records &&
      ['TP', 'FP', 'FN', 'GT', 'predictions'].every(key =>
        data.pooled.counts[key] === cameras.reduce((sum, camera) => sum + data.per_camera[camera].counts[key], 0)),
    'REPORT_COUNTS');
    const scopes = [['POOLED', null, data.pooled],
      ...cameras.map(camera => ['CAMERA', Number(camera), data.per_camera[camera]]),
      ['MACRO', null, {metrics:data.macro, counts:data.pooled.counts}]];
    for (const [kind, camera, {metrics, counts}] of scopes) {
      requireThat(Object.keys(metrics).length === SCALAR_METRICS.length &&
        SCALAR_METRICS.every(metric => Object.hasOwn(metrics, metric)), 'REPORT_METRICS');
      for (const metric of SCALAR_METRICS) {
        const result = metrics[metric];
        yield {
          id:`detection:${policy}:${kind}:${camera === null ? 'None' : camera}:${metric}`,
          metric:`annotation_relative_${metric}`,
          sampleCount:camera === null ? allImages : eligible[camera],
          result,
          context:{...report.provenance, semantic_sha256:report.semantic_sha256, scope_kind:kind,
            camera_ordinal:camera, box_policy:policy, counts, exclusions:camera === null ? exclusions : byCamera[camera],
            numerator:result.numerator ?? null, denominator:result.denominator ?? result.defined_cameras ?? 0,
            defined_cameras:result.defined_cameras ?? null, total_cameras:result.total_cameras ?? null,
            undefined_cameras:result.undefined ?? {}},
        };
      }
    }
  }
}

async function publishEvaluation(publication, response, admission, gt, budget) {
  const root = publication.root;
  const {status, manifest_sha256, pending_sha256, ...evidence} = response;
  const {scalar_count, semantic_sha256, results_sha256, scalar_sha256} = evidence;
  requireThat(status === 'EVALUATION_PREPARED' && manifest_sha256 === admission.manifest_sha256 &&
    Object.keys(evidence).length === 4 && [pending_sha256, semantic_sha256, results_sha256, scalar_sha256].every(hash =>
      typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash)) &&
    Number.isInteger(scalar_count) && scalar_count > 0 && scalar_count <= 120, 'EVALUATION_RESPONSE_BINDING');
  const artifacts = ['results.json', 'scalar-results.jsonl'];
  exactInventory(root, [...artifacts, EVALUATION_PENDING]);
  const pendingBytes = readBytes(child(root, EVALUATION_PENDING), MAX_JSON);
  requireThat(sha256(pendingBytes) === pending_sha256 &&
    equal(parseJson(pendingBytes), {status:'PENDING_CONTRACT_VALIDATION', ...evidence}), 'PENDING_EVALUATION_BINDING');
  const reportBytes = readBytes(child(root, 'results.json'), MAX_RESULT);
  requireThat(reportBytes.at(-1) === 10 && sha256(reportBytes) === results_sha256, 'REPORT_HASH');
  const members = new Map(), report = parseJson(reportBytes, members);
  verifyReport(report, members, response, admission, gt);
  const expected = [...reportScalars(report, admission, gt)];
  requireThat(expected.length === scalar_count, 'RESULT_COUNT');
  const scalarFile = child(root, 'scalar-results.jsonl');
  const scalarSize = fs.statSync(scalarFile).size, ids = new Set();
  await validateJsonl(scalarFile, {size_bytes:scalarSize, record_count:scalar_count, sha256:scalar_sha256}, 120, (row, i) => {
    assertContract('evaluation', row);
    const item = expected[i];
    const defined = item.result.value !== null;
    requireThat(!ids.has(row.evaluation_id), 'DUPLICATE_EVALUATION_ID');
    ids.add(row.evaluation_id);
    requireThat(row.schema_version === '1.1.0' && row.evaluation_id === item.id &&
      row.metric.name === item.metric && row.sample_count === item.sampleCount &&
      row.status === item.result.status && row.status === (defined ? 'EVALUATED' : 'INSUFFICIENT_EVIDENCE') &&
      (defined ? row.value === item.result.value && row.unit === 'unitless' :
        row.reason === (item.result.reason ?? 'NO_DEFINED_CAMERA_VALUES')) &&
      equal(row.limitations, report.limitations) && equal(row.dataset_scope, report.provenance.dataset_scope) &&
      equal(row.detection_context, item.context) && row.prediction_artifact.sha256 === manifest_sha256 &&
      row.ground_truth_artifact.sha256 === gt.gt_sha256, 'SCALAR_REPORT_BINDING');
  }, MAX_RESULT);
  // Only Node creates the final marker, inside private staging before the move.
  reconcileFile(root, EVALUATION_PENDING, {sha256:pending_sha256}, MAX_JSON);
  const marker = Buffer.from(JSON.stringify({status:'COMPLETE', ...evidence}) + '\n');
  requireThat(directoryBytes(publication.stage) + BigInt(marker.length) <= BigInt(EVALUATION_ROOM),
    'EVALUATION_RESOURCE_CAP');
  budget.check(marker.length, publication.stage);
  fs.writeFileSync(path.join(root, EVALUATION_MANIFEST), marker, {flag:'wx'});
  fs.unlinkSync(child(root, EVALUATION_PENDING));
  exactInventory(root, [...artifacts, EVALUATION_MANIFEST]);
  reconcileFile(root, 'results.json', {sha256:results_sha256, size_bytes:reportBytes.length}, MAX_RESULT);
  reconcileFile(root, 'scalar-results.jsonl', {sha256:scalar_sha256, size_bytes:scalarSize}, MAX_RESULT);
  reconcileFile(root, EVALUATION_MANIFEST, {sha256:sha256(marker), size_bytes:marker.length}, MAX_JSON);
  exactInventory(root, [...artifacts, EVALUATION_MANIFEST]);
  budget.check(0, publication.stage);
  publication.commit();
  return {semantic_sha256, scalar_count};
}

export async function evaluate({bundleDirectory,gtPath,availabilityPath=null,outputDirectory,tempDirectory,authorization=null}) {
  const admission = await scanBundle(bundleDirectory, manifest => {
    requireThat(manifest.selection.kind === 'FULL', 'SMOKE_SCORING_FORBIDDEN');
    return executionGate(authorization, 'SCORING').token;
  });
  requireThat(admission.authorization || authorization === null, 'FIXTURE_ISOLATION');
  return withResourceBudget(budget => evaluateAdmitted({
    admission, gtPath, availabilityPath, outputDirectory, tempDirectory, budget,
  }), {predictionAdmission:true});
}

async function evaluateAdmitted({admission, gtPath, availabilityPath, outputDirectory, tempDirectory, budget}) {
  let publication, gt;
  const scratch = reserveScratch(tempDirectory ?? path.dirname(admission.root), budget);
  try {
    const request = predictionRequest('ADMIT_PREDICTIONS', admission, scratch.directory);
    const response = await evaluationSession(request, async (accepted, deadline) => {
      const {challenge, ...proof} = accepted;
      requireThat(typeof challenge === 'string' && /^[0-9a-f]{32}$/.test(challenge) &&
        equal(proof, {status:'PREDICTIONS_ADMITTED', manifest_sha256:admission.manifest_sha256,
          dataset_scope:admission.manifest.dataset_scope}), 'PREDICTION_ADMISSION_BINDING');
      return {challenge, groundTruth:await admitGroundTruth(gtPath, availabilityPath, admission, deadline)};
    }, ({challenge, groundTruth}) => {
      gt = groundTruth;
      // The worker has admitted predictions without writing any disk payload.
      // Charge the full raw/generated inventory before allocating evaluation output.
      budget.check(EVALUATION_ROOM);
      publication = reservePublication(outputDirectory, budget);
      const {gt_path, gt_sha256, availability_path, availability_sha256} = gt;
      return {mode:'EVALUATE_ADMITTED', manifest_sha256:admission.manifest_sha256, challenge, gt_path, gt_sha256,
        availability_path, availability_sha256, output_directory:publication.root};
    }, scratch.directory, budget);
    return await publishEvaluation(publication, response, admission, gt, budget);
  } finally {
    scratch.cleanup();
    publication?.cleanup();
  }
}
