import assert from 'node:assert/strict';
import test from 'node:test';
import { allocationRates, historicalShare } from '../src/intelligence/allocationRates.ts';
import { describeSlot, factors, pct } from '../src/intelligence/format.ts';
import { createIntelligenceQuery, intelligenceBase } from '../../packages/retail_dashboard/intelligence_api.mjs';
import {
  allocationCatalog, allocationExplanation, matchAllocationExplanation, allocationHref, allocationResult,
  changePage, checksBeforeDecision, episodePage, findings, nextPlannedRelease, priorLoadBin, qualifiedOrigins, readAllocationPosition,
  matchOrder, orderReview, storeComparison, verifyAllocationVersion,
} from '../src/intelligence/allocationApi.ts';

test('percentage labels preserve float32 equality and distinguish history and adaptive cutoffs', () => {
  const cutoff = Math.fround(.20);
  const bits = new Uint32Array(Float32Array.of(cutoff).buffer);
  const adjacent = diff => new Float32Array(Uint32Array.of(bits[0]+diff).buffer)[0];
  const label = score => allocationRates({ score, decisions: [{ floor: cutoff }, { floor: adjacent(2) }] }, .20);
  const exact = label(cutoff);
  assert.equal(exact.score, exact.threshold);
  assert.notEqual(exact.score, exact.floors[1]);
  assert.equal(label(null).score, '—');
  for (const offset of [-1, 1]) {
    const { score, threshold, floors } = label(adjacent(offset));
    assert.equal(new Set([score, threshold, ...floors]).size, 3);
    const read = x => Number(x.slice(0, -1).replace(',', '.'));
    assert.equal(Math.sign(read(score) - read(threshold)), offset);
  }
  const ordinary = allocationRates({ score: Math.fround(.31), decisions: [null, { floor: .2 }] }, .2);
  assert.equal(ordinary.expanded, false);
  assert.equal(ordinary.score, pct(.31));
});

test('a blocked SKU links only to prior grants in its policy prefix and reveals outcomes only on review',
  { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'needs published train forecasts' }, t => {
    const api = createIntelligenceQuery('enabled');
    t.after(() => api.close());
    function frame(product, hour, compare, view) {
      const args = { store: '0', date: '2024-05-02', product, hour, policy: 'P0', compare, view };
      return allocationResult.parse(api.query(intelligenceBase+'allocation.json', new URLSearchParams(args).toString()).body);
    }
    for (const [product,hour,compare,side,kind] of [
      [215,8,'P2',1,'prior'], [41,9,'P2',1,'same'], [215,9,'P2',0,'suppressed'],
      [300,15,'P2',0,'prior'], [638,14,'P3',1,null],
    ]) {
      const replay = frame(product,hour,compare,'replay');
      const review = frame(product,hour,compare,'review');
      const prefix = checksBeforeDecision(replay,side);
      const post = checksBeforeDecision(review,side);
      if (!kind) {
        assert.equal(replay.timeline.at(-1).decisions[side].reason,'DEFERRED');
        assert.equal(prefix,null);
        assert.equal(post,null);
        continue;
      }
      assert.equal(prefix.kind,kind);
      assert.equal(post.kind,kind);
      assert.ok(prefix.checks.length && prefix.checks.every(w => w.outcome === null));
      assert.ok(post.checks.every(w => w.outcome && w.hour <= hour && w.policy === (side ? compare : 'P0')));
      assert.deepEqual(post.checks.map(w => ({ ...w, outcome: null })),prefix.checks);
      const last = prefix.checks.at(-1);
      if (kind === 'suppressed') {
        assert.equal(last.product,product);
        assert.ok(last.hour < hour && last.hour+3 > hour);
      } else {
        assert.equal(last.used,replay.timeline.at(-1).decisions[side].before);
        assert.equal(last.hour === hour,kind === 'same');
      }
    }
  });

