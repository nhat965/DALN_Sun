import test from 'node:test';
import assert from 'node:assert/strict';
import { evidenceChecksum as hash } from '../packages/contracts/evidence_state.mjs';
import { fixtureInventoryObservation } from '../packages/contracts/inventory_observation.mjs';
import { spatialInventoryBinding, evaluateReplayPlacement, buildInventoryBundle } from '../packages/retail_dashboard/spatial_scope.mjs';
import { spatialInventoryBinding as originalBinding } from '../packages/contracts/spatial_inventory.mjs';
import { scenarioData } from '../packages/retail_dashboard/spatial_fixture.mjs';
import { bindingReadiness, bindAtSnapshot, spatialLedger } from '../packages/retail_dashboard/spatial_binding.mjs';
import { buildInventoryBundle as legacyWork, createInventorySession } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { buildSpatialBundle } from '../packages/retail_dashboard/spatial_decision.mjs';
import { indexedReplay, projectSpatialReplay, demandScenario } from '../packages/retail_dashboard/spatial_replay.mjs';

const rice='VN-GAO-01', honey='VN-MAT-01', bread='VN-BANH-01';
const get=(snapshot,sku=rice)=>snapshot.products.find(p=>p.sku===sku);
const loc=async(i,sku)=>get(await indexedReplay(i),sku).locations[0];

test('A partial inspection, edited registry or copied ID cannot issue work via the legacy consumer',async()=>{
  const {registry:{authority}}=await scenarioData();
  const off=get(await indexedReplay(2));
  for(const i of [1,5]){
    const p=get(await indexedReplay(i)), scope=p.placements[0];
    const observation=p.observations.find(o=>o.kind==='ShelfAvailability' && o.quantity===0);
    const signals=[{observation,scope}];
    assert.throws(()=>legacyWork(p.inventory,originalBinding(p.inventory,authority,[scope],signals)));
    const swapped={...p.inventory,snapshotId:off.inventory.snapshotId};
    for(const [input,target] of [[p.inventory,p.inventory],[swapped,off.inventory]]){
      const binding=spatialInventoryBinding(input,authority,[scope],signals);
      assert.equal(binding.status,'UNBOUND');
      assert.throws(()=>buildInventoryBundle(target,binding),{code:'SCOPE_MISMATCH'});
      const diagnostic=evaluateReplayPlacement(input,authority,[scope],signals);
      assert.throws(()=>buildInventoryBundle(target,diagnostic),{code:'SCOPE_MISMATCH'});
    }
    const foreign={floorId:'other-floor',sessionId:'later'};
    const moved={...scope,...foreign};
    for(const evaluate of [spatialInventoryBinding,evaluateReplayPlacement]){
      const binding=evaluate(p.inventory,{...authority,...foreign},[moved],[{observation,scope:moved}]);
      assert.equal(binding.status,'UNBOUND');
    }
  }
  assert.equal((await loc(5)).reason,'SHELF_SOURCE_CONFLICT');
  assert.notEqual((await loc(2)).reason,'SHELF_STOCK_CONFLICT');
});

test('One store balance, three placements, two products on a shelf and one scoped conflict',async()=>{
  const snapshot=await indexedReplay(1), item=get(snapshot);
  assert.equal(snapshot.releaseState,'RESEARCH_ONLY');
  assert.equal(snapshot.evidenceStatus,'SIMULATION_ONLY');
  assert.equal(item.inventory.onHand,20);
  assert.equal(item.placements.length,3);
  assert.deepEqual(item.locations.map(l=>l.view.shelfOnHand),[null,null,null]);
  const [empty,present,unseen]=item.locations;
  assert.equal(empty.view.status,'EMPTY_OBSERVED');
  assert.equal(empty.reason,'SHELF_STOCK_CONFLICT');
  assert.equal(present.view.visibleObjectCount,3);
  assert.equal(present.placement.shelfId,get(snapshot,bread).placements[0].shelfId);
  assert.equal(present.decision,null);
  assert.equal(unseen.view.status,'UNKNOWN');
  assert.equal(unseen.view.visibleObjectCount,null);
  assert.equal(empty.workItem.shelfId,empty.placement.shelfId);
  assert.equal(empty.workItem.alertReference,empty.alert.alertId);
  assert.equal(empty.alert.decisionReference,empty.decision.decisionId);
  assert.ok(empty.decision.evidenceReferences.includes(empty.view.observations[0].observationId));
  const unrelated=item.observations.find(o=>o.shelfId===present.placement.shelfId);
  assert.ok(item.inventory.evidenceReferences.includes(unrelated.observationId));
  assert.ok(!empty.decision.evidenceReferences.includes(unrelated.observationId));
  assert.ok(empty.workItem.simulationOnly && empty.decision.blockedBy.includes('NO_PURCHASE_AUTHORITY'));
  assert.deepEqual(empty.decision.stateReference,item.inventory.snapshotId);
});

