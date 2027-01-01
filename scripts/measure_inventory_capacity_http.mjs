// Schedule-changing and repeat reads are different workloads. Use the same
// public loopback server, real model/index markers and bounded simulation API.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { capacityDates,capacityProtocol as p } from '../packages/dataset_manifest/inventory_capacity.mjs';
import { inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { startModernFrontend,stopModernFrontendServer } from '../frontend/start.mjs';
import { writeStudy } from './inventory_output.mjs';

const t=performance.now(), cpu=process.cpuUsage();
const report=JSON.parse(readFileSync(join(defaultStudy(),'weekly-capacity.json'),'utf8'));
const verification=JSON.parse(readFileSync(join(defaultStudy(),'weekly-capacity-check.json'),'utf8'));
assert.equal(verification.report,createHash('sha256').update(readFileSync(join(defaultStudy(),'weekly-capacity.json'))).digest('hex'));
assert.equal(report.audit.panelDigest,verification.panelDigest);
assert.equal(verification.status,'VERIFIED');
const app=await startModernFrontend({args:['--public-inventory'],env:{...process.env,
  SMARTSTORE_FRONTEND_PORT:'0',SMARTSTORE_INVENTORY_SERIAL:'1'}});
const hash=createHash('sha256'), stats={}, rss=[];
const measurement={schema:'inventory.capacity-http.1',source:report.source,forecast:report.forecast,projection:report.projection,
  bootMs:performance.now()-t,requests:0,bytes:0,maxBytes:0,routes:{},scope:
  'Loopback serial requests including HTTP and JSON parse. One process, OS caches intact. First sample excluded from percentiles. Plan and review interleaved. Each review must reference the preceding page. No physical inventory or intervention.'};

async function request(label,route,params,body) {
  const target=new URL(inventoryBase+route+'.json?'+new URLSearchParams(params),app.url);
  const before=performance.now();
  const response=await fetch(target,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:undefined,
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(5000)});
  const text=await response.text(), result=JSON.parse(text);
  (stats[label]??=[]).push(performance.now()-before);
  assert.equal(response.status,200,label+' '+result.code);
  assert.equal(result.index,report.source);
  assert.equal(result.version,'inventory.api.1');
  const bytes=Buffer.byteLength(text);
  assert(bytes<=512*1024);
  measurement.requests++;
  measurement.bytes+=bytes;
  measurement.maxBytes=Math.max(measurement.maxBytes,bytes);
  hash.update(JSON.stringify([route,params,body,text])+'\n');
  rss.push(process.memoryUsage.rss());
  return result;
}
const reference=p.settings.map(({name,...settings})=>settings);
const defaults={method:'MARGINAL_Q90',group:'REQUESTED',page:1};
async function select(date,sku) {
  const q={dataset:'test-shop',store:'SHOP',channel:'-',sku,date};
  const {data,index,revision}=await request('select','replay',q);
  assert.equal(data.state.businessDate,date);
  assert.equal(data.predictions.checksum,report.forecast);
  const snapshot=data.state.checksum;
  const forecast={index:data.predictions.checksum,model:data.predictions.current[0].model};
  return {params:{...q,index,revision},base:{mode:'WEEKLY_CAPACITY',snapshot,assumeBook:true,forecast}};
}
async function pair(group,origin,settings,list=defaults,example) {
  const {params,base}=origin;
  const scenario={...base,settings,list};
  const {data:plan}=await request(group+'Plan','simulation',params,scenario);
  const {outputChecksum,...raw}=plan;
  assert.equal(evidenceChecksum(raw),outputChecksum);
  assert.equal(plan.observedSnapshotChecksum,scenario.snapshot);
  assert.equal(plan.projection,report.projection);
  assert.equal(plan.start,params.date);
  assert.equal(plan.mode,'AS_OF');
  const {data:review}=await request(group+'Review','simulation-review',{...params,review:'1'},{
    scenario,snapshot:scenario.snapshot,inputChecksum:plan.inputChecksum,outputChecksum,
  });
  const {outputChecksum:reviewHash,...response}=review;
  assert.equal(evidenceChecksum(response),reviewHash);
  assert.equal(review.pageChecksum,outputChecksum);
  assert.equal(review.planChecksum,plan.planChecksum);
  assert.equal(review.coverage,'MATCHED');
  if(example) {
    assert.equal(outputChecksum,example.apiPlan);
    assert.equal(reviewHash,example.apiReview);
  }
  if(settings===reference[0]) {
    const week=report.weekly.find(w=>w.date===params.date);
    assert.equal(week.eligible,plan.eligible);
    for(const [i,v] of plan.methods.entries()) {
      const {id,selection,...summary}=v;
      const {id:key,selection:selected,...score}=review.result.methods[i];
      assert.equal(id,key);
      assert.deepEqual({...summary,...score},week.byRule[id]);
    }
  }
  return plan.planChecksum;
}
try {
  const chosen=report.cases.scarce;
  const initial=await select(chosen.date,chosen.sku);
  for(let i=0;i<=100;i++) await pair('repeat',initial,reference[0],defaults,chosen);
  for(let i=0;i<=100;i++) {
    const plan=await pair('page',initial,reference[0],{group:'DEFERRED',method:'Q90',page:i%90+1});
    assert.equal(plan,chosen.plan);
  }
  for(let i=0;i<=100;i++) await pair('changeLimits',initial,reference[(i+1)%reference.length]);
  // Rotate the week, verifying the full shop totals for every response.
  // A SKU can be missing in some weeks. Select any eligible one from the listing.
  for(let i=0;i<=100;i++) {
    const date=capacityDates[(i+1)%capacityDates.length];
    const {data}=await request('catalog','products',{dataset:'test-shop',store:'SHOP',date,quality:'LEDGER_ONLY',size:10});
    const selected=data.items.find(row=>row.onHand!==null && row.onHand>=0);
    assert(selected);
    const q=await select(date,selected.productId);
    await pair('changeWeek',q,reference[0]);
  }
  const after=await request('verify','snapshot',initial.params);
  assert.equal(after.data.checksum,initial.base.snapshot);
  for(const [key,[firstMs,...values]] of Object.entries(stats)) {
    values.sort((a,b)=>a-b);
    const q=p=>values[Math.ceil(values.length*p)-1];
    measurement.routes[key]={firstMs,n:values.length,...values.length&&{
      p50:q(.5),p95:q(.95),p99:values.length>=100?q(.99):null,max:values.at(-1)}};
  }
  const elapsed=process.cpuUsage(cpu);
  const result={...measurement,requestResponseSha256:hash.digest('hex'),wallSeconds:(performance.now()-t)/1000,
    cpuSeconds:(elapsed.user+elapsed.system)/1e6,meanRSS:Math.round(rss.reduce((a,b)=>a+b)/rss.length),
    peakRSS:process.resourceUsage().maxRSS*1024};
  console.log(JSON.stringify(result,null,2));
  writeStudy('http-capacity',result);
} finally { await stopModernFrontendServer(app.server); }
