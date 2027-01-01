import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { createInventoryQuery,inventoryBase,inventoryHistory } from '../packages/retail_dashboard/inventory_api.mjs';
import { capacityReader } from '../packages/retail_dashboard/inventory_capacity_simulation.mjs';
import { defaultStudy,openInventory } from '../packages/dataset_manifest/inventory_reader.mjs';
import { inventoryPredictions } from '../packages/retail_dashboard/inventory_predictions.mjs';
import { capacityMethods, planCapacity, reviewCapacity, maximumCoveredTenths }
  from '../packages/retail_dashboard/inventory_capacity.mjs';

const settings={units:16,slots:2,pack:3,usablePercent:50};
test('capacity evidence pins the population, ledger replay, prior requests and independent original-source check',()=>{
  const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8').replaceAll('\r\n','\n');
  const digest=f=>createHash('sha256').update(read(f)).digest('hex');
  const report=key=>JSON.parse(read('reports/tasks/inventory_digital_twin_v1/weekly_'+key+'.json'));
  const result=report('capacity'), prior=report('ledger'), p=JSON.parse(read(result.protocol));
  const {audit,verification:v}=result;
  for(const [path,sha] of Object.entries(result.hashes)) assert.equal(digest(path),sha,path);
  assert.equal(v.verifier,digest('packages/dataset_validation/inventory_capacity.py'));
  assert.equal(v.status,'VERIFIED');
  assert.equal(v.protocol,digest(result.protocol));
  assert.equal(audit.openingDigest,prior.audit.openingDigest);
  assert.equal(audit.eligibilityDigest,prior.audit.eligibilityDigest);
  assert.equal(audit.panelDigest,v.panelDigest);
  assert.equal(audit.skuAllocations,v.skuAllocations);
  assert.equal(audit.skuAllocations,p.settings.length*p.policies.length*prior.support.complete);
  assert.deepEqual(result.weekly.map(r=>r.date),p.foldStart.flatMap(first=>Array.from({length:p.weeksPerFold},
    (_,j)=>new Date(Date.parse(first)+j*604800000).toISOString().slice(0,10))));
  for(const {name,units,slots,pack} of p.settings) {
    const t=result.totals[name];
    const control=prior.total[name==='six'?'packSix':name==='half'?'halfUsable':'reference'];
    assert.deepEqual([t.sales,t.eligible,t.opening],[control.sales,control.n,control.opening]);
    for(const [method,row] of Object.entries(t.byRule)) {
      assert.equal(row.allocated+row.spareUnits,units*result.weekCount);
      assert.equal(row.receivedSkus+row.spareSlots,slots*result.weekCount);
      assert.equal(row.lots*pack,row.allocated);
      assert.equal(row.capacityLoss*10+row.requestLoss*10+row.allocationLoss*10,row.short*10);
      assert.equal(t.opening*10+row.allocated*10+row.short*10,t.sales*10+row.ending*10);
      const original=control.byRule[method==='MARGINAL_Q90'?'Q90':method];
      if(original) assert.deepEqual([row.requested,row.uncappedShort],[original.quantity,original.short]);
    }
  }
});
const product=(sku,book,history,point=100)=>({
  sku,book,history:Array.from({length:13},(_,i)=>history[i%history.length]),point,q50:point,q90:point,
});
function makeFrame(rows) {
  return {date:'2022-07-31',model:'test-model',checksum:evidenceChecksum(rows),rows};
}
const sample=makeFrame([
  product('A',5,[37,80,100]),product('B',3,[47,43,140]),product('C',5,[0]),
  product('D',4,[40,0,99]),{sku:'E',issue:'missing'},
]);

function bruteBound(deficits,slots,lots,pack) {
  if(!slots || !lots || !deficits.length) return 0;
  let best=0;
  for(let k=0;k<=lots;k++) {
    const gain=Math.min(k*pack*10,deficits[0]);
    best=Math.max(best,gain+bruteBound(deficits.slice(1),slots-Number(k>0),lots-k,pack));
  }
  return best;
}

test('review-only ceiling equals exhaustive allocations with tied, clipped and fractional needs',()=>{
  for(const pack of [1,2,6]) for(const slots of [0,1,2,3]) for(const units of [0,1,5,7,12]) {
    for(const gaps of [[0,11,14,31],[35,35,10,36],[61,60,59,120],[3,0,2,4]]) {
      assert.equal(maximumCoveredTenths(gaps,{pack,slots,units}),bruteBound(gaps,slots,Math.floor(units/pack),pack));
    }
  }
});

