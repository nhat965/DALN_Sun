// One shifted shop week is a single period in the existing inventory simulator.
// A book balance can be carried forward. It is only a possible opening quantity.
import { assertEvidenceData, evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check, shiftDay } from '../contracts/inventory_source.mjs';
import { isSourceRow } from '../dataset_manifest/inventory_reader.mjs';
import { verifiedInventory } from './inventory_ledger.mjs';
import { replayProduct } from './inventory_store.mjs';
import { simulateInventory } from './whatif_operations.mjs';

export const weeklyLedgerVersion = 'inventory.weekly-ledger.1';
const inputs = new WeakSet(), plans = new WeakSet(), outcomes = new WeakSet();
const valid = ok => check(ok,'INVALID_SCENARIO');
const bound = ok => check(ok,'STALE_SELECTION');
const digest = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const int = (v,max) => Number.isSafeInteger(v) && v >= 0 && v <= max;
const scaled = v => typeof v === 'number' && int(v*10,1_000_000);
const closed = (v,keys) => v && typeof v === 'object' && !Array.isArray(v) &&
  Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v,key));
const sealed = (set,object) => { const result=freezeEvidence(object); set.add(result); return result; };
const unit = tenths => tenths/10;
const ids = ['NONE','MEAN_13','POISSON','Q50','Q90'];

function scope(reader,state) {
  check(reader.dataset === 'test-shop' && reader.cadence === 7 && verifiedInventory(state) &&
    state.datasetId === reader.dataset && state.storeId === 'SHOP' && state.channelId === '-' &&
    state.knownAt === state.businessDate && state.timePrecision === 'WEEK' && reader.unchanged(),'BLOCKED_EVIDENCE');
}

export function weeklyOpeningIssue(state) {
  if (state.conflictStatus !== 'NONE') return 'conflict';
  if (state.onHand === null) return 'missing';
  if (state.onHand < 0) return 'negative';
  if (!int(state.onHand,100_000)) return 'limit';
  if (state.sourceQuality !== 'LEDGER_ONLY' || state.ageDays !== 0) return 'unverified';
  return null;
}

// No range in this function ends after the origin. Only source-pinned rows
// participate in the trailing mean. Forecast quantities never come from a request.
export function weeklyLedgerInputs(reader,s,predictions) {
  scope(reader,s);
  check(!weeklyOpeningIssue(s),'BLOCKED_EVIDENCE');
  const { storeId:store,productId:sku,channelId:channel,businessDate:date } = s;
  const record = reader.product(store,sku,channel,date);
  const first = shiftDay(date,-12*7);
  const { lines } = reader.series(record,first,date);
  check(lines.length === 13 && lines.every((r,i)=>isSourceRow(r,reader.dataset) && r.sku === sku &&
    r.channel === channel && r.store === store && r.day === shiftDay(first,i*7) && scaled(r.units)),'NO_SALES_HISTORY');
  bound(lines.at(-1).stock === s.onHand && lines.at(-1).units === s.knownSales);
  const trailing = lines.reduce((a,r)=>a+r.units*10,0);
  const sameBookWithSales = lines.slice(-4).every(r=>r.stock === s.onHand) &&
    s.onHand > 0 && lines.slice(-3).some(r=>r.units > 0);
  const forecast = predictions.read(reader,{store,sku,channel,date},date);
  const p = forecast.current.find(r=>r.horizon===1);
  if (p) bound(forecast.status === 'AVAILABLE' && forecast.target === 'NEXT_ZERO_LEDGER_WEEK' &&
    digest(forecast.checksum) && digest(p.model) && p.day === date && p.cutoff <= date &&
    [p.point,p.q10,p.q50,p.q90].every(v=>Number.isFinite(v) && v>=0 && v<=100_000));
  return sealed(inputs,{
    dataset:reader.dataset, index:reader.sha256, revision:s.sourceRevision, store, sku, channel, date,
    snapshot:s.checksum, reference:s.replayReference, book:s.onHand, sourceQuality:s.sourceQuality,
    windowDigest:s.windowDigest, first, trailing:unit(trailing), mean:trailing/130, sameBookWithSales,
    record:'test-shop/history.parquet#'+lines.at(-1).line, forecastStatus:forecast.status,
    forecast:p ? { index:forecast.checksum, version:forecast.version, model:p.model, cutoff:p.cutoff,
      point:p.point, q10:p.q10, q50:p.q50, q90:p.q90 } : null,
  });
}

