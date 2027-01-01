// Compare the frozen, guarded and less restricted schedules with constrained
// alternatives. Only this offline driver may use later proposals as outcomes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dayDistance, inventoryRevision, shiftDay } from '../packages/contracts/inventory_source.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { openInventory, defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import { openQueueView } from '../packages/retail_dashboard/inventory_queue_view.mjs';
import { inventoryReviewVersion } from '../packages/retail_dashboard/inventory_decision.mjs';
import { caseKey, monday, pairKey, rotateWeek, rotationVersion } from '../packages/retail_dashboard/inventory_rotation.mjs';
import { inspectionSchedule, planVersion, saleReason, selectedJobs, zeroHistory } from '../packages/retail_dashboard/inventory_inspection_plan.mjs';
import { writeStudy } from './inventory_output.mjs';

const path = 'configs/research/inventory-inspection-priority-v1.json';
const previous = 'reports/tasks/inventory_digital_twin_v1/queue_rotation.json';
const projection = 'reports/tasks/inventory_digital_twin_v1/projection_replay.json';
const read = relative => readFileSync(new URL('../' + relative, import.meta.url), 'utf8').replaceAll('\r\n','\n');
const plan = JSON.parse(read(path));
const { dataset, primaryBudget: primary, budgets } = plan;
const baseline = JSON.parse(read(previous)).results[dataset];
const migration = JSON.parse(read(projection));
const checkpoint = migration.results['queue-' + dataset];
assert.equal(migration.rotationReportSha256, createHash('sha256').update(read(previous)).digest('hex'));
assert.equal(checkpoint.reference, baseline.view);
assert.equal(checkpoint.source, baseline.source);
assert.deepEqual([plan.revision, plan.schema, plan.rotation, plan.reference], [
  inventoryRevision, planVersion, rotationVersion, inventoryReviewVersion,
]);
assert.deepEqual(budgets.map(k => k/5), plan.limits);
const inputs = [path, previous, projection, 'packages/retail_dashboard/inventory_inspection_plan.mjs',
  'packages/retail_dashboard/inventory_rotation.mjs','packages/retail_dashboard/inventory_inspection_access.mjs',
  'scripts/measure_inventory_priority.mjs'];
const hashes = Object.fromEntries(inputs.map(file => [file, createHash('sha256').update(read(file)).digest('hex')]));
const arms = plan.comparisons;
const variants = ['sale','gap'];
const missing = 'SALES_WITHOUT_INVENTORY_COVERAGE';
const soldZero = 'ZERO_ON_HAND_WITH_SALES';
const negative = 'NEGATIVE_INVENTORY';

const by = (items, create) => Object.fromEntries(items.map(k => [k, create(k)]));
const bump = (object, key, inc = 1) => { object[key] = (object[key] ?? 0) + inc; };
const metrics = () => ({ slots: 0, cases: 0, pairs: 0, byReason: {}, withSales: {}, distinctByReason: {},
  byReasonRank: {}, withSalesRank: {} });
function recordRank(groups, row) {
  const rank = row.rank;
  const band = rank <= 5 ? '1-5' : rank <= 10 ? '6-10' : rank <= 20 ? '11-20' : rank <= 50 ? '21-50' : '51+';
  bump(groups[row.reason] ??= {},band);
}
const paired = () => ({ wins: 0, ties: 0, losses: 0, difference: 0 });
const addPair = (group, delta) => {
  group[delta > 0 ? 'wins' : delta === 0 ? 'ties' : 'losses']++;
  group.difference += delta;
};
const empty = () => ({
  weeks: 0, days: 0, emptyDays: 0, due: metrics(), arms: by(arms,metrics),
  changes: by(variants, () => ({ redirected: 0, days: 0, newTargets: {}, targetRank: {},
    reachedByGuardedEarlier: 0, reachedByGuardedLater: 0, neverReachedByGuarded: 0,
    displaced: { seenEarlier: 0, laterOnly: 0, absentThisWeek: 0, lastDay: 0,
      noLaterProposalBeforeEnd: 0, firstLaterLag: {} },
    repeatDiagnostic: { previouslyProposedSalesNotSelected: 0, differentNumbers: 0, moreNegative: 0 },
    vsGuarded: { gapByWeek: paired(), casesByWeek: paired(), pairsByWeek: paired() } })),
});
const summary = by(budgets, () => ({ complete: empty(), partial: empty() }));
const stores = {};
const examples = {};
const audit = { prefixes: 0, sourcePairs: 0, responseChecks: 0, reviewedLinks: 0, maxBytes: 0 };
const checksums = createHash('sha256');
const byInput = createHash('sha256');
const times = [];
const start = performance.now(), cpu = process.cpuUsage(), rss = [];

