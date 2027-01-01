import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStudy, openInventory } from '../packages/dataset_manifest/inventory_reader.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { inventoryBase, createInventoryQuery, inventoryHistory } from '../packages/retail_dashboard/inventory_api.mjs';
import { simulateReplenishment } from '../packages/retail_dashboard/inventory_simulation.mjs';
import { frozenReceipts, levelSales, reviewSimulation } from '../packages/retail_dashboard/inventory_simulation_review.mjs';

const source = dataset => !existsSync(join(defaultStudy(),dataset+'.json')) && 'Requires public daily partition';
const c = {dataset:'set-c',store:'STR-006',sku:'PROD-0000202',channel:'-',date:'2025-02-04'};
const d = {dataset:'set-d',store:'STR-1198',sku:'PROD-159674',channel:'CH-1',date:'2026-04-03'};
const scenario = {policy:'fixed',quantity:5,leadTime:3,days:7,dailyDemand:1,scenarios:['S0','S3','S9']};
const bodyFor = run => ({scenario,snapshot:run.observedSnapshotChecksum,inputChecksum:run.inputChecksum,outputChecksum:run.outputChecksum});

test('same volume, first-day peak and no replanning, even paths conserve the final unit', () => {
  const demand=[4,0,0,0], arrivals=[0,4,0,0];
  const peak=frozenReceipts(1,demand,arrivals,10);
  assert.deepEqual(peak.metrics,{lost:3,filled:1,stockoutDays:1,firstShortDay:1,unitDays:12,ending:4});
  assert.deepEqual(peak.path.map(x=>x.stock),[0,4,4,4]);
  assert.deepEqual(levelSales(demand),[1,1,1,1]);
  assert.deepEqual(levelSales([0,0,0,1]),[0,1,0,0]);
  assert.equal(frozenReceipts(1,levelSales(demand),arrivals,10).metrics.lost,0);
  const infeasible=frozenReceipts(1,[0,1,1,1],arrivals,4);
  assert.deepEqual(infeasible,{status:'CAPACITY_CONFLICT',firstExcessDay:2,metrics:null,path:null});
  assert.throws(()=>levelSales([1,null,0]),{code:'INVALID_SCENARIO'});
  assert.throws(()=>frozenReceipts(1,[1,1],[2],20),{code:'INVALID_SCENARIO'});
});

test('outcomes require the explicit review route, complete identity and immutable source', t => {
  const api=createInventoryQuery();
  t.after(()=>api.close());
  const url=inventoryBase+'simulation-review.json';
  const q={...c,index:'1'.repeat(64),revision:'a'.repeat(40),review:'1'};
  for (const missing of ['review','index','revision','sku','store','channel','date']) {
    const test={...q};
    delete test[missing];
    assert.equal(api.query(url,new URLSearchParams(test).toString(),{}).status,400);
  }
  for(const invalid of [{review:'0'},{dataset:'set-a'},{path:'sales'},{outcomes:'1'},{from:c.date}]) {
    assert.equal(api.query(url,new URLSearchParams({...q,...invalid}).toString(),{}).status,400);
  }
  assert.equal(api.query(inventoryBase+'simulation.json',new URLSearchParams(q).toString(),scenario).status,400);
});

test('no later read until the complete original plan matches, no mutation or correction of observed stock', {
  skip:source('set-c'),
}, t => {
  const reader=openInventory('set-c');
  t.after(()=>reader.close());
  const detail=inventoryHistory(reader,c);
  const base=simulateReplenishment(detail,scenario);
  const body=bodyFor(base);
  const watched={...reader,series:()=>{throw Error('observed later records before validating origin');}};
  for (const field of ['inputChecksum','outputChecksum','snapshot']) {
    assert.throws(()=>reviewSimulation(watched,detail,{...body,[field]:'0'.repeat(64)}),{code:'STALE_SELECTION'});
  }
  assert.throws(()=>reviewSimulation(watched,detail,{...body,scenario:{...scenario,days:6}}),{code:'STALE_SELECTION'});
  assert.throws(()=>reviewSimulation(watched,detail,{...body,outcomes:[10]}),{code:'INVALID_SCENARIO'});
  const result=reviewSimulation(reader,detail,body);
  // Supplying an explicit list in place of the defaults would change the input
  // provenance and break existing callers that submit only the plan overrides.
  const {scenarios,...defaults}=scenario;
  const automatic=simulateReplenishment(detail,defaults);
  assert.notEqual(automatic.inputChecksum,base.inputChecksum);
  const autoReview=reviewSimulation(reader,detail,{...bodyFor(automatic),scenario:defaults});
  assert.deepEqual(autoReview.comparison.trials.map(t=>t.id),scenarios);
  assert.deepEqual(autoReview.observed,result.observed);
  assert.throws(()=>reviewSimulation(watched,detail,{...body,scenario:{...defaults,scenarios:['S0']}}),
    {code:'INVALID_SCENARIO'});
  assert.equal(result.total,0);
  assert.ok(result.observed.every(r=>r.sales===0 && r.stock===2 && r.references.length===1));
  assert.equal(result.comparison.trials[0].recorded.metrics.ending,7);
  assert.deepEqual(simulateReplenishment(detail,scenario),base);
  const {outputChecksum,...payload}=result;
  assert.equal(outputChecksum,evidenceChecksum(payload));
  const latest=inventoryHistory(reader,{...c,store:'STR-016',sku:'PROD-0000001',date:'2026-04-20'});
  const right=reviewSimulation(reader,latest,bodyFor(simulateReplenishment(latest,scenario)));
  assert.equal(right.coverage.beyondEnd,7);
  assert.deepEqual(right.observed,[]);
  assert.equal(right.total,null);
  assert.equal(right.comparison,null);
});

test('a full stock interval without sales observations cannot supply seven zeros', {skip:source('set-d')}, t=>{
  const api=createInventoryQuery();
  t.after(()=>api.close());
  const get=(route,q,body)=>api.query(inventoryBase+route+'.json',new URLSearchParams(q).toString(),body);
  const original=get('simulation',d,scenario);
  assert.equal(original.status,200);
  const {index,revision,data}=original.body;
  const q={...d,index,revision,review:'1'};
  assert.equal(get('simulation-review',q,{...bodyFor(data),sales:[0]}).status,400);
  const result=get('simulation-review',q,bodyFor(data));
  assert.equal(result.status,200);
  const r=result.body.data;
  assert.equal(r.coverage.missing,7);
  assert.equal(r.coverage.positive,7);
  assert.equal(r.coverage.beyondEnd,0);
  assert.equal(r.total,null);
  assert.equal(r.comparison,null);
  assert.equal(r.complete,false);
  assert.equal(r.realOrders,false);
  assert.deepEqual(get('simulation',d,scenario),original);
});
