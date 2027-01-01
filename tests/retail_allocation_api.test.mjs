import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { createIntelligenceQuery, intelligenceBase } from '../packages/retail_dashboard/intelligence_api.mjs';
import { allocationRoot, openAllocationIndex, verifyDescriptor } from '../packages/retail_dashboard/allocation_index.mjs';
import { openTrainReasons } from '../packages/retail_dashboard/allocation_explanation.mjs';
import { capacityReview, contentionReview, priorLoadReview, timingReview } from '../packages/retail_dashboard/allocation_findings.mjs';
import { readPublicJson } from '../packages/retail_dashboard/retail_history.mjs';
import { createAllocationQuery } from '../packages/retail_dashboard/allocation_api.mjs';
import { afterFalseAlert, createAllocationStream } from '../packages/retail_dashboard/allocation_replay.mjs';

const real = { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'requires the verified public development or retrospective index' };
const ask = (api, route, params) => api.query(intelligenceBase + route + '.json', new URLSearchParams(params).toString());
const realQuery = () => createIntelligenceQuery('enable-public-research-without-v1', allocationRoot());

test('read only, unavailable, strict query allowlist and explicit review gate', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'policy-'));
  const api = createIntelligenceQuery('enabled', path.join(tmp, 'study'));
  try {
    assert.equal(ask(api, 'allocation-catalog', {}).status, 503);
    assert.equal(ask(api, 'allocation-findings', {}).status, 400);
    assert.equal(ask(api, 'allocation', { path: '../wrong' }).status, 400);
    assert.equal(ask(api, 'allocation', { capacity: 20 }).status, 400);
    assert.equal(api.query(intelligenceBase + 'allocation.json', 'hour=6&hour=9').status, 400);
    assert.equal(ask(api, 'allocation', { revision: 'v1' }).status, 409);
    assert.equal(ask(createIntelligenceQuery(undefined), 'allocation-catalog', {}).status, 503);
  } finally { api.close(); rmdirSync(tmp); }
});

test('auxiliary ordering requires explicit review on the same train model and matches ordinary P2', real, t => {
  const api = realQuery();
  t.after(() => api.close());
  const point = { store: 0, product: 379, hour: 7, date: '2024-05-02' };
  const frame = ask(api, 'allocation', { ...point, view: 'review' }).body;
  const query = { ...point, model: frame.scope.modelVersion, view: 'review' };
  const compare = extra => ask(api, 'allocation-order', { ...query, ...extra });
  for (const extra of [{ view: 'replay' }, { date: '2025-07-14' }, { date: '2024-06-26' }, { path: 'file' },
    { policy: 'P2_EARLY' }, { hour: 19 }, { product: 'focus' }, { filter: 'all' }]) assert.equal(compare(extra).status, 400);
  assert.equal(ask(api, 'allocation-order', point).status, 400);
  assert.equal(ask(api, 'allocation-order', { ...point, view: 'review' }).status, 400);
  assert.equal(ask(api, 'allocation-order', { ...point, model: query.model }).status, 400);
  for (const field of ['selector','revision','model','protocol']) assert.equal(compare({ [field]: 'bad' }).status, 409);
  const { status, body } = compare({});
  assert.equal(status, 200);
  assert.deepEqual(body.schedule, frame.allocations[1].plan);
  assert.equal(body.modelSha256, frame.scope.modelSha256);
  assert.equal(body.focus.score, frame.timeline[1].score);
  assert.equal(body.focus.decisions[1].priority, Math.fround((body.focus.score + body.focus.early)/2));
  const ids = (list, i) => list.filter(x => x.decisions[i].reason === 'ISSUED')
    .map(x => [x.hour, x.product, x.decisions[i].before, x.outcome.lead]).sort();
  assert.deepEqual(ids(body.checks, 0), ids(frame.review.checks, 1));
  assert.ok(ids(body.checks, 1).length <= 10);
  assert.equal(compare({ product: 635, date: '2024-05-08', hour: 11 }).body.focus, null);
  assert.ok(Buffer.byteLength(JSON.stringify(body)) < 16000);
  assert.doesNotMatch(JSON.stringify(body), /workItemId|decisionId|alertId|\.sqlite|eval:/);
});

