// Deterministic, read-only spatial projection of Inventory Ledger and Evidence State Engine.
import { evidenceChecksum as hash, evidenceId, freezeEvidence } from '../contracts/evidence_state.mjs';
import { check } from '../shopmap/geometry.mjs';
import { buildSpatialBundle } from './spatial_decision.mjs';
import { planningAvailability, simulateReplenishment } from './inventory_simulation.mjs';
import { spatialLedger, bindAtSnapshot } from './spatial_binding.mjs';
import { scenarioData } from './spatial_fixture.mjs';

const cache=new Map();
const conflicts=new Set(['SHELF_STOCK_CONFLICT','VISIBLE_WITH_ZERO_BALANCE','SHELF_SOURCE_CONFLICT',
  'INVENTORY_SOURCE_CONFLICT','PLACEMENT_CONFLICT','UNAUTHORIZED_PLACEMENT']);
// Retain original ledger capabilities privately for isolated planning. Neither the
// response nor a copied snapshot can be used to re-issue a legacy decision.
const consumed=new WeakMap();

export function demandScenario(snapshot,sku,{quantity=6,dailyDemand=1,leadTime=1}={}){
  check(consumed.has(snapshot) && !snapshot.retrospective,'SPATIAL_SNAPSHOT');
  const target=snapshot.products.find(p=>p.sku===sku);
  check(target && Number.isInteger(quantity) && quantity>=1 && quantity<=100 && Number.isInteger(leadTime) &&
    leadTime>=1 && leadTime<=7 && Number.isInteger(dailyDemand) && dailyDemand>=0 && dailyDemand<=20,'SCENARIO_VALUES');
  const detail={state:consumed.get(snapshot).get(sku),history:target.history};
  if(!planningAvailability(detail).allowed) return {status:'BLOCKED_EVIDENCE',reason:'NEED_FRESH_BALANCE'};
  const result=simulateReplenishment(detail,{days:7,policy:'fixed',dailyDemand,quantity,leadTime,scenarios:['S0','S3']});
  return {status:result.status,evidenceStatus:'SIMULATION_ONLY',snapshotId:detail.state.snapshotId,
    snapshotChecksum:detail.state.checksum,outputChecksum:result.outputChecksum,productId:sku,
    assumptions:result.configuration,runs:result.scenarios.map(r=>({id:r.id,lead:r.openingOrder.lead,
      endingStock:r.firstSample.endingStock,unmet:r.firstSample.lostDemandUnits}))};
}

async function point(product,session,index,known){
  const {input,state}=await session(index,known);
  const binding=bindAtSnapshot(state,input);
  const locations=[];
  for(const assessment of binding.assessments){
    const {placement,view,reason,binding:link,assessmentId}=assessment;
    const work=await buildSpatialBundle(assessment);
    locations.push({placement,view,reason,conflict:conflicts.has(reason),assessmentId,
      status:link.status,bindingId:link.bindingId??null,...work});
  }
  return {sku:product.sku,name:product.name,inventory:state,observations:input.rows,
    bindingStatus:binding.status,bindingReason:binding.reason,placements:binding.placements,locations};
}

function appendCases(items,products,day){
  for(const location of products.flatMap(p=>p.locations)){
    if(!location.workItem) continue;
    const {workItem,alert,decision}=location;
    const key=decision.caseReference;
    const old=items.get(key);
    // Keep the first work identity. No implicit completion from a new reading or a camera outage.
    items.set(key,{workItem:old?.workItem??workItem,alert:old?.alert??alert,decision:old?.decision??decision,
      opened:old?.opened??decision.createdEventTime,lastRaised:decision.createdEventTime,
      ...(decision.retrospective?{affectedDay:day}:{}),
      latestDecision:decision.decisionId,occurrences:(old?.occurrences??0)+1});
  }
}

function mark(day,products,outages,previous){
  const active=products.flatMap(p=>p.locations);
  const flagged=active.filter(loc=>loc.conflict);
  const change=products.some((p,i)=>hash(p.placements)!==hash(previous?.[i]?.placements??[]));
  const kind=[];
  if(!previous) kind.push('GEOMETRY');
  if(change) kind.push('PLACEMENT');
  if(active.some(l=>l.view?.observations.length)) kind.push('OBSERVATION');
  if(outages.length) kind.push('CAMERA_OFFLINE');
  if(flagged.length) kind.push('CONFLICT');
  if(active.some(l=>l.alert)) kind.push('ALERT');
  return {day,kind,conflictCount:flagged.length,affectedShelves:flagged.flatMap(l=>l.placement?[l.placement.shelfId]:[])};
}