// Independent enumeration of the next single lot, deliberately avoiding
// the breakpoints and compressed runs used by the runtime.
function marginal(rows,settings) {
  const {slots,units,pack}=settings;
  const work=rows.filter(r=>r.requested>0).map(r=>{
    const history=r.history.map(n=>Math.max(0,n-10*r.opening));
    const value=n=>history.reduce((v,d)=>v+Math.min(n*10,d),0);
    return {...r,value,score:value(r.requested),allocated:0};
  }).filter(r=>r.score>0).sort((a,b)=>b.score-a.score).slice(0,slots);
  for(let budget=units;budget>=pack;budget-=pack) {
    let best=0, next;
    for(const r of work) {
      if(r.allocated===r.requested) continue;
      const gain=r.value(r.allocated+pack)-r.value(r.allocated);
      if(gain>best) {best=gain; next=r;}
    }
    if(!next) break;
    next.allocated+=pack;
  }
  return rows.map(r=>work.find(w=>w.sku===r.sku)?.allocated??0);
}

test('marginal runs match one-lot allocation under both caps, including zero past demand',()=>{
  for(const pack of [1,3,6]) for(const slots of [0,1,3,4]) for(const units of [0,1,5,16,37]) {
    const config={...settings,units,slots,pack};
    const plan=planCapacity(sample,config);
    assert.equal(plan.eligible,4);
    assert.deepEqual(plan.rules.map(r=>r.summary.id),capacityMethods);
    for(const {summary:s,items} of plan.rules) {
      assert.equal(s.allocated+s.spareUnits,units);
      assert.equal(s.receivedSkus+s.spareSlots,slots);
      assert.equal(s.lots*pack,s.allocated);
      assert.equal(s.candidates,s.receivedSkus+s.deferred);
      assert(items.every(r=>r.allocated%pack===0 && r.allocated<=r.requested));
      if(s.id.startsWith('MARGINAL')) {
        const check=marginal(items.map((r,i)=>({...r,history:sample.rows[i].history})),config);
        assert.deepEqual(items.map(r=>r.allocated),check);
      }
    }
    assert.deepEqual(plan.rules[4].items.map(r=>r.requested),plan.rules[5].items.map(r=>r.requested));
    assert.equal(plan.rules[5].items[2].reason,'NO_SUPPORT');
  }
});

test('selection cutoff and exhausted historical support are distinct from an insufficient truck load',()=>{
  const items=makeFrame([product('A',0,[10],120),product('B',0,[10],119),product('C',0,[10],118)]);
  const plan=planCapacity(items,{units:7,pack:6,slots:2,usablePercent:100});
  assert.equal(plan.rules[4].summary.spareSlots,1);
  assert.deepEqual(plan.rules[4].items.map(r=>r.reason),['UNIT_LIMIT','UNIT_LIMIT','OUTSIDE_SHORTLIST']);
  assert.equal(plan.rules[5].items[0].reason,'NO_FURTHER_GAIN');
  const wider=planCapacity(items,{units:12,pack:6,slots:3,usablePercent:100});
  assert.deepEqual(wider.rules[5].items.map(r=>r.allocated),[6,6,0]);
  assert.equal(wider.rules[5].items[0].reason,'NO_FURTHER_GAIN');
});

test('plans exclude later sales, retain every eligible SKU, distinguish zero from missing and reconcile the bound',()=>{
  const plan=planCapacity(sample,settings);
  const sales=new Map([['A',0],['B',21.7],['C',11.1]]);
  const partial=reviewCapacity(plan,sales);
  assert.deepEqual(partial,{status:'UNAVAILABLE',missing:1,rules:null});
  sales.set('D',0);
  const review=reviewCapacity(plan,sales);
  for(const [i,{summary:s,outcomes}] of review.rules.entries()) {
    assert.equal(outcomes.length,4);
    assert.equal(s.capacityLoss*10+s.requestLoss*10+s.allocationLoss*10,s.short*10);
    assert.equal(review.opening*10+plan.rules[i].summary.allocated*10+s.short*10,review.sales*10+s.ending*10);
  }
  sales.set('A',100);
  assert.notEqual(reviewCapacity(plan,sales).outputChecksum,review.outputChecksum);
  assert.deepEqual(planCapacity(sample,settings),plan);
  assert.throws(()=>reviewCapacity({...plan},sales),{code:'STALE_SELECTION'});
  assert.throws(()=>{plan.rules[4].items[0].allocated=30;},TypeError);
  for(const invalid of [{units:-1},{units:30001},{slots:2.1},{pack:0},{pack:1001},{usablePercent:1},{outcome:[]}]){
    assert.throws(()=>planCapacity(sample,{...settings,...invalid}),{code:'INVALID_SCENARIO'});
  }
});