test('train factors are optional, bound to one scored SKU and never include outcomes', real, t => {
  const api = realQuery();
  t.after(() => api.close());
  const date = '2024-05-02';
  const point = { store: 0, product: 379, hour: 7, date };
  const frame = ask(api, 'allocation', point);
  assert.equal(frame.status, 200);
  const row = frame.body.timeline.at(-1);
  const q = { ...point, model: frame.body.scope.modelVersion };
  const explain = extra => ask(api, 'allocation-explanation', { ...q, ...extra });
  assert.equal(ask(api, 'allocation-explanation', point).status, 400);
  for (const extra of [{ path: 'index' }, { view: 'review' }, { policy: 'P2' }, { hour: 19 }, { hour: 5 },
    { product: 'focus' }, { date: '2024-06-26' }, { date: '2025-07-14' }]) assert.equal(explain(extra).status, 400);
  for (const name of ['model','protocol','selector','revision']) assert.equal(explain({ [name]: 'wrong' }).status, 409);
  assert.equal(explain({ date: '2024-05-09' }).status, 409);
  const unavailable = explain({ product: 635, date: '2024-05-08', hour: 11 });
  assert.equal(unavailable.body.status, 'NOT_ELIGIBLE');
  assert.equal(unavailable.body.explanation, null);
  const { status, body } = explain({});
  assert.equal(status, 200);
  assert.equal(body.score, row.score);
  assert.equal(body.threshold, frame.body.scope.threshold);
  assert.equal(body.modelSha256, frame.body.scope.modelSha256);
  assert.ok(body.score >= Math.fround(body.threshold));
  assert.ok(Buffer.byteLength(JSON.stringify(body)) < 2300);
  assert.doesNotMatch(JSON.stringify(body), /outcome|review|episodes|\.sqlite|observed|lead|activity|eval:/i);
  const root = allocationRoot();
  const meta = readPublicJson(root, 'd35.json');
  const temp = mkdtempSync(path.join(tmpdir(), 'why-'));
  try { assert.equal(openTrainReasons(temp, meta), null); }
  finally { rmdirSync(temp); }
  assert.throws(() => openTrainReasons(root, { ...meta, split: 'eval' }));
  if (process.env.SMARTSTORE_TEST_ALLOCATION_EXPLANATIONS !== '1' && !existsSync(path.join(root, 'd35-reasons.json'))) {
    assert.equal(body.status, 'NOT_RUN');
    assert.equal(body.explanation, null);
    return;
  }
  assert.equal(body.status, 'AVAILABLE');
  const x = body.explanation;
  assert.equal(x.modelSha256, meta.primarySha256);
  assert.equal(x.sourceReference, row.reference);
  assert.equal(x.terms.length, 3);
  const raw = x.terms.reduce((a,r) => a + r.contribution, x.base + x.remaining);
  assert.ok(Math.abs(1/(1+Math.exp(-raw)) - row.score) < 1e-6);
  for (const field of ['dataSha256','foldSha256','modelSha256','primarySha256','revision'])
    assert.throws(() => openTrainReasons(root, { ...meta, [field]: 'f'.repeat(64) }));
  const index = openAllocationIndex(root, 35);
  t.after(() => index.close());
  const reader = openTrainReasons(root, meta);
  t.after(() => reader.close());
  const series = index.read(0).series.find(s => s.productId === point.product);
  assert.throws(() => reader.get(series, 7, 7));
  assert.throws(() => reader.get(series, 0, 19));
  const observed = [];
  const protectedSeries = { ...series, origin(d,h) { observed.push([d,h]); return series.origin(d,h); },
    hour(d,h) { observed.push([d,h]); return series.hour(d,h); } };
  assert.deepEqual(reader.get(protectedSeries, 0, 7), x);
  assert.deepEqual(observed, [[0,7],[0,7]]);
  assert.throws(() => reader.get({ ...series, origin: () => ({ score: 1 }) }, 0, 7));
  assert.equal(ask(api, 'allocation', { ...point, view: 'review' }).body.positionChecksum, frame.body.positionChecksum);
});

test('timing review needs a full train group, valid forecast hashes and unchanged parent outcomes', real, () => {
  const root = allocationRoot();
  const group = 'development';
  const result = readPublicJson(root, group+'-results.json');
  const { review } = readPublicJson(root, group+'-published.json');
  const tmp = mkdtempSync(path.join(tmpdir(), 'timing-'));
  try { assert.deepEqual(timingReview(tmp, result, review), { status: 'NOT_RUN' }); }
  finally { rmdirSync(tmp); }
  assert.deepEqual(timingReview(root, { population: 'transfer' }, review), { status: 'UNAVAILABLE' });
  if (process.env.SMARTSTORE_TEST_ALLOCATION_TIMING !== '1' &&
      !result.weeks.every(w => existsSync(path.join(root, 'd'+w.fold+'-timing.json')))) return;
  const table = timingReview(root, result, review);
  assert.equal(table.status, 'AVAILABLE');
  assert.equal(table.receipts.length, 3);
  for (const r of table.rows) {
    const sealed = result.combined.policies[r.policy];
    assert.equal(Object.values(r.near).reduce((s,v) => s+v), sealed.near);
    assert.equal(Object.values(r.false).reduce((s,v) => s+v), sealed.false);
  }
  for (const mutate of [w => { w.modelSha256 = '0'.repeat(64); }, w => { w.traceSha256 = '0'.repeat(64); },
    w => { w.policies.P1.near++; }, w => { w.policies.P3.false--; }]) {
    const altered = structuredClone(result);
    mutate(altered.weeks[0]);
    assert.equal(timingReview(root, altered, review).status, 'UNAVAILABLE');
  }
});

