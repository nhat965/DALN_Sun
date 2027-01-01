// Compare the individual post-review calls rendered by the API with the sealed
// Python counts. No fitting, dispatch tuning or modifications to the evaluator.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { Worker, workerData, parentPort } from 'node:worker_threads';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { createPolicyReader } from '../packages/retail_dashboard/inventory_policy_api.mjs';
import { policyStudy, policyDigest, legacy } from '../packages/retail_dashboard/inventory_policy.mjs';
import { shiftDay } from '../packages/contracts/inventory_source.mjs';
import { writeStudy } from './inventory_output.mjs';

const arms = [...legacy, 'P5'];
const windows = ['validation', 'retrospective', 'replication'];
const metrics = ['issued', 'early', 'near', 'false', 'lostEarly', 'gainedEarly', 'morningLost', 'morningGained', 'earlyToNear'];
const zero = () => Object.fromEntries(arms.map(arm => [arm, Object.fromEntries(metrics.map(key => [key, 0]))]));
const pairs = () => ({ lost: 0, gained: 0, lostToNear: 0, lostWithNoHit: 0, morningLost: 0, morningGained: 0,
  morningToNear: 0, sameSlot: { unused: 0, earlierFalse: 0, simultaneousFalse: 0, laterFalse: 0, near: 0, early: 0 } });
function contrast(rows, ref, counts, slots) {
  for (const { calls } of rows) {
    const p = calls[ref], a = calls.P5;
    if (a?.lead >= 2 && !(p?.lead >= 2)) {
      counts.gained++;
      if (a.hour < 12) counts.morningGained++;
    }
    if (!(p?.lead >= 2) || a?.lead >= 2) continue;
    counts.lost++;
    counts[a?.lead === 1 ? 'lostToNear' : 'lostWithNoHit']++;
    if (p.hour >= 12) continue;
    counts.morningLost++;
    if (a?.lead === 1) counts.morningToNear++;
    const other = slots.get(p.slot);
    const label = !other ? 'unused' : other.lead >= 2 ? 'early' : other.lead ? 'near' :
      other.hour < p.hour ? 'earlierFalse' : other.hour > p.hour ? 'laterFalse' : 'simultaneousFalse';
    counts.sameSlot[label]++;
  }
}