const root=defaultStudy();
const ready=['test-shop','forecast-test-shop','capacity-test-shop'].every(k=>existsSync(join(root,k+'.json')));
const at={dataset:'test-shop',store:'SHOP',channel:'-',sku:'A101554',date:'2022-03-06'};
const scenarioFor=(s,p)=>({mode:'WEEKLY_CAPACITY',assumeBook:true,snapshot:s.checksum,
  forecast:{index:p.checksum,model:p.current[0].model},settings:{units:3000,slots:125,usablePercent:100,pack:1},
  list:{method:'Q90',group:'REQUESTED',page:1}});

test('historical planning and a stale post-review cannot read next sales, even on a cached close',{skip:!ready},t=>{
  const reader=openInventory(at.dataset), predictions=inventoryPredictions(root), access=capacityReader(root);
  t.after(()=>{access.close();predictions.close();reader.close();});
  const {state}=inventoryHistory(reader,at);
  const scenario=scenarioFor(state,predictions.read(reader,at,at.date));
  let lookup=0;
  const prefix={...reader,storeSeries(){lookup++;throw Error('future lookup');},
    series(record,start,end){assert(end<=at.date);return reader.series(record,start,end);}};
  const send=(body,review=false)=>access.simulate(prefix,state,predictions,body,review);
  const plan=send(scenario);
  assert.equal(plan.start,at.date);
  assert.equal(plan.mode,'AS_OF');
  assert(!/outcome|allocationLoss|uncappedShort/.test(JSON.stringify(plan)));
  assert.equal(plan.list.items.length,10);
  const filtered={...scenario,list:{...scenario.list,group:'DEFERRED',page:2}};
  const page=send(filtered);
  assert.equal(page.planChecksum,plan.planChecksum);
  assert.deepEqual(page.methods,plan.methods);
  assert(page.list.items.every(r=>r.requested>0 && r.allocated===0));
  const old={scenario,snapshot:state.checksum,inputChecksum:plan.inputChecksum,outputChecksum:plan.outputChecksum};
  for(const patch of [{scenario:filtered},{snapshot:'a'.repeat(64)},{scenario:{...scenario,settings}}]) {
    assert.throws(()=>send({...old,...patch},true),{code:'STALE_SELECTION'});
  }
  assert.equal(lookup,0);
});

test('weekly capacity API pins the model, store, selected SKU and page through review',{skip:!ready},t=>{
  const api=createInventoryQuery();
  t.after(()=>api.close());
  const get=(route,args,s)=>api.query(inventoryBase+route+'.json',new URLSearchParams(args).toString(),s);
  const {index,revision,data}=get('replay',at).body;
  const q={...at,index,revision},scenario=scenarioFor(data.state,data.predictions);
  for(const invalid of [{assumeBook:false},{outcome:2},{list:{...scenario.list,page:0}},
    {list:{...scenario.list,method:'NONE'}},{list:{...scenario.list,group:'toString'}},
    {settings:{...settings,units:1000000}}]) assert.equal(get('simulation',q,{...scenario,...invalid}).status,400);
  assert.equal(get('simulation',at,scenario).status,400);
  assert.equal(get('simulation',{...q,sku:'A100303'},scenario).status,409);
  assert.equal(get('simulation',q,{...scenario,forecast:{...scenario.forecast,model:'0'.repeat(64)}}).status,409);
  const run=get('simulation',q,scenario);
  assert.equal(run.status,200);
  const {inputChecksum,outputChecksum,...other}=run.body.data;
  assert.equal(evidenceChecksum({...other,inputChecksum}),outputChecksum);
  const post={scenario,snapshot:scenario.snapshot,inputChecksum,outputChecksum};
  assert.equal(get('simulation-review',q,post).status,400);
  const replay=get('simulation-review',{...q,review:'1'},post);
  assert.equal(replay.status,200);
  const r=replay.body.data;
  assert.equal(r.coverage,'MATCHED');
  assert.equal(r.planChecksum,other.planChecksum);
  assert.equal(r.pageChecksum,outputChecksum);
  assert.equal(r.outcome.sales,279);
  assert.deepEqual(r.result.items.map(i=>i.sku),other.list.items.map(i=>i.sku));
  assert.deepEqual(get('simulation',q,scenario).body,run.body);
  assert.equal(get('snapshot',q).body.data.checksum,scenario.snapshot);
});
