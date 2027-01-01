import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { shiftDay } from '../packages/contracts/inventory_source.mjs';
import { inventoryBase, createInventoryQuery } from '../packages/retail_dashboard/inventory_api.mjs';
import { inspectionSchedule, zeroHistory } from '../packages/retail_dashboard/inventory_inspection_plan.mjs';

function frame(index) {
  const date = shiftDay('2026-03-16',index);
  const jobs = Array.from({ length: 22 },(_,i) => ({ rank:i+1, productId:'P'+i, channelId:'A',
    action:'VERIFY_STOCK_LEVEL', reason:'OUT_OF_STOCK_OBSERVED', inventoryStatus:'OUT_OF_STOCK_OBSERVED',
    onHand:0, sales:null, priority:'HIGH', issues:[], threshold:null, shortfallShare:null }));
  for (const i of [18,19,20,21]) {
    const negative = i === 18;
    const reason = negative ? 'NEGATIVE_INVENTORY' : 'SALES_WITHOUT_INVENTORY_COVERAGE';
    Object.assign(jobs[i], { sales:1, onHand:negative ? -1 : null, inventoryStatus:negative ? reason : 'UNKNOWN_INVENTORY',
      action:negative ? 'REVIEW_NEGATIVE_INVENTORY' : 'REVIEW_MISSING_COVERAGE', reason, issues:[reason] });
  }
  return { date,jobs };
}

test('compare within the same slot, preserve the first reminder and an exact priority tie, and isolate the two prefixes', () => {
  const frames = [0,1,2,3].map(frame);
  const frozen = structuredClone(frames);
  const proven = row => ({ record:'synthetic#' + row.rank, effectiveFrom:'2026-03-16' });
  const run = inspectionSchedule(frames,5,proven);
  assert.deepEqual(frames,frozen);
  assert.equal(run[0].sale.redirects.length,0);
  assert.equal(run[1].sale.redirects.length,1);
  assert.equal(run[1].sale.redirects[0].target.rank,19);
  assert.equal(run[1].gap.redirects[0].target.rank,20);
  assert.equal(run[2].sale.redirects.length,0);
  assert.equal(run[3].sale.redirects[0].target.rank,20);
  assert.equal(run[3].gap.redirects[0].target.rank,21);
  assert.ok(run.every(d => d.original.assigned.length === d.sale.assigned.length));
  frames[3].jobs[18].sales = 100;
  const changed = inspectionSchedule(frames,5,proven);
  assert.deepEqual(changed.slice(0,3),run.slice(0,3));
  assert.deepEqual(changed[3].sale.assigned, run[3].sale.assigned);
  assert.equal(changed[3].sale.reminders.changed,1);
  assert.deepEqual(changed[3].sale.reminders.examples[0].before, { date:'2026-03-17', onHand:-1, sales:1, rank:19 });
  assert.equal(changed[3].gap.reminders.changed,0);
  frames[1].jobs[18].shortfallShare = 0;
  frames[1].jobs[19].priority = 'MEDIUM';
  const reduced = inspectionSchedule(frames,5,row => row.rank === 6 || row.rank === 2 ? null : proven(row));
  assert.equal(reduced[1].sale.redirects[0].repeated.rank,3);
  assert.equal(reduced[1].sale.redirects[0].target.rank,21);
  assert.equal(inspectionSchedule(frames,5,()=>null)[1].sale.redirects.length,0);
});

test('never displace a zero flagged yesterday even if its balance, interval and activity are unchanged', () => {
  const frames = [0,1].map(frame);
  const row = { start:frames[0].date, end:'9999-12-31', stock:0, line:7 };
  const lookup = zeroHistory({ dataset:'set-d', cadence:1, product:()=>({first:row.start}),
    series:()=>({ lines:[], intervals:[row] }) },'S');
  assert.equal(inspectionSchedule(frames,5,lookup)[1].sale.redirects[0].displaced.rank,6);
  Object.assign(frames[0].jobs[5],{ reason:'REPEATED_STOCKOUT', issues:['REPEATED_STOCKOUT'] });
  const result = inspectionSchedule(frames,5,lookup)[1];
  for (const arm of ['sale','gap']) {
    assert.equal(result[arm].assigned[0],frames[1].jobs[5]);
    assert.equal(result[arm].redirects[0].displaced.rank,7);
  }
});

