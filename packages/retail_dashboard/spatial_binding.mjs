// A position is an effective-dated relation, never a second inventory balance.
import { evidenceChecksum as hash, freezeEvidence } from '../contracts/evidence_state.mjs';
import { samePlacement } from '../contracts/shelf_observation.mjs';
import { spatialInventoryBinding } from '../contracts/spatial_inventory.mjs';
import { verifiedInventory } from './inventory_ledger.mjs';
import { createInventorySession } from './evidence_state_reducer.mjs';
import { isScenarioProduct, scenarioData } from './spatial_fixture.mjs';
import { check } from '../shopmap/geometry.mjs';

const active=(p,day)=>p.effectiveFrom<=day && (p.effectiveTo===null || day<p.effectiveTo);
const sealed=new WeakMap(), assessments=new WeakSet();
export const verifiedSpatialAssessment=a=>assessments.has(a);

export function bindingReadiness(source){
  // This read-only public matrix cannot issue an approval or accept a caller-supplied manifest.
  const known=['agrishelf','set-a','set-c','set-d','freshretailnet','test-shop','site03','shopmap','pilot'];
  check(known.includes(source),'BINDING_SOURCE');
  const map=['site03','shopmap'].includes(source);
  return {source,status:'UNBOUND',review:map?'RECONSTRUCTED_REVIEW_ONLY':null,
    evidenceStatus:map?'MAP_ONLY':'BLOCKED_EVIDENCE',physicalValidation:'NOT_EVALUATED',
    reason:map?'MAP_ONLY':'NO_SAME_STORE_AUTHORITY',placements:[]};
}

async function spatialInputs(product,index,knownIndex){
  const {registry,dates,outages,checksum}=await scenarioData();
  const a=registry.authority, day=dates[index], known=dates[knownIndex];
  check(isScenarioProduct(product) && Number.isInteger(index) && Number.isInteger(knownIndex) &&
    day && known && known>=day,'SCENARIO_SCOPE');
  const published=product.mappings.filter(p=>p.availableAt<=known);
  const current=published.filter(p=>active(p,day));
  const disconnected=outages.filter(e=>e.businessDate===day).map(e=>e.cameraId);
  const signals=product.checks.filter(({scope:p,inspection:o})=>
    o.timestamp===day && o.availableAt<=known && current.includes(p) && samePlacement(o,p) &&
    p.geometryVersion===a.geometryVersion && p.mappingVersion===a.mappingVersion &&
    p.calibrationVersion===a.calibrationVersion && !disconnected.includes(o.cameraId));
  // A contradictory placement is not allowed to contribute even a binary flag to the SKU ledger.
  const consistent=new Set(current.map(p=>p.placementId)).size===current.length;
  const allowed=consistent?signals:[];
  const rows=[...product.rows[index],...allowed.flatMap(r=>r.observation?[r.observation]:[])];
  const input=freezeEvidence({product,day,known,authority:a,current,published,signals:allowed,disconnected,
    rows,cameras:registry.geometry.cameras,checksum});
  return input;
}

// A matching observation ID does not prove a matching quantity. Issue the input and state as
// one capability from a private sequential ledger, including all preceding business periods.
export function spatialLedger(product){
  check(isScenarioProduct(product),'SCENARIO_SCOPE');
  const session=createInventorySession(product.partition);
  let expected=0, closed=false;
  return async (index,knownIndex=index)=>{
    check(!closed && index===expected,'SCENARIO_ORDER');
    closed=true;
    const input=await spatialInputs(product,index,knownIndex);
    const state=session.step(input.day,input.rows,input.known);
    sealed.set(input,state);
    expected++;
    closed=index!==knownIndex;
    return {input,state};
  };
}

function explainMissingBinding(input,reason){
  if(reason!=='NO_ACTIVE_PLACEMENT') return reason;
  // Never consult unpublished rows when explaining a missing placement.
  return input.published.some(p=>p.effectiveTo!==null && p.effectiveTo<=input.day)?'PLACEMENT_EXPIRED':'NO_ACTIVE_PLACEMENT';
}

function lastObservation(input,placement){
  const records=input.product.checks.filter(({inspection:o,scope})=>scope===placement &&
    o.timestamp<input.day && o.availableAt<=input.known && samePlacement(o,placement) &&
    ['EMPTY_OBSERVED','AVAILABLE_OBSERVED'].includes(o.shelfAvailability)).map(r=>r.inspection)
    .sort((a,b)=>b.timestamp.localeCompare(a.timestamp) || a.observationId.localeCompare(b.observationId));
  if(!records.length) return null;
  const latest=records.filter(o=>o.timestamp===records[0].timestamp);
  return {timestamp:latest[0].timestamp,sourceIds:latest.map(o=>o.sourceId),
    availability:new Set(latest.map(o=>o.shelfAvailability)).size===1?latest[0].shelfAvailability:'DISPUTED',
    references:latest.map(o=>o.observationId)};
}