test('day order binds to the visible P2 either side and refuses derived priority or outcome edits',
  { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'needs published train forecasts' }, t => {
    const api = createIntelligenceQuery('enabled');
    t.after(() => api.close());
    const point = 'store=0&date=2024-05-02&hour=7&product=379';
    const frame = s => allocationResult.parse(api.query(intelligenceBase+'allocation.json',point+'&'+s).body);
    const current = frame('view=review');
    const r = api.query(intelligenceBase+'allocation-order.json',point+'&view=review&model='+current.scope.modelVersion);
    const data = orderReview.parse(r.body);
    assert.equal(matchOrder(current,data),data);
    assert.equal(matchOrder(frame('view=review&policy=P2&compare=P1'),data),data);
    assert.throws(() => matchOrder(frame('view=review&compare=P3'),data));
    assert.throws(() => matchOrder(frame('view=replay'),data));
    for (const key of ['store','product','hour','modelSha256','selectorSha256'])
      assert.throws(() => matchOrder(current,{ ...data, [key]: 'wrong' }));
    const invalid = fn => {
      const bad = structuredClone(r.body);
      fn(bad);
      assert.equal(orderReview.safeParse(bad).success,false);
    };
    invalid(x => x.focus.decisions[1].priority = 0);
    invalid(x => x.checks[0].outcome.lead = null);
    invalid(x => x.checks.push(x.checks[0]));
    invalid(x => x.checks[0].decisions.find(d => d.reason === 'ISSUED').before = 10);
    invalid(x => x.schedule[12] = 9);
    invalid(x => x.review = false);
    invalid(x => x.scope = 'TRANSFER');
  });

test('P2 same-hour review cannot reuse a false check for all competing episodes',
  { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'needs published train forecasts' }, t => {
    const api = createIntelligenceQuery('enabled');
    t.after(() => api.close());
    const group = findings.parse(api.query(intelligenceBase+'allocation-findings.json',
      'view=review&date=2024-05-02&store=0').body);
    if (group.contention.status !== 'AVAILABLE' && process.env.SMARTSTORE_TEST_ALLOCATION_CONTENTION !== '1') return;
    assert.equal(group.contention.status,'AVAILABLE');
    assert.equal(Object.hasOwn(group.transfer,'contention'),false);
    for (const alter of [x => x.receipts.pop(), x => x.missed.noneIssued++, x => x.near.issuedAllHit++,
      x => { x.pairs = x.near.issuedAnyFalse+x.missed.issuedAnyFalse+1; },
      x => { x.pairs = x.hours.issuedAnyFalse-1; }, x => { x.policy='P1'; }]) {
      const bad = structuredClone(group);
      alter(bad.contention);
      assert.equal(findings.safeParse(bad).success,false,alter.toString());
    }
  });

test('early ceilings match paired counts and each fixed calendar on all pages',
  { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'needs published train forecasts' }, t => {
    const api = createIntelligenceQuery('enabled');
    t.after(() => api.close());
    const ask = (route, q) => api.query(intelligenceBase + route + '.json', new URLSearchParams({
      ...q, view: 'review', date: '2024-05-02', store: '0',
    }).toString()).body;
    const page = episodePage.parse(ask('allocation-episodes', { policy: 'P1', compare: 'P3' }));
    const day = page.capacity;
    assert.equal(day.latest.length, 13);
    for (const change of [
      x => x.qualified++, x => x.P0++, x => x.P1++, x => x.P2++, x => x.latest.shift(),
      x => x.schedule[12]--, x => x.latest[0]++, x => { x.analysisSha256 = '0'.repeat(64); },
    ]) {
      const invalid = structuredClone(page);
      change(invalid.capacity);
      assert.equal(episodePage.safeParse(invalid).success, false, change.toString());
    }
    const group = findings.parse(ask('allocation-findings', {}));
    if (group.capacity.status !== 'AVAILABLE' && process.env.SMARTSTORE_TEST_ALLOCATION_CAPACITY !== '1') return;
    assert.equal(group.capacity.status, 'AVAILABLE');
    assert.equal(Object.hasOwn(group.transfer,'capacity'), false);
    for (const change of [x => x.budgetLoss++, x => x.qualified++, x => x.P2.ceiling++, x => x.receipts.pop(),
      x => { x.P1.affectedDays = x.days+1; }, x => { x.competingDays = x.days+1; }]) {
      const invalid = structuredClone(group);
      change(invalid.capacity);
      assert.equal(findings.safeParse(invalid).success, false, change.toString());
    }
  });