test('competing jobs are only counted on the matching P2 timing review', real, t => {
  const root = allocationRoot();
  const api = realQuery();
  t.after(() => api.close());
  const q = { store: 0, date: '2024-05-02' };
  const replay = ask(api,'allocation',{...q,product:'focus',hour:8});
  assert.equal(replay.status,200);
  assert.doesNotMatch(JSON.stringify(replay.body),/contention|noneIssued|issuedAnyFalse|issuedAllHit/);
  const result = readPublicJson(root,'development-results.json');
  const { review } = readPublicJson(root,'development-published.json');
  const timing = timingReview(root,result,review);
  if (process.env.SMARTSTORE_TEST_ALLOCATION_CONTENTION !== '1' &&
      !result.weeks.every(w => existsSync(path.join(root, 'd'+w.fold+'-contention.json')))) return;
  const study = ask(api,'allocation-findings',{...q,view:'review'}).body;
  assert.equal(study.contention.status,'AVAILABLE');
  assert.deepEqual(study.contention,contentionReview(root,result,review,timing));
  for (const k of ['missed','near']) assert.equal(Object.values(study.contention[k]).reduce((x,y)=>x+y,0),
    timing.rows[2][k].DEFERRED);
  assert.equal(contentionReview(root,{...result,population:'transfer'},review,timing).status,'UNAVAILABLE');
  assert.equal(contentionReview(root,result,{...review,bytes:0},timing).status,'UNAVAILABLE');
  const wrong = structuredClone(timing);
  wrong.receipts.reverse();
  assert.equal(contentionReview(root,result,review,wrong).status,'UNAVAILABLE');
  const tmp = mkdtempSync(path.join(tmpdir(),'competing-'));
  try { assert.equal(contentionReview(tmp,result,review,timing).status,'NOT_RUN'); }
  finally { rmdirSync(tmp); }
});

test('calendar upper bounds stay in postmortems and bind every timing receipt and trace', real, t => {
  const root = allocationRoot();
  const api = realQuery();
  t.after(() => api.close());
  const q = { store: 0, date: '2024-05-02' };
  const live = ask(api, 'allocation', { ...q, product: 'focus', hour: 12 });
  assert.equal(live.status, 200);
  assert.doesNotMatch(JSON.stringify(live.body), /competingDays|budgetBound|additionalLoss|qualified|latest|capacity/);
  assert.equal(ask(api,'allocation-episodes',q).status, 400);
  const review = ask(api, 'allocation-episodes', { ...q, view: 'review', page: 0, size: 1 }).body;
  assert.deepEqual(review.capacity, ask(api, 'allocation-episodes', {
    ...q, policy: 'P3', compare: 'P1', view: 'review', page: 1, filter: 'all', size: 5,
  }).body.capacity);
  const source = readPublicJson(root, 'development-results.json');
  const { review: ref } = readPublicJson(root, 'development-published.json');
  const timing = timingReview(root, source, ref);
  if (process.env.SMARTSTORE_TEST_ALLOCATION_CAPACITY !== '1' &&
      !source.weeks.every(w => existsSync(path.join(root, 'd'+w.fold+'-capacity.json')))) return;
  const limits = capacityReview(root, source, ref, timing);
  assert.equal(limits.status, 'AVAILABLE');
  assert.equal(limits.days, source.combined.policies.P0.storeDays);
  assert.equal(limits.qualified, limits.budgetBound+limits.budgetLoss);
  assert.deepEqual(ask(api,'allocation-findings',{ ...q, view: 'review' }).body.capacity, limits);
  for (const k of ['P1','P2']) {
    assert.equal(limits[k].ceiling+limits[k].additionalLoss, limits.budgetBound);
    assert.ok(limits[k].ceiling >= source.combined.policies[k].early);
  }
  const tmp = mkdtempSync(path.join(tmpdir(), 'limits-'));
  try { assert.equal(capacityReview(tmp, source, ref, timing).status, 'NOT_RUN'); }
  finally { rmdirSync(tmp); }
  assert.equal(capacityReview(root, source, ref, { ...timing, receipts: [] }).status, 'UNAVAILABLE');
  assert.equal(capacityReview(root, source, { ...ref, bytes: 1 }, timing).status, 'UNAVAILABLE');
  const altered = structuredClone(source);
  altered.weeks[1].traceSha256 = '0'.repeat(64);
  assert.equal(capacityReview(root, altered, ref, timing).status, 'UNAVAILABLE');
  assert.equal(capacityReview(root, { ...source, population: 'transfer' }, ref, timing).status, 'UNAVAILABLE');
});

test('load analysis is optional and bound to the exact reviewed weeks and common days', real, () => {
  const root = allocationRoot();
  for (const group of ['development','retrospective']) {
    if (!existsSync(path.join(root, group + '-published.json'))) continue;
    const result = readPublicJson(root, group + '-results.json');
    const { review } = readPublicJson(root, group + '-published.json');
    const empty = mkdtempSync(path.join(tmpdir(), 'load-'));
    try { assert.deepEqual(priorLoadReview(empty, result, review), { status: 'NOT_RUN' }); }
    finally { rmdirSync(empty); }
    assert.deepEqual(priorLoadReview(root, { population: 'transfer' }, review), { status: 'UNAVAILABLE' });
    if (!existsSync(path.join(root, group + '-prior-load-ref.json'))) continue;
    const response = priorLoadReview(root, result, review);
    assert.equal(response.status, 'AVAILABLE');
    assert.equal(response.rows.length, 3);
    assert.equal(response.rows.reduce((n,b) => n+b.days, 0), 898 * 7 * result.weeks.length);
    assert.deepEqual(priorLoadReview(root, result, { ...review, sha256: '0'.repeat(64) }), { status: 'UNAVAILABLE' });
    for (const mutate of [r => { r.weeks[0].foldSha256 = '0'.repeat(64); },
      r => { r.combined.policies.P0.fullDays++; }, r => { r.combined.policies.P2.early++; }]) {
      const changed = structuredClone(result);
      mutate(changed);
      assert.deepEqual(priorLoadReview(root, changed, review), { status: 'UNAVAILABLE' });
    }
  }
});