test('Other direction, both zero, occluded, stale balance and conflicting inputs remain distinct',async()=>{
  const reverse=await loc(6);
  assert.equal(reverse.reason,'VISIBLE_WITH_ZERO_BALANCE');
  assert.equal(reverse.view.visibleObjectCount,1);
  assert.equal(reverse.decision.action,'RECONCILE_STORE_BALANCE');
  assert.equal((await loc(0,honey)).reason,'BOTH_EMPTY');
  assert.equal((await loc(3)).view.status,'FULLY_OCCLUDED');
  assert.equal((await loc(8,honey)).view.status,'PARTIALLY_OCCLUDED');
  const stale=get(await indexedReplay(4));
  assert.equal(stale.inventory.onHand,null);
  assert.equal(stale.inventory.sourceQuality,'STALE');
  assert.equal(stale.locations[0].reason,'STALE_INVENTORY');
  const both=await loc(5);
  assert.equal(both.reason,'SHELF_SOURCE_CONFLICT');
  assert.equal(both.view.status,'UNKNOWN');
  assert.equal(both.view.observations.length,2);
  assert.equal(both.view.visibleObjectCount,null);
  assert.equal((await loc(12,honey)).reason,'INVENTORY_SOURCE_CONFLICT');
  assert.equal(get(await indexedReplay(12),honey).inventory.onHand,null);
  assert.equal((await loc(13)).reason,'CHECK_CANDIDATE');
  assert.equal((await loc(13,bread)).view.status,'EMPTY_CANDIDATE');
});

test('An unavailable camera preserves the previous reading and open work, never emits fresh shelf flags',async()=>{
  const before=await loc(1), off=await indexedReplay(2), current=get(off).locations[0];
  assert.deepEqual(off.disconnected,['synthetic-camera-b']);
  assert.equal(current.view.coverage,'CAMERA_OFFLINE');
  assert.equal(current.view.status,'NOT_VISIBLE');
  assert.equal(current.view.lastObservation.availability,'EMPTY_OBSERVED');
  assert.equal(current.view.lastObservation.timestamp,'2026-12-02');
  assert.equal(current.view.visibleObjectCount,null);
  assert.equal(current.view.observations.length,0);
  assert.equal(get(off).inventory.shelfSignals,undefined);
  for (const i of [2,3,8,13]){
    const snapshot=await indexedReplay(i);
    assert.ok(snapshot.queue.some(e=>e.workItem.workItemId===before.workItem.workItemId &&
      e.workItem.shelfId===before.placement.shelfId && e.workItem.status==='OPEN'));
  }
});

test('Bitemporal replay hides late signals, quarantines stale versions and resolves half-open moves',async()=>{
  const known=await indexedReplay(7);
  assert.equal(get(known).locations[0].view.status,'STALE_OBSERVATION');
  await assert.rejects(indexedReplay(7,{knownIndex:8}),/REVIEW_REQUIRED/);
  await assert.rejects(indexedReplay(7,{retrospective:true}),/REVIEW_REQUIRED/);
  const review=await indexedReplay(7,{knownIndex:8,retrospective:true});
  const late=get(review).locations[0];
  assert.equal(late.reason,'SHELF_STOCK_CONFLICT');
  assert.equal(late.view.observations[0].availableAt,review.knownAt);
  const lateCase=review.queue.find(q=>q.latestDecision===late.decision.decisionId);
  assert.equal(lateCase.lastRaised,review.knownAt);
  assert.equal(lateCase.affectedDay,review.date);
  assert.equal(lateCase.active,true);
  assert.ok(!JSON.stringify(known).includes(late.view.observations[0].observationId));
  assert.equal(get(known).placements[0].effectiveTo,'2026-12-09');
  const moved=await loc(8);
  assert.equal(moved.placement.shelfId,'featured-display');
  assert.equal(moved.view.lastObservation,null);
  assert.equal((await loc(9)).reason,'UNAUTHORIZED_PLACEMENT');
  assert.ok((await loc(9)).decision.sourceManifestReferences.includes((await scenarioData()).checksum));
  assert.ok((await loc(9)).decision.sourceManifestReferences.some(id=>id.startsWith('placement-')));
  assert.equal(get(await indexedReplay(9)).inventory.shelfSignals,undefined);
  assert.equal(get(await indexedReplay(10)).bindingStatus,'UNBOUND');
  assert.equal(get(await indexedReplay(11)).placements.length,0);
  assert.equal(get(await indexedReplay(11,{knownIndex:12,retrospective:true})).placements.length,1);
  assert.equal((await loc(12)).reason,'PLACEMENT_CONFLICT');
  assert.equal(get(await indexedReplay(12)).bindingStatus,'HOLD_FOR_REVIEW');
  assert.equal(get(await indexedReplay(4),bread).bindingReason,'PLACEMENT_EXPIRED');
  assert.equal((await projectSpatialReplay(7)).checksum,known.checksum);
  assert.deepEqual((await projectSpatialReplay(7)).queue,known.queue);
});