function summarize(totals, days) {
  const cases = new Set(), pairs = new Set();
  let gaps = 0;
  for (const list of days) {
    assert.equal(new Set(list.map(pairKey)).size, list.length);
    for (const j of list) {
      totals.slots++;
      bump(totals.byReason, j.reason);
      recordRank(totals.byReasonRank,j);
      if (j.sales > 0) {
        bump(totals.withSales, j.reason);
        recordRank(totals.withSalesRank,j);
      }
      if (!cases.has(caseKey(j))) bump(totals.distinctByReason, j.reason);
      cases.add(caseKey(j));
      pairs.add(pairKey(j));
      if (j.reason === missing) gaps++;
    }
  }
  totals.cases += cases.size;
  totals.pairs += pairs.size;
  return { gaps, cases: cases.size, pairs: pairs.size };
}

function verifyLinks(q, day, name, proof) {
  const { date } = day;
  for (const { repeated, displaced, source, alternative, target } of day[name].redirects) {
    assert.ok(repeated.rank <= q && displaced.rank > q && target.rank > q);
    assert.equal(repeated.priority, target.priority);
    assert.equal(repeated.shortfallShare, target.shortfallShare);
    assert.ok(target.sales > 0 && [missing,negative,soldZero].includes(target.reason));
    if (name === 'gap') assert.equal(target.reason, missing);
    for (const [job, ref] of [[repeated,source],[displaced,alternative]]) {
      assert.equal(job.reason, 'OUT_OF_STOCK_OBSERVED');
      assert.equal(job.onHand, 0);
      assert.equal(job.sales, null);
      assert.deepEqual(ref, proof(job, date));
    }
  }
}