test('real allocation endpoints are bounded, isolated and linked to temporal observations', real, () => {
  const api = realQuery();
  try {
    const cat = ask(api, 'allocation-catalog', { store: 0 });
    assert.equal(cat.status, 200);
    assert.equal(cat.body.stores.length, 898);
    const req = { store: 0, product: cat.body.products[0].product, hour: 18,
      date: cat.body.initialDate, policy: 'P0', compare: 'P2', size: 3 };
    for (const change of [{ date: '2024-06-26' }, { hour: 5 }, { size: 0 }, { size: 21 }, { compare: 'P0' },
      { policy: 'P4' }, { page: -1 }, { view: 'both' }, { hour: '06' }, { filter: 'later' }]) {
      assert.equal(ask(api, 'allocation', { ...req, ...change }).status, 400);
    }
    for (const pin of ['model', 'protocol', 'revision', 'position', 'selector']) {
      assert.equal(ask(api, 'allocation', { ...req, [pin]: 'changed' }).status, 409);
    }
    const x = ask(api, 'allocation', req);
    assert.equal(x.status, 200);
    assert.equal(x.body.review, null);
    assert.equal('priorLoad' in x.body, false, 'no aggregate outcomes in replay');
    assert.ok(JSON.stringify(x.body).length < 131072);
    assert.ok(!JSON.stringify(x.body).includes('.sqlite'));
    assert.equal(x.body.ranking.items.length, 3);
    const filtered = ask(api, 'allocation', { ...req, page: 1, category: cat.body.products[0].category });
    assert.deepEqual(x.body.allocations, filtered.body.allocations);
    assert.equal(x.body.positionChecksum, filtered.body.positionChecksum);
    const assignments = x.body.allocations.flatMap(a => a.work);
    assert.ok(assignments.length > 0);
    for (const k of ['alertId', 'decisionId', 'workItemId', 'replayReference']) {
      assert.equal(new Set(assignments.map(w => w[k])).size, assignments.length);
    }
    for (const item of assignments) {
      assert.equal(item.queue, 'RESEARCH_ONLY');
      assert.equal(item.executable, false);
      assert.match(item.sourceReference, /^train:\d+:\d+$/);
      assert.equal(item.availableAt, item.date + 'T' + String(item.hour + 1).padStart(2, '0') + ':00');
      assert.equal(item.outcome, null);
      assert.equal(item.used + item.remaining, 10);
      assert.equal(item.schedule.length, item.hour - 5);
      assert.ok(item.schedule.at(-1) >= item.used);
    }
    assert.equal(ask(api, 'overview', {}).status, 503, 'v1 does not open the allocation index');
    assert.equal(ask(api, 'allocation', { ...req, view: 'review' }).body.positionChecksum, x.body.positionChecksum);
  } finally { api.close(); }
  assert.equal(ask(api, 'allocation-catalog', {}).status, 503);
});

test('focus uses only current admissions and resolves to the same explicit replay reference', real, () => {
  const api = realQuery();
  try {
    const cat = ask(api, 'allocation-catalog', { store: 0 }).body;
    const kinds = new Set();
    for (const [policy,compare] of [['P0','P2'], ['P1','P3']]) {
      for (const hour of [6,7,8,9,12,13,14,16,18,21]) {
        const q = { store: 0, product: 'focus', date: cat.initialDate, hour, policy, compare };
        const frame = ask(api, 'allocation', q).body;
        const issued = frame.allocations.flatMap(a => a.work.filter(w => w.hour === hour));
        const byScore = [...issued].sort((a,b) => b.score - a.score || a.product - b.product);
        const onlyOne = byScore.find(w => byScore.filter(z => z.product === w.product).length === 1);
        const product = onlyOne?.product ?? byScore[0]?.product ?? frame.ranking.items[0].product;
        kinds.add(onlyOne ? 'one' : issued.length ? 'both' : 'no-work');
        assert.equal(frame.scope.product, product);
        assert.deepEqual(frame, ask(api, 'allocation', { ...q, product }).body);
        assert.equal(ask(api, 'allocation', { ...q, view: 'review' }).body.positionChecksum, frame.positionChecksum);
        assert.equal(ask(api, 'allocation', { ...q, filter: 'skipped', page: 1 }).body.scope.product, product);
      }
    }
    assert.ok(kinds.has('one') && kinds.has('no-work'));
  } finally { api.close(); }
});

