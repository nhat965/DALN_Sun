// Protocol e9b39d1. Every eligible SKU stays in the denominator, including
// the ones receiving nothing. No search for thresholds or favorable weeks.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defaultStudy,openInventory } from '../packages/dataset_manifest/inventory_reader.mjs';
import { capacityDates,capacityProtocol as p,openCapacityIndex,weeklySource }
  from '../packages/dataset_manifest/inventory_capacity.mjs';
import { planCapacity,reviewCapacity,capacityVersion } from '../packages/retail_dashboard/inventory_capacity.mjs';
import { readCapacitySales } from '../packages/retail_dashboard/inventory_capacity_simulation.mjs';
import { createInventoryQuery,inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import { writeStudy } from './inventory_output.mjs';

const protocol='configs/research/inventory-weekly-capacity-v1.json';
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\r\n','\n');
const hash=()=>createHash('sha256');
const files=[protocol,'configs/research/'+p.sourceProtocol,'scripts/measure_inventory_capacity.mjs',
  'packages/dataset_manifest/inventory_capacity.mjs','scripts/build_inventory_capacity.mjs',
  'packages/dataset_validation/inventory_capacity_index.py',
  ...['inventory_weekly_ledger','inventory_capacity','inventory_capacity_simulation','inventory_api',
    'inventory_predictions','whatif_operations'].map(k=>'packages/retail_dashboard/'+k+'.mjs')];
const hashes=Object.fromEntries(files.map(f=>[f,hash().update(read(f)).digest('hex')]));
assert.equal(p.engine,capacityVersion);
const prior=JSON.parse(read('reports/tasks/inventory_digital_twin_v1/weekly_ledger.json'));
assert.equal(prior.verification.status,'VERIFIED');
assert.equal(prior.index,weeklySource.index);
assert.equal(prior.forecastIndex,weeklySource.forecastIndex);
const by=(list,fn)=>Object.fromEntries(list.map(k=>[k,fn(k)]));
const sum=values=>values.reduce((a,b)=>a+b,0);
const measures=['short','allocated','lots','receivedSkus','ending'];
const names=p.settings.map(s=>s.name);
const pairs=p.pairs.map(pair=>pair.join('-'));
const method=id=>p.policies.indexOf(id);
const weeks=by(names,()=>[]), totals=by(names,()=>({})), folds=by(p.foldStart,()=>by(names,()=>({})));
const cases={}, rows=by(names,()=>new Map()), strata={};
const support={origins:0,missing:0,negative:0,planned:0,complete:0};
const openings=hash(),eligibility=hash(),panel=hash(),plans=hash(),reviews=hash();
const timing={read:0,planning:0,lookAhead:0,settlement:0,reduce:0};
const audit={planCount:0,skuAllocations:0,reviews:0,apiExamples:0};
const rss=[], start=performance.now(), cpu=process.cpuUsage();
function timed(key,fn) {
  const t=performance.now(), result=fn();
  timing[key]+=performance.now()-t;
  return result;
}

function add(target,key,n) { target[key]=((target[key]??0)*10+n*10)/10; }
function total(target,week) {
  for(const k of ['eligible','sales','opening']) add(target,k,week[k]);
  target.byRule??={};
  for(const [k,row] of Object.entries(week.byRule)) {
    const output=target.byRule[k]??={};
    for(const [metric,value] of Object.entries(row)) add(output,metric,value);
  }
}
function strataFor(id,source,item,result) {
  const groups=[source.book?'positive':'zero',sum(source.history)>=130?'atLeast13':'below13',
    source.sameBook?'unchangedWithSales':'other'];
  for(const name of groups) {
    const x=(strata[name]??={})[id]??={n:0,allocated:0,receivedSkus:0,short:0,shortSkus:0,ending:0};
    x.n++; x.allocated+=item.allocated; x.receivedSkus+=Number(item.allocated>0);
    add(x,'short',result.short); x.shortSkus+=Number(result.short>0); add(x,'ending',result.ending);
  }
}

function remember(plan,review,frame,sources,i) {
  const source=sources[i];
  const values=plan.rules.map(({summary,items},j)=>({id:summary.id,...items[i],...review.rules[j].outcomes[i]}));
  const [nothing,,mean,,high,adaptive]=values;
  const notes={
    concentration:high.allocated===0 && adaptive.short<high.short,
    displaced:high.allocated>0 && adaptive.short>high.short,
    scarce:high.short>mean.short && mean.allocated>0,
    improves:high.short<mean.short && high.allocated>0,
    noHistory:adaptive.reason==='NO_SUPPORT' && nothing.short>0,
    partial:adaptive.allocated>0 && adaptive.allocated<adaptive.requested,
    carried:source.sameBook && nothing.short>0 && adaptive.short<nothing.short,
  };
  for(const [name,ok] of Object.entries(notes)) {
    if(!ok || cases[name]) continue;
    cases[name]={date:frame.date,sku:source.sku,snapshot:source.snapshot,book:source.book,
      sales:(nothing.opening*10+nothing.short*10-nothing.ending*10)/10,plan:plan.outputChecksum,review:review.outputChecksum,values};
  }
}

function aggregate(name,first,frame,plan,review,sales) {
  const sources=frame.rows.filter(r=>!r.issue);
  const {units,pack,slots}=plan.settings;
  const week={date:frame.date,eligible:plan.eligible,sales:review.sales,opening:review.opening,byRule:{}};
  assert.equal(review.status,'MATCHED');
  assert.equal(plan.eligible,sources.length);
  for(const [j,{summary,items}] of plan.rules.entries()) {
    const {summary:score,outcomes}=review.rules[j];
    const {id,...values}={...summary,...score};
    assert.equal(id,p.policies[j]);
    assert.equal(summary.id,id);
    assert.equal(items.length,plan.eligible);
    assert.equal(values.allocated+values.spareUnits,units);
    assert.equal(values.receivedSkus+values.spareSlots,slots);
    assert.equal(values.allocated,values.lots*pack);
    assert.equal(values.candidates,values.receivedSkus+values.deferred);
    assert.equal(values.capacityLoss*10+values.requestLoss*10+values.allocationLoss*10,values.short*10);
    assert.equal(week.opening*10+values.allocated*10+values.short*10,week.sales*10+values.ending*10);
    assert.equal(values.allocated,sum(items.map(r=>r.allocated)));
    assert.equal(values.short*10,sum(outcomes.map(r=>r.short*10)));
    week.byRule[id]=values;
  }
  const art=rows[name];
  // Compact ordered panel for the independent original-Parquet calculation.
  // One row per eligible SKU, including zero requests. All fractional
  // quantities except pack counts and requested/allocated units use tenths.
  let lines='';
  for(const [i,s] of sources.entries()) {
    const profile=[frame.date,name,s.sku,s.book,sales.get(s.sku)*10,plan.rules[0].items[i].opening*10];
    if(!art.has(s.sku)) art.set(s.sku,p.policies.map(()=>0));
    const short=art.get(s.sku);
    for(const [j,rule] of plan.rules.entries()) {
      const item=rule.items[i],v=review.rules[j].outcomes[i];
      assert.equal(s.sku,item.sku);
      assert.equal(item.opening*10+item.allocated*10+v.short*10,sales.get(s.sku)*10+v.ending*10);
      profile.push(item.requested,item.rank??0,item.score,item.allocated,v.short*10,v.ending*10,v.uncappedShort*10);
      short[j]+=v.short*10;
      if(name==='reference') strataFor(rule.summary.id,s,item,v);
    }
    lines+=profile.join('|')+'\n';
    if(name==='reference') remember(plan,review,frame,sources,i);
  }
  panel.update(lines);
  weeks[name].push(week);
  total(totals[name],week);
  total(folds[first][name],week);
  audit.planCount++;
  audit.skuAllocations+=sources.length*p.policies.length;
  audit.reviews++;
}

// Paired weeks retain the full shop and the shared constraints. Blocks wrap
// only inside their own 13-week window.
function interval(series,length) {
  let seed=41827;
  const n=p.weeksPerFold;
  const samples=series[0].map(()=>[]);
  for(let i=0;i<2000;i++) {
    const values=samples.map(()=>0);
    for(let start=0;start<series.length;start+=n) for(let j=0;j<n;j+=length) {
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      const first=Math.floor(seed*n/4294967296);
      for(let k=0;k<length && j+k<n;k++) {
        const selected=series[start+(first+k)%n];
        for(let a=0;a<selected.length;a++) values[a]+=selected[a];
      }
    }
    values.forEach((v,j)=>samples[j].push(v/10/series.length));
  }
  return samples.map(series=>{series.sort((a,b)=>a-b);return [series[49],series[1949]];});
}

function comparisons(name) {
  const counts=v=>({lower:v.filter(x=>x<0).length,tied:v.filter(x=>x===0).length,higher:v.filter(x=>x>0).length});
  const vector=weeks[name].map(w=>p.pairs.flatMap(([a,b])=>measures.map(m=>w.byRule[a][m]*10-w.byRule[b][m]*10)));
  const ci=name==='reference'?[interval(vector,1),interval(vector,4)]:null;
  const output={};
  for(const [j,[a,b]] of p.pairs.entries()) {
    const gap=[...rows[name].values()].map(x=>x[method(a)]-x[method(b)]);
    const result={};
    for(const [k,m] of measures.entries()) {
      const column=j*measures.length+k;
      const series=vector.map(row=>row[column]);
      const diff=sum(series)/10;
      result[m]={diff,perWeek:diff/series.length,weeks:counts(series)};
      if(ci) Object.assign(result[m],{week95:ci[0][column],block4Weeks95:ci[1][column]});
      if(m==='short') {
        assert.equal(diff*10,sum(gap));
        result[m].skus=counts(gap);
      }
    }
    output[pairs[j]]=result;
  }
  return output;
}

function verifyExamples(api) {
  const settings=p.settings[0];
  const {name,...caps}=settings;
  assert.equal(name,'reference');
  for(const c of Object.values(cases)) {
    const q={dataset:p.dataset,store:p.store,sku:c.sku,channel:p.channel,date:c.date,
      revision:weeklySource.revision,index:weeklySource.index};
    const get=(route,body)=>api.query(inventoryBase+route+'.json',
      new URLSearchParams({...q,...(route==='simulation-review' && {review:'1'})}).toString(),body);
    const {state,predictions}=get('replay').body.data;
    assert.equal(state.checksum,c.snapshot);
    const scenario={mode:'WEEKLY_CAPACITY',assumeBook:true,snapshot:c.snapshot,settings:caps,
      forecast:{index:predictions.checksum,model:predictions.current[0].model},
      list:{method:'MARGINAL_Q90',group:'REQUESTED',page:1}};
    const run=get('simulation',scenario);
    assert.equal(run.status,200);
    const plan=run.body.data;
    assert.equal(plan.planChecksum,c.plan);
    const post=get('simulation-review',{scenario,snapshot:c.snapshot,
      inputChecksum:plan.inputChecksum,outputChecksum:plan.outputChecksum});
    assert.equal(post.status,200);
    const review=post.body.data;
    assert.equal(review.outcome.sales,c.sales);
    assert.equal(review.result.reviewChecksum,c.review);
    assert.deepEqual(plan.methods.map((r,j)=>({id:r.id,...r.selection,...review.result.methods[j].selection})),c.values);
    assert.equal(get('snapshot').body.data.checksum,c.snapshot);
    c.apiPlan=plan.outputChecksum;
    c.apiReview=review.outputChecksum;
    audit.apiExamples++;
  }
}

const reader=openInventory(p.dataset), index=openCapacityIndex(defaultStudy(),reader), api=createInventoryQuery();
try {
  for(const date of capacityDates) {
    const frame=timed('read',()=>index.at(date));
    const before=JSON.stringify(frame);
    for(const row of frame.rows) {
      support.origins++;
      openings.update(row.snapshot);
      if(row.issue) add(support,row.issue,1);
      else support.planned++;
    }
    const batch=timed('planning',()=>p.settings.map(({name,...settings})=>{
      const plan=planCapacity(frame,settings);
      plans.update(plan.outputChecksum);
      return {name,plan};
    }));
    const sales=timed('lookAhead',()=>readCapacitySales(reader,date));
    for(const r of frame.rows) {
      const result=r.issue??(Number.isFinite(sales.get(r.sku))?'complete':'noOutcome');
      eligibility.update([date,r.sku,result].join('|')+'\n');
      if(!r.issue) add(support,result,1);
    }
    for(const {name,plan} of batch) {
      const review=timed('settlement',()=>reviewCapacity(plan,sales));
      assert.equal(review.status,'MATCHED','No incomplete week may be scored');
      reviews.update(review.outputChecksum);
      timed('reduce',()=>aggregate(name,frame.cutoff,frame,plan,review,sales));
    }
    assert.equal(JSON.stringify(frame),before);
    assert(reader.unchanged() && index.unchanged());
    rss.push(process.memoryUsage.rss());
    console.log(date,batch[0].plan.eligible,'eligible',audit.skuAllocations,'allocations');
  }

  const contrasts=by(names,comparisons);
  for(const [key,control] of [['reference','reference'],['six','packSix'],['half','halfUsable']]) {
    const old=prior.total[control], result=totals[key];
    assert.deepEqual([result.eligible,result.sales,result.opening],[old.n,old.sales,old.opening]);
    for(const [id,row] of Object.entries(old.byRule)) {
      const v=result.byRule[id];
      assert.deepEqual([v.requested,v.candidates,v.uncappedShort],[row.quantity,row.orders,row.short]);
    }
    const {Q90:a,MARGINAL_Q90:b}=result.byRule;
    for(const k of ['requested','candidates','uncappedShort','requestLoss','capacityLoss']) assert.equal(a[k],b[k]);
  }
  Object.assign(audit,{eligibilityDigest:eligibility.digest('hex'),openingDigest:openings.digest('hex'),
    panelDigest:panel.digest('hex'),plansDigest:plans.digest('hex'),reviewsDigest:reviews.digest('hex')});
  assert.equal(audit.eligibilityDigest,p.expected.eligibilityDigest);
  assert.equal(audit.openingDigest,p.expected.openingDigest);
  assert.equal(support.planned,support.complete);
  assert.equal(support.complete,p.expected.eligible);
  assert.equal(audit.skuAllocations,p.expected.eligible*p.settings.length*p.policies.length);
  verifyExamples(api);
  assert(reader.unchanged() && index.unchanged());
  const elapsed=process.cpuUsage(cpu);
  const report={schema:p.schema,protocol,hashes,version:capacityVersion,status:p.status,scope:p.scope,
    boundary:p.boundary,source:reader.sha256,projection:index.sha256,forecast:weeklySource.forecastIndex,
    support,uniqueArticles:rows.reference.size,weekCount:weeks.reference.length,totals,folds,strata,contrasts,
    weekly:weeks.reference,cases,audit,timing:{wallSeconds:(performance.now()-start)/1000,
      cpuSeconds:(elapsed.user+elapsed.system)/1e6,meanWeeklyRSS:Math.round(sum(rss)/rss.length),
      peakRSS:process.resourceUsage().maxRSS*1024,stageMilliseconds:timing}};
  writeStudy('weekly-capacity',report);
  console.log(report.support,report.audit,report.timing);
} finally { api.close(); index.close(); reader.close(); }