// A pack is indivisible. Round the target upwards to tenths before subtracting
// the opening. The trailing target uses an exact integer numerator and divisor.
export function weeklyTopUp(opening, targetTenths, pack, safety) {
  valid(scaled(opening) && int(targetTenths,1_000_000) && int(pack,1000) && pack>0 && int(safety,10000));
  const packs = Math.ceil(Math.max(0,targetTenths+10*safety-10*opening)/(10*pack));
  const amount = packs*pack;
  valid(int(amount,100_000));
  return amount;
}

export function weeklyReceipt(opening,amount,sales,late) {
  valid(scaled(opening) && int(amount,100_000) && scaled(sales) && typeof late === 'boolean');
  const { metrics:m } = simulateInventory({horizonDays:1,initialStock:10*opening,demand:[10*sales],
    incomingUnits:10*amount,shipmentDelayDays:late?1:0,reorderPoint:0,orderQuantity:1,
    leadTimeDays:1,reorderEnabled:false});
  check(m.ordersPlaced === 0 && m.fulfilledUnits+m.lostDemandUnits === 10*sales &&
    m.endingStock+m.fulfilledUnits === 10*opening + m.receivedUnits &&
    m.endingPendingUnits+m.receivedUnits === 10*amount,'SIMULATION_BALANCE');
  return { received:unit(m.receivedUnits), pending:unit(m.endingPendingUnits),
    short:unit(m.lostDemandUnits), filled:unit(m.fulfilledUnits), ending:unit(m.endingStock) };
}

const score = (opening,orders,sales) => orders.map(({id,amount})=>({
  id,amount, onTime:weeklyReceipt(opening,amount,sales,false), delayed:weeklyReceipt(opening,amount,sales,true),
}));

const assumption = [
  'SHIFTED_WEEK','BOOK_MAY_CARRY_FORWARD','USABLE_FRACTION_ASSUMED','ONE_FOR_ONE_UNVERIFIED',
  'ONE_DELIVERY_NO_REORDER','NO_BACKLOG','NO_OTHER_MOVEMENTS_MODELED','OBSERVED_SALES_MAY_BE_CENSORED',
];

export function weeklyLedgerPlan(source,settings) {
  bound(inputs.has(source));
  valid(closed(settings,['usablePercent','pack','safety']) && [0,50,100].includes(settings.usablePercent) &&
    int(settings.pack,1000) && settings.pack > 0 && int(settings.safety,10000));
  const {book,mean,forecast:f} = source;
  const opening = book*settings.usablePercent/100;
  const targets = [null,mean,...(f ? [f.point,f.q50,f.q90] : [])];
  const orders = targets.map((target,i)=>({
    id:ids[i],target,
    amount:target === null ? 0 : weeklyTopUp(opening,
      i === 1 ? Math.ceil(source.trailing*10/13) : Math.ceil(10*target),settings.pack,settings.safety),
  }));
  // The display stress levels describe recorded sales, not uncensored demand.
  const levels = f ? { q10:f.q10,point:f.point,q90:f.q90 } : { history:mean };
  const projected = Object.entries(levels).map(([basis,rate])=>{
    const sales=unit(Math.round(rate*10));
    return { basis,sales,results:score(opening,orders,sales) };
  });
  const signature = {
    version:weeklyLedgerVersion, status:'SIMULATION_ONLY',mode:'AS_OF',realOrders:false,
    forecastTarget:'RECORDED_WEEKLY_SALES', modelVersion:f?.version ?? 'trailing-13.1',
    reference:'NONE', seed:null, sampling:'DETERMINISTIC', period:'WEEK', assumptions:assumption,
    observedSnapshotChecksum:source.snapshot, start:source.date, source, settings:{...settings}, opening,
  };
  const result = {...signature,inputChecksum:evidenceChecksum(signature),orders,projected};
  return sealed(plans,{...result,outputChecksum:evidenceChecksum(result)});
}

