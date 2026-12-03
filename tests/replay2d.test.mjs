import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { seconds, makeTimeline, seek, step, switchMode, cameraTransform, scaleBox, worldTransform, pathSegments, assertModeRows } from '../packages/replay2d/core.mjs';
import { authorizedFile, prepareReplay, publishReplay, verifyPublishedReplay, validateReplayBundle } from '../packages/replay2d/index.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const scope={dataset_id:'test',session_id:'session'};
const entries=[0,1,2].map(frame=>({timeline_id:'one',scope,frame}));
test('rational timebase uses timestamp ticks, not frame index',()=>assert.equal(seconds({status:'AVAILABLE',ticks:1024,timebase:{numerator:1,denominator:15360,unit:'second'}}),1/15));
test('malformed timebase rejected',()=>assert.throws(()=>seconds({status:'AVAILABLE',ticks:1,timebase:{numerator:1,denominator:0,unit:'second'}}),/TIMEBASE/));
test('timeline seeking and stepping clamp to domain',()=>{const t=makeTimeline('PREDICTED',entries);assert.equal(seek(t,2).index,2);assert.equal(step(t,10).index,2);assert.equal(step(seek(t,2),-1).index,1)});
test('incompatible timelines and sessions rejected',()=>{assert.throws(()=>makeTimeline('PREDICTED',[...entries,{...entries[0],timeline_id:'other'}]),/INCOMPATIBLE/);assert.throws(()=>makeTimeline('PREDICTED',[...entries,{...entries[0],scope:{...scope,session_id:'other'}}]),/INCOMPATIBLE/)});
test('mode switch resets timeline and selection',()=>{const b={modes:{PREDICTED:{mode:'PREDICTED',timeline:entries},GROUND_TRUTH:{mode:'GROUND_TRUTH',timeline:entries}}};const s=switchMode(b,'GROUND_TRUTH');assert.equal(s.timeline.index,0);assert.equal(s.selected,null)});
test('mode rows reject mixing and synthetic masquerade',()=>{assert.throws(()=>assertModeRows('PREDICTED',[{mode:'GROUND_TRUTH',provenance:'REAL'}]),/MIXING/);assert.throws(()=>assertModeRows('SYNTHETIC',[{mode:'SYNTHETIC',provenance:'REAL'}]),/MIXING/)});
test('camera letterbox transform preserves XYXY geometry',()=>{const t=cameraTransform(896,672,448,400);const b=scaleBox({format:'XYXY',coordinate_space:'SENSOR_REGION_DISTORTED_PIXELS',image_width:896,image_height:672,values:[100,100,300,300]},t,896,672);assert.deepEqual(b,{x:50,y:82,width:100,height:100})});
test('invalid camera box and dimensions rejected',()=>{assert.throws(()=>cameraTransform(0,1,1,1),/DIMENSION/);assert.throws(()=>scaleBox({format:'XYXY',coordinate_space:'SENSOR_REGION_DISTORTED_PIXELS',image_width:896,image_height:672,values:[10,10,5,20]},cameraTransform(896,672,448,336),896,672),/BOX/)});
test('world transform maps metres and flips y axis',()=>{const t=worldTransform([-2,2,-1,3],400,400,20);assert.equal(t.x(-2),20);assert.equal(t.y(3),20);assert.equal(t.x(0),200)});
test('continuity breaks and missing/terminated points never connect',()=>{const base={id:'a',segment:'s',camera:'c',observation_state:'OBSERVED',lifecycle_state:'ACTIVE',position:[0,0],smoothed:[1,1]};const pts=[{...base,frame:0},{...base,frame:1},{...base,frame:2,observation_state:'MISSING',position:null},{...base,frame:3},{...base,frame:4,lifecycle_state:'TERMINATED',position:null},{...base,frame:5,segment:'s2'}];assert.deepEqual(pathSegments(pts).map(x=>x.length),[2,1,1]);assert.deepEqual(pathSegments(pts,'smoothed').map(x=>x.length),[2,1,1])});
test('resource and path limits reject escapes, symlinks and oversize files',()=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'replay-path-'));try{fs.writeFileSync(path.join(d,'ok'),'yes');fs.writeFileSync(path.join(d,'big'),Buffer.alloc(11));assert.equal(authorizedFile(d,'ok'),fs.realpathSync.native(path.join(d,'ok')));assert.throws(()=>authorizedFile(d,'../outside'),/PATH/);assert.throws(()=>authorizedFile(d,'big',10),/LIMIT/);try{fs.symlinkSync(path.join(os.tmpdir(),'outside'),path.join(d,'link'));assert.throws(()=>authorizedFile(d,'link'),/ENOENT|UNAUTHORIZED/)}catch(e){if(e.code!=='EPERM')throw e}}finally{fs.rmSync(d,{recursive:true,force:true})}});
test('real evidence verifies and modes remain isolated',()=>{const b=prepareReplay(root);assert.equal(b.modes.PREDICTED.points.length,197);assert.equal(b.modes.GROUND_TRUTH.points.length,200);assert.equal(b.modes.SYNTHETIC.points.length,20);assert.equal(b.modes.PREDICTED.summary.ambiguous_candidates,2);assert.equal(b.modes.PREDICTED.availability.real_dwell,'UNAVAILABLE_NO_AUTHORIZED_ZONE_GEOMETRY');assert.ok(!b.modes.PREDICTED.zones);assert.ok(!b.modes.GROUND_TRUTH.points.some(x=>x.id.startsWith('global-track:')));assert.ok(b.modes.SYNTHETIC.zones.every(x=>x.provenance==='SYNTHETIC'))});
test('replay contract dispatch rejects changed versions and zone leaks',()=>{const b=prepareReplay(root);assert.throws(()=>validateReplayBundle({...b,schema_version:'1.1.0'}),/VERSION/);assert.throws(()=>validateReplayBundle({...b,modes:{...b.modes,PREDICTED:{...b.modes.PREDICTED,zones:[]}}}),/ZONE_LEAK/)});
test('deterministic replay data and diagnostic feature are intact',()=>{const a=prepareReplay(root),b=prepareReplay(root);assert.deepEqual(a,b);const f=a.modes.PREDICTED.features.find(x=>Math.abs(x.metres-2.060145)<.00001);assert.ok(f);assert.ok(Math.abs(f.speed-3.863)<.01);assert.ok(a.modes.PREDICTED.points.some(x=>x.id===f.id))});
test('viewer safely renders labels through textContent',()=>{const code=fs.readFileSync(path.join(root,'packages/replay2d/viewer.js'),'utf8');assert.ok(code.includes('.textContent='));assert.ok(!code.includes('innerHTML'));assert.ok(!code.includes('eval('))});
test('decoded camera frames match sensor0 box dimensions and source provenance',()=>{
  const bin=process.env.SMARTSTORE_FFMPEG_DIR??path.join(root,'.tools/ffmpeg/bin');
  const ffmpeg=path.join(bin,process.platform==='win32'?'ffmpeg.exe':'ffmpeg');
  const ffprobe=path.join(bin,process.platform==='win32'?'ffprobe.exe':'ffprobe');
  const r=publishReplay({repoRoot:root,runName:`replay-crop-test-${process.pid}-${Date.now()}`,ffmpeg});
  try{for(const camera of ['C0001055_v4','C0001056_v2']){
    const probe=spawnSync(ffprobe,['-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','json',path.join(r.directory,'frames',camera,'frame-000085.jpg')],{encoding:'utf8'});
    assert.equal(probe.status,0);assert.deepEqual(JSON.parse(probe.stdout).streams,[{width:896,height:672}]);
  }assert.deepEqual(r.camera_transform.crop_xywh,[0,0,896,672]);assert.match(r.source_snapshot.git_revision,/^[a-f0-9]{40}$/);verifyPublishedReplay(r.directory);
  }finally{fs.rmSync(r.directory,{recursive:true,force:true})}
});
test('publication integrity, tamper rejection and no overwrite',()=>{const name=`replay-test-${process.pid}-${Date.now()}`;const r=publishReplay({repoRoot:root,runName:name});try{assert.equal(verifyPublishedReplay(r.directory).semantic_sha256,r.semantic_sha256);assert.throws(()=>publishReplay({repoRoot:root,runName:name}),/NO_SILENT_OVERWRITE/);fs.appendFileSync(path.join(r.directory,'run-report.json'),' ');assert.throws(()=>verifyPublishedReplay(r.directory),/INTEGRITY/)}finally{fs.rmSync(r.directory,{recursive:true,force:true})}});