test('paired changes locate the exact admitted SKU and distinguish near losses from missed onsets', real, t => {
  const api = realQuery();
  t.after(() => api.close());
  const date = ask(api, 'allocation-catalog', {}).body.initialDate;
  const query = { date, store: 65, policy: 'P0', compare: 'P2', view: 'review', kind: 'earlyLoss', size: 4 };
  const get = args => ask(api, 'allocation-changes', { ...query, ...args });
  for (const args of [{ kind: 'other' }, { size: 21 }, { view: 'replay' }, { date: '2024-07-02' },
    { compare: 'P0' }, { page: 210 }, { store: 898 }, { hour: 17 }, { filename: 'test' }])
    assert.equal(get(args).status, 400);
  assert.equal(get({ model: 'stale' }).status, 409);
  const { policies: rows } = ask(api, 'allocation-findings', { view: 'review', store: 65, date }).body.storeReview;
  const { counts } = get({}).body;
  assert.equal(counts.earlyGain - counts.earlyLoss, rows[2].early - rows[0].early);
  assert.equal(counts.falseAdded - counts.falseSaved, rows[2].false - rows[0].false);
  const reverse = get({ policy: 'P2', compare: 'P0' }).body;
  assert.deepEqual(reverse.counts, { earlyLoss: counts.earlyGain, earlyGain: counts.earlyLoss,
    falseSaved: counts.falseAdded, falseAdded: counts.falseSaved });
  for (const [kind, n] of Object.entries(counts)) {
    const keys = new Set();
    for (let page = 0; page*query.size < n; page++) {
      const result = get({ kind, page });
      assert.equal(result.status, 200);
      assert.equal(result.body.review, true);
      assert.equal(result.body.items.length, Math.min(n-page*query.size, query.size));
      for (const x of result.body.items) {
        assert.equal(x.kind, kind);
        keys.add([x.date,x.product,x.onset ?? x.hour].join('.'));
        if (page) continue;
        const q = { store: 65, product: x.product, date: x.date, hour: x.hour, model: x.modelVersion };
        const replay = ask(api, 'allocation', q).body;
        assert.equal(replay.review, null);
        const row = ask(api, 'allocation', { ...q, view: 'review' }).body;
        const issued = ['earlyLoss','falseSaved'].includes(kind) ? 0 : 1;
        const peer = 1-issued;
        const at = row.timeline[x.hour-6];
        assert.equal(at.decisions[issued].reason, 'ISSUED');
        assert.equal(at.decisions[issued].after, x.used);
        assert.equal(at.decisions[peer].reason, x.otherReason);
        if (kind.startsWith('early')) {
          assert.equal(at.outcome.status, 'EARLY');
          const episode = row.review.episodes.find(e => e.start === x.onset);
          assert.deepEqual(episode.decisions[issued], { hour: x.hour, reason: 'EARLY' });
          assert.equal(episode.decisions[peer].reason === 'NEAR', x.nearHour !== null);
          if (x.nearHour !== null) assert.equal(episode.decisions[peer].hour, x.nearHour);
          else assert.notEqual(episode.decisions[peer].reason, 'EARLY');
        } else {
          assert.equal(at.outcome.status, 'FALSE');
          assert.equal(x.onset, null);
        }
      }
    }
    assert.equal(keys.size, n);
  }
});

test('mutating the future cannot change an earlier API response, rank, schedule or alert', real, () => {
  const root = allocationRoot();
  const standard = createAllocationQuery(root);
  for (const cut of [6, 12, 18]) {
    let altered = 0;
    const changed = createAllocationQuery(root, (dir, d) => {
      const index = openAllocationIndex(dir, d);
      return { ...index, read(store) {
        const { plans, series } = index.read(store);
        const updated = series.map(sku => {
          function change(row, h) {
            if (h <= cut) return row;
            altered++;
            const copy = { ...row, sale: row.sale + 3, stock: 1 - row.stock };
            if (Object.hasOwn(row, 'score')) copy.score = row.stock && h <= 18 ? .98 : null;
            return copy;
          }
          return { ...sku, hour: (day, h) => change(sku.hour(day, h), h),
            origin: (day, h) => change(sku.origin(day, h), h),
            stockAt: (day, h) => h <= cut ? sku.stockAt(day, h) : 1 - sku.stockAt(day, h) };
        });
        return { plans, series: updated };
      } };
    });
    try {
      const base = { store: '0', product: '6', date: '2024-05-02', hour: String(cut) };
      for (const [policy, compare] of [['P0', 'P1'], ['P2', 'P3']]) {
        const q = { ...base, policy, compare };
        const reference = standard.query('allocation', q);
        assert.equal(reference.status, 200);
        assert.equal(reference.body.timeline.length, cut - 5);
        assert.ok(reference.body.timeline.every(x => x.outcome === null));
        assert.deepEqual(changed.query('allocation', q), reference);
        const focus = { ...q, product: 'focus' };
        assert.deepEqual(changed.query('allocation', focus), standard.query('allocation', focus));
      }
      assert.equal(altered, 0, 'replay must not even request a subsequent observation');
      const review = changed.query('allocation', { ...base, view: 'review' });
      assert.equal(review.status, 200);
      assert.ok(altered > 0);
      assert.notDeepEqual(review.body.timeline, standard.query('allocation', { ...base, view: 'review' }).body.timeline);
    } finally { changed.close(); }
  }
  standard.close();
});