test('No caller-provided authority, assessment, foreign IDs, state reissue or image-only association',async()=>{
  const {products,registry}=await scenarioData();
  const product=products.find(p=>p.sku===rice);
  assert.throws(()=>spatialLedger(structuredClone(product)),/SCENARIO_SCOPE/);
  const issue=spatialLedger(product);
  await assert.rejects(issue(1),/SCENARIO_ORDER/);
  await issue(0);
  const {state,input}=await issue(1);
  const missingPrior=createInventorySession(product.partition).step(input.day,input.rows);
  assert.throws(()=>bindAtSnapshot(missingPrior,input),/LEDGER_LINEAGE/);
  assert.throws(()=>bindAtSnapshot(state,{...input,authority:{...input.authority,status:'VERIFIED'}}),/SNAPSHOT_SCOPE/);
  const altered=input.rows.map(r=>r.kind==='InventorySnapshot'?fixtureInventoryObservation(product.partition,{
    businessDate:input.day,kind:r.kind,quantity:0,line:2,sourceId:r.sourceId}):r);
  const forged=createInventorySession(product.partition).step(input.day,altered);
  assert.throws(()=>bindAtSnapshot(forged,input),/BALANCE_MISMATCH/);
  const actual=bindAtSnapshot(state,input);
  const diagnostic=evaluateReplayPlacement(state,input.authority,input.current);
  assert.equal(diagnostic.status,'BOUND_SYNTHETIC');
  assert.throws(()=>legacyWork(state,diagnostic),{code:'SCOPE_MISMATCH'});
  await assert.rejects(buildSpatialBundle({...actual.assessments[0],reason:'CONSISTENT'}),/Unverified/);
  for (const other of [{storeId:'other'},{datasetId:'set-c'},{channelId:'pickup'},{productId:honey},
    {calibrationVersion:'old'},{mappingVersion:'old'},{geometryVersion:'old'},{sessionId:'previous'}]){
    const foreign={...input.current[0],...other};
    assert.equal(spatialInventoryBinding(state,registry.authority,[foreign]).status,'UNBOUND');
  }
  for (const id of ['agrishelf','set-c','set-d','freshretailnet','site03','pilot']){
    const q=bindingReadiness(id);
    assert.equal(q.status,'UNBOUND');
    assert.equal(q.placements.length,0);
  }
  assert.throws(()=>bindingReadiness('VERIFIED'),/BINDING_SOURCE/);
});

test('Replenishment only works on current, validated and immutable ledger projections',async()=>{
  const current=await indexedReplay(1);
  assert.throws(()=>demandScenario(current,rice,{leadTime:0}),/SCENARIO_VALUES/);
  const before=hash(current);
  const r=demandScenario(current,rice,{quantity:10,dailyDemand:4,leadTime:1});
  assert.equal(r.status,'SIMULATION_ONLY');
  assert.equal(r.snapshotChecksum,get(current).inventory.checksum);
  assert.equal(hash(current),before);
  assert.equal(demandScenario(await indexedReplay(4),rice).status,'BLOCKED_EVIDENCE');
  const review=await indexedReplay(7,{retrospective:true,knownIndex:8});
  assert.throws(()=>demandScenario(review,rice),/SPATIAL_SNAPSHOT/);
  assert.throws(()=>demandScenario(structuredClone(current),rice),/SPATIAL_SNAPSHOT/);
});

test('Reissued sale or receipt preserving IDs cannot acquire authority from the matching snapshot',async()=>{
  const product=(await scenarioData()).products.find(p=>p.sku===honey);
  const {input,state}=await spatialLedger(product)(0);
  for(const kind of ['Sales','StockReceipt']){
    const rows=input.rows.map(r=>r.kind===kind?fixtureInventoryObservation(product.partition,
      {businessDate:input.day,kind,quantity:r.quantity+100,line:r.lineage.row,sourceId:r.sourceId}):r);
    const forged=createInventorySession(product.partition).step(input.day,rows);
    assert.deepEqual(forged.evidenceReferences,state.evidenceReferences);
    assert.notEqual(forged.checksum,state.checksum);
    assert.throws(()=>bindAtSnapshot(forged,input),/LEDGER_LINEAGE/);
  }
});
