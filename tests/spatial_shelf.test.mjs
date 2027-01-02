import test from 'node:test';
import assert from 'node:assert/strict';
import {centroidReview, isShelfObservation, samePlacement, simulationInspection,unboundImageReview} from '../packages/contracts/shelf_observation.mjs';
import {imageNote} from '../packages/contracts/shelf_image_note.mjs';
import {spatialRegistry} from '../packages/retail_dashboard/spatial_registration.mjs';

const fixture = async()=>({...((await spatialRegistry()).authority),zoneId:'product-low',shelfId:'specialty-shelf',
  productId:'VN-MAT-01',compartmentId:'display',placementId:'test',evidenceStatus:'SYNTHETIC_GEOMETRY'});
const reading={day:'2026-12-01',sourceId:'manual-check',status:'EMPTY_OBSERVED',reference:'synthetic-inspection'};

test('manual region notes retain nulls and cannot assert an identity, placement, clock or availability',async()=>{
  const source={datasetId:'local-capture',sourceRevision:'1'.repeat(64),sessionId:'test',imageId:'angle1',
    sourceChecksum:'2'.repeat(64),resolution:[640,480],calibrationVersion:'3'.repeat(64),geometryVersion:'4'.repeat(64)};
  const marks={polygon:[[40,40],[150,50],[150,180],[55,120]],entireCompartment:true,
    visibility:'CLEAR',label:'NONE_VISIBLE',count:null};
  const note=imageNote(source,marks);
  const review=unboundImageReview(source,JSON.parse(JSON.stringify(note)));
  assert.ok(isShelfObservation(review)&&!samePlacement(review,await fixture()));
  for(const field of ['visibleObjectCount','productId','shelfId','storeId','cameraId','timestamp','mappingVersion'])
    assert.equal(review[field],null,field);
  assert.equal(review.shelfAvailability,'UNKNOWN');
  assert.equal(unboundImageReview(source,imageNote(source,{...marks,count:0})).visibleObjectCount,0);
  for(const patch of [{visibility:'PARTIAL'},{visibility:'FULL',count:0},{count:1},{entireCompartment:false},
    {label:'NOT_ASSESSED',count:0},{label:'ITEMS_VISIBLE',count:0},{count:-1},{label:'EMPTY_OBSERVED'},
    {polygon:[[0,0],[700,0],[40,50],[5,50]]},{polygon:[[0,0],[50,50],[0,50],[50,0]]}]){
    assert.throws(()=>imageNote(source,{...marks,...patch}));
  }
  for(const patch of [{imageId:'angle2'},{sessionId:'test2'},{sourceRevision:'2'.repeat(64)},
    {sourceChecksum:'3'.repeat(64)},{resolution:[480,640]},{datasetId:'perceive-multiview-retail-tracking'}])
    assert.throws(()=>unboundImageReview({...source,...patch},note),/NOTE_SCOPE/);
  for(const patch of [{productId:'test'},{authorizationStatus:'VERIFIED'},{shelfAvailability:'EMPTY_OBSERVED'}])
    assert.throws(()=>unboundImageReview(source,{...note,...patch}),/NOTE_SCOPE/);
  const visible=imageNote(source,{...marks,label:'ITEMS_VISIBLE',count:2});
  assert.equal(unboundImageReview(source,visible).visibleObjectCount,2);
});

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