test('model explanations match the exact train frame, term sum, feature and origin',
  { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'needs d35 train scores' }, t => {
    const api = createIntelligenceQuery('enabled');
    t.after(() => api.close());
    const get = (name, params) => api.query(intelligenceBase + name + '.json', new URLSearchParams(params).toString()).body;
    const q = { store: 0, date: '2024-05-02', product: 379, hour: 7 };
    const frame = allocationResult.parse(get('allocation', q));
    const original = get('allocation-explanation', { ...q, model: frame.scope.modelVersion });
    const parsed = allocationExplanation.parse(original);
    assert.equal(matchAllocationExplanation(frame, parsed), parsed);
    assert.equal(allocationExplanation.safeParse({ ...original, status: 'NOT_ELIGIBLE' }).success, false);
    for (const change of [{ store: 1 }, { product: 2 }, { date: '2024-05-03' }, { hour: 8 }, { score: 0 },
      { modelSha256: 'a'.repeat(64) }, { selectorSha256: 'b'.repeat(64) }, { threshold: .5 }]) {
      assert.throws(() => matchAllocationExplanation(frame, { ...parsed, ...change }), /REVISION_CHANGED/);
    }
    if (parsed.status === 'NOT_RUN' && process.env.SMARTSTORE_TEST_ALLOCATION_EXPLANATIONS !== '1') return;
    assert.equal(parsed.status, 'AVAILABLE');
    const x = parsed.explanation;
    assert.equal(factors(x).length, 3);
    for (const change of [{ remaining: x.remaining + .5 }, { terms: [x.terms[0], x.terms[0], x.terms[2]] },
      { modelSha256: '0'.repeat(64) }, { sourceReference: 'eval:42:7' }, { sourceReference: 'train:42:8' }]) {
      assert.equal(allocationExplanation.safeParse({ ...parsed, explanation: { ...x, ...change } }).success, false);
    }
    const wrongSource = { ...x, sourceReference: 'train:1:7' };
    assert.throws(() => matchAllocationExplanation(frame, { ...parsed, explanation: wrongSource }), /REVISION_CHANGED/);
  });

test('review schema reconciles early reasons and refuses fabricated early hours or extra-day follow-up',
  { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'needs d35 train scores' }, t => {
    const api = createIntelligenceQuery('enabled');
    t.after(() => api.close());
    const get = (name, params) => api.query(intelligenceBase + name + '.json', new URLSearchParams({
      store: 0, date: '2024-05-02', view: 'review', policy: 'P0', compare: 'P2', ...params }).toString()).body;
    const page = episodePage.parse(get('allocation-episodes', { filter: 'A.NEAR.COOLDOWN' }));
    assert.equal(page.items[0].early[0].reason, 'COOLDOWN');
    for (const mutate of [
      x => { x.items[0].early[0].hour = x.items[0].start - 1; },
      x => { x.items[0].early[0].reason = 'DEFERRED'; },
      x => { x.counts['A.MISSED.NO_WINDOW']++; },
    ]) {
      const bad = structuredClone(page);
      mutate(bad);
      assert.equal(episodePage.safeParse(bad).success, false);
    }
    const reviewed = allocationResult.parse(get('allocation', { product: 215, hour: 8 }));
    for (const entry of reviewed.review.checks) {
      const original = entry.followUp;
      entry.followUp = original === 'NEXT_SLOT' ? 'LATER' : 'NEXT_SLOT';
      assert.equal(allocationResult.safeParse(reviewed).success, false);
      entry.followUp = original;
    }
  });

