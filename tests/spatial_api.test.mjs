import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createSpatialApi, spatialBase } from '../packages/retail_dashboard/spatial_api.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/spatial-start.mjs';

const valid = ({status,body}) => {
  assert.equal(status,200,body?.code);
  const {checksum,...rest}=body;
  assert.equal(checksum,evidenceChecksum(rest));
  assert.equal(body.schemaVersion,'spatial.api.1');
  assert.equal(body.releaseState,'RESEARCH_ONLY');
  assert.equal(body.physicalValidation,'NOT_EVALUATED');
  for(const key of ['sourceMode','datasetId','storeId','sessionId','sourceRevision','snapshotId','geometryVersion',
    'calibrationVersion','mappingVersion','evidenceStatus','timestamp','freshness','qualityFlags'])
    assert.notEqual(body[key],undefined,key);
  const serialized=JSON.stringify(body);
  assert.ok(Buffer.byteLength(serialized)<524288);
  assert.doesNotMatch(serialized,/([A-Z]:[\\/]|\\\\Users\\\\|\/home\/)/);
  return body;
};
function workspace(t,external=false){
  const base=mkdtempSync(join(tmpdir(),'spatial-http-'));
  const study=external?defaultStudy():join(base,'study');
  const api=createSpatialApi(study,external?process.env.SMARTSTORE_SHOPMAP_ROOT:base);
  t.after(()=>{api.close();rmSync(base,{recursive:true,force:true});});
  return async (p,signal)=>{
    const [name,raw]=p.split('?');
    return api.query(spatialBase+name,raw,signal);
  };
}

test('motion clips never serve a different frame, grant binding or expose local videos',async t=>{
  const call=workspace(t);
  const summary=valid(await call('motion.json?clip=endcap'));
  assert.equal(summary.storeId,null);
  assert.equal(summary.mappingVersion,null);
  assert.equal(summary.data.bindingStatus,'UNBOUND');
  const query='geometry.json?source=motion&version='+summary.geometryVersion;
  const geo=valid(await call(query+'&clip=endcap'));
  assert.equal(geo.data.cameras.filter(c=>c.evidenceStatus==='RESECTED_REVIEW_ONLY').length,
    summary.data.localized.length);
  assert.equal(geo.data.evidenceStatus,'MAP_ONLY');
  assert.equal(geo.data.cloud.samples.length,summary.data.displayed);
  assert.doesNotMatch(JSON.stringify([summary,geo]),/upload\.wikimedia|\.webm|\.ogg|youtube\.com/i);
  for(const clip of ['shelves','later-check','bins','ceiling'])
    assert.equal((await call(query+'&clip='+clip)).status,409);
  for(const path of [query,'motion.json','motion.json?clip=unknown','motion.json?clip=constructor',
    'geometry.json?source=r12&clip=endcap','motion.json?clip=endcap&day=0',
    'geometry.json?source=motion&clip=bins','motion.json?clip=endcap&path=video.webm'])
    assert.equal((await call(path)).status,400,path);
  const failed=valid(await call('motion.json?clip=later-check'));
  assert.equal(failed.geometryVersion,null);
  assert.ok(failed.data.refinements.every(m=>m.probes>0 && m.assessed===0&&m.p50===null));
});

test('scene and replay work without datasets, supply scoped geometry and never attach cached placements',async t=>{
  const call=workspace(t);
  const ready=valid(await call('readiness.json'));
  const {capabilities:c,sources}=ready.data;
  assert.ok(c.replay && c.shopMap && c.reports && !c.site03 && !c.photos && !c.shelf);
  assert.ok(sources.every(s=>s.status==='UNBOUND' && !s.placements.length));
  const shape=valid(await call('geometry.json?source=r12'));
  assert.equal(shape.data.scene.scope.storeId,shape.storeId);
  assert.deepEqual(shape.data.scene.scope,shape.data.display.scope);
  assert.ok(!shape.data.scene.placements && shape.data.shelves.every(s=>!s.sku));
  const camera=valid(await call('cameras.json?camera=synthetic-camera-a&controls=p1,p2,p3,p4'));
  assert.equal(camera.data.checkCount,2);
  assert.equal(camera.data.inlierIds.length,4);
  assert.ok(camera.data.targets.every(x=>x.face.projection));
  const site=valid(await call('reconstruction.json'));
  assert.equal(site.evidenceStatus,'MAP_ONLY');
  assert.equal(site.data.inputs.length,24);
  assert.equal((await call('geometry.json?source=site03')).status,503);
  assert.equal((await call('photo.png?image=C1_f0045')).status,503);
  assert.equal((await call('annotation.json?sample=tray-apple')).status,503);
});

test('temporal queries bind the exact knowledge snapshot and preserve store balances during planning',async t=>{
  const call=workspace(t);
  const base=valid(await call('inventory.json?day=1'));
  assert.equal(base.data.timeline.length,2);
  const at='day=1&snapshot='+base.snapshotId;
  const cases=valid(await call('conflicts.json?'+at+'&offset=0&limit=1')).data;
  assert.equal(cases.items.length,1);
  assert.equal(cases.items[0].sku,'VN-GAO-01');
  const detail=valid(await call('evidence.json?'+at+'&sku=VN-GAO-01'));
  assert.equal(detail.data.inventory.onHand,20);
  assert.equal(detail.data.placements.length,3);
  const result=valid(await call('replenishment.json?'+at+'&sku=VN-GAO-01&quantity=6&leadTime=1&dailyDemand=1'));
  assert.equal(result.data.snapshotId,detail.data.inventory.snapshotId);
  assert.deepEqual(result.data.runs.map(s=>s.id),['S0','S3']);
  assert.deepEqual(valid(await call('inventory.json?day=1')),base);
  assert.equal((await call('inventory.json?day=2&snapshot='+base.snapshotId)).status,409);
  const earlier=valid(await call('replay.json?day=7'));
  const review=valid(await call('replay.json?day=7&review=1&known=8'));
  assert.notEqual(review.snapshotId,earlier.snapshotId);
  assert.equal(earlier.data.retrospective,false);
  assert.equal(review.data.retrospective,true);
  assert.equal(review.data.timeline.length,8);
  assert.equal((await call('replenishment.json?day=7&review=1&known=8&sku=VN-GAO-01&quantity=6&leadTime=1&dailyDemand=1')).status,400);
});