test('close, restart mid-day and exhaust identically on real series, reject stale model and scope', real, () => {
  const root = allocationRoot();
  let source = openAllocationIndex(root, 35);
  const variants = ['P0', 'P1', 'P2', 'P3'].map(policy => {
    const scope = { policy, store: 0, date: source.week[0] };
    const stream = createAllocationStream(source, scope);
    while (stream.cursor < 11) stream.next();
    const saved = structuredClone(stream.checkpoint());
    while (stream.cursor < 18) stream.next();
    return { scope, saved, final: stream.checkpoint() };
  });
  for (const k of ['modelSha256', 'dataSha256', 'protocolSha256']) {
    assert.throws(() => verifyDescriptor({ ...source.meta, [k]: '0'.repeat(64) }, 35));
  }
  source.close();
  source = openAllocationIndex(root, 35);
  try {
    for (const { scope, saved, final } of variants) {
      const stream = createAllocationStream(source, scope, saved);
      while (stream.cursor < 18) stream.next();
      assert.deepEqual(stream.checkpoint(), final);
      for (const change of [{ store: 1 }, { date: source.week[1] }, { policy: scope.policy === 'P2' ? 'P1' : 'P2' }]) {
        assert.throws(() => createAllocationStream(source, { ...scope, ...change }, saved));
      }
      const { checksum, ...tamper } = structuredClone(saved);
      tamper.remaining++;
      assert.throws(() => createAllocationStream(source, scope, { ...tamper, checksum: evidenceChecksum(tamper) }));
    }
  } finally { source.close(); }
});

test('explanations attribute the actual decisions in the whole frame before pagination and filtering', real, () => {
  const api = realQuery();
  try {
    const cat = ask(api, 'allocation-catalog', { store: 0 }).body;
    for (const [policy,compare] of [['P0','P2'],['P1','P3']]) {
      const query = { store: 0, product: 'focus', date: cat.initialDate, hour: 13, policy, compare, size: 20 };
      const get = options => ask(api, 'allocation', { ...query, ...options }).body;
      const all = get({});
      const rows = [...all.ranking.items];
      for (let page = 1; page*20 < cat.products.length; page++) rows.push(...get({ page }).ranking.items);
      const { originSummary: totals } = all;
      const eligible = rows.filter(r => r.score !== null && r.score >= Math.fround(all.scope.threshold));
      assert.equal(totals.eligible, eligible.length);
      assert.equal(totals.scored, rows.filter(r => r.score !== null).length);
      for (const [i,counts] of totals.choices.entries()) {
        for (const [reason,n] of Object.entries(counts)) {
          assert.equal(eligible.filter(r => r.decisions[i].reason === reason).length, n);
        }
      }
      assert.deepEqual(totals, get({ view: 'review', filter: 'all', category: rows[0].category }).originSummary);
      assert.deepEqual(totals, get({ filter: 'different', size: 1 }).originSummary);
      if (eligible.length > 1) {
        const preceding = get({ product: eligible[1].product }).originSummary.preceding;
        assert.deepEqual(preceding, { product: eligible[0].product, rank: 1,
          reasons: eligible[0].decisions.map(x => x.reason) });
      }
      assert.equal(get({ hour: 19 }).originSummary, null);
    }
  } finally { api.close(); }
});

test('published examples are the same decisions in replay and review', real, () => {
  const api = realQuery();
  try {
    const report = ask(api, 'allocation-findings', { view: 'review' });
    assert.equal(report.status, 200);
    assert.deepEqual(report.body.examples.map(x => x.kind).sort(), ['lost', 'near', 'saved']);
    for (const { store, product, date, hour, kind, onset } of report.body.examples) {
      const q = { store, product, date, hour };
      const z = ask(api, 'allocation', { ...q, view: 'review' }).body;
      const w = ask(api, 'allocation', q).body;
      assert.equal(w.positionChecksum, z.positionChecksum);
      assert.ok(w.timeline.every(t => t.hour <= hour && t.outcome === null));
      const event = z.review.episodes.find(e => e.start === onset);
      const won = event.decisions.map(d => ['EARLY', 'NEAR'].includes(d.reason));
      if (kind === 'near') assert.equal(event.decisions[1].reason, 'NEAR');
      else assert.deepEqual(won, kind === 'saved' ? [false, true] : [true, false]);
    }
  } finally { api.close(); }
});

