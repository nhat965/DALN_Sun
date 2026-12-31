import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { dates } from '../packages/contracts/retail_observation.mjs';
import { publicRetailRoot } from '../packages/retail_dashboard/retail_history.mjs';
import { dayPrefix, holdoutDay, openRiskStudy, primary, selectWork } from '../packages/retail_dashboard/retail_policy.mjs';
import { reviewDay } from '../packages/retail_dashboard/intelligence_replay.mjs';

// Opt-in full evaluation integration test. No model selection or artifact writes.
test('reconcile every displayed stockout with the frozen three-hour decisions and independent Parquet counts',
  { skip: process.env.SMARTSTORE_TEST_PUBLIC !== '1' && 'requires retail:crosscheck and public study outputs' }, t => {
    const root = publicRetailRoot();
    const reference = JSON.parse(execFileSync(process.execPath,
      [fileURLToPath(new URL('../scripts/retail_intelligence.mjs', import.meta.url)), 'crosscheck'],
      { encoding: 'utf8', timeout: 120_000 }));
    const study = openRiskStudy(root);
    t.after(() => study.close());
    assert.equal(study.evaluation.index.sha256, reference.scores);
    const expected = study.evaluation.horizons[primary].events;
    const lock = study.locks[primary];
    const hash = createHash('sha256');
    const totals = { WARNED: 0, CAPACITY: 0, COOLDOWN: 0, BELOW_THRESHOLD: 0, NO_ORIGIN: 0, NOT_FIRST: 0 };
    let runs = 0, recoveries = 0, truncated = 0;
    for (const { store } of study.stores) {
      const series = study.products(store).map(p => study.read(store, p.product));
      for (let d = holdoutDay; d < dates.length; d++) {
        const prefix = dayPrefix(series, d, 21, lock);
        const review = reviewDay(series, d, 21, lock);
        const issued = new Set(selectWork(prefix, 10).map(s => s.product * 24 + s.hour));
        for (const s of series) {
          const product = s.productId;
          const episodes = review(product, 10);
          for (const e of episodes) {
            const { start, last, origin, reason, recoveredAt } = e;
            assert.equal(e.leftCensored, start === 6);
            if (start !== 6) assert.equal(s.hour(d, start - 1).stock, 0);
            for (let h = start; h <= last; h++) assert.equal(s.hour(d, h).stock, 1);
            assert.equal(recoveredAt, last < 21 ? last + 1 : null);
            if (recoveredAt !== null) {
              assert.equal(s.hour(d, recoveredAt).stock, 0);
              recoveries++;
            }
            if (origin) {
              assert.equal(s.risk(d, origin.hour), origin.score);
              assert.equal(issued.has(product * 24 + origin.hour), reason === 'WARNED');
              assert.ok(origin.hour < start && start <= origin.hour + primary);
              for (let h = origin.hour; h < start; h++) assert.equal(s.hour(d, h).stock, 0);
            }
            if (e.leftCensored) truncated++;
            totals[reason]++;
            runs++;
            hash.update(JSON.stringify([store, product, e]) + '\n');
          }
        }
      }
    }
    const capacity = reference.policies.find(p => p.capacity === 10);
    assert.equal(runs, reference.totals.allRuns);
    assert.equal(truncated, expected.leftCensored);
    assert.deepEqual(totals, { WARNED: capacity.hits, CAPACITY: capacity.lostToCapacity,
      COOLDOWN: reference.lostToCooldown, BELOW_THRESHOLD: reference.belowThreshold,
      NO_ORIGIN: expected.noEligibleOrigin, NOT_FIRST: expected.additionalEvents });
    t.diagnostic(JSON.stringify({ stores: study.stores.length, runs, recoveries, leftCensored: truncated,
      totals, sha256: hash.digest('hex') }));
  });