test('P2 cumulative shares identify the correct side of each release boundary', () => {
  const share = (first, released) => historicalShare([first, 100 - first, ...Array(11).fill(0)], 6, released);
  assert.equal(share(10, 1), '10%');
  assert.equal(share(10.01223, 2), '10,01%');
  assert.equal(share(89.999, 9), '89,999%');
  assert.equal(share(10.0000000001, 2), 'hơn 10%');
  assert.equal(historicalShare(Array(13).fill(1), 21, 10), '100%');
});

test('an actual below-cutoff SKU and a P3 deferral remain readable in the timeline',
  { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'needs d35 train scores' }, t => {
    const api = createIntelligenceQuery('enabled');
    t.after(() => api.close());
    for (const [store, product, date, hour, reason] of [
      [0, 635, '2024-05-08', 11, 'BELOW_THRESHOLD'], [2, 23, '2024-05-07', 15, 'DEFERRED'],
    ]) {
      const q = new URLSearchParams({ store, product, date, hour, policy: 'P2', compare: 'P3' });
      const reply = api.query(intelligenceBase + 'allocation.json', q.toString());
      assert.equal(reply.status, 200);
      const frame = allocationResult.parse(reply.body);
      const item = frame.timeline.at(-1);
      assert.equal(item.decisions[1].reason, reason);
      assert.ok(item.score < item.decisions[1].floor);
      assert.equal(pct(item.score), pct(item.decisions[1].floor));
      const rates = allocationRates(item, frame.scope.threshold);
      assert.ok(rates.expanded);
      assert.notEqual(rates.score, rates.floors[1]);
      const slot = { ...item, status: item.state };
      assert.ok(describeSlot(slot, rates.score).includes('Rủi ro ' + rates.score));
      assert.ok(describeSlot(slot).includes('Rủi ro ' + pct(item.score)));
    }
  });

test('locating a filtered or unscored SKU preserves the full-store budget and replay position',
  { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'needs d35 train scores' }, t => {
    const api = createIntelligenceQuery('enabled');
    t.after(() => api.close());
    for (const [store, product, hour, index] of [[0, 635, 11, 8], [18, 858, 21, 163]]) {
      const get = extra => {
        const params = { store, product, date: '2024-05-08', hour, policy: 'P2', compare: 'P3', size: 7, ...extra };
        const res = api.query(intelligenceBase + 'allocation.json', new URLSearchParams(params).toString());
        assert.equal(res.status, 200);
        return allocationResult.parse(res.body);
      };
      const first = get({});
      assert.equal(first.ranking.filteredIndex, index);
      assert.ok(first.ranking.items.every(row => row.product !== product));
      const hidden = get({ filter: 'eligible' });
      assert.equal(hidden.ranking.filteredIndex, null);
      assert.equal(hidden.ranking.catalogIndex, index);
      const found = get({ page: Math.floor(index / 7) });
      const item = found.ranking.items[index % 7];
      assert.equal(item.product, product);
      assert.equal(item.score, first.timeline.at(-1).score);
      if (hour === 21) assert.equal(item.score, null);
      const category = get({ category: item.category });
      assert.notEqual(category.ranking.filteredIndex, null);
      const sameGroup = get({ category: item.category, page: Math.floor(category.ranking.filteredIndex / 7) });
      assert.deepEqual(sameGroup.ranking.items[category.ranking.filteredIndex % 7], item);
      for (const frame of [hidden, found, sameGroup]) {
        assert.equal(frame.positionChecksum, first.positionChecksum);
        assert.equal(frame.ranking.catalogIndex, index);
        assert.deepEqual(frame.allocations, first.allocations);
      }
      for (const corrupt of [r => { r.catalogIndex++; }, r => { r.filteredIndex = null; },
        r => { r.items[0].product = product; }, r => { r.filteredIndex--; r.catalogIndex--; }]) {
        const copy = structuredClone(found);
        corrupt(copy.ranking);
        assert.equal(allocationResult.safeParse(copy).success, false, corrupt.toString());
      }
    }
  });

