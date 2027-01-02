import test from 'node:test';
import assert from 'node:assert/strict';
import { estimatePlaneRegistration, intersectShelf } from '../packages/shopmap/registration.mjs';
import { unprojectFoot, projectXYZ } from '../packages/shopmap/geometry.mjs';
import { r12Registration, spatialRegistry } from '../packages/retail_dashboard/spatial_registration.mjs';

test('R12 imports only the pinned geometry and holds out both ruler observations per camera',async()=>{
  const registry=await spatialRegistry();
  assert.equal(registry.mapScope.status,'SYNTHETIC_ONLY');
  assert.equal(registry.mapScope.geometryVersion,'0c0b99c171e7bf58e1c0a7b25ec7ef5777800edd21b33fa9885747f35afef039');
  assert.equal(registry.authority.shelves.length,3);
  assert.ok(Object.isFrozen(registry.map.cameras[0].camera_parameters.K));
  for(const camera of registry.geometry.cameras){
    const result=await r12Registration(camera.cameraId,['p1','p2','p3','p4']);
    assert.equal(result.checkCount,2);
    assert.ok(result.checkResidualPx.p95<1e-8);
    assert.equal(result.scaleVerified,false);
    assert.equal(result.inlierRatio,1);
    // At z=1.05 the allowed world-Y half span is only (6-1.05)*300/600 = 2.475.
    // Camera B misses both top centers. At z=.525 both aisle-facing centers are in range.
    const validTop=result.targets.filter(t=>t.projection==='IN_RASTER');
    assert.deepEqual(validTop.map(t=>t.shelfId),camera.cameraId==='synthetic-camera-a'?['featured-display']:[]);
    assert.ok(validTop.every(t=>t.roundtripError!==null && t.roundtripError<1e-8));
    assert.ok(result.targets.every(t=>t.pixel!==null || t.roundtripError===null));
    const faceHits=result.targets.filter(t=>t.face.projection==='VISIBLE_CANDIDATE');
    assert.deepEqual(faceHits.map(t=>t.shelfId),camera.cameraId==='synthetic-camera-a'
      ? ['featured-display']:['essentials-shelf','specialty-shelf']);
    assert.ok(faceHits.every(t=>t.face.roundtripError!==null && t.face.roundtripError<1e-8));
    await assert.rejects(r12Registration(camera.cameraId,['p1','p2','p3','A1']),/CONTROL_SELECTION/);
    await assert.rejects(r12Registration(camera.cameraId,['p1','p2','p3']),/CONTROL_COUNT/);
  }
  await assert.rejects(r12Registration('foreign'),/UNKNOWN_CAMERA/);
});

test('Homography excludes bad controls. A changed holdout cannot change fitted H',async()=>{
  const a=await r12Registration('synthetic-camera-a');
  const controls=structuredClone(a.controls);
  controls[4].pixel=[126,93];
  const first=estimatePlaneRegistration(a.scope,controls);
  assert.equal(first.inlierRatio,5/6);
  assert.ok(!first.inlierIds.includes('p5'));
  controls.at(-1).pixel=[90,150];
  const second=estimatePlaneRegistration(a.scope,controls);
  assert.deepEqual(first.planeToPixel,second.planeToPixel);
  assert.ok(second.checkResidualPx.p95>100);
  for (const change of [{planeKind:'SHELF'},{cameraId:'other'},{sessionId:'old'},{geometryVersion:'other'},
    {coordinateFrame:'other'},{resolution:[800,1200]}]){
    assert.throws(()=>estimatePlaneRegistration({...a.scope,...change},controls),/CONTROL_SCOPE/);
  }
  const line=controls.slice(0,4).map((c,i)=>({...c,planeXY:[i,2*i]}));
  assert.throws(()=>estimatePlaneRegistration(a.scope,line),/DEGENERATE/);
});

test('Product at nonzero height intersects its finite plane, floor lifting produces a different point',async()=>{
  const camera=(await spatialRegistry()).map.cameras[0];
  const at=[4,3,1.5], uv=projectXYZ(camera,at);
  const shelf={origin:[3,3,0],along:[1,0,0],up:[0,0,1],width:2,height:2};
  const hit=intersectShelf(camera,uv,shelf);
  assert.ok(hit.xyz.every((n,i)=>Math.abs(n-at[i])<1e-8));
  assert.ok(Math.abs(unprojectFoot(camera,uv,[800,600],'shopmap_input')[0]-4)>.25);
  assert.equal(intersectShelf(camera,uv,{...shelf,height:.75}),null);
  assert.equal(intersectShelf(camera,[400,300],shelf),null);
  assert.equal(intersectShelf(camera,uv,{...shelf,origin:[3,5,0]}),null);
});