test('review reconciles every issued slot and separates false alerts from later stockouts', real, () => {
  const api = realQuery();
  try {
    const cat = ask(api, 'allocation-catalog', { store: 0 }).body;
    const seen = new Set();
    for (const [policy,compare] of [['P0','P2'],['P1','P3']]) {
      for (const date of [cat.dates[0], cat.dates.at(-1)]) {
        const base = { store: 0, product: 6, date, policy, compare, hour: 6 };
        const q = { ...base, view: 'review' };
        const morning = ask(api, 'allocation', q).body;
        const end = ask(api, 'allocation', { ...q, hour: 21 }).body;
        const { checks, totals } = morning.review;
        assert.deepEqual(checks, end.review.checks);
        assert.equal(new Set(checks.map(row => [row.product, row.hour].join(':'))).size, checks.length);
        assert.ok(checks.length <= 20);
        assert.ok(!JSON.stringify(ask(api, 'allocation', base).body).includes('laterOnset'));
        for (const [i, a] of end.allocations.entries()) {
          const rows = checks.filter(row => row.decisions[i].reason === 'ISSUED');
          assert.deepEqual(rows.map(x => [x.hour, x.product, x.outcome]), a.work.map(x => [x.hour, x.product, x.outcome]));
          assert.equal(totals[i].counts.FALSE, rows.filter(x => x.outcome.status === 'FALSE').length);
        }
        for (const row of checks) {
          const frame = ask(api, 'allocation', { ...q, hour: row.hour, product: row.product }).body;
          const origin = frame.timeline[row.hour - 6];
          assert.equal(row.score, origin.score);
          assert.deepEqual(row.outcome, origin.outcome);
          assert.deepEqual(row.decisions, origin.decisions);
          if (row.outcome.status === 'FALSE') {
            const out = frame.timeline.find(t => t.hour > row.hour && t.state === 'OUT_OF_STOCK');
            assert.equal(row.laterOnset, out?.hour ?? null);
            if (out) assert.ok(out.hour > row.hour + 3);
            seen.add(Boolean(out));
          }
        }
      }
    }
    assert.equal(seen.size, 2);
  } finally { api.close(); }
});

test('paired store cohorts preserve all days, expose adverse cases and reverse when swapping policies', real, () => {
  const api = realQuery();
  try {
    const { initialDate: date } = ask(api, 'allocation-catalog', { store: 0 }).body;
    const get = opts => ask(api, 'allocation-stores', { date, view: 'review', ...opts });
    for (const invalid of [{ view: 'replay' }, { cell: 9 }, { size: 21 }, { cohort: 'vip' }, { hour: 6 }, { store: 0 },
      { policy: 'P2' }, { date: '2024-07-01' }]) assert.equal(get(invalid).status, 400);
    for (const pin of ['selector','protocol','model']) assert.equal(get({ [pin]: 'old' }).status, 409);
    const all = get({}).body;
    const review = ask(api, 'allocation-findings', { view: 'review', date }).body;
    assert.equal(all.stores, 898);
    assert.equal(all.total, all.stores);
    assert.equal(all.counts.reduce((a,b) => a+b), all.stores);
    assert.equal(all.days, review.storeReview.days);
    assert.equal(all.deltaEarly, review.delta.early.delta);
    assert.equal(all.deltaFalse, review.delta.false.delta);
    const swapped = get({ policy: 'P2', compare: 'P0' }).body;
    assert.deepEqual(swapped.counts, [...all.counts].reverse());
    assert.equal(swapped.deltaEarly, -all.deltaEarly);
    assert.equal(swapped.deltaFalse, -all.deltaFalse);
    const cohorts = ['small','medium','large'].map(cohort => get({ cohort }).body);
    for (const k of ['stores','deltaEarly','deltaFalse']) assert.equal(cohorts.reduce((sum,c) => sum+c[k],0), all[k]);
    assert.equal(get({ cohort: 'external' }).body.stores, 76);
    const adverse = get({ cell: 8, size: 2 }).body;
    assert.equal(adverse.total, all.counts[8]);
    const items = [...adverse.items];
    for (let page=1; page*2 < adverse.total; page++) items.push(...get({ cell: 8, size: 2, page }).body.items);
    assert.equal(new Set(items.map(s => s.store)).size, adverse.total);
    for (const row of items) {
      const selected = ask(api, 'allocation-findings', { view: 'review', date, store: row.store }).body.storeReview;
      assert.ok(row.early < 0 && row.false > 0);
      assert.equal(row.early, selected.policies[2].early-selected.policies[0].early);
      assert.equal(row.false, selected.policies[2].false-selected.policies[0].false);
    }
  } finally { api.close(); }
});

test('a false alert stays false when the fourth label arrives, is missing, or would be tomorrow', () => {
  for (const [hour, future, laterOnset, followUp] of [[17,[1],21,'NEXT_SLOT'], [17,[0],null,'TO_CLOSE'],
    [16,[0,1],21,'LATER'], [15,[0,null,1],null,'UNKNOWN'], [18,[],null,'CLOSED']]) {
    const result = afterFalseAlert(h => {
      assert.ok(h >= hour+4 && h <= 21);
      return future[h-hour-4];
    }, hour);
    assert.deepEqual(result, { laterOnset, followUp });
  }
  assert.throws(() => afterFalseAlert(() => 0, 19));
});