test('deferral links only use the known plan and never assume another admission', () => {
  const held = { reason: 'DEFERRED', before: 1, after: 1 };
  const plan = [1,1,1,3,4,4,4,5,6,7,9,10,10];
  assert.deepEqual(nextPlannedRelease(plan, 7, held), { hour: 9, extra: 2 });
  assert.equal(nextPlannedRelease(null, 7, held), null, 'adaptive P3 has no fixed promises');
  assert.equal(nextPlannedRelease(plan, 7, { ...held, reason: 'COOLDOWN' }), null);
  assert.equal(nextPlannedRelease(plan, 18, held), null);
});

test('a real deferred SKU is re-ranked later and hindsight never extends the as-of decision trace',
  { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'needs the published development week' }, t => {
    const api = createIntelligenceQuery('enabled');
    t.after(() => api.close());
    const get = (hour, view, product) => {
      const params = { store: 0, date: '2024-05-08', product, hour, view, policy: 'P0', compare: 'P2' };
      const res = api.query(intelligenceBase + 'allocation.json', new URLSearchParams(params).toString());
      assert.equal(res.status, 200);
      return allocationResult.parse(res.body);
    };
    const held = get(16, 'replay', 6);
    const later = get(17, 'replay', 6);
    const review = get(16, 'review', 6);
    const [row] = qualifiedOrigins(held);
    assert.deepEqual([row.hour, row.decisions[1].reason, row.decisions[1].before], [16, 'DEFERRED', 9]);
    assert.deepEqual(nextPlannedRelease(held.allocations[1].plan, 16, row.decisions[1]), { hour: 17, extra: 1 });
    assert.equal(held.allocations[1].work.some(x => x.product === 6), false);
    assert.deepEqual(qualifiedOrigins(later).map(x => [x.hour, x.decisions[1].after]), [[16,9], [17,10]]);
    assert.deepEqual(qualifiedOrigins(review).map(x => x.hour), [16]);
    assert.equal(later.allocations[1].work.at(-1).product, 6);
    const future = { ...held, timeline: later.timeline };
    assert.deepEqual(qualifiedOrigins(future), qualifiedOrigins(held));
  });

test('only a versioned scope with an unambiguous time and policy pair may be shared', () => {
  const x = { store: 57, product: 42, date: '2024-06-12', hour: 9, policy: 'P1', compare: 'P3', review: false };
  const checksum = 'a'.repeat(64);
  const search = allocationHref(x, checksum).split('#')[0];
  assert.deepEqual(readAllocationPosition(search), { ...x, checksum });
  for (const value of [search+'&store=2', search.replace('.P1.', '.P3.'), search.replace('.9.', '.04.'),
    search.replace('2024-06-12', '2024-06-32'), search.replace('v2', 'v1'), search.slice(0, -4)]) {
    assert.equal(readAllocationPosition(value), 'invalid');
  }
  assert.equal(readAllocationPosition('?source=RESEARCH&allocation=v2'), null);
});

test('prior-week load bins use exact counts at both budget boundaries', () => {
  assert.deepEqual([0, 70, 71, 140, 141].map(priorLoadBin), ['atMostK','atMostK','oneToTwoK','oneToTwoK','overTwoK']);
});

