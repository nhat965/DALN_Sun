import assert from 'node:assert/strict';
import test from 'node:test';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { capacityMethods, planCapacity, reviewCapacity, maximumCoveredTenths }
  from '../packages/retail_dashboard/inventory_capacity.mjs';

const settings={units:16,slots:2,pack:3,usablePercent:50};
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
