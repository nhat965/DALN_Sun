import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { bindingReadiness } from '../packages/retail_dashboard/spatial_binding.mjs';
import { spatialRegistry,r12Registration } from '../packages/retail_dashboard/spatial_registration.mjs';
import { indexedReplay,projectSpatialReplay,demandScenario } from '../packages/retail_dashboard/spatial_replay.mjs';
import { scenarioData } from '../packages/retail_dashboard/spatial_fixture.mjs';

export async function evaluateSpatial(){
  const registry=await spatialRegistry();
  const plan=await scenarioData();
  const header={schemaVersion:'spatial.experiment.1',sourceMode:'synthetic',releaseState:'RESEARCH_ONLY',
    evidenceStatus:'SIMULATION_ONLY',physicalValidation:'NOT_EVALUATED',storeId:registry.authority.storeId,
    sourceChecksum:plan.checksum,sourceReferences:registry.sourceReferences};
  const publicSources=['agrishelf','set-c','set-d','set-a','freshretailnet','shopmap','site03','pilot'].map(bindingReadiness);
  const cameras=[];
  for(const {cameraId} of registry.geometry.cameras){
    const {checkCount,fitResidualPx,checkResidualPx,inlierRatio,targets}=await r12Registration(cameraId);
    cameras.push({cameraId,checkCount,fitResidualPx,checkResidualPx,inlierRatio,targets});
  }
  const days=[],cases=[],replay=[];
  const open=new Set();
  for(const [index,date] of plan.dates.entries()){
    const snapshot=await indexedReplay(index);
    const copy=await projectSpatialReplay(index);
    assert.equal(copy.checksum,snapshot.checksum);
    for(const workId of open) assert.ok(snapshot.queue.some(q=>q.workItem.workItemId===workId));
    for(const q of snapshot.queue) open.add(q.workItem.workItemId);
    const items=[];
    for(const product of snapshot.products){
      const {sku,inventory:state,placements,locations,bindingStatus}=product;
      assert.ok(placements.every(p=>p.availableAt<=date && p.effectiveFrom<=date && (!p.effectiveTo || p.effectiveTo>date)));
      assert.ok(locations.every(l=>!l.view || l.view.shelfOnHand===null));
      items.push({sku,bindingStatus,storeOnHand:state.onHand,shelves:placements.map(p=>p.shelfId),
        shelfOnHand:locations.flatMap(l=>l.view?[l.view.shelfOnHand]:[])});
      for(const loc of locations){
        if(loc.decision) assert.ok(loc.alert?.decisionReference===loc.decision.decisionId &&
          loc.workItem?.alertReference===loc.alert.alertId && loc.workItem.simulationOnly);
        if(!cases.some(c=>c.reason===loc.reason)) cases.push({date,sku,storeOnHand:state.onHand,
          shelf:loc.placement?.shelfId??null,sourceQuality:state.sourceQuality,reason:loc.reason,conflict:loc.conflict,
          evidence:loc.view?.observations.map(o=>o.observationId)??[],availability:loc.view?.status??null,
          coverage:loc.view?.coverage??null,action:loc.decision?.action??null,workItem:loc.workItem?.workItemId??null});
      }
    }
    days.push({date,items});
    replay.push({date,checksum:snapshot.checksum,openWork:open.size,deterministic:true});
  }
  const late=[];
  for(const index of [7,11]){
    const original=await indexedReplay(index);
    const review=await indexedReplay(index,{knownIndex:index+1,retrospective:true});
    const reason=s=>s.products.find(p=>p.sku==='VN-GAO-01').locations[0].reason;
    assert.notEqual(reason(original),reason(review));
    late.push({asOf:original.date,reviewedAt:review.knownAt,asKnown:reason(original),retrospective:reason(review)});
  }
  const simulation=demandScenario(await indexedReplay(1),'VN-GAO-01',{dailyDemand:4,quantity:6,leadTime:1});
  return {binding:{...header,publicSources,shopMapScope:registry.mapScope,transformChain:registry.transformChain,cameras,days},
    conflict:{...header,cases,replay,late,simulation}};
}

if(import.meta.main){
  const {binding,conflict}=await evaluateSpatial();
  if(process.argv[2]==='--record'){
    for(const [name,body] of [['spatial_binding_results',binding],['spatial_conflict_results',conflict]]){
      await writeFile(new URL('../reports/tasks/spatial_intelligence_digital_twin_v1/'+name+'.json',import.meta.url),
        JSON.stringify(body,null,2)+'\n',{flag:'wx'});
    }
  }
  console.log(JSON.stringify({days:binding.days.length,reasons:conflict.cases.map(c=>c.reason),
    delayed:conflict.late,finalQueue:conflict.replay.at(-1).openWork,release:conflict.releaseState},null,2));
}
