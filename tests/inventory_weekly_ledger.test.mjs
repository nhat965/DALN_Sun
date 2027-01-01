import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { defaultStudy, openInventory } from '../packages/dataset_manifest/inventory_reader.mjs';
import { createInventoryQuery, inventoryBase, inventoryHistory } from '../packages/retail_dashboard/inventory_api.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { inventoryPredictions } from '../packages/retail_dashboard/inventory_predictions.mjs';
import {
  weeklyTopUp, weeklyReceipt, weeklyOpeningIssue, weeklyLedgerInputs, weeklyLedgerPlan, weeklyLedgerReview,
  weeklyLedgerOutcome, simulateWeeklyLedger,
} from '../packages/retail_dashboard/inventory_weekly_ledger.mjs';

const shop = existsSync(join(defaultStudy(),'test-shop.json'));
const ready = shop && existsSync(join(defaultStudy(),'forecast-test-shop.json'));
const q = { dataset:'test-shop',store:'SHOP',sku:'A100181',date:'2022-03-06',channel:'-' };
const settings = { pack:6,safety:1,usablePercent:50 };
const scenarioFor = (state,prediction) => ({
  mode:'WEEKLY_LEDGER',assumeBook:true,snapshot:state.checksum,
  forecast:prediction.current.length ? {index:prediction.checksum,model:prediction.current[0].model}:null,settings,
});

test('published weekly comparison matches the independently checked population, outcomes and local API examples',()=>{
  const raw = file=>readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\r\n','\n');
  const hash = file=>createHash('sha256').update(raw(file)).digest('hex');
  const report = name=>JSON.parse(raw('reports/tasks/inventory_digital_twin_v1/'+name+'.json'));
  const {protocol,hashes,support,verification:v,audit,folds,total,examples,contrasts} = report('weekly_ledger');
  const spec = JSON.parse(raw(protocol));
  assert.equal(v.status,'VERIFIED');
  assert.equal(v.verifier,hash('packages/dataset_validation/inventory_weekly_ledger.py'));
  assert.equal(v.protocol,hash(protocol));
  assert.equal(v.raw,spec.parquet);
  assert.deepEqual(v.support,support);
  for(const [path,sig] of Object.entries(hashes)) assert.equal(hash(path),sig,path);
  for(const k of ['calculated','eligibilityDigest','panelDigest']) assert.equal(audit[k],v[k]);
  assert.equal(audit.calculated,support.complete*spec.settings.length*spec.policies.length*2);
  assert.deepEqual(Object.keys(folds),spec.foldStart);
  for(const {name} of spec.settings) {
    const t=total[name];
    assert.equal(t.n,support.complete);
    for(const id of spec.policies) {
      const a=t.byRule[id];
      assert.equal(t.opening+a.quantity+a.short,t.sales+a.ending);
      assert.equal(a.shortIfLate,t.byRule.NONE.short);
      for(const key of ['short','ending','orders','quantity','shortWeeks']) {
        assert.equal(a[key],Object.values(folds).reduce((s,f)=>s+f.scenarios[name].byRule[id][key],0));
      }
    }
  }
  const base=total.reference.byRule;
  assert.equal(contrasts['Q90-POISSON'].short.difference,base.Q90.short-base.POISSON.short);
  const {weeklyHTTP:http}=report('performance_metrics');
  for(const key of ['trade','extra']) {
    assert.equal(http.routes[key+'_weekly_plan'].checksum,examples[key].planChecksum);
    assert.equal(http.routes[key+'_weekly_review'].checksum,examples[key].reviewChecksum);
  }
});

test('integer pack boundaries and arrival timing conserve fractional stock, pending units and unfilled sales',()=>{
  assert.equal(weeklyTopUp(2.5,85,6,0),6);
  assert.equal(weeklyTopUp(2.5,86,6,0),12);
  assert.equal(weeklyTopUp(2.5,25,6,0),0);
  assert.equal(weeklyTopUp(2.5,25,6,1),6);
  assert.deepEqual(weeklyReceipt(2.5,6,7.7,false),{received:6,pending:0,short:0,filled:7.7,ending:0.8});
  assert.deepEqual(weeklyReceipt(2.5,6,7.7,true),{received:0,pending:6,short:5.2,filled:2.5,ending:0});
  for (const bad of [null,NaN,Infinity,-1,100001,0.25]) {
    assert.throws(()=>weeklyReceipt(3,1,bad,false),{code:'INVALID_SCENARIO'});
  }
  for (const pack of [0,1.5,1001]) assert.throws(()=>weeklyTopUp(0,1,pack,0),{code:'INVALID_SCENARIO'});
  const flags={conflictStatus:'NONE',ageDays:0,sourceQuality:'LEDGER_ONLY'};
  for (const [value,status] of [[null,'missing'],[-1,'negative'],[0,null],[100001,'limit']]) {
    assert.equal(weeklyOpeningIssue({...flags,onHand:value}),status);
  }
  assert.equal(weeklyOpeningIssue({...flags,onHand:2,conflictStatus:'HOLD_FOR_REVIEW'}),'conflict');
});

