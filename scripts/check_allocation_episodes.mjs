// Reconcile the review page's unique episode totals with the sealed, independent
// Python table. Group by fold for progress, then by store for the paired check.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { dates } from '../packages/contracts/retail_observation.mjs';
import { allocationRoot, study } from '../packages/retail_dashboard/allocation_index.mjs';
import { createIntelligenceQuery, intelligenceBase } from '../packages/retail_dashboard/intelligence_api.mjs';
import { verifiedSummary } from '../packages/retail_dashboard/allocation_findings.mjs';
import { readPublicJson } from '../packages/retail_dashboard/retail_history.mjs';

const { values: { group } } = parseArgs({ options: { group: { type: 'string', default: 'retrospective' } } });
assert.ok(['development', 'retrospective'].includes(group));
const root = allocationRoot();
const api = createIntelligenceQuery('public-train-only', root);
const result = readPublicJson(root, group + '-results.json');
const summary = result.combined;
const source = verifiedSummary(root, result.storeTable, group + '-stores.csv');
const [fields, ...lines] = source.toString('utf8').trim().split(/\r?\n/);
assert.equal(lines.length, 898);
const columns = fields.split(',');
const pairs = { onlyA: 'p0Only', onlyB: 'p2Only', both: 'both', neither: 'neither', earlier: 'nearToEarly', later: 'earlyToNear' };
const byStore = Array.from({ length: 898 }, () => Object.fromEntries(Object.values(pairs).map(k => [k, 0])));
const positions = createHash('sha256');
let n = 0, all = 0, unreachable = 0, maxBytes = 0;
const start = performance.now();
try {
  for (const fold of study.folds[group]) {
    for (let store = 0; store < byStore.length; store++) {
      if (process.env.RETAIL_JOB_END) assert.ok(Date.now() < Date.parse(process.env.RETAIL_JOB_END)-5000);
      for (const date of dates.slice(fold, fold+7)) {
        const q = { store, date, policy: 'P0', compare: 'P2', view: 'review', filter: 'different', size: 20 };
        const r = api.query(intelligenceBase + 'allocation-episodes.json', new URLSearchParams(q).toString());
        assert.equal(r.status, 200, JSON.stringify([store, date, r.body.code]));
        const { counts, items } = r.body;
        assert.equal(items.length, counts.different);
        assert.equal(new Set(items.map(x => x.start + ':' + x.product)).size, counts.different);
        assert.equal(counts.all, counts.onlyA + counts.onlyB + counts.both + counts.neither + counts.unreachable);
        for (const [k, field] of Object.entries(pairs)) byStore[store][field] += counts[k];
        all += counts.all;
        unreachable += counts.unreachable;
        positions.update(JSON.stringify([store, date, counts, items]));
        maxBytes = Math.max(maxBytes, Buffer.byteLength(JSON.stringify(r.body)));
        n++;
      }
    }
    console.log('d'+fold, n, 'store-days processed');
  }
  assert.equal(n, summary.policies.P0.storeDays);
  assert.equal(all, summary.policies.P0.allEpisodes);
  assert.equal(all - unreachable, summary.policies.P0.reachable);
  for (const [store, line] of lines.entries()) {
    const values = line.split(',').map(Number);
    assert.equal(store, values[0]);
    for (const [field, count] of Object.entries(byStore[store])) {
      assert.equal(count, values[columns.indexOf(field)], 'store ' + store + ', ' + field);
    }
  }
  console.log(JSON.stringify({ group, days: n, all, reachable: all - unreachable, stores: byStore.length,
    pairedColumns: Object.values(pairs), mismatches: 0, maxBytes, positions: positions.digest('hex'),
    table: result.storeTable.sha256, wallMs: performance.now()-start, peakBytes: process.resourceUsage().maxRSS*1024 }));
} finally { api.close(); }
