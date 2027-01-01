import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { openIntraday, openIntradayForecast } from '../packages/dataset_manifest/inventory_nhi.mjs';
import { intradayObservation } from '../packages/contracts/inventory_observation.mjs';
import { buildInventoryBundle, reduceInventorySignals } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';

const root = defaultStudy();
const real = { skip: existsSync(join(root, 'tw-nhi.json')) ? false : 'Optional historical NHI index required' };
const scored = { skip: real.skip || (existsSync(join(root, 'risk-tw-nhi.json')) ? false : 'Optional NHI scores required') };
const replay = inventoryBase + 'intraday-replay.json', catalog = inventoryBase + 'intraday-catalog.json';
const key = { dataset: 'tw-nhi', date: '2020-03-28', step: 41, sku: 'MASK-A' };
const store = 'TW-DB85B762D3F7DA';
const q = args => new URLSearchParams({ ...key, store, ...args }).toString();

function client(t) {
  const api = createInventoryQuery();
  t.after(() => api.close());
  return { api, read(args) {
    const result = api.query(replay, q(args));
    assert.equal(result.status, 200, result.body.code);
    assert.equal(result.body.license, 'Open Government Data License 1.0');
    assert.equal(result.body.evidence, 'PUBLIC_RESEARCH_DATA');
    assert.ok(Buffer.byteLength(JSON.stringify(result.body)) < 512*1024);
    return result.body.data;
  } };
}

test('require a verified intraday prefix, registered clock window, mask type, store and schedule', t => {
  const { api } = client(t);
  for (const bad of [{ review: 'true' }, { step: '-1' }, { step: '61' }, { step: '01' }, { store: 'STR-001' },
    { sku: 'MASK' }, { stride: '10' }, { path: 'other' }, { date: '2020-03-27' }, { dataset: 'set-c' }, { index: '' },
    { scoreIndex: 'any' }, { date: '2020-03-23', scoreIndex: 'absent' }]) {
    assert.equal(api.query(replay, q(bad)).status, 400);
  }
  assert.equal(api.query(replay, q({}) + '&step=42').status, 400);
  const post = { session: 1, review: 1, index: 'a'.repeat(64), scoreIndex: 'b'.repeat(64) };
  for (const bad of [{ session: '0' }, { review: 0 }, { index: '' }, { scoreIndex: 'absent' }, { stride: 1 },
    { date: '2020-03-23' }]) assert.equal(api.query(replay, q({ ...post, ...bad })).status, 400);
  assert.equal(api.query(replay, q({ session: 1, review: 1 })).status, 400);
  assert.equal(api.query(catalog, new URLSearchParams({ ...key, session: 1 }).toString()).status, 400);
  assert.equal(api.query(catalog, q({})).status, 400);
  assert.equal(api.query(inventoryBase + 'simulation.json', q({}), {}).status, 400);
  assert.throws(() => intradayObservation({ quantity: 0 }), { code: 'UNVERIFIED_RECORD' });
  assert.throws(() => reduceInventorySignals([], '2020-03-28T02:22:04Z', { asOf: '2020-03-28T02:22:04Z' }),
    { code: 'SCOPE_MISMATCH' });
});

