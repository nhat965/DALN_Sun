import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {coordinates, importScene, scopeOf} from '../packages/shopmap/index.mjs';
import {exampleScene, syntheticExample} from '../packages/shopmap/example.mjs';
import {area, intersection, projectFloor, projectXYZ, unprojectFoot} from '../packages/shopmap/geometry.mjs';
import {estimateRoute,observe} from '../packages/shopmap/spatial.mjs';
import {loadViewer} from '../packages/shopmap/viewer.mjs';
import {projectAssociatedTracks} from '../packages/shopmap/mot.mjs';

const parse = doc => importScene(JSON.stringify(doc),'test-shopmap',{synthetic:true});
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-8, a+' vs '+b);

test('Map revisions preserve raw bytes, computed calibration and local frame',async () => {
  const scene = exampleScene(), raw = JSON.stringify(scene);
  const m = await parse(scene);
  assert.equal(m.map_version,createHash('sha256').update(raw).digest('hex'));
  assert.deepEqual(m.coordinate_system,{frame_id:'shopmap:'+m.map_version,axes:'X_RIGHT_Y_BACK_Z_UP',ground_z:0});
  const other = await importScene(raw+' ','test-shopmap',{synthetic:true});
  assert.notEqual(other.map_version,m.map_version);
  assert.equal(other.calibration_version,m.calibration_version);
  assert.equal(m.scale_verified,false);
  assert.equal(m.physical_sync_verified,false);
  assert.equal(m.geometry_confidence.physical_accuracy,null);
  assert.equal(m.shelves.length,3);
  assert.equal(m.entrances,null);
  assert.equal(scene.coordinate_system,coordinates);
});

test('Analytical nadir projection, raster clipping, shelf parallax and ground roundtrip',async () => {
  const map = await parse(exampleScene());
  const camera = map.cameras[0];
  near(area(map.camera_visibility[0].polygon), (2+320*3.5/240)*5.5);
  near(map.camera_overlap[0].area_m2,12.6);
  near(area(intersection(...map.camera_visibility.slice(0,2).map(c=>c.polygon))),12.6);
  near(projectXYZ(camera,[3,2,1.5])[0],440);
  for (const c of map.cameras) {
    const [x,y,z] = c.camera_parameters.center;
    for(const dx of [-1.8,0,1.8]) for(const dy of [-1,0,1]){
      const uv = projectFloor(c,[x+dx,y+dy]);
      near(uv[0],320+240*dx/z); near(uv[1],240-240*dy/z);
      const ground = unprojectFoot(c,uv,[640,480],'shopmap_input');
      near(ground[0],x+dx); near(ground[1],y+dy);
      assert.equal(projectXYZ(c,[x,y,z+1]),null);
    }
    assert.throws(()=>unprojectFoot(c,[640,0],[640,480],'shopmap_input'),/PIXEL/);
  }
});

test('Bad rotation, H direction, inconsistent origin and units fail before rendering',async () => {
  for(const edit of [
    d=>{d.cameras[0].E[0][0]=-1;}, d=>{d.cameras[0].camera_xyz[2]+=1;},
    d=>{d.cameras[1].pixel_to_floor=d.cameras[1].floor_to_pixel;},
    d=>{d.coordinate_system='left-handed';},d=>{d.objects[0].rect[2]=1000;},
    d=>{d.cameras.push(d.cameras[0]);},d=>{d.cameras[0].distortion_parameters=[0.01];},
  ]) { const doc=exampleScene(); edit(doc); await assert.rejects(parse(doc)); }
});

test('Reconstruction and user-provided status can never authorize a session',async () => {
  const {session,map}=await syntheticExample();
  const doc={...exampleScene(),asset_type:'reconstructed',synthetic_fixture:false,scale_verified:true};
  const raw=JSON.stringify(doc);
  const review=await loadViewer(raw,'site');
  assert.equal(review.map.validation_status,'MAP_ONLY');
  assert.equal(review.map.scale_verified,false);
  assert.deepEqual(review.map.walkable_areas,[]);
  assert.equal(review.map.camera_overlap[0].area_m2,null);
  assert.throws(()=>observe(review.map,session),/MAP_ONLY/);
  await assert.rejects(parse(doc),/SCENE_ORIGIN/);
  assert.throws(()=>observe(structuredClone(map),session),/MAP_CHANGED/);
  map.obstacles.pop();
  assert.throws(()=>observe(map,session),/MAP_CHANGED/);
});

test('Viewer recalculates evidence and rejects a changed scope and an unauthorized association',async () => {
  const {map,store,sceneText,session,review}=await syntheticExample();
  const packet={format:'shopmap-synthetic-v1',store,sceneText,session,summary:{release:true}};
  assert.deepEqual((await loadViewer(JSON.stringify(packet),store)).review,review);
  await assert.rejects(loadViewer(JSON.stringify(packet),'other'),/STORE/);
  const one = { scope:scopeOf(map),session_id:session.session_id,frame:0,local_id:'I',global_id:'S',kind:'detection',
    image_space:'shopmap_input',resolution:[640,480] };
  const row=map.cameras.slice(0,2).map(c=>({...one,camera_id:c.camera_id,pixel:projectFloor(c,[4,3])}));
  assert.throws(()=>projectAssociatedTracks(map,{...session,frames:[row]}),/MATCHED/);
  assert.throws(()=>projectAssociatedTracks(map,{...session,frames:[[row[0],row[0]]]}),/SOURCE_CONFLICT/);
  assert.throws(()=>observe(map,{...session,scope:{...session.scope,calibration_version:'other'}}),/SCOPE/);
});

test('Conflicting declarations cannot travel through scene, viewer, session, XY or associated pixels',async () => {
  const {map,store,sceneText,session}=await syntheticExample();
  for (const props of [{measurement_unit:'ft'},{provenance:'real'},{store_id:'other'},{image_space:null}]) {
    for (const item of [d=>d,d=>d.cameras[0],d=>d.objects[0]]) {
      const doc=exampleScene(); Object.assign(item(doc),props);
      await assert.rejects(parse(doc),/ORIGIN/);
    }
    assert.throws(()=>observe(map,{...session,...props}),/SCOPE/);
  }
  const packet={format:'shopmap-synthetic-v1',store,sceneText,session};
  await assert.rejects(loadViewer(JSON.stringify({...packet,provenance:'real'}),store),/SCOPE/);
  for(const invalid of [{session_id:'wrong'},{frame:98},{scope:{store_id:'other'}},{storeId:store},
      {frame:null},{provenance:'real'},{measurement_unit:'cm'},{calibration_version:'other'}]){
    const frames=[[{...session.frames[0][0],...invalid}]];
    await assert.rejects(loadViewer(JSON.stringify({...packet,session:{...session,frames}}),store),/SCOPE/);
    const raw=[[{scope:session.scope,session_id:session.session_id,frame:0,...invalid}]];
    assert.throws(()=>projectAssociatedTracks(map,{...session,frames:raw}),/OBSERVATION_SCOPE/);
  }
});

test('Routes require a gap and cannot traverse a shared edge or wall',async () => {
  const doc=exampleScene();
  const route=async rects=>{
    doc.objects=rects.map((rect,i)=>({...exampleScene().objects[i],rect}));
    return estimateRoute(await parse(doc),[1,3],[8,3]);
  };
  assert.equal(await route([[4,0,6,7]]),null);
  assert.equal(await route([[4,0,6,3],[4,3,6,7]]),null);
  const path=await route([[4,0,6,3],[4,3.1,6,7]]);
  assert.ok(path.length>2 && path.slice(1,-1).every(p=>p[1]>3 && p[1]<3.1));
});