function compareWeekly(store, frames, k, data, proof) {
  const block = frames.length === 7 ? 'complete' : 'partial';
  const totals = summary[k][block];
  totals.weeks++;
  totals.days += frames.length;
  totals.emptyDays += frames.filter(f => !f.jobs.length).length;
  const run = inspectionSchedule(frames,k,proof);
  for (let n = 1; n < frames.length; n++) {
    const prefix = inspectionSchedule(frames.slice(0,n), k, proof);
    assert.deepEqual(prefix, run.slice(0,n));
    audit.prefixes++;
  }
  const spread = rotateWeek(frames,k,'spread');
  const lists = { default: run.map(d => d.original.assigned), guarded: run.map(d => d.guarded.assigned),
    spread: frames.map((f,i) => selectedJobs(f, spread.days[i].changes, k)),
    sale: run.map(d => d.sale.assigned), gap: run.map(d => d.gap.assigned) };
  const due = summarize(totals.due, frames.map(f => f.jobs));
  const metrics = by(arms, arm => summarize(totals.arms[arm], lists[arm]));
  if (block === 'complete' && k === primary) {
    data.weeks++;
    data.due += due.gaps;
    for (const arm of arms) data[arm] += metrics[arm].gaps;
    for (const name of variants) {
      data[name+'MinusGuardedCases'] += metrics[name].cases - metrics.guarded.cases;
      data[name+'MinusGuardedPairs'] += metrics[name].pairs - metrics.guarded.pairs;
    }
  }
  const sets = by(arms, arm => lists[arm].map(rows => new Set(rows.map(caseKey))));
  for (const name of variants) {
    const c = totals.changes[name];
    const delta = key => metrics[name][key] - metrics.guarded[key];
    addPair(c.vsGuarded.gapByWeek, delta('gaps'));
    addPair(c.vsGuarded.casesByWeek, delta('cases'));
    addPair(c.vsGuarded.pairsByWeek, delta('pairs'));
    const history = new Map();
    const baselineHistory = new Set();
    for (const [i,day] of run.entries()) {
      const slots = lists[name][i];
      const redirects = day[name].redirects;
      assert.equal(slots.length, Math.min(k,frames[i].jobs.length));
      assert.ok(redirects.length <= k/5);
      verifyLinks(k,day,name,proof);
      for (const row of lists.default[i]) {
        const id = caseKey(row);
        if (!baselineHistory.has(id)) assert.ok(sets[name][i].has(id));
        if (i && sets.default[i-1].has(id) && !sets[name][i-1].has(id)) assert.ok(sets[name][i].has(id));
        baselineHistory.add(id);
      }
      const now = sets[name][i];
      const changed = lists.guarded[i].filter((r,j) => r !== slots[j]);
      assert.equal(changed.length, redirects.length);
      c.redirected += redirects.length;
      if (redirects.length) c.days++;
      for (const { repeated, displaced, target } of redirects) {
        const t = caseKey(target), d = caseKey(displaced);
        assert.ok(!history.has(t) && !sets.guarded[i].has(t) && !sets.default[i].has(t));
        assert.ok(now.has(t) && !now.has(d));
        assert.equal(slots[repeated.rank-1], target);
        assert.equal(lists.guarded[i][repeated.rank-1], displaced);
        assert.ok(sets.default[i-1].has(caseKey(repeated)) && sets[name][i-1].has(caseKey(repeated)));
        for (const job of [repeated,displaced]) {
          const y = frames[i-1].jobs.find(y => pairKey(y) === pairKey(job));
          assert.ok(y && y.reason === 'OUT_OF_STOCK_OBSERVED' && !y.issues.length && y.onHand === 0 &&
            y.action === 'VERIFY_STOCK_LEVEL' && y.sales === null && y.inventoryStatus === 'OUT_OF_STOCK_OBSERVED');
        }
        bump(c.newTargets,target.reason);
        bump(c.targetRank,target.rank <= 20 ? 'to20' : target.rank <= 50 ? '21to50' : 'over50');
        if (sets.guarded.slice(0,i).some(s => s.has(t))) c.reachedByGuardedEarlier++;
        else if (sets.guarded.slice(i+1).some(s => s.has(t))) c.reachedByGuardedLater++;
        else c.neverReachedByGuarded++;
        const lost = c.displaced;
        const lag = sets[name].slice(i+1).findIndex(s => s.has(d)) + 1;
        if (history.has(d)) lost.seenEarlier++;
        else if (lag > 0) lost.laterOnly++;
        else lost.absentThisWeek++;
        if (lag > 0) bump(lost.firstLaterLag,lag);
        else if (i+1 === run.length) lost.lastDay++;
        else lost.noLaterProposalBeforeEnd++;
      }
      // Post hoc diagnostic after seeing the illustrative -1 to -2 sequence.
      // Not all previously proposed jobs could have received a slot today.
      const expected = { omitted: 0, changed: 0, lowerNegative: 0, examples: [] };
      for (const row of frames[i].jobs) {
        if (!saleReason(row) || (name === 'gap' && row.reason !== missing) || now.has(caseKey(row))) continue;
        const prior = history.get(caseKey(row));
        if (!prior) continue;
        const r = c.repeatDiagnostic;
        r.previouslyProposedSalesNotSelected++;
        expected.omitted++;
        if (row.onHand !== prior.onHand || row.sales !== prior.sales) {
          r.differentNumbers++;
          expected.changed++;
          const dayIndex = sets[name].slice(0,i).findLastIndex(t => t.has(caseKey(row)));
          const before = { date: run[dayIndex].date, onHand: prior.onHand, sales: prior.sales, rank: prior.rank };
          if (expected.examples.length < 4) expected.examples.push({ before, current: row });
        }
        if (row.onHand < 0 && row.onHand < prior.onHand) {
          r.moreNegative++;
          expected.lowerNegative++;
        }
      }
      assert.deepEqual(day[name].reminders,expected);
      for (const row of slots) history.set(caseKey(row), row);
      for (const key of baselineHistory) assert.ok(history.has(key));
    }
  }
  if (k === primary && store === 'STR-1006' && frames[0].date === '2026-03-16') {
    examples[store] = run.map(({ date, sale, gap }) => ({ date, sale: sale.redirects.map(example), gap: gap.redirects.map(example) }));
  }
  return run;
}