function availability(input,placement,support,binding){
  const observations=support.map(r=>r.inspection);
  const last=lastObservation(input,placement);
  const candidates=input.cameras.filter(c=>c.targets.some(t=>t.shelfId===placement.shelfId &&
    t.face.projection==='VISIBLE_CANDIDATE')).map(c=>c.cameraId);
  const offline=candidates.filter(id=>input.disconnected.includes(id));
  let status, coverage='UNOBSERVED';
  if(binding.reason==='SHELF_SOURCE_CONFLICT'){
    status='UNKNOWN'; coverage='DISPUTED';
  }else if(observations.length){
    const fresh=observations.filter(o=>['AVAILABLE_OBSERVED','EMPTY_OBSERVED'].includes(o.shelfAvailability));
    status=fresh[0]?.shelfAvailability??observations[0].shelfAvailability;
    coverage=fresh.length?'OBSERVED':status.includes('OCCLUDED')?'OBSCURED':'LIMITED';
  }else if(candidates.length && offline.length===candidates.length){
    status='NOT_VISIBLE'; coverage='CAMERA_OFFLINE';
  }else if(last){
    status='STALE_OBSERVATION'; coverage='STALE';
  }else status='UNKNOWN';
  const reported=new Set(observations.map(o=>o.visibleObjectCount).filter(n=>n!==null));
  return {status,coverage,candidates,offline,lastObservation:last,observations,
    lastObservedAt:observations.length?input.day:last?.timestamp??null,
    visibleObjectCount:coverage==='OBSERVED' && reported.size===1?[...reported][0]:null,
    shelfOnHand:null,confidence:null,availabilitySource:'SYNTHETIC_ONLY'};
}

function classify(state,view){
  if(view.coverage==='DISPUTED') return 'SHELF_SOURCE_CONFLICT';
  if(state.conflictStatus!=='NONE') return 'INVENTORY_SOURCE_CONFLICT';
  if(view.coverage==='CAMERA_OFFLINE') return 'CAMERA_OFFLINE';
  if(view.coverage==='OBSCURED') return 'OCCLUDED';
  if(view.coverage==='STALE') return 'STALE_OBSERVATION';
  if(view.coverage==='UNOBSERVED') return 'NO_OBSERVATION';
  if(view.coverage==='LIMITED') return 'CHECK_CANDIDATE';
  if(state.sourceQuality==='STALE') return 'STALE_INVENTORY';
  if(state.onHand===null || state.onHand<0) return 'UNKNOWN_INVENTORY';
  if(view.status==='EMPTY_OBSERVED') return state.onHand>0?'SHELF_STOCK_CONFLICT':'BOTH_EMPTY';
  if(view.status==='AVAILABLE_OBSERVED' && state.onHand===0) return 'VISIBLE_WITH_ZERO_BALANCE';
  return 'CONSISTENT';
}

function record(state,input,binding,placement,view,reason){
  const published=placement?[placement]:input.current.length?input.current:input.published.filter(p=>
    p.effectiveTo!==null && p.effectiveTo<=input.day);
  const scopedLedgerReferences=input.rows.filter(row=>row.kind!=='ShelfAvailability' ||
    input.signals.some(r=>r.scope===placement && r.observation===row)).map(row=>row.observationId).sort();
  const entry=freezeEvidence({state,binding,placement,view,reason,
    scopedLedgerReferences,
    sourceReferences:[...new Set([input.authority.manifestChecksum,input.checksum,
      ...published.flatMap(p=>p.sourceReferences)])],
    assessmentId:hash([state.snapshotId,reason,placement,view,binding.bindingId??null])});
  assessments.add(entry);
  return entry;
}

export function bindAtSnapshot(state,input){
  check(sealed.has(input) && verifiedInventory(state) && state.datasetId==='synthetic' && state.mode==='SIMULATION' &&
    state.businessDate===input.day && state.knownAt===input.known && state.namespace===input.product.partition.namespace &&
    hash(state.evidenceReferences.toSorted())===hash(input.rows.map(r=>r.observationId).sort()) &&
    hash(state.shelfSignals?.toSorted()??[])===hash(input.signals.flatMap(r=>r.observation?[r.observation.checksum]:[]).sort()),
    'SNAPSHOT_SCOPE');
  const balances=new Set(input.rows.filter(r=>r.kind==='InventorySnapshot').map(r=>r.quantity));
  check(state.onHand===(balances.size===1?[...balances][0]:null),'BALANCE_MISMATCH');
  check(sealed.get(input)===state,'LEDGER_LINEAGE');
  const {authority,current,signals}=input;
  // First resolve mapping authority and overlaps across all shelves, before evaluating each shelf separately.
  const relation=spatialInventoryBinding(state,authority,current);
  if(relation.status!=='BOUND_SYNTHETIC'){
    const reason=explainMissingBinding(input,relation.reason);
    const assessment=record(state,input,relation,null,null,reason);
    return {status:relation.status,reason,assessments:[assessment],placements:[]};
  }
  const values=relation.placements.map(({placementId})=>{
    const placement=current.find(p=>p.placementId===placementId);
    const matches=signals.filter(r=>r.scope===placement);
    const binding=spatialInventoryBinding(state,authority,[placement],matches.filter(r=>r.observation));
    const view=availability(input,placement,matches,binding);
    const reason=classify(state,view);
    check(binding.reason==='SHELF_SOURCE_CONFLICT' || binding.placements.length===1 &&
      binding.placements[0].conflict===(reason==='SHELF_STOCK_CONFLICT'),'BINDING_SIGNAL_MISMATCH');
    return record(state,input,binding,placement,view,reason);
  });
  return {status:relation.status,reason:null,assessments:values,placements:values.map(r=>r.placement)};
}