export async function projectSpatialReplay(index,{knownIndex=index,retrospective=false}={}){
  const {registry,dates,products:inputs,outages,checksum}=await scenarioData();
  check(Number.isInteger(index) && Number.isInteger(knownIndex) && typeof retrospective==='boolean' &&
    index>=0 && index<=knownIndex && knownIndex<dates.length && retrospective===(knownIndex>index),'REVIEW_REQUIRED');
  const sessions=inputs.map(spatialLedger);
  const open=new Map(),timeline=[],history=inputs.map(()=>[]);
  let products, disconnected;
  for(let i=0;i<=index;i++){
    // Prior days retain their original knowledge. Late arrivals amend the selected day only in explicit review.
    const k=i===index?knownIndex:i;
    const current=await Promise.all(inputs.map((product,j)=>point(product,sessions[j],i,k)));
    for(const [j,p] of current.entries()){
      const state=p.inventory;
      history[j].push({day:dates[i],stock:state.onHand,sales:state.knownSales,issues:state.issues,
        status:state.inventoryStatus,snapshotId:state.snapshotId,knownAt:state.knownAt,
        locations:p.locations.map(l=>({shelfId:l.placement?.shelfId??null,status:l.view?.status??'UNKNOWN',reason:l.reason}))});
    }
    disconnected=outages.filter(r=>r.businessDate===dates[i]).map(r=>r.cameraId);
    appendCases(open,current,dates[i]);
    timeline.push(mark(dates[i],current,disconnected,products));
    products=current;
  }
  const queue=[...open.values()].map(r=>({...r,active:(r.affectedDay??r.lastRaised)===dates[index]}));
  const a=registry.authority;
  const body={schemaVersion:'spatial.snapshot.1',sourceMode:'synthetic',datasetId:a.datasetId,
    sourceRevision:a.sourceRevision,storeId:a.storeId,sessionId:a.sessionId,floorId:a.floorId,geometryVersion:a.geometryVersion,
    calibrationVersion:a.calibrationVersion,mappingVersion:a.mappingVersion,coordinateFrame:a.coordinateFrame,
    releaseState:'RESEARCH_ONLY',evidenceStatus:'SIMULATION_ONLY',physicalValidation:'NOT_EVALUATED',
    clockDomain:'SYNTHETIC_BUSINESS_DAY',sourceReferences:[checksum,...registry.sourceReferences],
    index,totalDays:dates.length,firstDay:dates[0],date:dates[index],timestamp:dates[index],knownAt:dates[knownIndex],
    retrospective,knowledgeMode:retrospective?'REVIEW':'AS_KNOWN',disconnected,timeline,
    products:products.map((p,j)=>({...p,inventory:{...p.inventory},observations:p.observations.map(o=>({...o})),
      history:history[j]})),queue,
    qualityFlags:['SYNTHETIC_ONLY','NO_PURCHASE_AUTHORITY','NO_PHYSICAL_VALIDATION',
      ...(retrospective?['RETROSPECTIVE']:[]),...(disconnected.length?['DEGRADED_COVERAGE']:[])],
    freshness:{inventory:products.map(p=>({sku:p.sku,status:p.inventory.sourceQuality,asOf:p.inventory.lastObservation})),
      cameras:disconnected.length?'DEGRADED':'SIMULATED'}};
  const result=freezeEvidence({...body,snapshotId:evidenceId('spatial',body),checksum:hash(body)});
  consumed.set(result,new Map(products.map(p=>[p.sku,p.inventory])));
  return result;
}

export async function indexedReplay(index,options={}){
  const {checksum,registry}=await scenarioData();
  const {knownIndex=index,retrospective=false}=options;
  check(Number.isInteger(index) && Number.isInteger(knownIndex) && typeof retrospective==='boolean','SPATIAL_QUERY');
  const key=hash([checksum,registry.authority.manifestChecksum,registry.mapScope.mapChecksum,index,knownIndex,retrospective]);
  if(cache.has(key)) return cache.get(key);
  const promise=projectSpatialReplay(index,{knownIndex,retrospective});
  cache.set(key,promise);
  if(cache.size>32) cache.delete(cache.keys().next().value);
  try {return await promise;} catch (error) {cache.delete(key);throw error;}
}