test('query allowlist, cancellation and stale revisions fail closed',async t=>{
  const call=workspace(t);
  for(const uri of ['geometry.json','geometry.json?source=pilot','readiness.json?store=X','readiness.json?%x',
    'photo.png?image=..%2fprivate','photo.png?image=C1_f0255','inventory.json?day=1&day=2','inventory.json?day=01',
    'inventory.json?day=2&known=6','inventory.json?day=14','inventory.json?day=1&review=1','inventory.json?day=1&review=1&known=1',
    'conflicts.json?day=0&limit=41','conflicts.json?day=0&offset=-2','evidence.json?day=1&sku=UNBOUND',
    'annotation.json?sample=tray-invalid','annotation.json?sample=tray-apple&path=book','maps.json?__proto__=abc',
    'cameras.json?camera=synthetic-camera-a&controls=p1,p2,p3','cameras.json?camera=synthetic-camera-a&controls=p1,p1,p2,p3',
    'cameras.json?camera=synthetic-camera-a&controls=p1,p2,p3,unknown','cameras.json?camera=site03',
    'inventory.json?day=1&snapshot='+'a'.repeat(500)]){
    assert.equal((await call(uri)).status,400,uri);
  }
  for(const uri of ['geometry.json?source=r12&version=old','geometry.json?source=site03&version=old',
    'maps.json?version=old','photo.png?image=C2_f0045&version=old']) assert.equal((await call(uri)).status,409);
  assert.equal((await call('constructor')).status,404);
  assert.equal((await call('readiness.json',AbortSignal.abort())).status,499);
});

test('actual HTTP requires loopback opt-in, rejects writes and coexists with the old inventory exercise',async t=>{
  const root=mkdtempSync(join(tmpdir(),'spatial-server-'));
  mkdirSync(join(root,'assets'));
  writeFileSync(join(root,'index.html'),'<!doctype html>');
  const env={SMARTSTORE_INVENTORY_ROOT:join(root,'study'),SMARTSTORE_FRONTEND_PORT:'0',SMARTSTORE_SHOPMAP_ROOT:root};
  const start=args=>startModernFrontend({args,distRoot:root,env});
  const off=await start([]);
  const app=await start(['--public-inventory']);
  t.after(async()=>{
    await Promise.all([app,off].map(r=>stopModernFrontendServer(r.server)));
    rmSync(root,{recursive:true,force:true});
  });
  const url=spatialBase+'readiness.json';
  assert.equal((await fetch(new URL(url,off.url))).status,503);
  const get=(path,options)=>fetch(new URL(path,app.url),options);
  assert.equal((await get(url,{headers:{Origin:'https://other.invalid'}})).status,403);
  assert.equal((await get(url,{method:'POST',body:'{}'})).status,405);
  const response=await get(url);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(response.headers.get('cross-origin-resource-policy'),'same-origin');
  assert.equal((await response.json()).schemaVersion,'spatial.api.1');
  assert.equal((await get('/retail/inventory/v1/spatial-exercise.json?inspect=0')).status,200);
});

test('local content-addressed Site03 outputs and all pinned RGB/point examples', {
  skip:process.env.SMARTSTORE_SPATIAL_EXTERNAL==='1'?false:'opt in to local research data',
}, async t=>{
  const call=workspace(t,true);
  const {capabilities}=valid(await call('readiness.json')).data;
  assert.ok(Object.values(capabilities).every(Boolean));
  const scene=valid(await call('geometry.json?source=site03'));
  assert.equal(scene.data.scaleVerified,false);
  assert.equal(scene.data.cloud.samples.length,9000);
  const maps=valid(await call('maps.json'));
  assert.equal(Object.keys(maps.data).length,2);
  assert.ok(Object.values(maps.data).every(m=>m.validation_status==='MAP_ONLY'));
  const views=valid(await call('reconstruction.json')).data.inputs.filter(i=>i.checksumDomain==='rectified_png');
  assert.equal(views.length,18);
  for(const i of views){
    const image=await call('photo.png?image='+i.imageId);
    assert.equal(image.type,'image/png',i.imageId);
    assert.ok(image.bytes.length>128);
  }
  for(const name of ['site03.gltf','site03.svg']) assert.ok((await call(name)).bytes.length>100_000);
  for(const type of ['tray','phone']) for(const label of ['apple','carrot','cucumber','orange','pepper','potato','tomato']){
    const uri='annotation.json?sample='+type+'-'+label;
    const result=valid(await call(uri));
    assert.equal(result.storeId,null);
    assert.equal(result.evidenceStatus,'UNBOUND');
    assert.equal(result.data.observation.annotatedPointCount,result.data.stats.example.annotated);
    assert.equal(result.data.observation.shelfAvailability,'UNKNOWN');
    assert.equal((await call(uri+'&index='+'e'.repeat(64))).status,409);
  }
});
