import test from 'node:test';
import assert from 'node:assert/strict';
import {centroidReview, isShelfObservation, samePlacement, simulationInspection} from '../packages/contracts/shelf_observation.mjs';
import {spatialRegistry} from '../packages/retail_dashboard/spatial_registration.mjs';

const fixture = async()=>({...((await spatialRegistry()).authority),zoneId:'product-low',shelfId:'specialty-shelf',
  productId:'VN-MAT-01',compartmentId:'display',placementId:'test',evidenceStatus:'SYNTHETIC_GEOMETRY'});
const reading={day:'2026-12-01',sourceId:'manual-check',status:'EMPTY_OBSERVED',reference:'synthetic-inspection'};

test('Only scoped observations with explicit evidence can mean empty',async()=>{
  const p=await fixture();
  const row=simulationInspection(p,reading);
  assert.equal(row.visibleObjectCount,null);
  assert.equal(row.shelfAvailability,'EMPTY_OBSERVED');
  assert.ok(isShelfObservation(row) && samePlacement(row,p) && Object.isFrozen(row));
  assert.ok(!isShelfObservation(structuredClone(row)));
  for (const [k,v] of Object.entries({datasetId:'agrishelf',sourceRevision:'new',floorId:'elsewhere',
    sessionId:'later',productId:'other',shelfId:'other',storeId:'elsewhere',mappingVersion:'old'})){
    assert.ok(!samePlacement(row,{...p,[k]:v}));
  }
  for (const patch of [{status:'PARTIALLY_OCCLUDED',visibleCount:0},{status:'AVAILABLE_OBSERVED',visibleCount:0},
    {reference:null},{visibleCount:4},{status:'VERIFIED'},{availableAt:'2026-11-30'},
    {cameraId:reading.sourceId},{authorizationStatus:'VERIFIED'}]){
    assert.throws(()=>simulationInspection(p,{...reading,...patch}));
  }
  assert.throws(()=>simulationInspection({...p,datasetId:'agrishelf'},reading));
  assert.throws(()=>centroidReview({id:'tray-apple',points:[[1,2]]}));
});

test('A missed, stale or obscured view preserves unknown quantity and cannot issue a count',async()=>{
  const p=await fixture();
  for (const status of ['UNKNOWN','NOT_VISIBLE','PARTIALLY_OCCLUDED','FULLY_OCCLUDED','STALE_OBSERVATION']){
    const obs=simulationInspection(p,{...reading,status});
    assert.equal(obs.shelfAvailability,status);
    assert.equal(obs.visibleObjectCount,null);
    assert.equal(obs.estimatedVisibleCount,null);
  }
});
