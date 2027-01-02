import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, linkSync, writeFileSync, readFileSync, rmSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createPilotKit, reviewPilotKit } from '../scripts/spatial_pilot.mjs';
import { assessCollection, validatePlan } from '../packages/retail_dashboard/spatial_pilot.mjs';
import { planTemplate, sheets, headerOf, blankManifest } from '../packages/dataset_manifest/spatial_pilot.mjs';
import { createSpatialApi, spatialBase } from '../packages/retail_dashboard/spatial_api.mjs';

test('external blank kit never issues evidence, reads rows, or overwrites an existing location',t=>{
  const out=mkdtempSync(join(tmpdir(),'ss-collect-'));
  t.after(()=>rmSync(out,{recursive:true,force:true}));
  const folder=join(out,'pilot');
  const result=createPilotKit(folder);
  assert.equal(result.sheets,13);
  assert.throws(()=>createPilotKit(folder),{code:'EEXIST'});
  assert.equal(existsSync(join(folder,'authorization','ownerApproval.json')),false);
  const manifest=JSON.parse(readFileSync(join(folder,'store_manifest.json')));
  assert.equal(manifest.scope.classification,null);
  assert.equal(manifest.clockEvidence.physicalClockVerified,null);
  assert.equal(manifest.deidentification.status,null);
  assert.equal(manifest.independentEvidence.modelOutputAllowed,null);
  const guide=readFileSync(join(folder,'README.md'),'utf8');
  for(const s of sheets){
    assert.equal(readFileSync(join(folder,s.file),'utf8'),headerOf(s));
    assert.ok(guide.includes(s.file));
    assert.equal(new Set(s.columns.map(c=>c.key)).size,s.columns.length);
    assert.ok(s.columns.every(c=>c.type && c.hint && c.example!==undefined));
  }
  // Metadata inspection still works with no sales rows, no camera and a missing CSV.
  unlinkSync(join(folder,'sales/sales_aggregates.csv'));
  const r=reviewPilotKit(folder);
  assert.equal(r.privateRowsRead,0);
  assert.equal(r.gate.materialized,false);
  assert.ok(r.gate.blockers.includes('OWNER_APPROVAL_REQUIRED'));
  assert.equal(r.scaleVerified,false);
  assert.equal(r.gate.status,'BLOCKED');
  for(const name of ['scale','commerce'])assert.equal(r.checklist.find(c=>c.id===name).state,'UNKNOWN');
  assert.equal(JSON.stringify(r).includes(folder),false);
  const plan=join(folder,'capture_plan.json');
  linkSync(plan,join(out,'duplicate'));
  assert.throws(()=>reviewPilotKit(folder),/PILOT_INPUT/);
  unlinkSync(join(out,'duplicate'));
  writeFileSync(plan,' '.repeat(32_769));
  assert.throws(()=>reviewPilotKit(folder),/PILOT_INPUT/);
});

test('declared counts and coincident IDs only provide advice, never an authorization or a metric measurement',()=>{
  const plan={...planTemplate,storeId:'S1',floorId:'F1',clockId:'UTC',geometryVersion:'G1',imageCount:20,
    distinctImageCount:18,registeredImageCount:12,metricReferences:2,checkReferences:2,
    shelfCount:5,skuCount:35,mappedSkuCount:35,posDays:42,inventoryDays:45,
    zones:[{zoneId:'entrance',images:4,linkedViews:3},{zoneId:'shelves',images:2,linkedViews:1}]};
  const manifest=blankManifest();
  for(const key of ['storeId','floorId','geometryVersion','clockId'])manifest.scope[key]=plan[key];
  const result=assessCollection(plan,manifest);
  assert.deepEqual(result.zoneNeeds,['shelves']);
  assert.equal(result.scopeStatus,'DECLARED_SCOPE_MATCH');
  assert.equal(result.checklist.find(c=>c.id==='intake').state,'TARGET_MET');
  assert.equal(result.checklist.find(c=>c.id==='scale').state,'REVIEW');
  assert.equal(result.cameraUseAllowed||result.inventoryJoinAllowed||result.approvalIssued,false);
  assert.equal(result.binding,'UNBOUND');
  for(const invalid of [{zones:[...plan.zones,plan.zones[0]]},{imageCount:17},{mappedSkuCount:40},
      {imageCount:-1},{inventoryDays:1.5},{scaleVerified:true},{inventoryDays:'123'},{authorization:'APPROVED'}])
    assert.throws(()=>validatePlan({...plan,...invalid}),/INVALID_QUERY/);
  manifest.scope.storeId='different';
  assert.equal(assessCollection(plan,manifest).scopeStatus,'UNVERIFIED');
});

test('loopback pilot interface accepts bounded counts only and serves empty templates',async t=>{
  const api=createSpatialApi(join(tmpdir(),'missing-spatial-test'));
  t.after(()=>api.close());
  const call=raw=>api.query(spatialBase+'pilot.json',raw);
  const query='imageCount=16&distinctImageCount=15&registeredImageCount=8&zones=3-2,4-1';
  const r=await call(query);
  assert.deepEqual(r,await call(query));
  assert.deepEqual(r.body.data.zoneNeeds,['Z2']);
  assert.equal(r.body.storeId,null);
  assert.equal(r.body.evidenceStatus,'UNBOUND');
  assert.equal(r.body.data.gate.status,'BLOCKED');
  const kit=await api.query(spatialBase+'templates.json');
  assert.equal(kit.body.data.csv.length,13);
  const next=await api.query(spatialBase+'templates.json');
  assert.notEqual(next.body.data.plan,kit.body.data.plan);
  const isolated=await api.query(spatialBase+'pilot.json');
  assert.notEqual(r.body.data.targets,isolated.body.data.targets);
  assert.notEqual(r.body.data.validation[0].requires,isolated.body.data.validation[0].requires);
  assert.equal(kit.body.data.csv[0].header.trim().split('\n').length,1);
  for(const raw of ['approval=VERIFIED','root=D:','path=pilot','zones=2-9','zones=4','zones=0-1,1-1',
    'imageCount=2&zones=x-4','distinctImageCount=1&zones=2-2',
    'imageCount=1&imageCount=2','imageCount=33','cameraUseAllowed=true','report=private','scope=real'])
    assert.equal((await call(raw)).status,400);
});
