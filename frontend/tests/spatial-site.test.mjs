import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSpatialApi, spatialBase } from '../../packages/retail_dashboard/spatial_api.mjs';
import { defaultStudy } from '../../packages/dataset_manifest/inventory_reader.mjs';
import { maps, review, report, matchesMaps, matchesReport } from '../src/intelligence/inventory/spatial/siteContract.ts';
import { depthScene, mapScene, runsPath } from '../src/intelligence/inventory/spatial/siteScene.ts';

test('report disallows scope changes and distinguishes inputs from static views', async t=>{
  const api=createSpatialApi(defaultStudy());
  t.after(()=>api.close());
  const {body}=await api.query(spatialBase+'reconstruction.json');
  const r=report.parse(body);
  assert.equal(r.data.inputs.length,24);
  assert.equal(r.data.coverage.cameras.length,6);
  assert.ok(r.data.methods.SIFT.prefixes.every(row=>row.registeredCameras<=row.distinctViews));
  assert.equal(report.safeParse({...body,evidenceStatus:'VERIFIED'}).success,false);
  assert.equal(report.safeParse({...body,geometryVersion:'a'.repeat(64)}).success,false);
  assert.equal(runsPath([[4,0,2],[8,4,17]]),'M0 4h2v1H0ZM4 8h13v1H4Z');
});

test('transform review frusta back to rectified image corners and reject unrelated local frames',
  {skip:process.env.SMARTSTORE_SPATIAL_EXTERNAL==='1'?false:'local Site03 review artifacts'},async t=>{
    const api=createSpatialApi(defaultStudy());
    t.after(()=>api.close());
    const r=report.parse((await api.query(spatialBase+'reconstruction.json')).body);
    const m=maps.parse((await api.query(spatialBase+'maps.json')).body);
    const g=review.parse((await api.query(spatialBase+'geometry.json','source=site03')).body);
    assert.ok(matchesReport(r,g) && matchesMaps(r,m));
    const scene=depthScene(g.data);
    for(const [i,c] of scene.cameras.entries()){
      const {cameraToWorld:M,intrinsicMatrix:K,resolution:[w,h]}=g.data.cameras[i];
      const expected=[[-.5,-.5],[w-.5,-.5],[w-.5,h-.5],[-.5,h-.5]];
      for(const [k,p] of c.corners.entries()){
        const d=[0,1,2].map(a=>p.reduce((v,x,j)=>v+(x-M[j][3])*M[j][a],0));
        const uv=K.slice(0,2).map(row=>row.reduce((v,x,j)=>v+x*d[j],0)/d[2]);
        assert.ok(uv.every((v,j)=>Math.abs(v-expected[k][j])<1e-5));
      }
    }
    const cache=Object.values(m.data)[0];
    assert.notEqual(mapScene(cache).version,scene.version);
    cache.calibration_version=g.calibrationVersion;
    assert.equal(matchesMaps(r,m),false);
    assert.equal(matchesReport(r,{...g,sourceRevision:'other'}),false);
  });
