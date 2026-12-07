import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {getReviewSummary, getSampleReview, predictionDigest, reviewHistoryForEvent, reviewItemForEvent, saveReview} from '../src/retailaction/humanReview.ts';

const dataset = {id: 'RetailAction', revision: 'a'.repeat(40), split: 'validation'};
const model = 'masked_mean_pair';
const scope = {dataset, snapshot_sha256: 'b'.repeat(64), model_key: model, sample_id: '000002'};
const event = {event_id: 'query-1', event_sha256: 'c'.repeat(64), action_class: 'put', version: 0, status: 'PENDING', review: null};
const snapshot = {...scope, schema_version: '1.0.0', mode: 'RESEARCH', source_channel: 'HUMAN_REVIEW', asset_class: 'real', items: [event], history: []};
const prediction = {source_type: 'PREDICTION', event_id: 'query-1', action_class: 'put', model: {revision: 'model-fixture'}};
const signal = new AbortController().signal;
const recordFor = (item, overrides = {}) => ({
  ...scope, schema_version: '1.0.0', mode: 'RESEARCH', source_channel: 'HUMAN_REVIEW', asset_class: 'real',
  model_revision: 'model-fixture', checkpoint_sha256: 'd'.repeat(64),
  event_id: item.event_id, event_sha256: item.event_sha256, action_class: item.action_class,
  record_id: 'record-1', record_version: 1, previous_record_id: null, reviewer_id: 'demo-agent',
  status: 'CONFIRMED', created_at: '2026-12-07T01:00:00Z', note: 'Đã xem hai góc.', ...overrides,
});

test('prediction hash binds to the same full JSON payload as the review server', async () => {
  const version = {...prediction, temporal: {start: 0.1, end: 0.2}};
  assert.equal(await predictionDigest(version), createHash('sha256').update(JSON.stringify(version)).digest('hex'));
  assert.notEqual(await predictionDigest(version), await predictionDigest({...version, temporal: {start: 0.1, end: 0.3}}));
});

test('uses the exact sample/model snapshot and excludes annotation-only evidence', async t => {
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/retailaction/reviews.json?split=validation&sample=000002&model=masked_mean_pair');
    assert.equal(init.signal, signal);
    return Response.json(snapshot);
  });
  const result = await getSampleReview('000002', model, signal);
  assert.deepEqual(reviewItemForEvent(result, prediction), event);
  assert.equal(reviewItemForEvent(result, {...prediction, source_type: 'ANNOTATION'}), undefined);
  assert.equal(reviewItemForEvent(result, {...prediction, action_class: 'take'}), undefined);
  globalThis.fetch.mock.mockImplementation(async () => Response.json({...snapshot, sample_id: '000003'}));
  await assert.rejects(getSampleReview('000002', model, signal), /không khớp/);
});

test('saves a separately versioned decision through the POST route', async t => {
  const record = recordFor(event);
  const item = {...event, version: 1, status: 'CONFIRMED', review: record};
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/retailaction/reviews');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(init.body), {
      schema_version: '1.0.0', mode: 'RESEARCH', snapshot_sha256: scope.snapshot_sha256,
      sample_id: '000002', model_key: model, event_id: 'query-1', event_sha256: event.event_sha256,
      expected_version: 0, status: 'CONFIRMED', note: record.note, reviewer_id: 'demo-agent',
    });
    return Response.json({item, record}, {status: 201});
  });
  assert.deepEqual(await saveReview(snapshot, event, 'CONFIRMED', ' ' + record.note + ' ', 'demo-agent'), item);
  await assert.rejects(saveReview(snapshot, event, 'CONFIRMED', record.note, 'invalid id'), /Mã người ghi nhận/);
  globalThis.fetch.mock.mockImplementation(async () => Response.json({status: 'VERSION_CONFLICT'}, {status: 409}));
  await assert.rejects(saveReview(snapshot, event, 'CONFIRMED', record.note, 'demo-agent'), error => error.conflict === true);
  globalThis.fetch.mock.mockImplementation(async () => Response.json({status: 'PREDICTION_LINEAGE_CHANGED'}, {status: 409}));
  await assert.rejects(saveReview(snapshot, event, 'CONFIRMED', record.note, 'demo-agent'), error => error.conflict === false);
  globalThis.fetch.mock.mockImplementation(async () => Response.json({item, record: {...record, snapshot_sha256: 'f'.repeat(64)}}, {status: 201}));
  await assert.rejects(saveReview(snapshot, event, 'CONFIRMED', record.note, 'demo-agent'), /chưa xác minh/);
  globalThis.fetch.mock.mockImplementation(async () => Response.json({}, {status: 503}));
  await assert.rejects(saveReview(snapshot, event, 'CONFIRMED', record.note, 'demo-agent'), /chưa khả dụng/);
});

test('accepts explicit pending records and validates summary distribution and scope', async t => {
  const pending = {...event, version: 1, review: recordFor(event, {status: 'PENDING', note: ''})};
  t.mock.method(globalThis, 'fetch', async () => Response.json({...snapshot, items: [pending], history: [pending.review]}));
  assert.equal((await getSampleReview('000002', model, signal)).items[0].version, 1);
  const zero = {take: 0, put: 0, touch: 0};
  const put = {...zero, put: 1};
  const summary = {
    source_channel: 'HUMAN_REVIEW', scope: {...scope, sample_id: null}, ai_event_count: 1,
    reviewed_event_count: 1, review_record_count: 2,
    status_counts: {PENDING: 1, CONFIRMED: 0, REJECTED: 0, UNCERTAIN: 0},
    action_distribution: {PREDICTION: put, PENDING: put, CONFIRMED: zero, REJECTED: zero, UNCERTAIN: zero},
  };
  globalThis.fetch.mock.mockImplementation(async (path) => {
    assert.equal(path, '/retailaction/review-summary.json?split=validation&model=masked_mean_pair');
    return Response.json(summary);
  });
  assert.deepEqual(await getReviewSummary(model, null, signal), summary);
  globalThis.fetch.mock.mockImplementation(async () => Response.json({...summary, ai_event_count: 2}));
  await assert.rejects(getReviewSummary(model, null, signal), /không khớp/);
});

test('shows only the selected event history, newest first, and rejects edited lineage or sequence', async t => {
  const other = {...event, event_id: 'query-2', event_sha256: 'e'.repeat(64)};
  const first = recordFor(event);
  const second = recordFor(event, {record_id: 'record-2', record_version: 2, previous_record_id: first.record_id, status: 'UNCERTAIN'});
  const unrelated = recordFor(other, {record_id: 'record-3'});
  const active = {...event, version: 2, status: second.status, review: second};
  const scoped = {...snapshot, items: [active, {...other, version: 1, status: unrelated.status, review: unrelated}],
    history: [first, unrelated, second]};
  t.mock.method(globalThis, 'fetch', async () => Response.json(scoped));
  const result = await getSampleReview('000002', model, signal);
  assert.deepEqual(reviewHistoryForEvent(result, active).map(row => row.record_id), ['record-2', 'record-1']);
  for (const history of [
    [first, {...unrelated, model_key: 'rank0'}, second],
    [first, unrelated, {...second, event_sha256: 'f'.repeat(64)}],
    [unrelated, second, first],
  ]) {
    globalThis.fetch.mock.mockImplementation(async () => Response.json({...scoped, history}));
    await assert.rejects(getSampleReview('000002', model, signal), /không khớp/);
  }
});
