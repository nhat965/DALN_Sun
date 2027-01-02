import assert from 'node:assert/strict';
import test from 'node:test';
import { fitPanel, panelScope, pixelHull, projectPanelPoints, transferPanel } from '../packages/shopmap/optical_panel.mjs';
import { measurePanels, panelMeasurement } from '../scripts/spatial_panels.mjs';
import { motionStudy } from '../packages/dataset_manifest/spatial_motion.mjs';

const roi=[[220,100],[520,100],[520,330],[220,330]];
const rails=[114,161,240,318].map(y=>[[250,y],[494,y]]);
const q=[.18,-.05,.31];
// Independent pinhole construction: optical (X,Y,Z) maps to (3+Z,2+Y,1-X).
function hit([u,v],extra=0){
  const x=(u-384)/600,y=(v-216)/600;
  const z=1/(q[0]*x+q[1]*y+q[2])+extra;
  return [3+z,2+z*y,1-z*x];
}
function offset([u,v],x,y){
  const z=hit([u,v])[0]-3;
  return [u-600*x/z,v-600*y/z];
}
function camera(id,x,y){
  return {cameraId:id,coordinateFrame:'sfm:'+'a'.repeat(64),calibrationVersion:'c'.repeat(64),
    convention:'world_to_optical_X_right_Y_down_Z_forward',evidenceStatus:'ESTIMATED_RELATIVE_POSE',
    resolution:[768,432],intrinsicMatrix:[[600,0,384],[0,600,216],[0,0,1]],
    cameraToWorld:[[0,0,1,3],[0,1,0,2+y],[-1,0,0,1-x],[0,0,0,1]],
    worldToCamera:[[0,0,-1,1-x],[0,1,0,-2-y],[1,0,0,-3]]};
}
function scene(){
  const samples=Array.from({length:100},(_,i)=>hit([230+(i%10)*31,110+Math.floor(i/10)*23],i%7===0?1:0));
  samples.push([2,2,1]); // behind anchor
  return {schemaVersion:'spatial.review.v1',sourceMode:'reconstructed',evidenceStatus:'MAP_ONLY',
    bindingStatus:'UNBOUND',storeId:null,authorizationStatus:'REVIEW_ONLY',releaseState:'RESEARCH_ONLY',
    scaleVerified:false,scaleStatus:'RELATIVE_SCALE',measurementUnit:'model_unit',datasetId:'local-capture',
    sessionId:'plane-fixture',geometryVersion:'b'.repeat(64),calibrationVersion:'c'.repeat(64),
    coordinateFrame:'sfm:'+'a'.repeat(64),sourceReferences:['d'.repeat(64)],cloud:{displayed:samples.length,samples},
    cameras:[camera('A',0,0),camera('B',.4,.2),camera('C',.18,-.24)]};
}
test('oblique plane supports rotated, translated camera frames and rejects isolated outliers',()=>{
  const g=scene(),scope=panelScope(g);
  assert.equal(projectPanelPoints(g,'A').length,100);
  const p=fitPanel(g,{scope,anchorId:'A',roi,method:'PLANE'});
  assert.equal(p.status,'SURFACE_CANDIDATE');
  assert.equal(p.evidence.support,85);
  assert.ok(p.vertices.every((v,i)=>v.every((n,j)=>Math.abs(n-hit(roi[i])[j])<1e-8)));
  assert.equal(p.sensitivity.refits,4);
  assert.ok(p.sensitivity.maxCornerShift<1e-7);
  assert.equal(transferPanel(g,p,'C',[[128,104]])[0],null);
  assert.equal(p.shelfOnHand,null);
});
test('the guidance plane accepts line correspondences without assuming matching endpoints',()=>{
  const g=scene(),scope=panelScope(g);
  for(const kind of ['LINES','POINTS']){
    const marks={guideId:'B',kind,anchor:rails,guide:rails.map(row=>row.map(([u,v])=>
      offset([u+(kind==='LINES'?11:0),v],.4,.2)))};
    const p=fitPanel(g,{scope,anchorId:'A',roi,method:'GUIDED',marks});
    assert.equal(p.status,'SURFACE_CANDIDATE');
    const projected=transferPanel(g,p,'C',rails.flat());
    assert.ok(projected.every((v,i)=>v.every((n,j)=>Math.abs(n-offset(rails.flat()[i],.18,-.24)[j])<1e-7)));
    assert.ok(p.plane.every((x,i)=>Math.abs(x-q[i])<1e-8));
  }
});
test('four paired operator marks recover the optical plane while the support hull excludes the exterior',()=>{
  const g=scene(),scope=panelScope(g);
  const marks={guideId:'B',kind:'POINTS',anchor:roi.map(p=>[p]),guide:roi.map(p=>[offset(p,.4,.2)])};
  const p=fitPanel(g,{scope,anchorId:'A',roi,method:'GUIDED',marks});
  assert.equal(p.sensitivity.refits,4);
  assert.ok(p.plane.every((x,i)=>Math.abs(x-q[i])<1e-8));
  assert.deepEqual(pixelHull([...roi,[300,241],[220,119],roi[1]]),roi);
  marks.guide[2]=marks.guide[0];
  assert.throws(()=>fitPanel(g,{scope,anchorId:'A',roi,method:'GUIDED',marks}),/PANEL_MARKS/);
});
test('algebraic fits behind a reversed guide camera have no shelf surface',()=>{
  const g=scene();
  const a=g.cameras[0],b=g.cameras[1];
  a.cameraToWorld=[[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]];
  a.worldToCamera=a.cameraToWorld.slice(0,3);
  b.cameraToWorld=[[-1,0,0,.5],[0,1,0,0],[0,0,-1,0],[0,0,0,1]];
  b.worldToCamera=b.cameraToWorld.slice(0,3);
  g.cloud.samples=Array.from({length:100},(_,i)=>[(230+(i%10)*31-384)/150,(110+Math.floor(i/10)*23-216)/150,4]);
  g.cloud.displayed=g.cloud.samples.length;
  const marks={guideId:'B',kind:'POINTS',anchor:rails,guide:rails.map(row=>row.map(([x,y])=>[x-75,432-y]))};
  const result=fitPanel(g,{scope:panelScope(g),anchorId:'A',roi,method:'GUIDED',marks});
  assert.equal(result.reason,'BEHIND_GUIDE_CAMERA');
  assert.equal(result.vertices,null);
});
test('insufficient spatial spread, corrupted transforms, ROI and cross-frame requests cannot produce geometry',()=>{
  const g=scene(),request={scope:panelScope(g),anchorId:'A',roi,method:'PLANE'};
  const p=fitPanel(g,request);
  assert.throws(()=>fitPanel(g,{...request,roi:[roi[0],roi[2],roi[1],roi[3]]}),/PANEL_ROI/);
  for(const k of ['datasetId','sessionId','geometryVersion','calibrationVersion','coordinateFrame']){
    assert.throws(()=>transferPanel({...g,[k]:'f'.repeat(64)},p,'C',rails[0]),/PANEL_SCOPE|OPTICAL_SCENE/);
  }
  g.cloud.samples=g.cloud.samples.map(()=>hit([240,150]));
  assert.equal(fitPanel(g,request).vertices,null);
  g.cameras[0].worldToCamera[0][3]++;
  assert.throws(()=>fitPanel(g,request),/OPTICAL_TRANSFORM/);
});
test('the scored image annotations do not participate in fitting or leave-out sensitivity',()=>{
  const {cases}=measurePanels();
  for(const item of cases){
    const {sample}=motionStudy(item.clip,item.geometryVersion);
    const changed=structuredClone(item);
    changed.check.rails[0][0][0]+=40;
    for(const t of item.trials){
      const independent=panelMeasurement(sample,changed,t.method);
      assert.equal(independent.checksum,t.checksum);
      assert.equal(t.check.attempted,8);
    }
  }
})
