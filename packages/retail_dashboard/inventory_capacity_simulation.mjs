import { assertEvidenceData, evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check, shiftDay } from '../contracts/inventory_source.mjs';
import { isSourceRow } from '../dataset_manifest/inventory_reader.mjs';
import { capacityDates, openCapacityIndex, weeklySource } from '../dataset_manifest/inventory_capacity.mjs';
import { capacityVersion, capacityMethods, capacitySettings, planCapacity, reviewCapacity } from './inventory_capacity.mjs';
import { weeklyLedgerInputs, weeklyLedgerOutcome } from './inventory_weekly_ledger.mjs';

const valid=ok=>check(ok,'INVALID_SCENARIO');
const bound=ok=>check(ok,'STALE_SELECTION');
const digest=s=>typeof s==='string' && /^[0-9a-f]{64}$/.test(s);
const closed=(v,...keys)=>v && typeof v==='object' && !Array.isArray(v) &&
  Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k));
const pageSize=10;
const filters={
  REQUESTED:r=>r.requested>0,
  ALLOCATED:r=>r.allocated>0,
  PARTIAL:r=>r.allocated>0 && r.allocated<r.requested,
  DEFERRED:r=>r.requested>0 && r.allocated===0,
};

function parse(body,review) {
  try { assertEvidenceData(body); } catch { valid(false); }
  if(review) valid(closed(body,'scenario','inputChecksum','outputChecksum','snapshot') &&
    digest(body.inputChecksum) && digest(body.outputChecksum) && digest(body.snapshot));
  const s=review?body.scenario:body;
  valid(closed(s,'mode','assumeBook','snapshot','forecast','settings','list') &&
    s.mode==='WEEKLY_CAPACITY' && s.assumeBook===true && digest(s.snapshot) &&
    closed(s.forecast,'index','model') && digest(s.forecast.model) && digest(s.forecast.index) &&
    closed(s.list,'method','group','page') && capacityMethods.includes(s.list.method) &&
    s.list.method!=='NONE' && typeof s.list.group==='string' && Object.hasOwn(filters,s.list.group) &&
    Number.isInteger(s.list.page) && s.list.page>=1 && s.list.page<=300);
  return {...s,settings:capacitySettings(s.settings)};
}

// Only called after the caller has explicitly selected post-review and the
// original page and sealed plan have both been matched. This source has
// exactly one row per (SHOP, SKU, Sunday), verified by the adapter.
export function readCapacitySales(reader,date) {
  bound(reader.dataset==='test-shop' && reader.sha256===weeklySource.index && capacityDates.includes(date));
  const next=shiftDay(date,7), sales=new Map();
  for(const {record,lines} of reader.storeSeries('SHOP',next,next)) {
    const [r]=lines;
    if(lines.length!==1 || !isSourceRow(r,reader.dataset) || r.sku!==record.sku ||
       r.store!=='SHOP' || r.channel!=='-' || r.day!==next) continue;
    bound(!sales.has(r.sku));
    sales.set(r.sku,r.units);
  }
  bound(reader.unchanged());
  return sales;
}

function pageOf(plan,{method,group,page}) {
  const {items}=plan.rules.find(r=>r.summary.id===method);
  const selected=items.filter(filters[group]).sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity) ||
    (a.sku<b.sku?-1:a.sku>b.sku?1:0));
  const start=(page-1)*pageSize;
  valid(!start || start<selected.length);
  return {method,group,page,size:pageSize,total:selected.length,items:selected.slice(start,start+pageSize)};
}

function asOf(frame,plan,source,list,pos,index) {
  const counts={};
  for(const row of frame.rows) if(row.issue) counts[row.issue]=(counts[row.issue]??0)+1;
  const signature={
    version:capacityVersion,mode:'AS_OF',status:'SIMULATION_ONLY',realOrders:false,reference:'NONE',seed:null,
    dataset:source.dataset,revision:source.revision,index:source.index,store:source.store,channel:source.channel,
    sku:source.sku,start:source.date,first:source.first,record:source.record,book:source.book,trailing:source.trailing,
    sameBookWithSales:source.sameBookWithSales,observedSnapshotChecksum:source.snapshot,
    replayReference:source.reference,forecastIndex:source.forecast.index,model:frame.model,cutoff:frame.cutoff,
    modelVersion:source.forecast.version,projection:index,frameChecksum:frame.checksum,
    settings:plan.settings,catalog:frame.rows.length,eligible:plan.eligible,excluded:counts,
    assumptions:['SHIFTED_WEEK','BOOK_MAY_CARRY_FORWARD','USABLE_FRACTION_ASSUMED','ONE_FOR_ONE_UNVERIFIED',
      'BEFORE_SALES','COMMON_PACK','NO_CARRY_OVER','OBSERVED_SALES_MAY_BE_CENSORED'],
    planInput:plan.inputChecksum,
  };
  const data={...signature,inputChecksum:evidenceChecksum(signature),planChecksum:plan.outputChecksum,
    methods:plan.rules.map(r=>({...r.summary,selection:r.items[pos]})),list:pageOf(plan,list)};
  return freezeEvidence({...data,outputChecksum:evidenceChecksum(data)});
}