test('a repeated publication cannot create a new observation or delta, and a missed facility is never a zero', real, t => {
  const { api, read } = client(t);
  const r = openIntraday(root);
  t.after(() => r.close());
  const select = (step, sku = key.sku) => r.select({ ...key, store, step, sku });
  const now = select(41);
  const original = now.rows.map(intradayObservation);
  const prefix = read({});
  assert.equal(prefix.review, undefined);
  assert.equal(prefix.state.onHand, 3);
  assert.equal(prefix.state.ledger.observedDelta, -24);
  assert.equal(prefix.state.ledger.unexplainedNetFlow, null);
  assert.equal(prefix.state.ageSeconds, 78);
  assert.ok(original.every(row => row.eventTime <= row.availableAt && row.availableAt <= now.asOf));
  const all = select(60).rows.map(intradayObservation);
  assert.deepEqual(reduceInventorySignals([...all.toReversed(), ...original], now.asOf, now), prefix.state);
  assert.throws(() => reduceInventorySignals(original.slice(1), now.asOf, now), { code: 'SCOPE_MISMATCH' });
  assert.throws(() => reduceInventorySignals(original, now.instant, now), { code: 'SCOPE_MISMATCH' });
  assert.throws(() => reduceInventorySignals(select(41, 'MASK-C').rows.map(intradayObservation), now.asOf, now),
    { code: 'SCOPE_MISMATCH' });
  const zero = read({ step: 42 });
  const repeat = read({ step: 43 });
  assert.equal(zero.state.onHand, 0);
  assert.equal(zero.decision.action, 'VERIFY_STOCK_LEVEL');
  assert.equal(repeat.state.ageSeconds, zero.state.ageSeconds + 118);
  assert.equal(repeat.state.ledger.status, 'REPEATED_PUBLICATION');
  assert.equal(repeat.state.ledger.observedDelta, null);
  assert.deepEqual(repeat.observations, zero.observations);
  assert.equal(repeat.decision.caseReference, zero.decision.caseReference);
  assert.equal(zero.scenario.carried, 27);
  assert.equal(zero.scenario.guarded, null);
  assert.equal(zero.scenario.comparison, 'FALSE_POSITIVE_BALANCE');
  const every = read({ step: 42, stride: 1 });
  assert.deepEqual(every.state, zero.state);
  assert.equal(every.scenario.guarded, 0);
  assert.notEqual(every.scenario.outputChecksum, zero.scenario.outputChecksum);
  const gap = { store: 'TW-977084CDE4167C' };
  const missing = read({ ...gap, step: 48 });
  assert.equal(missing.state.inventoryStatus, 'UNKNOWN_INVENTORY');
  assert.equal(missing.state.onHand, null);
  assert.equal(missing.decision.action, 'CHECK_INVENTORY_RECORD');
  assert.equal(missing.anomalies[0].anomalyType, 'FACILITY_REPORT_MISSING');
  const repeatedGap = read({ ...gap, step: 49 });
  assert.equal(repeatedGap.state.repeatedPublication, true);
  assert.equal(repeatedGap.state.onHand, null);
  assert.equal(repeatedGap.state.ledger.observedDelta, null);
  assert.equal(repeatedGap.decision.action, 'CHECK_INVENTORY_RECORD');
  assert.deepEqual(repeatedGap.observations, missing.observations);
  assert.equal(read({ ...gap, step: 56 }).state.inventoryStatus, 'STALE_INVENTORY');
  assert.equal(read({ ...gap, step: 48, review: 1 }).review.status, 'MISSING');
  const absent = api.query(catalog, new URLSearchParams({ ...key, step: 48, q: gap.store, filter: 'missing' }).toString());
  assert.deepEqual(absent.body.data.items, [{ store: gap.store, remaining: null }]);
  assert.equal(api.query(replay, q({ index: '0'.repeat(64) })).status, 409);
  assert.equal(api.query(replay, q({ store: 'TW-00000000000000' })).status, 404);
});

test('rank without outcome filtering. Verify score provenance, additive explanation and both sides of post-review', scored, t => {
  const { read } = client(t);
  const observed = read({});
  assert.equal(observed.mode, 'AS_OF');
  assert.equal(observed.score.position, 1);
  assert.equal(observed.score.budget, Math.ceil(observed.score.total/100));
  const model = observed.score.explanation;
  const logit = model.features.reduce((v, f) => v + f.effect, model.baseline);
  assert.ok(Math.abs(observed.score.risk - 1/(1+Math.exp(-logit))) < 1e-10);
  assert.equal(observed.decision.action, 'MONITOR_STOCKOUT_RISK');
  assert.equal(observed.alert.alertId, observed.workItem.alertReference);
  assert.equal(observed.workItem.ownerGroup, null);
  assert.deepEqual(read({ scoreIndex: observed.scoreIndex }), observed);
  for (const scoreIndex of ['absent', '0'.repeat(64)]) {
    const changed = read({ scoreIndex });
    assert.deepEqual(changed.state, observed.state);
    assert.deepEqual(changed.scenario, observed.scenario);
    assert.equal(changed.scoreStatus, 'UNAVAILABLE');
    assert.equal(changed.scoreChanged, true);
    for (const k of ['score', 'decision', 'alert', 'workItem']) assert.equal(changed[k], null);
    assert.equal(read({ scoreIndex, step: 42 }).decision.action, 'VERIFY_STOCK_LEVEL');
  }
  const later = read({ review: 1 });
  assert.equal(later.mode, 'POST_REVIEW');
  assert.equal(later.review.onHand, 0);
  assert.deepEqual(later.state, observed.state);
  assert.deepEqual(later.score, observed.score);
  assert.equal(JSON.stringify(observed).includes(later.review.asOf), false);
  const wrong = read({ store: 'TW-C338900CB09965', step: 17, review: 1 });
  assert.equal(wrong.review.onHand, 3);
  assert.equal(wrong.score.position, 1);
  const end = read({ sku: 'MASK-C', step: 60, review: 1 });
  assert.equal(end.review.status, 'OUTSIDE_WINDOW');
  assert.equal(end.score.status, 'EXPLORATORY');
  const db = openIntraday(root);
  const scores = openIntradayForecast(root, db);
  t.after(() => { scores.close(); db.close(); });
  const past = db.select({ ...key, store, step: 40 });
  const state = reduceInventorySignals(past.rows.map(intradayObservation), past.asOf, past);
  assert.throws(() => buildInventoryBundle(state, null, observed.score), { code: 'SCOPE_MISMATCH' });
  const score = scores.read(past);
  assert.throws(() => buildInventoryBundle(state, null, { ...score }), { code: 'SCOPE_MISMATCH' });
  assert.equal(read({ date: '2020-03-23' }).scoreStatus, 'TRAINING_WINDOW');
});