test('real dashboard schemas accept the current fold and reject review leakage into replay',
  { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'needs the locked train index' }, t => {
    const api = createIntelligenceQuery('enabled');
    t.after(() => api.close());
    const get = (route, params) => {
      const response = api.query(intelligenceBase + route + '.json', new URLSearchParams(params).toString());
      assert.equal(response.status, 200);
      return response.body;
    };
    const cat = allocationCatalog.parse(get('allocation-catalog', { store: 0 }));
    for (const date of [cat.dates[0], cat.dates.at(-1)]) {
      const r = findings.parse(get('allocation-findings', { store: 65, date, view: 'review' }));
      const changed = changePage.parse(get('allocation-changes', { date, store: 0, view: 'review',
        policy: 'P1', compare: 'P3', kind: 'earlyGain', size: 5 }));
      assert.ok(changed.items.length);
      for (const corrupt of [x => { x.items[0].date = '2024-06-26'; },
        x => { x.items[0].onset = x.items[0].hour + 1; }, x => { x.items[0].kind = 'falseSaved'; },
        x => { x.items[0].otherReason = 'ISSUED'; }, x => { x.review = false; },
        x => { x.counts.earlyGain = 211; }, x => { x.items[0].modelVersion = 'lgbm-99-0000000000000000'; }]) {
        const copy = structuredClone(changed);
        corrupt(copy);
        assert.equal(changePage.safeParse(copy).success, false);
      }
      const paired = episodePage.parse(get('allocation-episodes', { store: 65, date, view: 'review' }));
      for (const cohort of ['all','external','small','medium','large']) {
        const matrix = storeComparison.parse(get('allocation-stores', { date, view: 'review', cohort, policy: 'P1', compare: 'P3' }));
        assert.equal(matrix.modelVersion, paired.modelVersion);
        assert.equal(storeComparison.safeParse({ ...matrix, review: false }).success, false);
        assert.equal(storeComparison.safeParse({ ...matrix, counts: matrix.counts.map(n => n+1) }).success, false);
        assert.equal(storeComparison.safeParse({ ...matrix, items: matrix.items.map(x => ({ ...x, cell: (x.cell+1)%9 })) }).success, false);
      }
      assert.ok(paired.counts.all >= paired.counts.different);
      assert.equal(episodePage.safeParse({ ...paired, review: false }).success, false);
      assert.equal(episodePage.safeParse({ ...paired, counts: { ...paired.counts, all: paired.counts.all+1 } }).success, false);
      assert.equal(r.storeReview.store, 65);
      assert.equal(Object.hasOwn(r.transfer, 'timing'), false);
      if (r.timing.status === 'AVAILABLE') {
        for (const mutate of [rows => rows.reverse(), rows => { rows[1].near.NO_WINDOW++; },
          rows => { rows[2].false.CLOSED++; }, rows => { rows[3].missed.COOLDOWN++; rows[3].missed.BELOW_THRESHOLD--; }]) {
          const copy = structuredClone(r);
          mutate(copy.timing.rows);
          assert.equal(findings.safeParse(copy).success, false);
        }
      }
      if (r.priorLoad.status === 'AVAILABLE') {
        for (const mutate of [rows => rows.reverse(), rows => { rows[0].days++; },
          rows => { rows[2].early.delta++; }, rows => { rows[2].full--; }]) {
          const copy = structuredClone(r);
          mutate(copy.priorLoad.rows);
          assert.equal(findings.safeParse(copy).success, false);
        }
      }
      assert.ok(r.hourly.every(a => a.slots.length === 13 && a.slots[12].hour === 18));
      const incorrect = structuredClone(r);
      incorrect.hourly[2].slots[0].early++;
      incorrect.hourly[2].slots[0].issued++;
      assert.equal(findings.safeParse(incorrect).success, false);
      for (const corrupt of [
        x => { x.summary[2].deferred++; }, x => { x.coverage.reachable--; },
        x => { x.summary[1].versusP0.early.ci95.reverse(); },
        x => { x.summary[3].versusP0.false.delta++; }, x => { x.summary[3].recall = .5; },
        x => { x.paired.neither++; }, x => { x.paired.earlyToNear++; },
        x => { x.summary[2].versusP0.early.ci95[1]++; }, x => { x.summary[1].idleDays = x.summary[0].days; },
      ]) {
        const copy = structuredClone(r);
        corrupt(copy);
        assert.equal(findings.safeParse(copy).success, false, corrupt.toString());
      }
      if (r.transfer.status === 'AVAILABLE') {
        const copiedTotals = { ...r, transfer: { ...r.transfer, summary: r.summary } };
        assert.equal(findings.safeParse(copiedTotals).success, false, 'never mix the LT and train denominators');
        const mixed = { ...r, transfer: { ...r.transfer, hourly: r.hourly } };
        assert.equal(findings.safeParse(mixed).success, false);
      }
      const pin = 'selector=' + cat.selectorSha256 + '&model=' + paired.modelVersion;
      for (const payload of [r, paired]) {
        verifyAllocationVersion(payload, pin);
        assert.throws(() => verifyAllocationVersion({ ...payload, selectorSha256: '0'.repeat(64) }, pin), /REVISION_CHANGED/);
        assert.throws(() => verifyAllocationVersion({ ...payload, modelVersion: 'changed' }, pin), /REVISION_CHANGED/);
      }
      assert.equal(r.date, date);
      assert.equal(r.storeReview.days, r.group === 'retrospective' ? 14 : 21);
      for (const example of r.examples) {
        const { product, store, date, hour } = example;
        const params = { product, store, date, hour, policy: 'P1', compare: 'P3' };
        const x = allocationResult.parse(get('allocation', params));
        const y = allocationResult.parse(get('allocation', { ...params, view: 'review' }));
        assert.equal(x.positionChecksum, y.positionChecksum);
        assert.equal(x.ranking.items.some(row => row.outcome), false);
        assert.equal(allocationResult.safeParse({ ...y, scope: x.scope }).success, false);
        assert.equal(allocationResult.safeParse({ ...x, timeline: y.timeline }).success, false);
        assert.equal(allocationResult.safeParse({ ...x, ranking: y.ranking }).success, false);
        const position = allocationHref(x.scope, x.positionChecksum).split('#')[0];
        assert.equal(readAllocationPosition(position).product, product);
      }
    }
  });

