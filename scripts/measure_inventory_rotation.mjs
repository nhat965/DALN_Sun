// Paired, outcome-free coverage diagnostics over every public store-day.
// The simulations cannot alter the original candidate list or work state.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { shiftDay, inventoryRevision } from '../packages/contracts/inventory_source.mjs';
import { openInventory, defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { inventoryReviewVersion } from '../packages/retail_dashboard/inventory_decision.mjs';
import { openQueueView, queueContract } from '../packages/retail_dashboard/inventory_queue_view.mjs';
import { caseKey, monday, pairKey, rotateWeek, rotationVersion } from '../packages/retail_dashboard/inventory_rotation.mjs';
import { writeStudy } from './inventory_output.mjs';

const config = 'configs/research/inventory-queue-rotation-v1.json';
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const protocol = JSON.parse(read(config));
const inputs = [config, 'scripts/measure_inventory_rotation.mjs', 'packages/retail_dashboard/inventory_rotation.mjs',
  'packages/retail_dashboard/inventory_queue.mjs', 'packages/retail_dashboard/inventory_queue_view.mjs'];
const implementations = Object.fromEntries(inputs.map(file => [file, createHash('sha256').update(read(file)).digest('hex')]));
assert.equal(protocol.revision, inventoryRevision);
assert.equal(protocol.schema, rotationVersion);
assert.equal(protocol.reference, inventoryReviewVersion);
const add = (r, key, n = 1) => { r[key] = (r[key] ?? 0) + n; };
const blank = () => ({ weeks: 0, storeDays: 0, due: 0, dueCases: 0, duePairs: 0, slots: 0, fullDays: 0,
  unscheduledSlotsNeeded: 0, changedDays: 0, changedSlots: 0, changedReason: 0, consecutiveDeferrals: 0,
  lostIntroductions: 0, weeksWithCaseGain: 0, weeksWithPairGain: 0, dueEveryDay: 0,
  original: { cases: 0, pairs: 0, repeats: 0, missedEveryDay: 0 },
  proposed: { cases: 0, pairs: 0, repeats: 0, missedEveryDay: 0 },
  advanced: 0, additional: 0, displacedReasons: {}, addedReasons: {}, additionalReasons: {},
  repeatFollowUp: { nextDay: 0, laterThisWeek: 0, noRepeatByWeekEnd: 0, weekEnd: 0,
    nextDayStillDueButUnlisted: 0, nextDayNotDue: 0, distinctDisplacedCases: 0 } });

// Descriptive follow-up only, after all daily proposals are frozen. A job no
// longer being due is not evidence of resolution. At week end we cannot tell
// whether another proposal will follow under the same schedule.
function followUp(calendar, counts) {
  const distinct = new Set();
  for (const [i, day] of calendar.entries()) {
    for (const key of day.displaced) {
      distinct.add(key);
      const next = calendar[i + 1];
      if (!next) counts.weekEnd++;
      else if (next.proposed.has(key)) counts.nextDay++;
      else {
        if (next.due.has(key)) counts.nextDayStillDueButUnlisted++;
        else counts.nextDayNotDue++;
        if (calendar.slice(i + 2).some(d => d.proposed.has(key))) counts.laterThisWeek++;
        else counts.noRepeatByWeekEnd++;
      }
    }
  }
  counts.distinctDisplacedCases += distinct.size;
}

function capture(frames, k, arm, total) {
  const trace = rotateWeek(frames, k, arm);
  total.weeks++;
  total.slots += trace.slots;
  total.dueCases += trace.dueCases;
  const due = new Map(), pairs = new Set(), first = { original: new Map(), proposed: new Map() };
  const names = new Map();
  const calendar = [];
  const product = { original: new Set(), proposed: new Set() };
  let lastReference = new Map(), lastProposal = new Map(), lastMoved = new Set();
  for (const [i, { date, jobs }] of frames.entries()) {
    const result = trace.days[i];
    total.storeDays++;
    total.due += jobs.length;
    total.unscheduledSlotsNeeded += Math.max(0, jobs.length-k);
    if (jobs.length >= k) total.fullDays++;
    assert.equal(result.date, date);
    assert.equal(result.due, jobs.length);
    assert.equal(result.slots, Math.min(jobs.length, k));
    for (const row of jobs) {
      const key = caseKey(row);
      due.set(key, (due.get(key) ?? 0)+1);
      names.set(key, row.reason);
      pairs.add(pairKey(row));
    }
    const original = jobs.slice(0,k);
    const proposal = [...original];
    const moved = new Set();
    if (result.changes.length) total.changedDays++;
    for (const { repeated, added } of result.changes) {
      total.changedSlots++;
      const key = caseKey(repeated);
      assert.ok(lastReference.has(key));
      assert.equal(original[repeated.rank-1], repeated);
      assert.equal(jobs[added.rank-1], added);
      assert.ok(added.rank > k && !first.proposed.has(caseKey(added)));
      assert.equal(added.priority, repeated.priority);
      assert.equal(added.shortfallShare, repeated.shortfallShare);
      proposal[repeated.rank-1] = added;
      if (repeated.reason !== added.reason || repeated.action !== added.action) total.changedReason++;
      if (lastMoved.has(key)) total.consecutiveDeferrals++;
      if (arm === 'guarded') {
        assert.ok(lastProposal.has(key));
        assert.deepEqual({ ...repeated, rank: null }, { ...lastReference.get(key), rank: null });
        assert.equal(repeated.reason, added.reason);
        assert.equal(repeated.action, added.action);
      }
      moved.add(key);
      add(total.displacedReasons, repeated.reason);
      add(total.addedReasons, added.reason);
    }
    lastReference = new Map(original.map(r => [caseKey(r), r]));
    lastProposal = new Map(proposal.map(r => [caseKey(r), r]));
    lastMoved = moved;
    calendar.push({ displaced: moved, proposed: lastProposal, due: new Set(jobs.map(caseKey)) });
    for (const [name, list] of [['original', original], ['proposed', proposal]]) {
      assert.equal(new Set(list.map(pairKey)).size, result.slots);
      for (const r of list) {
        product[name].add(pairKey(r));
        const key = caseKey(r);
        if (!first[name].has(key)) {
          first[name].set(key, i);
          if (name === 'original' && !lastProposal.has(key)) total.lostIntroductions++;
        }
      }
      assert.equal(result[name].cases, first[name].size);
      assert.equal(result[name].pairs, product[name].size);
    }
    for (const row of original) assert.ok(first.proposed.has(caseKey(row)));
  }
  total.duePairs += pairs.size;
  const persistent = [...due].filter(([,n]) => n === 7).map(([id]) => id);
  total.dueEveryDay += persistent.length;
  for (const name of ['original','proposed']) {
    total[name].cases += first[name].size;
    total[name].pairs += product[name].size;
    total[name].repeats += trace.slots - first[name].size;
    total[name].missedEveryDay += persistent.filter(key => !first[name].has(key)).length;
  }
  for (const [key, i] of first.proposed) {
    if (!first.original.has(key)) {
      total.additional++;
      add(total.additionalReasons, names.get(key));
    } else if (i < first.original.get(key)) total.advanced++;
  }
  assert.equal(total.proposed.cases, total.original.cases + total.additional);
  const f = total.repeatFollowUp;
  followUp(calendar, f);
  assert.equal(f.nextDay + f.laterThisWeek + f.noRepeatByWeekEnd + f.weekEnd, total.changedSlots);
  assert.equal(f.nextDayStillDueButUnlisted + f.nextDayNotDue, f.laterThisWeek + f.noRepeatByWeekEnd);
  assert.equal(total.lostIntroductions, 0);
  if (arm === 'guarded') {
    assert.equal(total.changedReason, 0);
    assert.equal(total.consecutiveDeferrals, 0);
  }
  if (first.proposed.size > first.original.size) total.weeksWithCaseGain++;
  if (product.proposed.size > product.original.size) total.weeksWithPairGain++;
  return { original: first.original.size, proposed: first.proposed.size, slots: trace.slots };
}

function study(reader, view) {
  const start = performance.now(), cpu = process.cpuUsage();
  const buffers = [];
  const arm = () => ({ complete: blank(), partial: blank(), stores: {} });
  const budgets = Object.fromEntries(protocol.budgets.map(k => [k, { guarded: arm(), spread: arm() }]));
  const hash = createHash('sha256');
  const { first, last } = reader.summary;
  let days = 0, jobs = 0;
  for (const { store, first: origin } of reader.stores) {
    let frames = [];
    for (let date = origin; date <= last; date = shiftDay(date, 1)) {
      const frame = view.at(store, date);
      frames.push(frame);
      days++;
      jobs += frame.jobs.length;
      hash.update(JSON.stringify([store, frame]));
      if (date !== last && monday(shiftDay(date, 1)) !== shiftDay(date, 1)) continue;
      for (const k of protocol.budgets) {
        const group = frames.length === 7 ? 'complete' : 'partial';
        for (const alternative of ['guarded', 'spread']) {
          const item = budgets[k][alternative];
          const w = capture(frames, k, alternative, item[group]);
          const row = item.stores[store] ??= { original: 0, proposed: 0, weeks: 0, slots: 0 };
          if (group === 'complete') {
            row.original += w.original;
            row.proposed += w.proposed;
            row.slots += w.slots;
            row.weeks++;
          }
        }
      }
      frames = [];
    }
    assert.ok(reader.unchanged() && view.unchanged());
    buffers.push(process.memoryUsage.rss());
  }
  for (const [k, item] of Object.entries(budgets)) {
    for (const block of Object.values(item)) {
      assert.equal(block.complete.due+block.partial.due, jobs);
      assert.equal(block.complete.storeDays+block.partial.storeDays, days);
      const entries = Object.entries(block.stores);
      const diff = ([,row]) => row.proposed-row.original;
      const sorted = entries.sort((a,b) => diff(a)-diff(b));
      assert.ok(diff(sorted[0]) >= 0);
      const improved = entries.filter(e => diff(e) > 0).length;
      block.stores = { improved, unchanged: entries.length-improved, minimum: sorted[0], maximum: sorted.at(-1) };
    }
    assert.deepEqual(item.guarded.complete.original, item.spread.complete.original);
    console.log(reader.dataset, k, 'complete weeks', item.guarded.complete.weeks, 'additional cases',
      item.guarded.complete.additional, 'spread changed reasons', item.spread.complete.changedReason);
  }
  const used = process.cpuUsage(cpu);
  return { source: reader.sha256, view: view.sha256, builder: queueContract(reader).builder, first, last,
    days, jobs, orderedInput: hash.digest('hex'), stores: reader.stores.length, budgets, wallSeconds: (performance.now()-start)/1000,
    cpuSeconds: (used.user+used.system)/1e6, peakRSS: process.resourceUsage().maxRSS*1024,
    meanStoreEndRSS: Math.round(buffers.reduce((sum,n) => sum+n,0)/buffers.length) };
}

const results = {};
for (const name of protocol.datasets) {
  const reader = openInventory(name);
  try {
    const view = openQueueView(defaultStudy(),reader);
    try { results[name] = study(reader, view); } finally { view.close(); }
  } finally { reader.close(); }
}
writeStudy('rotation-study', { schema: rotationVersion, classification: 'SIMULATION_ONLY', implementations,
  protocol: config, unit: 'Sum of distinct cases or product-channel pairs per store-week. Complete weeks have all seven days.',
  additional: 'Case proposed in alternative only. Advanced cases are also proposed by the default later that week.',
  repeatFollowUp: 'Exploratory post-review. Per displaced repeat slot, when is the same case proposed again? weekEnd means no next day in the window. Distinct counts use the store-week. No repeat does not mean work was resolved.',
  limitations: 'No staff actions, physical outcomes, changed schedules, alert closures, or evidence of business impact.',
  fullDays: 'Days filling the inspection capacity even if no cases wait.', results });