test('book planning cannot substitute another ledger, caller forecast, unknown opening or real order', {skip:!shop}, t=>{
  const api=createInventoryQuery();
  t.after(()=>api.close());
  const get=(route,args,body)=>api.query(inventoryBase+route+'.json',new URLSearchParams(args).toString(),body);
  for (const [sku,date,expected] of [['A159343','2021-02-21',422],['A297738','2021-01-31',422],
    ['A100181','2023-04-23',200]]) {
    const at={...q,sku,date};
    const {index,revision,data}=get('replay',at).body;
    const scenario=scenarioFor(data.state,data.predictions);
    const pinned={...at,index,revision};
    for (const invalid of [{assumeBook:false},{outcome:3},{settings:{...settings,pack:0}},{forecast:{point:1}}]) {
      if (invalid.settings && expected!==200) continue;
      assert.equal(get('simulation',pinned,{...scenario,...invalid}).status,400);
    }
    assert.equal(get('simulation',at,scenario).status,400);
    const run=get('simulation',pinned,scenario);
    assert.equal(run.status,expected);
    if(expected!==200) continue;
    const plan=run.body.data;
    assert.equal(plan.source.forecast,null);
    assert.deepEqual(plan.orders.map(r=>r.id),['NONE','MEAN_13']);
    assert.equal(plan.realOrders,false);
    const body={scenario,snapshot:scenario.snapshot,inputChecksum:plan.inputChecksum,outputChecksum:plan.outputChecksum};
    assert.equal(get('simulation-review',pinned,body).status,400);
    const post=get('simulation-review',{...pinned,review:'1'},body);
    assert.equal(post.status,200);
    assert.equal(post.body.data.outcome.status,'BEYOND_END');
    assert.equal(post.body.data.outcome.sales,null);
    assert.equal(post.body.data.results,null);
  }
});

test('bind the balance and one-step model before reading next week, ordinary and failed requests cannot read outcomes', {skip:!ready},t=>{
  const reader=openInventory('test-shop'), predictions=inventoryPredictions(defaultStudy());
  t.after(()=>{reader.close();predictions.close();});
  const {state}=inventoryHistory(reader,q);
  const source=weeklyLedgerInputs(reader,state,predictions);
  const scenario=scenarioFor(state,predictions.read(reader,q,q.date));
  assert.equal(source.book,4);
  assert.equal(source.trailing,14);
  assert.equal(source.record,'test-shop/history.parquet#84');
  let reads=0;
  const watched={...reader,series(record,first,last){
    if(last>q.date) throw new Error('Future read');
    reads++;
    return reader.series(record,first,last);
  }};
  const plan=simulateWeeklyLedger(watched,state,predictions,scenario,false);
  assert.equal(reads,1);
  assert.equal(plan.orders.length,5);
  assert.ok(plan.orders.every(o=>o.amount%settings.pack===0));
  assert.equal(plan.opening,2);
  assert.equal(plan.outcome,undefined);
  const {outputChecksum,...original}=plan;
  assert.equal(outputChecksum,evidenceChecksum(original));
  assert.throws(()=>weeklyLedgerPlan({...source,book:7},settings),{code:'STALE_SELECTION'});
  const post={scenario,snapshot:state.checksum,inputChecksum:plan.inputChecksum,outputChecksum};
  for (const wrong of [{snapshot:'a'.repeat(64)},{outputChecksum:'b'.repeat(64)},{inputChecksum:'c'.repeat(64)},
    {scenario:{...scenario,forecast:null}}, {scenario:{...scenario,forecast:{...scenario.forecast,model:'e'.repeat(64)}}},
    {scenario:{...scenario,settings:{...settings,safety:0}}}]) {
    assert.throws(()=>simulateWeeklyLedger(watched,state,predictions,{...post,...wrong},true),{code:'STALE_SELECTION'});
  }
  const review=simulateWeeklyLedger(reader,state,predictions,post,true);
  assert.equal(review.outcome.sales,1);
  assert.equal(review.outcome.book,3);
  assert.equal(review.results[0].onTime.ending,1);
  assert.equal(review.results[0].delayed.short,0);
  assert.deepEqual(weeklyLedgerReview(plan,weeklyLedgerOutcome(reader,state)),review);
  assert.throws(()=>weeklyLedgerReview(plan,{...review.outcome,sales:2}),{code:'STALE_SELECTION'});
  assert.deepEqual(simulateWeeklyLedger(watched,state,predictions,scenario,false),plan);
});
