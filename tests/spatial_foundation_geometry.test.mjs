import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {buildSpatialModel,containsPoint,imageToWorld,mapPixelToWorld,normalizeCameras,worldToImage,worldToMapPixel}
  from '../packages/spatial_foundation/geometry.mjs';

const config={pix_per_m:25,pix_offset:[0,0],normal_y_axis:false};
const cover=[[0,0],[2,0],[2,2],[0,2]];
const seg={name:'HallSeg',image:{width:720,height:576},position:[1,1,3],visibility_polygon:cover,
  calibration:{homography:[[.01,0,0],[0,.01,0],[0,0,1]]}};
const wide={name:'HallWide',image:{width:1280,height:720},position:[1,1,3],visibility_polygon:cover,
  calibration:{distortion:false,map_coord_direction:'left-handed',intr_mtx:[[100,0,0],[0,100,0],[0,0,1]],
    rvec:[0,0,0],tvec:[0,0,5],R_t_mat:[[1,0,0,0],[0,1,0,0],[0,0,1,5]]}};
const raw = {image:config};
const camera = () => normalizeCameras(raw,[seg,wide]);
const close = (a,b,threshold=1e-8) => assert.ok(Math.hypot(...a.map((x,i)=>x-b[i]))<threshold, JSON.stringify({a,b}));

test('map raster uses the exact scale and makes positive world Y move down',()=>{
  assert.deepEqual(worldToMapPixel([24,12.6],config),{status:'VALID',point:[600,315]});
  assert.deepEqual(mapPixelToWorld([600,315],config),{status:'VALID',point:[24,12.6]});
  assert.deepEqual(mapPixelToWorld([765,405],config),{status:'VALID',point:[30.6,16.2]});
  assert.equal(mapPixelToWorld([766,0],config).status,'OUT_OF_BOUNDS');
  assert.equal(worldToMapPixel([1,Infinity],config).status,'INVALID');
  assert.equal(worldToMapPixel([1,2],{...config,normal_y_axis:true}).status,'INVALID');
  assert.equal(worldToMapPixel([1,2],{...config,pix_offset:[1,0]}).status,'INVALID');
});

test('coverage uses edge-inclusive solid polygons and fails closed on invalid vertices',()=>{
  assert.equal(containsPoint([0,1],cover),true);
  assert.equal(containsPoint([1,1],cover),true);
  assert.equal(containsPoint([1,0],cover),true);
  assert.equal(containsPoint([3,0],cover),false);
  assert.equal(containsPoint([NaN,1],cover),false);
  assert.equal(containsPoint([1,1],[[0,0],[0,1]]),false);
});

test('HallSeg preserves metre homography and labels valid points outside visibility',()=>{
  const [model]=camera();
  assert.equal(model.sensorId,'mono0');
  assert.equal(model.calibrationKind,'IMAGE_TO_MAP_HOMOGRAPHY');
  assert.deepEqual(imageToWorld(model,[100,150]),{status:'VALID',point:[1,1.5],inPublisherCoverage:true});
  assert.deepEqual(worldToImage(model,[1,1.5]),{status:'VALID',point:[100,150],inPublisherCoverage:true});
  assert.deepEqual(imageToWorld(model,[300,150]),{status:'VALID',point:[3,1.5],inPublisherCoverage:false});
  assert.equal(imageToWorld(model,[720,10]).status,'OUT_OF_BOUNDS');
  assert.equal(imageToWorld(model,[-1,10]).status,'OUT_OF_BOUNDS');
  assert.equal(worldToImage(model,[31,2]).status,'OUT_OF_BOUNDS');
});

test('HallWide uses K[R1 R2 t] instead of its declared display marker',()=>{
  const [,model]=camera();
  close(model.derivedOpticalCenter,[0,0,-5]);
  assert.deepEqual(model.position,[1,1,3]);
  assert.equal(model.calibrationKind,'PINHOLE_GROUND_HOMOGRAPHY');
  assert.deepEqual(worldToImage(model,[1,1.5]),{status:'VALID',point:[20,30],inPublisherCoverage:true});
  const projection=imageToWorld(model,[20,30]);
  assert.equal(projection.status,'VALID');
  assert.equal(projection.inPublisherCoverage,true);
  close(projection.point,[1,1.5]);
  assert.throws(()=>normalizeCameras(raw,[seg,{...wide,calibration:{...wide.calibration,tvec:[0,0,4]}}]),/extrinsics/);
});

test('malformed camera scopes, matrices, coordinates and horizons fail closed',()=>{
  assert.throws(()=>normalizeCameras(raw,[seg,seg]),/exactly HallSeg and HallWide/);
  assert.throws(()=>normalizeCameras(raw,[{...seg,image:{width:360,height:576}},wide]),/Invalid camera geometry/);
  assert.throws(()=>normalizeCameras(raw,[{...seg,calibration:{homography:[[1,0,0],[1,0,0],[0,0,1]]}},wide]),/Rank-deficient/);
  const [model]=normalizeCameras(raw,[{...seg,calibration:{homography:[[.01,0,0],[0,.01,0],[.01,0,-1]]}},wide]);
  assert.equal(imageToWorld(model,[100,50]).status,'HORIZON');
  assert.equal(imageToWorld(model,[NaN,50]).status,'INVALID');
  assert.equal(imageToWorld(null,[1,1]).status,'INVALID');
});

const directory=process.env.SMARTSTORE_CITIC_MAP_CONFIG;
const actual=(key)=>JSON.parse(readFileSync(join(directory,key+'.json'),'utf8'));
test('pinned actual source joins map rooms and camera projection with no accuracy promotion',{
  skip: !directory && 'Set SMARTSTORE_CITIC_MAP_CONFIG to the pinned map_config directory',
},()=>{
  const scope={datasetId:'citic-mtmc',revision:'7b2f3a6e2564f179ef33947bf2ef890d82817b02',
    siteId:'CITIC',sceneId:'HA',sessionId:'capture3',coordinateFrame:'citic_publisher_map',unit:'metre'};
  const model=buildSpatialModel({roomMap:actual('room_map'),cameraNodes:[actual('NodeHallSeg'),actual('NodeHallWide')],scope});
  assert.equal(model.map.rooms.length,9);
  assert.deepEqual(model.map.rooms.find(room=>room.id==='HA').doors,[[24,6.3],[24,12.6]]);
  assert.equal(model.scientific.localization,'NOT_EVALUATED');
  assert.equal(model.registration.physicalSynchronization,'UNVERIFIED');
  const [a,b]=model.cameras;
  close(b.derivedOpticalCenter,[29.37720711890658,12.55856613928659,-3.309567352975522]);
  assert.ok(Math.abs(b.sourceToOpticalCenterDistanceMetres-6.334139479643508)<1e-9);
  for(const [camera,pixel,expected] of [[a,[360,288],[27.370059228644738,12.730293512477012]],[b,[640,360],[25.40095736499681,6.5337407158847896]]]){
    const projection=imageToWorld(camera,pixel);
    assert.equal(projection.status,'VALID');
    assert.equal(projection.inPublisherCoverage,true);
    close(projection.point,expected);
    close(worldToImage(camera,projection.point).point,pixel);
  }
  assert.equal(imageToWorld(b,[0,0]).status,'BEHIND_CAMERA');
  assert.throws(()=>buildSpatialModel({scope:{...scope,unit:'pixel'}}),/Incompatible/);
});
