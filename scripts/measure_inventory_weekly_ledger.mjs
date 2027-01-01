// Historical study only. Separate generated plans, the later close and the
// independent Parquet verification. Run under the shared output budget.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defaultStudy, openInventory } from '../packages/dataset_manifest/inventory_reader.mjs';
import { shiftDay } from '../packages/contracts/inventory_source.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { replayProduct } from '../packages/retail_dashboard/inventory_store.mjs';
import { inventoryPredictions } from '../packages/retail_dashboard/inventory_predictions.mjs';
import { inventoryBase, createInventoryQuery } from '../packages/retail_dashboard/inventory_api.mjs';
import { weeklyLedgerVersion, weeklyOpeningIssue, weeklyLedgerInputs, weeklyLedgerPlan, weeklyLedgerOutcome,
  weeklyLedgerReview } from '../packages/retail_dashboard/inventory_weekly_ledger.mjs';
import { writeStudy } from './inventory_output.mjs';

const protocol='configs/research/inventory-weekly-ledger-v1.json';
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\r\n','\n');
const hash=()=>createHash('sha256');
const files=[protocol,'configs/research/inventory-forecast-v1.json','scripts/measure_inventory_weekly_ledger.mjs',
  ...['inventory_weekly_ledger','inventory_predictions','whatif_operations','inventory_store','inventory_ledger',
    'inventory_api'].map(k=>'packages/retail_dashboard/'+k+'.mjs')];
const hashes=Object.fromEntries(files.map(f=>[f,hash().update(read(f)).digest('hex')]));
const p=JSON.parse(read(protocol)), model=JSON.parse(read(files[1])).windows[p.dataset];
assert.equal(p.engine,weeklyLedgerVersion);
assert.deepEqual(p.foldStart,Array.from({length:model.folds},(_,i)=>shiftDay(model.first,model.stepDays*model.stride*i)));
assert.deepEqual([p.stepDays,p.originsPerFold,p.forecastHorizonWeeks,p.historyWeeks],[model.stepDays,model.length,model.horizons[0],13]);
const settings=p.settings.map(({name,...config})=>[name,config]);
const plansHash=hash(),reviewsHash=hash(),observedHash=hash(),panel=hash(),exclusions=hash();
const by=(list,fn)=>Object.fromEntries(list.map(key=>[key,fn(key)]));
const sum=ns=>ns.reduce((a,b)=>a+b,0);
const tally=()=>({origins:0,negative:0,missing:0,limit:0,conflict:0,unverified:0,noHistory:0,noForecast:0,
  planned:0,noOutcome:0,complete:0});
const totals=()=>({n:0,sales:0,opening:0,byRule:by(p.policies,()=>({quantity:0,orders:0,short:0,shortWeeks:0,
  ending:0,shortIfLate:0,moreShortIfLate:0}))});
const rows=()=>by(settings.map(([key])=>key),totals);
const support=tally(),total=rows(),folds={},articles={},weeks={},examples={};
const strata=by(['openingZero','openingPositive','below13','atLeast13','unchangedWithSales','otherHistory',
  'nextMissing','nextNegative','nextZero','nextPositive'],totals);
const audit={origins:0,planned:0,reviews:0,calculated:0,apiPlans:0,apiReviews:0,responseBytesMax:0};
const mem=[],start=performance.now(),cpu=process.cpuUsage();
const keys=['short','ending','quantity','orders'];
const pairs=[['Q90','POISSON'],['POISSON','MEAN_13'],['Q50','POISSON']];
const increment=(f,key)=>{ support[key]++; f.support[key]++; };

function add(t,plan,review) {
  t.n++;
  t.sales+=review.outcome.sales*10;
  t.opening+=plan.opening*10;
  for (const {id,amount,onTime,delayed} of review.results) {
    const v=t.byRule[id];
    v.quantity+=amount*10;
    v.orders+=Number(amount>0);
    v.short+=onTime.short*10;
    v.shortWeeks+=Number(onTime.short>0);
    v.ending+=onTime.ending*10;
    v.shortIfLate+=delayed.short*10;
    v.moreShortIfLate+=Number(delayed.short>onTime.short);
  }
}

