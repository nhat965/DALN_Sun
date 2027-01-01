// Common pack size, one truck and a finite number of distinct receiving
// lines. Quantities exposed to the user are units. Scores compare tenths.
import { createHash } from 'node:crypto';
import { checkInventory as check } from '../contracts/inventory_source.mjs';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { capacityProtocol } from '../dataset_manifest/inventory_capacity.mjs';
import { weeklyTopUp, weeklyReceipt } from './inventory_weekly_ledger.mjs';

export const capacityVersion='inventory.weekly-capacity.1';
export const capacityMethods=capacityProtocol.policies;
const valid = ok => check(ok,'INVALID_SCENARIO');
const ensure = ok => check(ok,'SIMULATION_BALANCE');
const integer = (v,max) => Number.isInteger(v) && v>=0 && v<=max;
const sum = values => values.reduce((a,b)=>a+b,0);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const issued = new WeakSet();

export function capacitySettings(s) {
  valid(s && typeof s==='object' && !Array.isArray(s) && Object.keys(s).length===4 &&
    integer(s.units,30_000) && integer(s.slots,3_000) && integer(s.pack,1_000) &&
    s.pack>0 && [0,50,100].includes(s.usablePercent));
  return Object.freeze({units:s.units,slots:s.slots,pack:s.pack,usablePercent:s.usablePercent});
}

function request(r,id,settings) {
  const opening=r.book*settings.usablePercent/100;
  const target=id==='NONE' ? 0 : id==='MEAN_13' ? Math.ceil(sum(r.history)/13) :
    id==='POISSON' ? r.point : id==='Q50' ? r.q50 : id==='MARGINAL_13' ? Math.max(...r.history) : r.q90;
  const requested=weeklyTopUp(opening,target,settings.pack,0);
  const need=Math.max(0,target-opening*10);
  const score=!id.startsWith('MARGINAL') ? need :
    sum(r.history.map(v=>Math.min(requested*10,Math.max(0,v-opening*10))));
  return {sku:r.sku,opening,requested,score,rank:null,allocated:0};
}

// For each historical observation, marginal coverage is a row of full packs,
// at most one fractional pack, then zero. Only those breakpoints are needed.
// Thus we sort <=27 segments per shortlisted SKU, even for very large orders.
function segments(member,history,pack) {
  const width=pack*10, lots=member.requested/pack;
  const needs=history.map(v=>Math.max(0,v-member.opening*10));
  const edges=new Set([0,lots]);
  for(const n of needs) {
    edges.add(Math.min(lots,Math.floor(n/width)));
    edges.add(Math.min(lots,Math.ceil(n/width)));
  }
  const points=[...edges].sort((a,b)=>a-b), runs=[];
  for(let i=0;i<points.length-1;i++) {
    const start=points[i];
    const gain=sum(needs.map(n=>Math.min(width,Math.max(0,n-start*width))));
    if(!gain) break;
    runs.push({member,gain,start,count:points[i+1]-start});
  }
  return runs;
}

function allocate(rows,bySku,id,settings) {
  const {pack,units,slots}=settings;
  const items=rows.map(r=>request(r,id,settings));
  const ranked=items.filter(r=>r.score>0).sort((a,b)=>b.score-a.score || (a.sku<b.sku?-1:1));
  ranked.forEach((r,i)=>{r.rank=i+1;});
  const shortlist=ranked.slice(0,slots), marginal=id.startsWith('MARGINAL');
  let left=Math.floor(units/pack);
  if(marginal) {
    const runs=shortlist.flatMap(r=>segments(r,bySku.get(r.sku).history,pack));
    runs.sort((a,b)=>b.gain-a.gain || a.member.rank-b.member.rank || a.start-b.start);
    for(const {member,count,start} of runs) {
      if(!left) break;
      ensure(member.allocated===start*pack);
      const n=Math.min(count,left);
      member.allocated+=n*pack;
      left-=n;
    }
  } else {
    for(const member of shortlist) {
      const n=Math.min(left,member.requested/pack);
      member.allocated=n*pack;
      left-=n;
    }
  }
  const summary={id,requested:0,candidates:0,allocated:0,receivedSkus:0,lots:0,partial:0,deferred:0,
    spareUnits:0,spareSlots:0};
  for(const row of items) {
    const {requested,allocated,rank,score}=row;
    const selected=rank!==null && rank<=slots;
    // Describe the first rule that stopped this SKU. A shortlist cutoff
    // does not imply that adding receiving slots would change the result.
    const exhausted=marginal && bySku.get(row.sku).history.every(v=>v<=row.opening*10+allocated*10);
    row.reason=!requested ? 'NO_REQUEST' : !score ? 'NO_SUPPORT' : !selected ? 'OUTSIDE_SHORTLIST' :
      allocated===requested ? 'FULL' : exhausted ? 'NO_FURTHER_GAIN' : 'UNIT_LIMIT';
    ensure(row.reason!=='UNIT_LIMIT' || left===0);
    ensure(allocated<=requested && allocated%pack===0 && (allocated===0 || selected));
    summary.requested+=requested;
    summary.candidates+=Number(requested>0);
    summary.allocated+=allocated;
    summary.receivedSkus+=Number(allocated>0);
    summary.deferred+=Number(requested>0 && !allocated);
    summary.partial+=Number(allocated>0 && allocated<requested);
    Object.freeze(row);
  }
  summary.lots=summary.allocated/pack;
  summary.spareUnits=units-summary.allocated;
  summary.spareSlots=slots-summary.receivedSkus;
  ensure(summary.spareUnits===left*pack+units%pack && left>=0 && summary.spareSlots>=0 &&
    summary.candidates===summary.receivedSkus+summary.deferred);
  return Object.freeze({summary:Object.freeze(summary),items:Object.freeze(items)});
}