function example({ repeated, displaced, target }) {
  return { slot: repeated.rank, default: repeated.productId, guarded: displaced.productId, sku: target.productId,
    channel: target.channelId, rank: target.rank, sales: target.sales, onHand: target.onHand, reason: target.reason };
}

function sample(api, reader, store, expected) {
  const date = expected.at(-1).date;
  const base = { dataset, store, date, budget: String(primary), revision: inventoryRevision, index: reader.sha256 };
  const request = (route, params) => {
    const r = api.query(inventoryBase + route + '.json', new URLSearchParams(params).toString());
    assert.equal(r.status, 200);
    return r.body.data;
  };
  const reference = request('queue-comparison', base);
  const then = performance.now();
  const result = request('inspection-plan', { ...base, comparison: reference.outputChecksum });
  times.push(performance.now()-then);
  const { days, outputChecksum, ...rest } = result;
  assert.equal(outputChecksum, evidenceChecksum({ ...rest, days }));
  checksums.update(outputChecksum);
  assert.equal(days.length, expected.length);
  audit.responseChecks++;
  audit.maxBytes = Math.max(audit.maxBytes, Buffer.byteLength(JSON.stringify(result)));
  for (const [i, day] of days.entries()) {
    const correct = expected[i];
    assert.deepEqual([day.date, day.slots, day.due, day.pending], [correct.date, correct.slots, correct.due, correct.pending]);
    assert.deepEqual([day.original,day.guarded], [correct.original.counts,correct.guarded.counts]);
    for (const name of variants) {
      assert.deepEqual(day[name].counts, correct[name].counts);
      assert.deepEqual(day[name].redirects, correct[name].redirects);
      assert.deepEqual(day[name].reminders, correct[name].reminders);
      for (const { before, current } of day[name].reminders.examples) {
        for (const [date, point] of [[before.date,before], [day.date,current]]) {
          const key = { dataset, store, sku: current.productId, channel: current.channelId, date };
          const detail = request('replay',key);
          const check = request('inspection',{ ...key, budget:String(primary) });
          assert.equal(detail.mode,'AS_OF');
          assert.deepEqual([detail.state.knownSales,detail.state.onHand,check.review.selected.rank,
            detail.decision.reasonCode,detail.decision.action], [point.sales,point.onHand,point.rank,current.reason,current.action]);
          audit.reminderLinks = (audit.reminderLinks ?? 0) + 1;
        }
      }
      for (const { repeated, displaced, source, alternative, target } of day[name].redirects) {
        for (const [row, ref] of [[repeated,source], [displaced,alternative], [target,null]]) {
          const q = { dataset, store, sku: row.productId, channel: row.channelId, date: day.date };
          const detail = request('replay', q);
          const ticket = request('inspection', { ...q, budget: String(primary) });
          assert.equal(ticket.snapshot,detail.state.checksum);
          assert.deepEqual([ticket.review.selected.rank,detail.state.onHand,detail.state.knownSales,
            detail.decision.reasonCode,detail.decision.action], [row.rank,row.onHand,row.sales,row.reason,row.action]);
          assert.equal(detail.mode,'AS_OF');
          assert.equal(detail.workItem.status,'OPEN');
          assert.equal(detail.workItem.ownerGroup,null);
          if (ref) {
            const prior = request('replay', { ...q, date: shiftDay(day.date,-1) });
            for (const d of [prior,detail]) {
              assert.equal(d.observations.length,1);
              assert.equal(d.observations[0].sourceRecordReference, ref.record);
              assert.equal(d.observations[0].effectiveFrom, ref.effectiveFrom);
              assert.equal(d.state.onHand,0);
            }
          }
          audit.reviewedLinks++;
        }
      }
    }
  }
}

