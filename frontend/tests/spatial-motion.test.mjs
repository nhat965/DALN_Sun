import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSpatialApi, spatialBase } from '../../packages/retail_dashboard/spatial_api.mjs';
import { motion, motionGeometry, matchesMotion, clips, panels, matchesPanel } from '../src/intelligence/inventory/spatial/motionContract.ts';

test('portable motion samples are isolated by clip and match each research summary, including missing slots',async t=>{
  const api=createSpatialApi('.');
  t.after(()=>api.close());
  const get=(name,args)=>api.query(spatialBase+name+'.json',new URLSearchParams(args).toString());
  const samples=[];
  for(const clip of Object.keys(clips)){
    const study=motion.parse((await get('motion',{clip})).body);
    const data=structuredClone(study);
    data.data.refinements[3].probes++;
    assert.equal(motion.safeParse(data).success,false);
    if(!study.geometryVersion){
      assert.ok(['later-check','bins'].includes(clip));
      assert.equal(study.data.refinements[3].status,'NOT_RUN');
      assert.ok(study.data.refinements[0].probes>0);
      continue;
    }
    const geometry=motionGeometry.parse((await get('geometry',{clip,source:'motion',version:study.geometryVersion})).body);
    assert.ok(matchesMotion(study,geometry));
    const uneven=structuredClone(geometry);
    uneven.data.cameras[0].resolution[0]+=.5;
    assert.equal(motionGeometry.safeParse(uneven).success,false);
    const almost=structuredClone(geometry);
    almost.data.cameras[0].cameraToWorld[3][0]=1e-10;
    assert.equal(motionGeometry.safeParse(almost).success,false);
    const response=await get('panels',{clip,version:study.geometryVersion});
    if(['endcap','shelves'].includes(clip)){
      const p=panels.parse(response.body);
      assert.ok(matchesPanel(study,p));
      const wrong=structuredClone(p);
      wrong.data.check.frame=wrong.data.anchor.frame;
      assert.ok(!matchesPanel(study,wrong));
      p.data.cases[0].stats.valid=0;
      assert.ok(!panels.safeParse(p).success);
    }else assert.equal(response.status,400);
    for(const other of samples)assert.equal(matchesMotion(other,geometry),false);
    samples.push(study);
    geometry.data.cameras[0].imageId='img-999999';
    assert.equal(matchesMotion(study,geometry),false);
  }
  assert.equal(samples.length,4);
})
