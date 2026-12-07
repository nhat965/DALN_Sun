// Authored code is synthetic. Stored decisions are local human review, never AI or source annotation.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const reviewStatuses = Object.freeze(['PENDING', 'CONFIRMED', 'REJECTED', 'UNCERTAIN']);
const actions = ['take', 'put', 'touch'];
const revision = '49cb590723db921a4bd5a38adea92f6abd3f7a00';
const cap = 16 * 1024 * 1024;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const keys = (v, names) => v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === names.length && names.every(k => Object.hasOwn(v, k));
export class ReviewError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
const check = (ok, status = 503, code = 'REVIEW_STORE_UNAVAILABLE') => {
  if (!ok) throw new ReviewError(status, code);
};
function safeDirectory(directory) {
  const absolute = path.resolve(directory);
  let current = path.parse(absolute).root;
  for (const part of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try { fs.mkdirSync(current); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const stat = fs.lstatSync(current);
    check(stat.isDirectory() && !stat.isSymbolicLink());
  }
  return absolute;
}

export function createReviewStore({ directory, snapshot, resolvePrediction, assetClass = 'real' }) {
  check(/^[a-f0-9]{64}$/u.test(snapshot));
  const folder = safeDirectory(directory);
  const file = path.join(folder, 'reviews-' + snapshot + '.jsonl');
  const lock = file + '.lock';
  const scope = { id: 'RetailAction', revision, split: 'validation' };
  const eventKey = (sample, model, event) => JSON.stringify([sample, model, event]);
  function prediction(sample, model, eventId) {
    const event = resolvePrediction(sample, model, eventId);
    check(event && event.source_type === 'PREDICTION' && event.sample_id === sample
      && event.dataset?.id === scope.id && event.dataset.revision === revision
      && event.dataset.split === 'validation' && actions.includes(event.action_class)
      && /^[a-f0-9]{64}$/u.test(event.model?.checkpoint_sha256), 400, 'INVALID_PREDICTION');
    return event;
  }
  function load() {
    let bytes;
    try {
      const initial = fs.lstatSync(file);
      check(initial.isFile() && !initial.isSymbolicLink() && initial.nlink === 1 && initial.size <= cap);
      const fd = fs.openSync(file, 'r');
      try {
        const before = fs.fstatSync(fd);
        check(before.isFile() && before.size === initial.size && before.ino === initial.ino);
        bytes = fs.readFileSync(fd);
        const after = fs.fstatSync(fd);
        check(bytes.length === before.size && after.size === before.size && after.mtimeMs === before.mtimeMs);
      } finally { fs.closeSync(fd); }
    } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    check(!bytes.length || bytes.at(-1) === 10);
    const lines = bytes.toString('utf8').split('\n').filter(Boolean);
    check(lines.length <= 20000);
    const rows = [], latest = new Map(), ids = new Set();
    let previous = null;
    for (const line of lines) {
      const envelope = JSON.parse(line), record = envelope.record;
      check(keys(envelope, ['record', 'previous_sha256', 'sha256'])
        && envelope.previous_sha256 === previous
        && envelope.sha256 === digest({ record, previous_sha256: previous }));
      check(keys(record, ['schema_version','asset_class','source_channel','mode','dataset','snapshot_sha256',
        'record_id','record_version','previous_record_id','created_at','reviewer_id','sample_id','model_key',
        'model_revision','checkpoint_sha256','event_id','event_sha256','action_class','status','note']));
      check(record.schema_version === '1.0.0' && record.asset_class === assetClass
        && record.source_channel === 'HUMAN_REVIEW' && record.mode === 'RESEARCH'
        && keys(record.dataset, ['id','revision','split']) && digest(record.dataset) === digest(scope)
        && record.snapshot_sha256 === snapshot && typeof record.record_id === 'string' && !ids.has(record.record_id)
        && typeof record.reviewer_id === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(record.reviewer_id)
        && reviewStatuses.includes(record.status) && typeof record.note === 'string' && record.note.length <= 1000
        && typeof record.created_at === 'string' && new Date(record.created_at).toISOString() === record.created_at);
      const event = prediction(record.sample_id, record.model_key, record.event_id);
      check(record.event_sha256 === digest(event) && record.model_revision === event.model.revision
        && record.checkpoint_sha256 === event.model.checkpoint_sha256 && record.action_class === event.action_class);
      const key = eventKey(record.sample_id, record.model_key, record.event_id), prior = latest.get(key);
      check(record.record_version === (prior?.record_version ?? 0) + 1
        && record.previous_record_id === (prior?.record_id ?? null));
      latest.set(key, record); ids.add(record.record_id);
      rows.push(record); previous = envelope.sha256;
    }
    return rows;
  }
  function item(event, rows) {
    const review = rows.filter(r => r.event_id === event.event_id && r.sample_id === event.sample_id
      && r.event_sha256 === digest(event)).at(-1) ?? null;
    return { event_id: event.event_id, event_sha256: digest(event), action_class: event.action_class,
      version: review?.record_version ?? 0, status: review?.status ?? 'PENDING', review };
  }
  function view(sample, model, events) {
    const rows = load().filter(r => r.sample_id === sample && r.model_key === model);
    return { schema_version:'1.0.0', mode:'RESEARCH', source_channel:'HUMAN_REVIEW', asset_class:assetClass,
      snapshot_sha256:snapshot, dataset:scope, model_key:model, sample_id:sample,
      items:events.map(event => item(event, rows)), history:rows };
  }
  function append(body) {
    check(keys(body, ['schema_version','mode','snapshot_sha256','sample_id','model_key','event_id','event_sha256',
      'expected_version','status','note','reviewer_id']), 400, 'INVALID_REVIEW');
    check(body.schema_version === '1.0.0' && body.mode === 'RESEARCH' && body.snapshot_sha256 === snapshot
      && /^[0-9]{6}$/u.test(body.sample_id) && typeof body.model_key === 'string'
      && typeof body.event_id === 'string' && body.event_id.length <= 256
      && reviewStatuses.includes(body.status) && Number.isSafeInteger(body.expected_version) && body.expected_version >= 0
      && typeof body.note === 'string' && body.note.length <= 1000
      && typeof body.reviewer_id === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(body.reviewer_id), 400, 'INVALID_REVIEW');
    const event = prediction(body.sample_id, body.model_key, body.event_id);
    check(body.event_sha256 === digest(event), 409, 'PREDICTION_LINEAGE_CHANGED');
    let lockFd;
    try { lockFd = fs.openSync(lock, 'wx'); }
    catch (error) { if (error.code === 'EEXIST') throw new ReviewError(409, 'REVIEW_STORE_BUSY'); throw error; }
    try {
      const rows = load();
      check(rows.length < 20000, 507, 'REVIEW_STORE_LIMIT');
      const matching = rows.filter(r => r.sample_id === body.sample_id && r.model_key === body.model_key);
      const prior = item(event, matching);
      check(body.expected_version === prior.version, 409, 'VERSION_CONFLICT');
      const record = { schema_version:'1.0.0', asset_class:assetClass, source_channel:'HUMAN_REVIEW', mode:'RESEARCH',
        dataset:scope, snapshot_sha256:snapshot, record_id:randomUUID(), record_version:prior.version+1,
        previous_record_id:prior.review?.record_id ?? null, created_at:new Date().toISOString(),
        reviewer_id:body.reviewer_id, sample_id:body.sample_id, model_key:body.model_key,
        model_revision:event.model.revision, checkpoint_sha256:event.model.checkpoint_sha256,
        event_id:event.event_id, event_sha256:digest(event), action_class:event.action_class,
        status:body.status, note:body.note.trim() };
      // Hash chaining detects malformed/reordered records; local filesystem administrators are trusted.
      let previous = null;
      for (const row of rows) previous = digest({ record:row, previous_sha256:previous });
      const payload = { record, previous_sha256:previous };
      const bytes = Buffer.from(JSON.stringify({ ...payload, sha256:digest(payload) })+'\n');
      check((fs.existsSync(file) ? fs.lstatSync(file).size : 0) + bytes.length <= cap, 507, 'REVIEW_STORE_LIMIT');
      const fd = fs.openSync(file, 'a');
      try { check(fs.writeSync(fd, bytes) === bytes.length); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      return { record, item:item(event, [...matching, record]) };
    } finally { fs.closeSync(lockFd); fs.unlinkSync(lock); }
  }
  function summary(sample, model, events) {
    const rows = load().filter(r => r.model_key === model && (!sample || r.sample_id === sample));
    const latest = new Map(rows.map(r => [eventKey(r.sample_id, r.model_key, r.event_id), r]));
    const counters = () => Object.fromEntries(actions.map(a => [a,0]));
    const distribution = Object.fromEntries(['PREDICTION',...reviewStatuses].map(s => [s,counters()]));
    const statusCounts = Object.fromEntries(reviewStatuses.map(s => [s,0]));
    let reviewed = 0;
    for (const event of events) {
      const record = latest.get(eventKey(event.sample_id, model, event.event_id));
      const current = {status:record?.status ?? 'PENDING',version:record?.record_version ?? 0};
      distribution.PREDICTION[event.action_class]++;
      distribution[current.status][event.action_class]++;
      statusCounts[current.status]++;
      reviewed += Number(current.version > 0);
    }
    return { schema_version:'1.0.0', mode:'RESEARCH', asset_class:assetClass, source_channel:'HUMAN_REVIEW',
      scope:{dataset:scope,model_key:model,sample_id:sample ?? null,snapshot_sha256:snapshot},
      ai_event_count:events.length, reviewed_event_count:reviewed, status_counts:statusCounts,
      action_distribution:distribution,review_record_count:rows.length };
  }
  return { view, append, summary };
}