function reviewStore(reader, view, api, info) {
  const { store, first } = info;
  const last = reader.summary.last;
  const middle = shiftDay(first,Math.floor(dayDistance(first,last)/2));
  const saturday = shiftDay(monday(middle),5);
  const data = stores[store] = { weeks: 0, due: 0, saleMinusGuardedCases: 0, saleMinusGuardedPairs: 0,
    gapMinusGuardedCases: 0, gapMinusGuardedPairs: 0, ...by(arms,()=>0) };
  const lookup = zeroHistory(reader, store);
  let frames = [];
  const cache = new Map();
  function proof(job,date) {
    const key = date + ':' + pairKey(job);
    if (!cache.has(key)) {
      const result = lookup(job,date);
      cache.set(key,result);
      if (result) audit.sourcePairs++;
    }
    return cache.get(key);
  }
  for (let date = first; date <= last; date = shiftDay(date,1)) {
    const frame = view.at(store,date);
    byInput.update(JSON.stringify([store,frame]));
    frames.push(frame);
    if (date !== last && monday(shiftDay(date,1)) !== shiftDay(date,1)) continue;
    for (const k of budgets) {
      const run = compareWeekly(store, frames, k, data, proof);
      if (k === primary) for (const [i,d] of run.entries()) {
        if (d.date === saturday || store === 'STR-1006' && d.date === '2026-03-21') {
          sample(api,reader,store,run.slice(0,i+1));
        }
      }
    }
    frames = [];
    cache.clear();
  }
  assert.ok(view.unchanged() && reader.unchanged());
  rss.push(process.memoryUsage.rss());
}

function verify() {
  const sum = v => Object.values(v).reduce((n,x)=>n+x,0);
  for (const k of budgets) {
    for (const name of ['complete','partial']) {
      const block = summary[k][name];
      const { due, weeks, days, arms: counts, changes } = block;
      for (const data of [due,...Object.values(counts)]) {
        assert.equal(data.slots,sum(data.byReason));
        for (const field of ['byReason','withSales']) {
          const bands = data[field+'Rank'];
          assert.deepEqual(Object.fromEntries(Object.entries(bands).map(([reason,hist])=>[reason,sum(hist)])),data[field]);
          if (data === counts.default) for (const hist of Object.values(bands)) {
            assert.ok(Object.keys(hist).every(key=>parseInt(key,10) <= k));
          }
        }
      }
      for (const arm of ['guarded','spread']) {
        const comparison = baseline.budgets[k][arm][name];
        assert.deepEqual([weeks,days,due.slots,due.cases,due.pairs], [comparison.weeks,comparison.storeDays,
          comparison.due,comparison.dueCases,comparison.duePairs]);
        assert.equal(counts[arm].cases,comparison.proposed.cases);
        assert.equal(counts[arm].pairs,comparison.proposed.pairs);
        assert.equal(counts.default.cases,comparison.original.cases);
        assert.equal(counts.default.pairs,comparison.original.pairs);
        for (const model of arms) assert.equal(counts[model].slots,comparison.slots);
      }
      for (const [arm,v] of Object.entries(changes)) {
        const d = v.displaced;
        assert.equal(v.redirected,sum(v.newTargets));
        assert.equal(v.redirected,d.seenEarlier + d.laterOnly + d.absentThisWeek);
        assert.equal(v.redirected,d.noLaterProposalBeforeEnd + d.lastDay + sum(d.firstLaterLag));
        assert.equal(v.redirected,v.reachedByGuardedEarlier+v.reachedByGuardedLater+v.neverReachedByGuarded);
        assert.equal(counts[arm].cases-counts.guarded.cases,v.neverReachedByGuarded-d.absentThisWeek);
        assert.equal(v.vsGuarded.gapByWeek.difference, v.newTargets[missing] ?? 0);
        assert.equal(v.vsGuarded.casesByWeek.difference,counts[arm].cases-counts.guarded.cases);
      }
    }
    const { complete, partial } = summary[k];
    assert.equal(complete.due.slots + partial.due.slots,baseline.jobs);
    assert.equal(complete.days + partial.days,baseline.days);
  }
}

