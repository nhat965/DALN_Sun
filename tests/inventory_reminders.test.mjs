import test from 'node:test';
import assert from 'node:assert/strict';
import { compareReminders } from '../frontend/src/intelligence/inventory/reminders.ts';
import { zeroWindows,matchWindow } from '../scripts/inventory_reminder_metrics.mjs';

const time = step => new Date(Date.UTC(2020,2,28,1,2*step)).toISOString().replace('.000','');
function list(step, { repeated = false, previous = null, remaining = 4, risk = 0.4, sku = 'MASK-A' } = {}) {
  const item = { store: 'TW-AAAAAAAAAAAAAA', sku, previous, remaining, risk, position: 1 };
  return { index: '1'.repeat(64), dataset: 'tw-nhi', revision: 'nhi-116285-20200323-28-v1',
    data: { date: '2020-03-28', step, asOf: time(step), instant: time(step-Number(repeated)), fresh: !repeated,
      scoreStatus: 'EXPLORATORY', scoreIndex: '2'.repeat(64), watch: { model: '3'.repeat(64), total: 50,
        target: 'PUBLISHED_ZERO', status: 'EXPLORATORY', budget: 1, lookback: 5, repeats: Number(previous !== null), items: [item] } } };
}

test('repeated source, changed balance and score rise have different implications without changing ranks', async () => {
  const past = list(0);
  assert.equal((await compareReminders(past)).rows[0].keep.first,true);
  const now = list(1,{previous:0, repeated:true, risk:0.5});
  const copy = structuredClone(now);
  const plan = await compareReminders(now,past);
  assert.deepEqual(plan.rows[0].keep,{ all:true, first:false, republish:false, block:false, rising:true });
  assert.deepEqual(now,copy);
  now.data.review = { onHand:0 };
  assert.deepEqual(await compareReminders(now,past),plan);
  const moved = await compareReminders(list(1,{previous:0,remaining:3}),past);
  assert.deepEqual(moved.rows[0].keep,{ all:true, first:false, republish:true, block:true, rising:true });
  assert.notEqual(moved.outputChecksum,plan.outputChecksum);
  assert.equal((await compareReminders(list(5,{previous:4}),list(4))).rows[0].keep.block,true);
  const gap = await compareReminders(list(6,{previous:2}),list(5,{sku:'MASK-C'}));
  assert.equal(gap.rows[0].keep.block,true);
  assert.equal(gap.rows[0].keep.first,false);
});

test('reject gaps, duplicate items, invalid previous rank, clock reversal and changed ranking versions', async () => {
  await assert.rejects(compareReminders(list(1)));
  await assert.rejects(compareReminders(list(2,{previous:1}),list(0)));
  await assert.rejects(compareReminders(list(0),list(0)));
  await assert.rejects(compareReminders(list(1),list(0)));
  for (const change of [
    r => { r.index = 'b'.repeat(64); }, r => { r.data.scoreIndex = '5'.repeat(64); },
    r => { r.data.watch.model = '6'.repeat(64); }, r => { r.data.asOf = time(0); },
    r => { r.data.instant = time(2); }, r => { r.data.date = '2020-03-23'; },
    r => { r.data.watch.items[0].remaining--; }, r => { r.data.watch.items[0].risk = NaN; },
    r => { r.data.watch.items[0].previous = 1; }, r => { r.data.watch.items[0].sku = 'MASK-C'; },
    r => { const w = r.data.watch; w.total = 110; w.budget = 2; w.repeats = 2;
      w.items.push({ ...w.items[0],position:2 }); },
  ]) {
    const now = list(1,{previous:0,repeated:true});
    change(now);
    await assert.rejects(compareReminders(now,list(0)),/Hai danh sách/);
  }
});

test('one transition match for repeated prompts, missing balances reset eligibility, clocks differ', () => {
  const timeline = [2,2,2,2,2,2,0,0,1,1,1,null,1,0,2,2,2,2,2,0].map((remaining,step) =>
    ({ remaining, step, at:time(step), instant:time(step-Number(step===6)), fresh:step!==1 }));
  const windows = [...zeroWindows(timeline)];
  assert.deepEqual(windows,[{start:1,end:6},{start:14,end:19}]);
  assert.deepEqual([...zeroWindows(timeline,true)],[{start:0,end:6},{start:14,end:19}]);
  const prompts = new Map([[0,{keep:{all:true,first:true}}],[1,{keep:{all:true}}],[5,{keep:{all:true,rising:true}}]]);
  assert.deepEqual(matchWindow(windows[0],prompts,timeline),{
    all:{step:1,seconds:600,beforeSource:true},rising:{step:5,seconds:120,beforeSource:false} });
  assert.deepEqual(matchWindow(windows[1],prompts,timeline),{});
});