function after(run,plan,pos,review,outcome) {
  const matched=review.status==='MATCHED';
  const indexes=new Map(plan.rules[0].items.map((r,i)=>[r.sku,i]));
  const method=review.rules?.find(r=>r.summary.id===run.list.method);
  bound(!matched || outcome.status==='OBSERVED' && method);
  const payload={version:capacityVersion,mode:'POST_REVIEW',status:'RETROSPECTIVE_ONLY',
    simulation:'SIMULATION_ONLY',realOrders:false,observedSnapshotChecksum:outcome.origin,
    inputChecksum:run.inputChecksum,planChecksum:run.planChecksum,pageChecksum:run.outputChecksum,
    outcome,coverage:review.status,missing:review.missing,
    result:matched?{
      sales:review.sales,opening:review.opening,reviewChecksum:review.outputChecksum,
      methods:review.rules.map(r=>({...r.summary,selection:r.outcomes[pos]})),
      items:run.list.items.map(r=>({sku:r.sku,...method.outcomes[indexes.get(r.sku)]})),
    }:null};
  return freezeEvidence({...payload,outputChecksum:evidenceChecksum(payload)});
}

// One frame and one store-wide allocation at a time. Paging and selecting a
// SKU do not change the competitors. The point snapshot is always re-read.
export function capacityReader(root) {
  let index,frame,plan,post;
  function close() {
    index?.close();
    index=frame=plan=post=null;
  }
  function simulate(reader,state,predictions,body,review) {
    const s=parse(body,review);
    bound(reader.dataset==='test-shop' && s.snapshot===state.checksum);
    check(capacityDates.includes(state.businessDate),'DATE_OUT_OF_RANGE');
    const source=weeklyLedgerInputs(reader,state,predictions);
    const f=source.forecast;
    bound(f && f.index===weeklySource.forecastIndex && f.index===s.forecast.index && f.model===s.forecast.model);
    if(index && (!index.unchanged() || index.source!==reader.sha256)) close();
    index??=openCapacityIndex(root,reader);
    if(frame?.date!==source.date) {
      frame=index.at(source.date);
      plan=post=null;
    }
    const row=frame.rows.find(r=>r.sku===source.sku);
    bound(row && !row.issue && row.snapshot===source.snapshot && row.book===source.book &&
      row.history.reduce((a,b)=>a+b,0)===source.trailing*10 && row.sameBook===source.sameBookWithSales &&
      frame.model===f.model && frame.cutoff===f.cutoff && row.point===Math.ceil(f.point*10) &&
      row.q50===Math.ceil(f.q50*10) && row.q90===Math.ceil(f.q90*10));
    if(!plan || evidenceChecksum(plan.settings)!==evidenceChecksum(s.settings)) {
      plan=planCapacity(frame,s.settings);
      post=null;
    }
    const pos=plan.rules[0].items.findIndex(r=>r.sku===row.sku);
    bound(pos>=0);
    const run=asOf(frame,plan,source,s.list,pos,index.sha256);
    bound(index.unchanged() && reader.unchanged());
    if(!review) return run;
    bound(body.snapshot===source.snapshot && body.inputChecksum===run.inputChecksum && body.outputChecksum===run.outputChecksum);
    if(!post) {
      const sales=readCapacitySales(reader,source.date);
      post={sales,review:reviewCapacity(plan,sales)};
    }
    const outcome=weeklyLedgerOutcome(reader,state);
    bound(outcome.origin===source.snapshot && index.unchanged() && reader.unchanged() &&
      (post.review.status!=='MATCHED' || post.sales.get(source.sku)===outcome.sales));
    return after(run,plan,pos,post.review,outcome);
  }
  return {simulate,close};
}
