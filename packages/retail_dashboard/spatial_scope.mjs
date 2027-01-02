// Inventory v1 pins its binding and engine by file digest. Reuse both, but never
// forward a diagnostic placement to an inventory work issuer or export its token.
import {spatialInventoryBinding as bind} from '../contracts/spatial_inventory.mjs';
import {assertEvidenceData,evidenceChecksum,freezeEvidence} from '../contracts/evidence_state.mjs';
import {checkInventory} from '../contracts/inventory_observation.mjs';
import {buildInventoryBundle as closeDay} from './evidence_state_engine.mjs';
import {verifiedInventory} from './inventory_ledger.mjs';

const closing=new WeakMap();
// Complete ledger, registry, mappings and signals in the two fixed close-of-day
// exercises. Neither an edited registry nor a subset of today's inspections qualifies.
const closingInputs=new Set([
  '656305f69c0fe00551ee1b0d6b5d7a541255636acc2a695acc83683a47e9bbe1',
  '2d720204308036910a75627b3240665f412826ad2dc28d6080fb0139336b2cea',
  '537cc6c814d4cbb860d84df4287149218b206b023b07fa061d624712b35e35a8',
  '741aaf4a4a3889fd0c96e0ffa082b13ab73d47e9e80f3b7b693c0cbbb5cc5523',
]);
const registry='dda7ac8c9b07252901f5a5822e8213e6c8d19ccd6b34152291b3fa8837641b48';

function blocked(state,reason){
  return freezeEvidence({...bind(state),reason});
}

export function evaluateReplayPlacement(state,authority,mappings,signals=[]){
  assertEvidenceData(signals);
  if(!verifiedInventory(state)||!authority||evidenceChecksum(authority)!==registry)
    return blocked(state,'UNAUTHORIZED_GEOMETRY');
  // Strip the object-identity capability. Only bindAtSnapshot can turn this
  // read-only result into a verified assessment for the spatial work queue.
  return freezeEvidence({...bind(state,authority,mappings,signals)});
}

export function spatialInventoryBinding(state,authority=null,mappings=[],signals=[]){
  assertEvidenceData(signals);
  if(!verifiedInventory(state)||state.storeId==='r12-synthetic-store'&&
      !closingInputs.has(evidenceChecksum([state,authority,mappings,signals])))
    return blocked(state,'REQUIRE_SPATIAL_LEDGER');
  const native=bind(state,authority,mappings,signals);
  const result=freezeEvidence({...native});
  if(result.status==='BOUND_SYNTHETIC')closing.set(result,{state,native});
  return result;
}

export function buildInventoryBundle(state,binding,score){
  if(binding==null)return closeDay(state,binding,score);
  const receipt=closing.get(binding);
  checkInventory(receipt && receipt.state===state,'SCOPE_MISMATCH');
  return closeDay(state,receipt.native,score);
}