function measure() {
  const reader = openInventory(dataset);
  const api = createInventoryQuery();
  try {
    const view = openQueueView(defaultStudy(), reader);
    try {
      assert.equal(reader.sha256, baseline.source);
      // The shared reducer change rebuilt both partitions. Verify the pinned
      // migration AND recompute the original ordered digest for every job.
      assert.equal(view.sha256, checkpoint.current);
      for (const info of reader.stores) reviewStore(reader,view,api,info);
      assert.equal(byInput.digest('hex'), plan.orderedInput);
      assert.equal(audit.responseChecks, reader.stores.length+1);
      verify();
      const byStore = by(variants, name => {
        const missingReviews = paired(), distinctCases = paired(), distinctPairs = paired();
        for (const r of Object.values(stores)) {
          addPair(missingReviews,r[name]-r.guarded);
          addPair(distinctCases,r[name+'MinusGuardedCases']);
          addPair(distinctPairs,r[name+'MinusGuardedPairs']);
        }
        const verified = summary[primary].complete.changes[name].vsGuarded;
        assert.deepEqual([missingReviews.difference,distinctCases.difference,distinctPairs.difference],
          [verified.gapByWeek.difference,verified.casesByWeek.difference,verified.pairsByWeek.difference]);
        return { missingReviews, distinctCases, distinctPairs };
      });
      const elapsed = process.cpuUsage(cpu);
      times.sort((a,b)=>a-b);
      const pct = p => times[Math.ceil(times.length*p)-1];
      return { schema: planVersion, classification: 'SIMULATION_ONLY', study: 'EXPLORATORY',
        protocol: path, dataset, revision: inventoryRevision, index: reader.sha256, queue: view.sha256,
        first: reader.summary.first, last: reader.summary.last, primary, hashes, orderedInput: plan.orderedInput,
        unit: 'Daily due slots and sum of distinct cases and pairs per store-week. A sale means a positive observed amount. Missing coverage is a data check only.',
        displaced: 'Relative to the guarded alternative. earlier, later only and absent partition the week. First later lags also include previously reached work. Week-end censoring is not resolution.',
        repeatDiagnostic: 'Post hoc. Current sale review omitted after the same case appeared this week, including when no further slot is possible. Compare amounts at last proposal. Not causal evidence for suppressing or adding a reminder.',
        storesScope: 'Complete weeks, primary budget only. Per store counts are missing-coverage proposal days except as labelled.',
        comparisons: 'Keep separate objectives. Sale checks, distinct cases, and delayed zero reviews may disagree. No staff effectiveness, shortage prevention, confirmation or revenue estimate.',
        summary, byStore, stores, examples, audit: { ...audit, samples: 'Saturday of the middle week of each store, plus STR-1006 2026-03-21',
          orderedResponses: checksums.digest('hex') },
        timing: { wallSeconds: (performance.now()-start)/1000, cpuSeconds: (elapsed.user+elapsed.system)/1e6,
          peakRSS: process.resourceUsage().maxRSS*1024, meanStoreEndRSS: Math.round(rss.reduce((n,x)=>n+x,0)/rss.length),
          inProcessPlanMs: { n: times.length, p50: pct(0.5), p95: pct(0.95), max: times.at(-1) } } };
    } finally { view.close(); }
  } finally { reader.close(); api.close(); }
}

const result = measure();
writeStudy('inspection-priority',result);
console.log(result.audit, result.timing);
