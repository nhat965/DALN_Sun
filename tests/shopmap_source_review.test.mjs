// Chỉ dùng cảnh synthetic do exampleScene sinh trong bộ nhớ.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {exampleScene} from '../packages/shopmap/example.mjs';
import {importScene,coordinates} from '../packages/shopmap/index.mjs';
import {sourceReview} from '../packages/shopmap/source_review.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');
const on = {enabled:true,synthetic:true};
async function setup() {
  const raw = exampleScene();
  const scene = JSON.stringify(raw);
  const map = await importScene(scene,'fixture',{synthetic:true});
  const pins = {store_id:map.store_id,map_version:map.map_version,calibration_version:map.calibration_version,
    manifest:hash('synthetic manifest'),sceneCalibration:hash('synthetic calibration')};
  const objects = map.obstacles.map(o=>({...o,viewCount:2,reproducedFolds:3,
    byOmittedCamera:{A:{kind:o.kind,iou:1,views:['B']},B:{kind:o.kind,iou:.5,views:['A']},
      C:{kind:o.kind,iou:1,views:['A','B']}}}));
  objects[0].byOmittedCamera.A=null;
  objects[0].reproducedFolds=2;
  const doc = {experiment:'M08',site:pins.store_id,source:'synthetic',provenance:'synthetic',
    sceneCalibration:pins.sceneCalibration,manifest:pins.manifest,status:'MAP_ONLY',physicalAccuracy:null,
    frameId:map.coordinate_system.frame_id,scaleVerified:false,physicalSyncVerified:false,
    protocol:{fixedFloor:true,baselineObjectsVerified:true,omittedSource:'points_only',sceneChanged:false,
      coordinateSystem:coordinates,lengthUnit:'nominal_m',minIoU:.5,widthM:raw.width,depthM:raw.depth},
    results:{objects,objectCount:4,cameraCount:3,leaveOneOut:['A','B','C'].map(omittedCamera=>({omittedCamera}))}};
  function run(absent,opts=on,patch={}) {
    const text = JSON.stringify(doc);
    return sourceReview(scene,text,{...pins,evidence:hash(text),...patch},absent,opts);
  }
  return {doc,run,pins,scene};
}

test('Mặc định tắt và từ chối cờ sai kiểu',async()=>{
  assert.equal(await sourceReview(),null);
  for (const enabled of ['true',1,null]) {
    await assert.rejects(sourceReview(null,null,null,null,{enabled}),/ENABLED/);
  }
});

test('Phân biệt mất từng nguồn quan trọng với mất hết nguồn hỗ trợ',async()=>{
  const {run} = await setup();
  assert.deepEqual((await run([])).forReview,[]);
  assert.deepEqual((await run(['A'])).forReview,[{
    objectId:'01',kind:'shelf',criticalAbsent:['A'],noSupportingSource:false}]);
  const report = await run(['B','A']);
  assert.equal(report.status,'MAP_ONLY');
  assert.equal(report.scope.provenance,'synthetic');
  assert.equal(report.affectsTracking,false);
  assert.equal(report.physicalAccuracy,null);
  assert.equal(report.forReview.length,4);
  assert.ok(report.forReview.every(v=>v.noSupportingSource));
  assert.deepEqual((await run(['C'])).forReview,[]);
});

test('Không đọc cảnh synthetic như bản dựng và không nhận sai cửa hàng hoặc phiên bản',async()=>{
  const {run} = await setup();
  await assert.rejects(run([],{enabled:true}),/SCENE_ORIGIN/);
  for (const key of ['manifest','sceneCalibration','evidence','map_version','calibration_version','store_id']) {
    await assert.rejects(run([],on,{[key]:hash('sai')}),/SOURCE_(HASH|REVISION|SCOPE)/);
  }
  for (const absent of [null,'A',['A','A'],['X'],['A','B','C']]) {
    await assert.rejects(run(absent),/SOURCE_ABSENT/);
  }
});

test('Bằng chứng có đúng băm vẫn phải khớp từng camera, vật, sàn và trạng thái',async()=>{
  for (const change of [
    d=>{d.protocol.widthM+=1;},d=>{d.scaleVerified=true;},d=>{d.frameId='shopmap:khac';},
    d=>{d.results.leaveOneOut.reverse();},d=>{d.results.objects.pop();},
    d=>{d.results.objects[0].rect[0]=1;},d=>{d.results.objects[0].views=['B','C'];},
    d=>{d.results.objects[0].byOmittedCamera.B.views=['B'];},
    d=>{d.results.objects[0].byOmittedCamera.C=null;},
    d=>{d.results.objects[0].byOmittedCamera.A=false;},
  ]) {
    const {doc,run} = await setup();
    change(doc);
    await assert.rejects(run(['A']),/SOURCE_/);
  }
});