test('as-of validation rejects outcome codes, future spending and mixed work lineage',
  { skip: process.env.SMARTSTORE_TEST_ALLOCATION !== '1' && 'requires train forecasts' }, t => {
    const api = createIntelligenceQuery('enabled');
    t.after(() => api.close());
    const get = params => api.query(intelligenceBase + 'allocation.json', new URLSearchParams(params).toString()).body;
    const q = { store: 0, product: 6, date: '2024-05-02', policy: 'P0', compare: 'P3' };
    const original = allocationResult.parse(get({ ...q, hour: 14 }));
    assert.ok(original.allocations[0].work.length);
    for (const corrupt of [
      x => { x.prior.last = x.scope.date; }, x => { x.prior.daySkus = x.prior.signals + 1; },
      x => { x.originSummary.choices[1].DEFERRED++; },
      x => { x.originSummary.scored = x.scope.products + 1; },
      x => { x.originSummary.preceding = { product: 12, rank: 1, reasons: ['FALSE','NEAR'] }; },
      x => { x.timeline[0].decisions[0].reason = 'NEAR'; },
      x => { x.ranking.items.find(r => r.decisions[0].reason !== 'ISSUED').decisions[0].reason = 'EARLY'; },
      x => { x.timeline[0].events.push('FALSE'); },
      x => { x.scope.asOf = '2024-05-02T16:00'; },
      x => { x.allocations[1].curve[0].hour = 18; },
      x => { x.allocations[0].work[0].schedule.push(10); },
      x => { x.allocations[0].work[0].availableAt = '2024-05-02T20:00'; },
      x => { x.allocations[0].exhaustedAt = 17; },
      x => { x.allocations[0].work[0].protocolSha256 = '0'.repeat(64); },
      x => { x.allocations[0].work[0].modelSha256 = '0'.repeat(64); },
    ]) {
      const testFrame = structuredClone(original);
      corrupt(testFrame);
      assert.equal(allocationResult.safeParse(testFrame).success, false, corrupt.toString());
    }
    const review = allocationResult.parse(get({ ...q, hour: 6, view: 'review' }));
    const extra = structuredClone(review);
    extra.review.checks.push(extra.review.checks[0]);
    assert.equal(allocationResult.safeParse(extra).success, false, 'same SKU and hour twice');
    const falseAlert = review.review.checks.find(c => c.outcome.status === 'FALSE');
    assert.ok(falseAlert);
    falseAlert.laterOnset = falseAlert.hour + 3;
    assert.equal(allocationResult.safeParse(review).success, false, 'later onset inside the true window');
    for (const hour of [6, 18, 19, 21]) {
      for (const view of ['replay', 'review']) allocationResult.parse(get({ ...q, hour, view }));
    }
  });
