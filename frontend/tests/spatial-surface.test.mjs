import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSpatialApi, spatialBase } from '../../packages/retail_dashboard/spatial_api.mjs';
import { defaultStudy } from '../../packages/dataset_manifest/inventory_reader.mjs';
import { surface, affine, matchesStudy, matchesSurface } from '../src/intelligence/inventory/spatial/opticalContract.ts';
import { report } from '../src/intelligence/inventory/spatial/siteContract.ts';
import { opticalScene } from '../src/intelligence/inventory/spatial/siteScene.ts';

function reader(t){
  const api=createSpatialApi(defaultStudy());
  t.after(()=>api.close());
  return (query,params='')=>api.query(spatialBase+query,params);
}

test('shelf surface is a distinct revision with manual checks and no SKU authority',async t=>{
  const get=reader(t);
  const site=report.parse((await get('reconstruction.json')).body);
  const r=(await get('surface.json')).body;
  const s=surface.parse(r);
  assert.equal(matchesStudy(site,s),true);
  assert.equal(s.data.methods.affine.comparablePairs,s.data.pairs.filter(p=>!!p.candidate).length);
  const set=s.data.pairs.filter(p=>!!p.candidate);
  assert.equal(s.data.methods.affine.separated.candidate,set.reduce((sum,p)=>sum+p.candidate.accepted,0));
  for(const m of ['plane','appearance']){
    const group=s.data.metrics[m];
    assert.equal(group.manualPx.n,s.data.checks.length);
    assert.equal(group.all.matches,group.byFrame.reduce((n,f)=>n+f.roi.matches,0));
    assert.ok(group.separated.matches<=group.all.matches);
    for(const c of s.data.checks){
      const p=c.projected[m];
      assert.ok(Math.abs(p.errorPx-Math.hypot(...c.targetPx.map((v,i)=>v-p.targetPx[i])))<1e-8);
    }
  }
  const other=structuredClone(s);
  other.data.images[0].checksum='a'.repeat(64);
  assert.equal(matchesStudy(site,other),false);
  assert.equal(surface.safeParse({...r,calibrationVersion:site.calibrationVersion}).success,false);
  assert.equal((await get('geometry.json','source=affine&version='+site.geometryVersion)).status,409);
  assert.equal((await get('surface.json','sku=VN-GAO-01')).status,400);
  assert.equal((await get('affine.gltf','version=old')).status,409);
  assert.equal((await get('surface.json','version='+s.geometryVersion)).body.checksum,r.checksum);
});

test('real shelf vertices reproject in both optical frames and are never inventory',
  {skip:process.env.SMARTSTORE_SPATIAL_EXTERNAL==='1'?false:'local Site03 affine artifacts'},async t=>{
    const get=reader(t);
    const s=surface.parse((await get('surface.json')).body);
    const g=affine.parse((await get('geometry.json','source=affine&version='+s.geometryVersion)).body);
    assert.equal(matchesSurface(s,g),true);
    const v=opticalScene(g.data,s.data.cameraOrder,g.data.surface.regions);
    assert.equal(v.cameras.find(c=>c.id===s.data.anchor).name,'C4');
    for(const [j,a] of g.data.surface.regions.entries()){
      assert.equal(a.availability,'UNKNOWN');
      for(const [k,p] of a.componentXYZ.entries()){
        assert.deepEqual(v.regions[j].vertices[k],[p[0],p[2],-p[1]]);
        for(const [i,image] of s.data.images.entries()){
          const c=g.data.cameras.find(c=>c.cameraId===image.cameraId);
          const M=c.cameraToWorld;
          const d=[0,1,2].map(u=>p.reduce((out,x,l)=>out+(x-M[l][3])*M[l][u],0));
          assert.ok(d[2]>0);
          const uv=c.intrinsicMatrix.slice(0,2).map(r=>r.reduce((o,x,l)=>o+x*d[l],0)/d[2]);
          const target=(i?a.targetPx.plane:a.sourcePx)[k];
          assert.ok(uv.every((x,l)=>Math.abs(x-target[l])<1e-5));
        }
      }
    }
    const model=JSON.parse((await get('affine.gltf','version='+s.geometryVersion)).bytes);
    assert.equal(model.asset.extras.coordinateFrame,g.data.coordinateFrame);
    assert.equal(model.asset.extras.scaleVerified,false);
    const reflected=structuredClone(g);
    for(const row of reflected.data.cameras[0].cameraToWorld)row[0]*=-1;
    assert.equal(affine.safeParse(reflected).success,false);
    g.data.surface.regions[0].shelfOnHand=0;
    assert.equal(affine.safeParse(g).success,false);
  });
