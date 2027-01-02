import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createSpatialApi,spatialBase} from '../../packages/retail_dashboard/spatial_api.mjs';
import {defaultStudy} from '../../packages/dataset_manifest/inventory_reader.mjs';
import {floorAsset,floorSummary,linkedFloor,sameStudy} from '../src/intelligence/inventory/spatial/floorContract.ts';
import {report} from '../src/intelligence/inventory/spatial/siteContract.ts';
import {depthScene} from '../src/intelligence/inventory/spatial/siteScene.ts';

function source(t){
  const api=createSpatialApi(defaultStudy());
  t.after(()=>api.close());
  return (route,q='')=>api.query(spatialBase+route,q);
}

test('conditional comparison uses one connected component and a separate frame',async t=>{
  const get=source(t);
  const r=report.parse((await get('reconstruction.json')).body);
  const s=floorSummary.parse((await get('floor.json')).body);
  assert.ok(sameStudy(r,s));
  const {screen,floor}=s.data;
  assert.equal(Object.values(screen.review).reduce((a,b)=>a+b,0),floor.pointCount);
  assert.ok(screen.both.FURNITURE_VETO>0 && !s.data.fit.includes(screen.scoreFrame));
  const shifted=structuredClone(s);
  shifted.data.screen.scoreFrame=shifted.data.screen.fitFrame;
  assert.equal(floorSummary.safeParse(shifted).success,false);
  assert.notEqual(r.calibrationVersion,s.calibrationVersion);
  assert.ok(s.data.edges.filter(e=>e.spanning).every(e=>e.accepted));
  assert.ok(s.data.trials.every(trial=>trial.depth.matches===s.data.trials[0].depth.matches));
  assert.ok(s.data.trials.every(t=>!t.repeat||t.repeat.common+t.repeat.union===t.repeat.fit+t.repeat.held));
  const changed=structuredClone(s);
  changed.data.held[0]=changed.data.fit[1];
  assert.equal(floorSummary.safeParse(changed).success,false);
  assert.equal((await get('floor.json','version='+r.geometryVersion)).status,409);
  assert.equal((await get('geometry.json','source=conditional&version='+r.geometryVersion)).status,409);
  assert.equal((await get('geometry.json','source=conditional')).status,400);
  assert.equal((await get('floor.json','path=test')).status,400);
  assert.equal((await get('conditional.gltf','version='+r.geometryVersion)).status,409);
});

test('all stereo cell traces independently reproject to the matching sensor and time', {
  skip:process.env.SMARTSTORE_SPATIAL_EXTERNAL==='1'?false:'local conditional geometry',
},async t=>{
  const get=source(t);
  const r=report.parse((await get('reconstruction.json')).body);
  const s=floorSummary.parse((await get('floor.json')).body);
  const version='version='+s.geometryVersion;
  const raw=(await get('geometry.json','source=conditional&'+version)).body;
  assert.ok(Buffer.byteLength(JSON.stringify(raw))<524288);
  const a=floorAsset.parse(raw);
  assert.ok(linkedFloor(r,s,a));
  const veto=a.data.cells[7];
  assert.equal(veto.review,'FURNITURE_VETO');
  assert.ok(veto.support.every(v=>v.images.every(i=>i.region===(i.frame===255?'UNREVIEWED':'FURNITURE_REGION'))));
  const relabeled=structuredClone(a);
  relabeled.data.cells[7].review='DUAL_FLOOR_REGION';
  assert.equal(floorAsset.safeParse(relabeled).success,false);
  const g=a.data.geometry;
  const scene=depthScene(g,s.data.order);
  assert.ok(scene.cameras.every(c=>c.name==='C'+(s.data.order.indexOf(c.id)+1)));
  for(const p of a.data.cells)for(const v of p.support){
    const cam=g.cameras.find(c=>c.cameraId===v.cameraId);
    const m=cam.cameraToWorld;
    // Inverse pinhole from the displayed pixel. This avoids the backend homography utility.
    const [u,w]=v.pixel;
    const [x,y]=cam.intrinsicMatrix;
    const direction=m.slice(0,3).map(row=>row[0]*(u-x[2])/x[0]+row[1]*(w-y[2])/y[1]+row[2]);
    const k=-m[2][3]/direction[2];
    assert.ok(k>0);
    assert.ok(p.xy.every((coord,i)=>Math.abs(coord-m[i][3]-k*direction[i])<1e-8));
    assert.ok(v.images.every(i=>i.photo===r.data.selection.existingFrames.includes(i.frame)));
  }
  const broken=structuredClone(a);
  broken.data.cells[0].support[0].images[0].sourceChecksum='1'.repeat(64);
  assert.equal(linkedFloor(r,s,broken),false);
  assert.equal(floorAsset.safeParse({...a,geometryVersion:r.geometryVersion}).success,false);
  const sceneFile=JSON.parse((await get('conditional.gltf',version)).bytes);
  assert.equal(sceneFile.asset.extras.coordinateFrame,s.data.coordinateFrame);
  assert.equal(sceneFile.asset.extras.geometryVersion,s.geometryVersion);
  assert.ok(sceneFile.meshes[0].primitives.some(p=>p.mode===4));
  assert.ok((await get('conditional.svg',version)).bytes.toString().includes(s.geometryVersion));
});
