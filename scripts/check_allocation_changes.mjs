// Read only 50K train publications. Verify every page of the manager's
// drill-down against paired episode counts and Python store totals.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { dates } from '../packages/contracts/retail_observation.mjs';
import { allocationRoot, study } from '../packages/retail_dashboard/allocation_index.mjs';
import { createIntelligenceQuery, intelligenceBase } from '../packages/retail_dashboard/intelligence_api.mjs';
import { verifiedSummary } from '../packages/retail_dashboard/allocation_findings.mjs';
import { changeKinds } from '../packages/retail_dashboard/allocation_changes.mjs';
import { readPublicJson } from '../packages/retail_dashboard/retail_history.mjs';

const { values: { group } } = parseArgs({ options: { group: { type: 'string', default: 'retrospective' } } });
assert.ok(['development', 'retrospective'].includes(group));
const root = allocationRoot();
const result = readPublicJson(root, group + '-results.json');
const source = verifiedSummary(root, result.storeTable, group + '-stores.csv');
const [header, ...lines] = source.toString('utf8').trim().split(/\r?\n/);
const fields = header.split(',');
assert.equal(lines.length, 898);
const trace = createHash('sha256');
const groups = Object.fromEntries(changeKinds.map(kind => [kind, {
  total: 0, otherNear: 0, otherAtOrigin: { EXHAUSTED: 0, DEFERRED: 0, COOLDOWN: 0 },
}]));
const api = createIntelligenceQuery('public-train-only', root);
const first = dates[study.folds[group][0]];
let sharedFalse = 0, pages = 0, largestPageBytes = 0;
const coldAndWarm = [], warm = [], more = [];
const start = performance.now();
try {
  for (const [store, line] of lines.entries()) {
    if (process.env.RETAIL_JOB_END) assert.ok(Date.now() < Date.parse(process.env.RETAIL_JOB_END)-5000);
    const row = Object.fromEntries(line.split(',').map((v,i) => [fields[i], Number(v)]));
    assert.equal(row.store, store);
    const falseOnly = {};
    for (const kind of changeKinds) {
      const aggregate = groups[kind];
      const ids = new Set();
      let count = 0, near = 0;
      for (let page = 0; page === 0 || page*20 < count; page++) {
        const qs = { store, date: first, policy: 'P0', compare: 'P2', view: 'review', size: 20, page, kind };
        const t = performance.now();
        const r = api.query(intelligenceBase + 'allocation-changes.json', new URLSearchParams(qs).toString());
        const ms = performance.now()-t;
        if (!page && kind === changeKinds[0]) {
          coldAndWarm.push(ms);
          if (store) warm.push(ms);
        } else more.push(ms);
        assert.equal(r.status, 200, JSON.stringify([store, kind, r.body.code]));
        const { items, counts, days } = r.body;
        if (page === 0) count = counts[kind];
        assert.equal(counts[kind], count);
        assert.equal(days, row.storeDays);
        assert.equal(items.length, Math.min(count-page*20, 20));
        for (const item of items) {
          assert.equal(item.kind, kind);
          const key = [item.date,item.product,item.onset ?? item.hour].join('/');
          assert.ok(!ids.has(key));
          ids.add(key);
          aggregate.otherAtOrigin[item.otherReason]++;
          if (item.nearHour !== null) {
            assert.equal(item.nearHour, item.onset-1);
            near++;
          }
        }
        trace.update(JSON.stringify([store,kind,page,items]));
        largestPageBytes = Math.max(largestPageBytes, Buffer.byteLength(JSON.stringify(r.body)));
        pages++;
      }
      assert.equal(ids.size, count);
      aggregate.total += count;
      aggregate.otherNear += near;
      if (kind.startsWith('early')) {
        assert.equal(count, (kind === 'earlyGain' ? row.P2_early : row.P0_early)-row.bothEarly);
        assert.equal(near, kind === 'earlyGain' ? row.nearToEarly : row.earlyToNear);
      } else {
        assert.equal(near, 0);
        falseOnly[kind] = count;
      }
    }
    const common = row.P0_false - falseOnly.falseSaved;
    assert.ok(common >= 0);
    assert.equal(common, row.P2_false - falseOnly.falseAdded);
    sharedFalse += common;
    if ((store+1)%200 === 0) console.error(group, store+1, 'stores');
  }
  for (const x of Object.values(groups)) assert.equal(x.total, Object.values(x.otherAtOrigin).reduce((a,b) => a+b));
  const stats = values => {
    values.sort((a,b) => a-b);
    const q = fraction => +values[Math.ceil(fraction*values.length)-1].toFixed(4);
    return { n: values.length, p50: q(.50), p95: q(.95), p99: q(.99) };
  };
  console.log(JSON.stringify({ schemaVersion: 'retail.allocation.changes.v2', group, comparison: 'P2-P0',
    protocol: result.protocolSha256, storeTable: result.storeTable.sha256, stores: lines.length, pages,
    storeDays: result.combined.policies.P0.storeDays, mismatches: 0, groups, sharedFalse,
    trace: trace.digest('hex'), largestPageBytes, coldMs: +coldAndWarm[0].toFixed(4), warmStoreMs: stats(warm),
    additionalPageMs: stats(more), elapsedMs: +(performance.now()-start).toFixed(2),
    peakProcessBytes: process.resourceUsage().maxRSS * 1024 }));
} finally { api.close(); }