// The same plan is used for every drill-down and for the later outcome.
// Input ordering comes from a verified frame, independent of the UI page.
export function planCapacity(frame,configuration) {
  const settings=capacitySettings(configuration);
  const rows=frame.rows.filter(r=>!r.issue);
  const bySku=new Map(rows.map(r=>[r.sku,r]));
  valid(rows.length>0 && rows.length<=3000 && rows.every((r,i)=>!i || r.sku>rows[i-1].sku));
  const inputChecksum=evidenceChecksum({version:capacityVersion,frame:frame.checksum,date:frame.date,
    model:frame.model,settings,methods:capacityMethods});
  const rules=Object.freeze(capacityMethods.map(id=>allocate(rows,bySku,id,settings)));
  const outputChecksum=hash(JSON.stringify([inputChecksum,rules]));
  const result=Object.freeze({date:frame.date,settings,eligible:rows.length,inputChecksum,outputChecksum,rules});
  issued.add(result);
  return result;
}

// Review only. Larger deficits dominate smaller ones for every fixed number
// of identical packs. Serve full packs first, then the largest remainders.
// Clipping a need by its request gives the same bound with a request ceiling.
export function maximumCoveredTenths(deficits,settings) {
  const cap=settings.pack*10, lots=Math.floor(settings.units/settings.pack);
  const selected=deficits.filter(n=>n>0).sort((a,b)=>b-a).slice(0,settings.slots);
  const full=sum(selected.map(n=>Math.floor(n/cap)));
  if(full>=lots) return lots*cap;
  return full*cap+sum(selected.map(n=>n%cap).sort((a,b)=>b-a).slice(0,lots-full));
}

export function reviewCapacity(plan,salesBySku) {
  check(issued.has(plan),'STALE_SELECTION');
  const sales=plan.rules[0].items.map(r=>salesBySku.get(r.sku));
  const missing=sales.filter(n=>!Number.isFinite(n) || !integer(n*10,1_000_000)).length;
  if(missing) return {status:'UNAVAILABLE',missing,rules:null};
  const demand=sum(sales.map(n=>n*10));
  const opening=sum(plan.rules[0].items.map(r=>r.opening*10));
  const deficits=plan.rules[0].items.map((r,i)=>Math.max(0,sales[i]*10-r.opening*10));
  const baseline=sum(deficits);
  const possible=maximumCoveredTenths(deficits,plan.settings);
  const rules=plan.rules.map(({summary:s,items})=>{
    const allowed=maximumCoveredTenths(deficits.map((d,i)=>Math.min(d,items[i].requested*10)),plan.settings);
    let short=0, ending=0, shortSkus=0, uncappedShort=0;
    const outcomes=items.map(({opening,requested,allocated},i)=>{
      const result=weeklyReceipt(opening,allocated,sales[i],false);
      const withoutCaps=Math.max(0,deficits[i]-requested*10);
      short+=result.short*10;
      ending+=result.ending*10;
      shortSkus+=Number(result.short>0);
      uncappedShort+=withoutCaps;
      return {short:result.short,ending:result.ending,uncappedShort:withoutCaps/10};
    });
    ensure(opening+s.allocated*10+short===ending+demand && baseline>=possible && possible>=allowed &&
      allowed>=baseline-short && baseline-short>=0 && short>=uncappedShort && shortSkus<=items.length);
    const summary={id:s.id,short:short/10,ending:ending/10,shortSkus,uncappedShort:uncappedShort/10,
      capacityLoss:(baseline-possible)/10,requestLoss:(possible-allowed)/10,allocationLoss:(allowed-baseline+short)/10};
    return {summary,outcomes};
  });
  const result={status:'MATCHED',missing:0,opening:opening/10,sales:demand/10,rules};
  return {...result,outputChecksum:hash(JSON.stringify([plan.outputChecksum,sales,result]))};
}
