import assert from 'node:assert/strict';
import test from 'node:test';
import {createSpatialApi,spatialBase} from '../../packages/retail_dashboard/spatial_api.mjs';
import {defaultStudy} from '../../packages/dataset_manifest/inventory_reader.mjs';
import {display,sameRasters} from '../src/intelligence/inventory/spatial/displayContract.ts';
import {displayScene} from '../src/intelligence/inventory/spatial/siteScene.ts';
import {report} from '../src/intelligence/inventory/spatial/siteContract.ts';

test('a portable display keeps new poses separate from publisher poses and photo identity',async t=>{
  const api=createSpatialApi(defaultStudy());
  t.after(()=>api.close());
  const query=(path,params='')=>api.query(spatialBase+path+'.json',params);
  const old=report.parse((await query('reconstruction')).body);
  const {body}=await query('display');
  const r=display.parse(body);
  const {geometry:g}=r.data;
  assert.ok(sameRasters(old,r));
  assert.notEqual(g.calibrationVersion,old.calibrationVersion);
  assert.notEqual(g.geometryVersion,old.geometryVersion);
  assert.equal((await query('display','version='+old.geometryVersion)).status,409);
  assert.equal((await query('display','version='+g.geometryVersion)).body.checksum,body.checksum);
  assert.equal((await query('display','source=r12')).status,400);
  const scene=displayScene(g);
  assert.ok(scene.regions.length===10 && scene.cameras.length===3 && scene.samples.length===0);
  // Intersect independent inverse pinhole rays with Y=0 in the cabinet frame.
  for(const face of g.faces)for(const [i,projection] of face.projections.entries()){
    const c=g.cameras[i],m=c.cameraToWorld,k=c.intrinsicMatrix;
    for(const [j,[u,v]] of projection.pixelVertices.entries()){
      const d=m.slice(0,3).map(row=>row[0]*(u-k[0][2])/k[0][0]+row[1]*(v-k[1][2])/k[1][1]+row[2]);
      const depth=-m[1][3]/d[1];
      assert.ok(depth>0);
      assert.ok(d.every((n,axis)=>Math.abs(n*depth+m[axis][3]-face.vertices[j][axis])<1e-7));
    }
  }
  const other=structuredClone(r);
  other.data.geometry.cameras[0].sourceChecksum='e'.repeat(64);
  assert.equal(sameRasters(old,other),false);
  for(const corrupt of [
    g=>{g.floor.patches.agreement.push(g.floor.patches.single[0]);},
    g=>{g.faces[0].shelfOnHand=0;},g=>{g.faces[0].productId='same-id';},
    g=>{g.cameras[1].coordinateFrame='dataset_world';},g=>{g.faces[0].projections.reverse();},
    g=>{g.floor.walkableAreas=[];},g=>{g.scaleVerified=true;},
  ]){
    const changed=structuredClone(body);
    corrupt(changed.data.geometry);
    assert.equal(display.safeParse(changed).success,false);
  }
});