function finish(t) {
  // All comparisons use integer tenths, including the no-delivery baseline.
  // Convert the whole table only after the last rule has passed the checks.
  for (const v of Object.values(t.byRule)) {
    assert.equal(t.opening+v.quantity+v.short,t.sales+v.ending);
    assert.equal(t.byRule.NONE.short,v.shortIfLate);
    assert.ok(v.short<=v.shortIfLate && v.orders<=t.n);
  }
  for (const v of Object.values(t.byRule)) {
    v.filledFraction=t.sales ? (t.sales-v.short)/t.sales : null;
    for(const key of ['quantity','short','ending','shortIfLate']) v[key]/=10;
  }
  t.opening/=10;
  t.sales/=10;
}

// Reuse the same sampled clusters across all comparisons, always recomputing
// the number of matched origins rather than averaging subgroup ratios.
function paired() {
  const labels=pairs.map(([a,b])=>a+'-'+b);
  const diff=(t,a,b,k)=>t.byRule[a][k]-t.byRule[b][k];
  const vector=t=>[t.n,...pairs.flatMap(([a,b])=>keys.map(k=>diff(t,a,b,k)))];
  const estimate=vector(total.reference);
  const byArticle=Object.values(articles);
  function intervals(blocks) {
    let seed=11801;
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    const samples=estimate.slice(1).map(()=>[]);
    for(let i=0;i<2000;i++) {
      const v=estimate.map(()=>0);
      for(const block of blocks) for(let j=0;j<block.length;j++) {
        const draw=block[Math.floor(random()*block.length)];
        for(let k=0;k<v.length;k++) v[k]+=draw[k];
      }
      assert.ok(v[0]>0);
      for(let k=0;k<samples.length;k++) samples[k].push(v[k+1]/v[0]/(k%keys.length===3?1:10));
    }
    return samples.map(row=>{row.sort((a,b)=>a-b);return [row[49],row[1949]];});
  }
  const aCI=intervals([byArticle.map(vector)]);
  const wCI=intervals(p.foldStart.map(first=>Object.entries(weeks).filter(([,v])=>v.first===first)
    .map(([,v])=>vector(v.t))));
  return Object.fromEntries(labels.map((label,i)=>[label,Object.fromEntries(keys.map((k,j)=>{
    const ix=i*keys.length+j;
    const difference=estimate[ix+1]/(k==='orders'?1:10);
    const d=byArticle.map(t=>diff(t,...pairs[i],k));
    return [k,{difference,perOrigin:difference/estimate[0],article95:aCI[ix],weekWithinFold95:wCI[ix],
      articlesLower:d.filter(v=>v<0).length,articlesTied:d.filter(v=>v===0).length,articlesHigher:d.filter(v=>v>0).length}];
  }))]));
}

function checkPlan(plan) {
  const {outputChecksum,...payload}=plan;
  const {inputChecksum,orders,projected,...signature}=payload;
  assert.equal(evidenceChecksum(signature),inputChecksum);
  assert.equal(evidenceChecksum(payload),outputChecksum);
  assert.equal(plan.status,'SIMULATION_ONLY');
  assert.deepEqual(orders.map(r=>r.id),p.policies);
  assert.ok(orders.every(r=>r.amount%plan.settings.pack===0 && r.amount>=0));
  assert.equal(plan.mode,'AS_OF');
  assert.ok(!('outcome' in plan));
  plansHash.update(outputChecksum);
  audit.planned++;
}

function checkOutcome(plan,review,identity) {
  const {outputChecksum,...payload}=review;
  assert.equal(evidenceChecksum(payload),outputChecksum);
  assert.equal(review.planChecksum,plan.outputChecksum);
  assert.equal(review.observedSnapshotChecksum,identity);
  assert.equal(review.outcome.origin,identity);
  reviewsHash.update(outputChecksum);
  audit.reviews++;
  if(!review.results)return;
  const sales=review.outcome.sales*10;
  for(const [i,{amount,onTime:x,delayed:y}] of review.results.entries()) {
    assert.equal(amount,plan.orders[i].amount);
    assert.equal(x.received,amount);
    assert.equal(y.pending,amount);
    assert.equal(y.received,0);
    assert.equal(x.pending,0);
    for(const z of [x,y]) {
      assert.equal(z.short*10+z.filled*10,sales);
      assert.equal(z.ending*10+z.filled*10,plan.opening*10+z.received*10);
      assert.ok(z.ending===0 || z.short===0);
    }
    audit.calculated+=2;
  }
}