test('a new interval with identical balance, an activity row, or a gap prevents both types of substitution', () => {
  const job = frame(0).jobs[0];
  const previous = '2026-03-16', day = '2026-03-17';
  const reader = (lines,intervals) => ({ dataset:'set-d', cadence:1, product:()=>({first:previous}),
    series:(_,a,b) => { assert.deepEqual([a,b],[previous,day]); return {lines,intervals}; } });
  const row = { start: previous, end:'9999-12-31', stock:0, line:7 };
  const same = zeroHistory(reader([],[row]),'S')(job,day);
  assert.deepEqual(same,{record:'set-d/stock.parquet#7',effectiveFrom:previous});
  assert.equal(zeroHistory(reader([],[{...row,end:previous},{...row,line:8,start:day}]),'S')(job,day), null);
  assert.equal(zeroHistory(reader([{day,units:null}],[row]),'S')(job,day), null);
  assert.equal(zeroHistory(reader([],[{...row,start:day}]),'S')(job,day), null);
});

test('no scenario accepts review labels, paths, modified ranks or an unpinned list', t => {
  const api = createInventoryQuery();
  t.after(()=>api.close());
  const path = inventoryBase+'inspection-plan.json';
  const params = { dataset:'set-d',store:'STR-1006',date:'2026-03-21',budget:'10',
    index:'f'.repeat(64), revision:'a'.repeat(40), comparison:'a'.repeat(64) };
  for (const extra of [{review:'1'},{dataset:'set-c'},{path:'x'},{rank:'1'},{budget:'1'},{comparison:'bad'}]) {
    assert.equal(api.query(path,new URLSearchParams({...params,...extra}).toString()).status,400);
  }
  for (const name of ['comparison','revision','index','budget']) {
    const q = {...params};
    delete q[name];
    assert.equal(api.query(path,new URLSearchParams(q).toString()).status,400);
  }
});

test('real preview, one changed negative after a repeated case and two missing signals without changing actual priority', {
  skip: !existsSync(join(defaultStudy(),'queue-set-d.json')) && 'Requires the external Set D queue',
}, t => {
  const api = createInventoryQuery();
  t.after(()=>api.close());
  const get = (route,key) => api.query(inventoryBase+route+'.json',new URLSearchParams(key).toString());
  const q = { dataset:'set-d',store:'STR-1006',date:'2026-03-21',budget:'10' };
  const before = get('work-queue',q);
  const { revision,index,data } = get('queue-comparison',q).body;
  const key = {...q,revision,index,comparison:data.outputChecksum};
  assert.equal(get('inspection-plan',{...key,budget:'5'}).status,409);
  const result = get('inspection-plan',key);
  assert.equal(result.status,200);
  const plan = result.body.data;
  assert.equal(plan.assigned,false);
  assert.equal(plan.status,'SIMULATION_ONLY');
  assert.equal(plan.days[3].sale.redirects[0].target.productId,'PROD-138995');
  const today = plan.days.at(-1);
  assert.equal(today.sale.reminders.lowerNegative,1);
  const { before: prior,current } = today.sale.reminders.examples[0];
  assert.deepEqual([prior.rank,prior.onHand,prior.date,current.rank,current.productId,current.onHand],
    [29,-1,'2026-03-19',30,'PROD-138995',-2]);
  assert.deepEqual(today.sale.redirects.map(c=>c.target.rank),[46,52]);
  assert.deepEqual(today.gap.redirects.map(c=>c.target.rank),[63,70]);
  assert.ok(!JSON.stringify(plan).includes('9999-12-31'));
  assert.deepEqual(get('work-queue',q),before);
  assert.deepEqual(get('inspection-plan',key),result);
});