function scan(window) {
  const api = createPolicyReader(defaultStudy());
  let index;
  const read = (route, q) => {
    const response = api.query(route, new URLSearchParams({ dataset: 'freshretailnet-lt', window,
      ...(index && { index }), ...q }).toString());
    index ??= response.index;
    assert.equal(response.index, index);
    assert.equal(response.policy, policyDigest);
    return response.data;
  };
  const start = performance.now();
  try {
    const budgets = {}, weeks = read('policy-catalog', {}).weeks;
    const catalog = { days: 0, active: 0, absent: 0, missingAtWeekStart: 0, firstObservedLater: 0, inactiveAfterLast: 0 };
    for (const budget of policyStudy.budgets) {
      const hash = createHash('sha256');
      const totals = zero(), byReference = { P0: pairs(), P3: pairs() };
      let storeDays = 0, inactiveDays = 0, maxRows = 0;
      for (const week of weeks) {
        const weekly = read('policy-catalog', { week, review: '1' });
        assert.equal(weekly.mode, 'POST_REVIEW');
        const stores = weekly.stores;
        const daily = Array.from({ length: 7 }, (_, i) => {
          const date = shiftDay(week, i);
          const view = read('policy-catalog', { week, date });
          assert.equal(view.mode, 'AS_OF');
          assert.equal(view.date, date);
          assert.ok(view.stores.every((s, j) => (!j || view.stores[j - 1] < s) && stores.includes(s)));
          return new Set(view.stores);
        });
        if (budget === policyStudy.budgets[0]) {
          catalog.days += 7;
          catalog.missingAtWeekStart += stores.length - daily[0].size;
        }
        let aggregate, expectedActive;
        const weekTotals = zero();
        let active = 0;
        for (const store of stores) for (let i = 0; i < 7; i++) {
          const date = shiftDay(week, i);
          const result = read('policy-comparison', { store, week, date, budget, review: '1' });
          assert.equal(result.date, date);
          assert.equal(result.days[i].date, date);
          assert.equal(daily[i].has(store), result.days[i].active);
          if (budget === policyStudy.budgets[0]) {
            if (result.days[i].active) catalog.active++;
            else {
              catalog.absent++;
              if (!result.days.slice(0, i).some(d => d.active)) catalog.firstObservedLater++;
              if (!result.days.slice(i+1).some(d => d.active)) catalog.inactiveAfterLast++;
            }
          }
          aggregate ??= result.weekTotals;
          expectedActive ??= result.storeDays;
          const rows = result.audit.rows;
          assert.ok(rows.length <= budget * arms.length);
          maxRows = Math.max(maxRows, rows.length);
          hash.update(JSON.stringify([store, date, rows]) + '\n');
          if (!result.days[i].active) {
            assert.equal(rows.length, 0);
            inactiveDays++;
            continue;
          }
          active++;
          for (const arm of arms) {
            const slots = rows.flatMap(r => r.calls[arm] ? [r.calls[arm].slot] : []).sort((a,b) => a-b);
            const expected = result.days[i].results[arm];
            assert.ok(slots.length === expected.issued && slots.length <= budget && slots.every((n,j) => n === j+1));
            for (const metric of metrics) weekTotals[arm][metric] += expected[metric];
          }
          const slots = new Map(rows.filter(r => r.calls.P5).map(r => [r.calls.P5.slot, r.calls.P5]));
          for (const ref of Object.keys(byReference)) contrast(rows, ref, byReference[ref], slots);
        }
        assert.equal(active, expectedActive);
        storeDays += active;
        for (const arm of arms) for (const metric of metrics) {
          const n = weekTotals[arm][metric];
          assert.equal(n, aggregate[arm][metric]);
          totals[arm][metric] += n;
        }
        console.log(window, budget, week, active);
      }
      for (const [ref, c] of Object.entries(byReference)) {
        assert.equal(c.lost, c.lostToNear + c.lostWithNoHit);
        assert.equal(c.gained - c.lost, totals.P5.early - totals[ref].early);
        assert.equal(c.morningLost, Object.values(c.sameSlot).reduce((a,b) => a+b));
      }
      budgets[budget] = { storeDays, inactiveDays, totals, byReference, maxRows, auditSha256: hash.digest('hex') };
    }
    return { index, budgets, catalog, seconds: (performance.now()-start)/1000 };
  } finally { api.close(); }
}
if (parentPort) {
  parentPort.postMessage(scan(workerData));
} else {
  const start = performance.now(), cpu = process.cpuUsage();
  const sources = ['scripts/review_inventory_calls.mjs', 'packages/retail_dashboard/inventory_policy_api.mjs',
    'packages/retail_dashboard/inventory_policy.mjs', 'configs/research/inventory-policy-p5-selection.json'];
  const implementations = Object.fromEntries(sources.map(name => [name, createHash('sha256')
    .update(readFileSync(new URL('../'+name, import.meta.url), 'utf8').replaceAll('\r\n','\n')).digest('hex')]));
  const workers = windows.map(window => new Worker(new URL(import.meta.url), { workerData: window }));
  try {
    const results = await Promise.all(workers.map(async (worker, i) => [windows[i], (await once(worker, 'message'))[0]]));
    const spent = process.cpuUsage(cpu);
    const report = { version: 'inventory.calls.1', classification: 'RETROSPECTIVE_ONLY', protocol: policyDigest,
      implementations, default: 'P0', variant: 'P5D', fieldsChecked: metrics,
      method: 'API reconstruction of daily calls verified against stored counts for all sealed weeks. Each SKU-onset gets at most one credit per arm. False calls pair only at the same SKU and hour. Ordered digest over store, date and calls for all store-weeks, including inactive days.',
      interpretation: 'P5 versus each reference. A morning loss is an early alert issued by the reference at 06–11 without early P5 credit at any hour. sameSlot describes how P5 used the same ordinal inspection slot on that day. It is not a causal replacement, a lost sale or an estimate of operational impact.',
      results: Object.fromEntries(results), performance: { workers: workers.length, seconds: (performance.now()-start)/1000,
        cpuSeconds: (spent.system+spent.user)/1e6, peakRssBytes: process.resourceUsage().maxRSS*1024 } };
    writeStudy('policy-calls', report);
    console.log(report.performance);
  } finally { await Promise.all(workers.map(w => w.terminate())); }
}