test('a session requires explicit post-review and matching versions, including at missing origin rows', scored, t => {
  const { api, read } = client(t);
  const { body: list } = api.query(catalog, new URLSearchParams(key).toString());
  const version = { index: list.index, scoreIndex: list.data.scoreIndex };
  const request = { ...version, review: 1, session: 1 };
  const observed = read(version);
  assert.equal(observed.session, undefined);
  assert.equal(read({ ...version, review: 1 }).session, undefined);
  const post = read(request);
  assert.equal(post.mode, 'POST_REVIEW');
  assert.equal(post.session.rows.length, 61);
  for (const k of ['state','decision','alert','workItem','scenario']) assert.equal(post[k], undefined);
  const row = post.session.rows[key.step];
  assert.equal(row.result, 'HIT');
  assert.equal(row.targetBalance, 0);
  assert.equal(row.targetAt, read({ review: 1 }).review.asOf);
  assert.equal(row.risk, observed.score.risk);
  assert.equal(row.selected, true);
  assert.equal(post.session.rows[42].result, 'NO_FORECAST');
  assert.deepEqual(read(version), observed);
  for (const key of ['index','scoreIndex']) {
    assert.equal(api.query(replay, q({ ...request, [key]: 'a'.repeat(64) })).status, 409);
  }
  const missing = read({ ...request, store: 'TW-977084CDE4167C', step: 48 }).session.rows;
  assert.equal(missing[43].result, 'MISSING');
  assert.equal(missing[43].targetBalance, null);
  assert.equal(missing[48].result, 'NO_FORECAST');
  assert.equal(missing[48].risk, null);
  const end = read({ ...request, sku: 'MASK-C', step: 60 }).session.rows.at(-1);
  assert.equal(end.result, 'OUTSIDE_WINDOW');
  assert.equal(end.targetAt, null);
});

const transfer = { skip: existsSync(join(root, 'nhi-2020-04-25', 'study', 'risk-tw-nhi.json')) ?
  false : 'Optional NHI transfer working partition required' };
test('archived April decisions use only the same-day prefix and reproduce the morning comparison', transfer, t => {
  const { api, read } = client(t);
  const choice = { date: '2020-04-25', step: 40, store: 'TW-24F48F0D58430B', sku: 'MASK-C' };
  const { body } = api.query(catalog, new URLSearchParams({ ...key, date: choice.date, step: choice.step }).toString());
  assert.equal(body.revision, 'nhi-116285-transfer-20200330-0425-v1');
  const params = { ...choice, index: body.index, scoreIndex: body.data.scoreIndex };
  const initial = read(params);
  assert.equal(initial.state.onHand, 2);
  assert.equal(initial.score.position, 68);
  assert.equal(initial.timeline.length, 41);
  assert.equal(initial.state.repeatedPublication, true);
  assert.ok(initial.observations.every(o => o.eventTime.startsWith(choice.date) && o.availableAt <= initial.asOf));
  const post = read({ ...params, review: 1, session: 1 }).session;
  assert.equal(JSON.stringify(initial).includes(post.end), false);
  assert.equal(post.rows[40].result, 'HIT');
  assert.equal(post.rows[40].targetBalance, 0);
  assert.equal(post.rows.filter(r => r.result === 'MISSED_ZERO').length, 4);
  assert.equal(post.rows.filter(r => r.result === 'FALSE_ALERT').length, 9);
  for (const row of post.rows) {
    const prefix = read({ ...params, review: 1, step: row.step });
    assert.equal(row.remaining, prefix.state.onHand);
    assert.equal(row.risk, prefix.score?.risk ?? null);
    assert.equal(row.selected, prefix.decision?.action === 'MONITOR_STOCKOUT_RISK');
    assert.equal(row.targetBalance, prefix.review.onHand ?? null);
  }
  if (!real.skip) {
    assert.equal(api.query(replay, q({ index: body.index })).status, 409);
    assert.equal(read({}).state.onHand, 3);
    assert.deepEqual(read(params), initial);
  }
});