// All calls are restricted to the next published close. The observed book is
// retained solely for inspection. It cannot correct the simulated inventory.
export function weeklyLedgerOutcome(reader,s) {
  scope(reader,s);
  const next=shiftDay(s.businessDate,7);
  const base={origin:s.checksum,index:reader.sha256,date:next};
  if (next>reader.summary.last) return sealed(outcomes,{...base,status:'BEYOND_END',sales:null,book:null,
    snapshot:null,record:null,netUnexplained:null});
  const record=reader.product(s.storeId,s.productId,s.channelId,s.businessDate);
  const {state,rows}=replayProduct(reader,record,next,next).next().value;
  bound(state.businessDate===next && state.knownAt===next && state.namespace===s.namespace &&
    rows.every(r=>r.businessDate===next && r.availableAt<=next));
  const sale=rows.filter(r=>r.kind==='Sales');
  const complete=state.conflictStatus==='NONE' && sale.length===1 && sale[0].valueStatus==='OBSERVED' &&
    scaled(state.knownSales) && state.knownSales===sale[0].quantity;
  return sealed(outcomes,{...base,status:complete?'OBSERVED':'UNAVAILABLE',
    sales:complete?state.knownSales:null,book:state.onHand,snapshot:state.checksum,
    record:sale[0]?.sourceRecordReference??null,netUnexplained:state.ledger.unexplainedNetFlow});
}

export function weeklyLedgerReview(plan,outcome) {
  bound(plans.has(plan) && outcomes.has(outcome) && outcome.origin===plan.observedSnapshotChecksum &&
    outcome.index===plan.source.index && outcome.date===shiftDay(plan.source.date,7));
  const result={ version:weeklyLedgerVersion,mode:'POST_REVIEW',status:'RETROSPECTIVE_ONLY',
    simulation:'SIMULATION_ONLY',realOrders:false,planChecksum:plan.outputChecksum,inputChecksum:plan.inputChecksum,
    observedSnapshotChecksum:outcome.origin,outcome,results:outcome.status==='OBSERVED' ?
      score(plan.opening,plan.orders,outcome.sales) : null };
  return freezeEvidence({...result,outputChecksum:evidenceChecksum(result)});
}

export function simulateWeeklyLedger(reader,state,predictions,body,review) {
  try { assertEvidenceData(body); } catch { valid(false); }
  if (review) valid(closed(body,['scenario','snapshot','inputChecksum','outputChecksum']) &&
    digest(body.snapshot) && digest(body.inputChecksum) && digest(body.outputChecksum));
  const scenario=review?body.scenario:body;
  valid(closed(scenario,['mode','assumeBook','snapshot','forecast','settings']) &&
    scenario.mode==='WEEKLY_LEDGER' && scenario.assumeBook===true && digest(scenario.snapshot) &&
    (scenario.forecast===null || closed(scenario.forecast,['index','model']) &&
      digest(scenario.forecast.index) && digest(scenario.forecast.model)));
  bound(scenario.snapshot===state.checksum);
  const source=weeklyLedgerInputs(reader,state,predictions);
  const f=source.forecast;
  bound(f ? scenario.forecast?.index===f.index && scenario.forecast.model===f.model : scenario.forecast===null);
  const plan=weeklyLedgerPlan(source,scenario.settings);
  bound(reader.unchanged());
  if (!review) return plan;
  bound(body.snapshot===source.snapshot && body.inputChecksum===plan.inputChecksum &&
    body.outputChecksum===plan.outputChecksum);
  const result=weeklyLedgerReview(plan,weeklyLedgerOutcome(reader,state));
  bound(reader.unchanged());
  return result;
}