function example(api,q,source,plan,review,fold) {
  const [,avg,point,,high]=review.results;
  const match={
    ['first-'+fold]:true,
    trade:source.book>0 && high.onTime.short<point.onTime.short && high.onTime.ending>point.onTime.ending,
    extra:high.amount>point.amount && high.onTime.short===point.onTime.short && point.amount>0,
    worse:high.onTime.short>point.onTime.short,
    immediate:source.book>0 && source.sameBookWithSales && point.onTime.short<point.delayed.short,
    zero:source.book===0 && high.onTime.short<high.delayed.short,
    average:avg.onTime.short<point.onTime.short && point.amount>0,
    missing:review.outcome.book===null && review.outcome.sales>0,
  };
  const tags=Object.keys(match).filter(k=>match[k]&&!examples[k]);
  if(!tags.length)return;
  const args={...q,index:p.index,revision:p.revision};
  const scenario={mode:'WEEKLY_LEDGER',assumeBook:true,snapshot:source.snapshot,
    forecast:{index:source.forecast.index,model:source.forecast.model},settings:plan.settings};
  const run=api.query(inventoryBase+'simulation.json',new URLSearchParams(args).toString(),scenario);
  assert.equal(run.status,200);
  assert.deepEqual(run.body.data,plan);
  audit.apiPlans++;
  const response=api.query(inventoryBase+'simulation-review.json',new URLSearchParams({...args,review:'1'}).toString(),{
    scenario,snapshot:source.snapshot,inputChecksum:plan.inputChecksum,outputChecksum:plan.outputChecksum,
  });
  assert.equal(response.status,200);
  assert.deepEqual(response.body.data,review);
  audit.apiReviews++;
  for(const r of [run,response]) audit.responseBytesMax=Math.max(audit.responseBytesMax,Buffer.byteLength(JSON.stringify(r.body)));
  const value={...q,book:source.book,trailing:source.trailing,record:source.record,forecast:source.forecast,
    snapshot:source.snapshot,planChecksum:plan.outputChecksum,reviewChecksum:review.outputChecksum,
    outcome:review.outcome,results:review.results};
  for (const name of tags) examples[name]=value;
}

function assess(reader,predictions,api,record,date,first) {
  const f=folds[first], {store,sku,channel}=record;
  const day=weeks[date].t;
  const q={dataset:p.dataset,store,sku,channel,date};
  increment(f,'origins');
  const {state:s}=replayProduct(reader,record,date,date).next().value;
  const {checksum,snapshotId,...raw}=s;
  assert.equal(evidenceChecksum(raw),checksum);
  assert.equal(snapshotId,'snapshot:'+checksum.slice(0,32));
  observedHash.update(checksum);
  audit.origins++;
  const count=why=>{increment(f,why);exclusions.update([date,sku,why].join('|')+'\n');};
  const blocked=weeklyOpeningIssue(s);
  if(blocked) return count(blocked);
  let src;
  try { src=weeklyLedgerInputs(reader,s,predictions); }
  catch (err) { if(err.code==='NO_SALES_HISTORY') return count('noHistory'); throw err; }
  if(!src.forecast) return count('noForecast');
  assert.equal(src.forecast.index,p.forecastIndex);
  assert.equal(src.forecast.version,p.forecastVersion);
  assert.equal(src.forecast.cutoff,first);
  assert.equal(src.index,p.index);
  // All alternatives are fixed and hashed before reading the next close.
  const schedules=settings.map(([key,config])=>{
    const plan=weeklyLedgerPlan(src,config);
    checkPlan(plan);
    return {key,plan};
  });
  increment(f,'planned');
  const outcome=weeklyLedgerOutcome(reader,s);
  const results=schedules.map(({key,plan})=>{
    const review=weeklyLedgerReview(plan,outcome);
    checkOutcome(plan,review,checksum);
    return {key,plan,review};
  });
  if(outcome.status!=='OBSERVED') return count('noOutcome');
  count('complete');
  const profile=[date,sku,src.book*10,src.trailing*10,outcome.sales*10,outcome.book??'NA'];
  for (const {key,plan,review} of results) {
    add(f.scenarios[key],plan,review);
    add(total[key],plan,review);
    profile.push(plan.opening*10);
    for (const r of review.results) profile.push(r.amount,r.onTime.short*10,r.onTime.ending*10,
      r.delayed.short*10,r.delayed.ending*10);
  }
  panel.update(profile.join('|')+'\n');
  const {plan,review}=results[0];
  const groups=[src.book>0?'openingPositive':'openingZero',src.trailing<13?'below13':'atLeast13',
    src.sameBookWithSales?'unchangedWithSales':'otherHistory',outcome.book===null?'nextMissing':
      outcome.book<0?'nextNegative':outcome.book===0?'nextZero':'nextPositive'];
  for(const group of [day,articles[sku]??=totals(),...groups.map(g=>strata[g])]) add(group,plan,review);
  example(api,q,src,plan,review,first);
}