test('near warnings and missed onsets point to an earlier decision for that first episode only', real, t => {
  const api = realQuery();
  t.after(() => api.close());
  const base = { store: 0, date: '2024-05-02', policy: 'P0', compare: 'P2', view: 'review' };
  const route = params => ask(api, 'allocation-episodes', { ...base, ...params });
  for (const filter of ['A.NEAR.ISSUED','C.NEAR.DEFERRED','B.EARLY.NO_WINDOW']) assert.equal(route({ filter }).status, 400);
  assert.equal(route({ filter: 'A.NEAR.COOLDOWN', view: 'replay' }).status, 400);
  const page = route({ filter: 'A.NEAR.COOLDOWN' }).body;
  assert.ok(page.items.length > 0);
  const reversed = route({ policy: 'P2', compare: 'P0', filter: 'B.NEAR.COOLDOWN' }).body;
  assert.equal(reversed.counts['B.NEAR.COOLDOWN'], page.counts['A.NEAR.COOLDOWN']);
  for (const [i, row] of page.items.entries()) {
    assert.deepEqual(row.early[0], reversed.items[i].early[1]);
    const { product, start, early, decisions } = row;
    assert.equal(decisions[0].reason, 'NEAR');
    assert.equal(decisions[0].hour, start-1);
    assert.equal(early[0].reason, 'COOLDOWN');
    const hour = early[0].hour;
    assert.ok([2,3].includes(start-hour));
    const q = { ...base, product, hour };
    const review = ask(api, 'allocation', q).body;
    const replay = ask(api, 'allocation', { ...q, view: 'replay' }).body;
    assert.equal(review.timeline[hour-6].outcome.lead, start-hour);
    assert.equal(replay.timeline.at(-1).decisions[0].reason, early[0].reason);
    assert.equal(review.positionChecksum, replay.positionChecksum);
    assert.doesNotMatch(JSON.stringify(replay), /followUp|laterOnset|NO_WINDOW|NEAR\./);
  }
  const frame = ask(api, 'allocation', { ...base, hour: 18, product: 215 }).body;
  const cases = frame.review.checks.filter(c => c.product === 215);
  assert.deepEqual(cases.filter(x => x.hour === 8 || x.hour === 18).map(r => [r.hour, r.outcome.status, r.followUp]),
    [[8, 'FALSE', 'NEXT_SLOT'], [18, 'FALSE', 'CLOSED']]);
});

test('only retrospective episode queries can search the whole store and reconcile with Python', real, () => {
  const api = realQuery();
  try {
    const cat = ask(api, 'allocation-catalog', { store: 0 }).body;
    const start = cat.initialDate;
    const sample = { store: 0, date: start, policy: 'P0', compare: 'P2' };
    const get = x => ask(api, 'allocation-episodes', { ...sample, ...x });
    for (const params of [{}, { view: 'replay' }, { view: 'review', hour: 7 },
      { view: 'review', filter: 'unknown' }, { view: 'review', size: 21 }]) assert.equal(get(params).status, 400);
    assert.equal(get({ view: 'review', model: 'changed' }).status, 409);
    const focus = { view: 'review', date: start, store: 0 };
    const review = ask(api, 'allocation-findings', focus).body;
    for (const route of ['allocation-episodes', 'allocation-findings']) {
      for (const pin of ['selector', 'model']) {
        assert.equal(ask(api, route, { ...focus, [pin]: 'wrong' }).status, 409);
      }
      assert.equal(ask(api, route, { ...focus, selector: cat.selectorSha256, model: review.modelVersion }).status, 200);
    }
    const dates = cat.dates.filter(d => (d >= '2024-06-06') === (start >= '2024-06-06'));
    const paired = { onlyA: 0, onlyB: 0, both: 0, neither: 0 };
    for (const date of dates) {
      const params = { view: 'review', date, size: 3 };
      const { body: r, status } = get(params);
      assert.equal(status, 200);
      const c = r.counts;
      assert.equal(c.onlyA + c.onlyB + c.earlier + c.later, c.different);
      assert.equal(c.onlyA + c.onlyB + c.both + c.neither + c.unreachable, c.all);
      for (const k of Object.keys(paired)) paired[k] += c[k];
      const reversed = get({ ...params, policy: 'P2', compare: 'P0' }).body;
      assert.equal(reversed.counts.onlyA, c.onlyB);
      assert.equal(reversed.counts.earlier, c.later);
      for (const why of ['BELOW_THRESHOLD','COOLDOWN','DEFERRED','EXHAUSTED']) {
        assert.equal(reversed.counts['B-'+why], c['A-'+why]);
        assert.equal(reversed.counts['A-'+why], c['B-'+why]);
      }
      const deferred = get({ ...params, filter: 'B-DEFERRED' }).body;
      assert.deepEqual(deferred.counts, c);
      assert.equal(deferred.items.length, Math.min(3, c['B-DEFERRED']));
      for (const ep of deferred.items) {
        assert.equal(ep.decisions[1].reason, 'DEFERRED');
        assert.ok(ep.kind === 'onlyA' || ep.kind === 'neither');
      }
      assert.equal(c['A-DEFERRED'], 0);
      const rows = [...r.items];
      for (let page = 1; page * 3 < c.different; page++) rows.push(...get({ ...params, page }).body.items);
      assert.equal(new Set(rows.map(i => i.product + ':' + i.start)).size, c.different);
      for (const item of rows.slice(0, 1)) {
        const hour = item.decisions.find(x => ['EARLY','NEAR'].includes(x.reason)).hour;
        const q = { ...sample, date, product: item.product, hour, view: 'review' };
        const target = ask(api, 'allocation', q).body.review.episodes.find(x => x.start === item.start);
        assert.deepEqual(target.decisions, item.decisions);
      }
    }
    const { p0Only, p2Only, both, neither } = review.storeReview;
    assert.deepEqual(paired, { onlyA: p0Only, onlyB: p2Only, both, neither });
  } finally { api.close(); }
});
