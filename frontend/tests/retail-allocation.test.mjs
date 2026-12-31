import assert from 'node:assert/strict';
import test from 'node:test';
import { createIntelligenceQuery, intelligenceBase } from '../../packages/retail_dashboard/intelligence_api.mjs';
import { allocationCatalog, allocationHref, allocationResult, changePage, episodePage, findings, readAllocationPosition, storeComparison, verifyAllocationVersion } from '../src/intelligence/allocationApi.ts';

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
      assert.ok(r.hourly.every(a => a.slots.length === 13 && a.slots[12].hour === 18));
      const incorrect = structuredClone(r);
      incorrect.hourly[2].slots[0].early++;
      incorrect.hourly[2].slots[0].issued++;
      assert.equal(findings.safeParse(incorrect).success, false);
      if (r.transfer.status === 'AVAILABLE') {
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