const reader=openInventory(p.dataset),predictions=inventoryPredictions(defaultStudy()),api=createInventoryQuery();
try {
  assert.equal(reader.sha256,p.index);
  for(const first of p.foldStart) {
    const f=folds[first]={support:tally(),scenarios:rows()};
    for(let j=0;j<p.originsPerFold;j++) {
      const date=shiftDay(first,j*p.stepDays);
      weeks[date]={first,t:totals()};
      const catalog=reader.catalog(p.store,date).toSorted((a,b)=>a.sku<b.sku?-1:a.sku>b.sku?1:0);
      for(const record of catalog) assess(reader,predictions,api,record,date,first);
      assert.ok(reader.unchanged());
      mem.push(process.memoryUsage.rss());
      console.log(date,catalog.length,'known',weeks[date].t.n,'matched',Math.round((performance.now()-start)/1000),'s');
    }
    assert.equal(f.support.complete,f.scenarios.reference.n);
  }
  assert.equal(audit.origins,support.origins);
  assert.equal(support.origins,support.planned+support.negative+support.missing+support.limit+
    support.conflict+support.unverified+support.noHistory+support.noForecast);
  assert.equal(support.planned,support.complete+support.noOutcome);
  assert.equal(audit.planned,support.planned*settings.length);
  assert.equal(audit.reviews,audit.planned);
  assert.equal(audit.calculated,support.complete*settings.length*p.policies.length*2);
  assert.equal(sum(Object.values(articles).map(g=>g.n)),support.complete);
  assert.equal(sum(Object.values(weeks).map(g=>g.t.n)),support.complete);
  assert.equal(strata.openingZero.n+strata.openingPositive.n,support.complete);
  assert.equal(strata.below13.n+strata.atLeast13.n,support.complete);
  assert.equal(strata.unchangedWithSales.n+strata.otherHistory.n,support.complete);
  assert.equal(strata.nextMissing.n+strata.nextNegative.n+strata.nextZero.n+strata.nextPositive.n,support.complete);
  const contrasts=paired();
  for(const t of [...Object.values(total),...Object.values(strata),...Object.values(folds).flatMap(f=>Object.values(f.scenarios))]) finish(t);
  for (const first of p.foldStart) assert.ok(examples['first-'+first]);
  const elapsed=process.cpuUsage(cpu);
  const report={schema:p.schema,status:p.status,scope:p.scope,boundary:p.boundary,protocol,hashes,
    index:p.index,revision:p.revision,forecastIndex:p.forecastIndex,version:p.engine,
    support,uniqueArticles:Object.keys(articles).length,weeks:Object.keys(weeks).length,total,folds,strata,contrasts,
    groupDefinition:'Unchanged with sales = four equal positive closing balances and at least one recorded sale over the last three transitions through the origin. Next balance groups are diagnostic only.',
    units:'Units across independent one-week scenarios. Orders are counts of nonzero top-ups. Delayed stock is pending at the next close.',
    examples,audit:{...audit,openingDigest:observedHash.digest('hex'),plansDigest:plansHash.digest('hex'),
      reviewsDigest:reviewsHash.digest('hex'),eligibilityDigest:exclusions.digest('hex'),panelDigest:panel.digest('hex')},
    timing:{wallSeconds:(performance.now()-start)/1000,cpuSeconds:(elapsed.user+elapsed.system)/1e6,
      meanWeeklyRss:Math.round(sum(mem)/mem.length),peakRSS:process.resourceUsage().maxRSS*1024}};
  writeStudy('weekly-ledger',report);
  console.log(report.support,report.audit,report.timing);
} finally { api.close(); predictions.close(); reader.close(); }
