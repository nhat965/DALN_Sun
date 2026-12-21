// M07 · Chỉ dùng cảnh và phiên synthetic trong bộ nhớ.
import test from 'node:test';
import assert from 'node:assert/strict';
import {exampleScene, syntheticExample} from '../packages/shopmap/example.mjs';
import {projectFloor} from '../packages/shopmap/geometry.mjs';
import {importScene, scopeOf} from '../packages/shopmap/index.mjs';
import {projectAssociatedTracks} from '../packages/shopmap/mot.mjs';
import {barriers, observe} from '../packages/shopmap/spatial.mjs';
import {observeWithVertical} from '../packages/shopmap/vertical_observer.mjs';
import {verticalVisibility} from '../packages/shopmap/vertical_visibility.mjs';

const synthetic = (scene = exampleScene()) => importScene(JSON.stringify(scene),'m07',{synthetic:true});
const sessionFor = (map,frames = [[]]) => ({
  scope:scopeOf(map), session_id:'synthetic-07', clock:'frame_index', start:12, fps:10, frames,
});
const on = {vertical:true, height:2};
const point = {id:'P',x:1,y:3,kind:'detection',sources:[['A','1']]};

test('Mặc định giữ nguyên observe. Tắt toàn luồng thì M07 cũng tắt',async () => {
  const map = await synthetic();
  const session = sessionFor(map,[[point]]);
  for (const options of [undefined, {height:2}, {vertical:false,height:0}]) {
    assert.deepEqual(observeWithVertical(map,session,options),observe(map,session));
  }
  const disabled = observeWithVertical(null,session,{...on,enabled:false});
  assert.deepEqual(disabled,observe(null,session,{enabled:false}));
  assert.equal(disabled.frames,session.frames);
});

test('Từ chối enabled sai kiểu trước khi đọc hình học, kể cả khi tắt M07',async () => {
  const map = await synthetic(), session = sessionFor(map,[[point]]);
  const before = structuredClone({map,session});
  for (const enabled of ['false','true','',0,1,null]) {
    assert.throws(() => observeWithVertical(map,session,{...on,enabled}),/^Error: ENABLED$/);
    assert.throws(() => observeWithVertical(null,session,{enabled,vertical:false}),/^Error: ENABLED$/);
  }
  assert.deepEqual(observeWithVertical(map,session,{...on,enabled:true}),observeWithVertical(map,session,on));
  assert.deepEqual({map,session},before);
});

test('Chỉ bật bằng true và phải khai báo chiều cao, kể cả phiên toàn khung trống',async () => {
  const map = await synthetic(), session = sessionFor(map);
  for (const vertical of [1, 'false', 'true', null]) {
    assert.throws(() => observeWithVertical(map,session,{...on,vertical}),/VERTICAL_ENABLED/);
  }
  for (const height of [undefined, null, 0, -1, Infinity, NaN, '2', true]) {
    assert.throws(() => observeWithVertical(map,session,{vertical:true,height}),/VERTICAL_HEIGHT/);
  }
  assert.deepEqual(observeWithVertical(map,session,on).vertical.notes,[[]]);
});

test('Từ pixel hai camera qua hợp nhất đến M05 ở góc thứ ba, giữ dự đoán và khoảng trống',async () => {
  const scene = exampleScene();
  // Góc ngang nhìn theo +Y. Tại (4,2), v = 12 - 4Z nên chỉ Z > 1 lọt đáy ảnh.
  scene.cameras[2] = {
    id:'side', resolutions:[[8,8]], camera_xyz:[4,1,2],
    K:[[4,0,4],[0,4,4],[0,0,1]], E:[[1,0,0,-4],[0,0,-1,2],[0,1,0,-1]],
    floor_to_pixel:[[4,4,-20],[0,4,4],[0,1,-1]],
    pixel_to_floor:[[.25,.5,-3],[0,.125,.5],[0,.125,-.5]],
  };
  scene.objects = [{id:'shelf',kind:'shelf',rect:[3,1.25,5,1.5],height:1.625}];
  const map = await synthetic(scene), input = sessionFor(map);
  const pair = map.cameras.slice(0,2).map((camera,i) => ({
    scope:input.scope, session_id:input.session_id, frame:input.start, camera_id:camera.camera_id,
    local_id:'L', global_id:'P', kind:i ? 'prediction' : 'detection',
    image_space:'shopmap_input', resolution:[640,480], pixel:projectFloor(camera,[4,2]),
    association_status:'MATCHED', merge_status:'MERGED',
  }));
  const run = frames => observeWithVertical(map,projectAssociatedTracks(map,{...input,frames}),on);
  const result = run([pair,[],[{...pair[0],frame:input.start+2}]]);
  const {vertical,notes,frames} = result;
  assert.deepEqual(frames[0][0].source_kinds,['detection','prediction']);
  assert.equal(vertical.notes[0][0].kind,'prediction');
  assert.ok(notes[0][0].flags.includes('prediction'));
  assert.equal(notes[0][0].visibility.side,'outside_fov');
  const side = vertical.notes[0][0].visibility.side;
  assert.equal(side.status,'feet_outside');
  // Tia rời kệ tại t=1/2, nên phải có (2+Z)/2 >= 1,625. Còn 0,75 m trên 2 m.
  assert.ok(Math.abs(side.inFrameFraction - .5) < 1e-12);
  assert.ok(Math.abs(side.visibleFraction - .375) < 1e-12);
  assert.deepEqual(vertical.notes[1],[]);
  assert.equal(vertical.notes[2][0].frame,input.start+2);
  assert.equal(notes[2][0].gap_frames,1);
  for (const patch of [{session_id:'other'},{frame:0},{scope:{...input.scope,store_id:'other'}}]) {
    assert.throws(() => run([[pair[0],{...pair[1],...patch}]]),/OBSERVATION_SCOPE/);
  }
  assert.throws(() => run([[{...pair[0],image_space:'raw'}]]),/IMAGE_SPACE/);
});

test('Đối chiếu mọi điểm và camera với M05, giữ nguyên toàn bộ khung và cảnh báo',async context => {
  const {map,session,review} = await syntheticExample();
  const before = structuredClone({map,session});
  const height = 1.5;
  const {vertical,...base} = observeWithVertical(map,session,{vertical:true,height,nearMetres:.25});
  assert.equal(base.frames,session.frames);
  assert.deepEqual(base,review);
  assert.deepEqual({map,session},before);
  const {frames,...metadata} = session;
  const {notes,...details} = vertical;
  assert.deepEqual(details,{...metadata,height_m:height});
  assert.equal(details.scope.provenance,'synthetic');
  assert.deepEqual(notes.map(row => row.length),frames.map(row => row.length));
  let pairs = 0, differences = 0;
  for (const [t,row] of frames.entries()) for (const [i,p] of row.entries()) {
    const note = notes[t][i];
    assert.equal(note.id,p.id);
    assert.equal(note.frame,session.start+t);
    assert.equal(Object.keys(note.visibility).length,map.cameras.length);
    for (const {camera_id:c} of map.cameras) {
      const profile = note.visibility[c];
      assert.deepEqual(profile,verticalVisibility(map,c,[p.x,p.y],{enabled:true,height}));
      pairs++;
      const legacy = review.notes[t][i].visibility[c];
      if (profile.status !== legacy) {
        assert.equal(legacy,'feet_hidden');
        assert.equal(profile.status,'occluded_candidate');
        assert.equal(profile.visibleFraction,0);
        differences++;
      }
    }
  }
  context.diagnostic(`synthetic · ${frames.length} khung, ${frames.flat().length} điểm, ${differences}/${pairs} cặp khác trạng thái`);
  assert.equal(pairs,900);
  assert.equal(differences,38);
});

test('Đối chứng bằng tia rời rạc trên cảnh synthetic có camera cao hơn kệ và đoạn thử',async context => {
  const {map,session} = await syntheticExample();
  const height = 1.5, samples = 256;
  const {vertical,notes} = observeWithVertical(map,session,{vertical:true,height});
  let maxError = 0, pairs = 0, changed = 0;
  for (const camera of map.cameras) {
    const {camera_id:c, camera_parameters:{center:[x,y,z]}} = camera;
    assert.ok(z > height && map.obstacles.every(o => z > o.height));
    for (const [t,row] of session.frames.entries()) for (const [i,p] of row.entries()) {
      // Kéo dài tia đến sàn để chiếu qua H. Với từng kệ, chỉ xét đoạn dưới nóc.
      const at = u => [x+u*(p.x-x),y+u*(p.y-y)];
      function ray(h) {
        if (!projectFloor(camera,at(z/(z-h)))) return 'outside';
        for (const box of map.obstacles) {
          if (h >= box.height) continue;
          const entry = at((z-box.height)/(z-h));
          if (barriers({obstacles:[box]},entry,[p.x,p.y]).length) return 'blocked';
        }
        return 'visible';
      }
      const profile = vertical.notes[t][i].visibility[c], foot = ray(0);
      assert.equal(profile.footInFrame,foot !== 'outside');
      assert.equal(profile.footVisible,foot === 'visible');
      let inside = 0, visible = 0;
      for (let j=0; j<samples; j++) {
        const state = ray((j+.5)*height/samples);
        if (state !== 'outside') inside++;
        if (state === 'visible') visible++;
      }
      assert.ok(Math.abs(profile.inFrameFraction-inside/samples) <= 1/samples);
      maxError = Math.max(maxError,Math.abs(profile.visibleFraction-visible/samples));
      if (profile.status !== notes[t][i].visibility[c]) {
        assert.equal(visible,0);
        changed++;
      }
      pairs++;
    }
  }
  assert.ok(maxError <= 1/samples);
  context.diagnostic(`${pairs*samples} tia, sai lệch tỷ lệ nhìn thấy tối đa ${maxError}, 0/${changed*samples} tia thấy ở các cặp khác trạng thái`);
});

test('Giữ đường vòng và xung đột camera. Ngoài sàn vẫn là unknown',async () => {
  const map = await synthetic();
  const session = sessionFor(map,[[point],[{...point,x:4,sources:[['A','1'],['A','2']]}],[{...point,x:-1}]]);
  const {vertical,...base} = observeWithVertical(map,session,{...on,route:true});
  assert.deepEqual(base,observe(map,session,{route:true}));
  assert.ok(base.notes[1][0].route.length > 3);
  assert.ok(base.notes[1][0].flags.includes('camera_conflict'));
  assert.equal(vertical.notes[2][0].visibility.A.status,'unknown');
  assert.equal(vertical.notes[2][0].visibility.A.visibleFraction,null);
});

test('Chặn MAP_ONLY, sai phạm vi, đồng hồ, trục Z và raster',async () => {
  const scene = exampleScene();
  scene.quality.connected = false;
  const limited = await synthetic(scene);
  assert.equal(limited.validation_status,'MAP_ONLY');
  assert.throws(() => observeWithVertical(limited,sessionFor(limited,[[point]]),on),/MAP_ONLY/);
  const map = await synthetic(), session = sessionFor(map,[[point]]);
  for (const key of Object.keys(session.scope)) {
    const scope = {...session.scope,[key]:'other'};
    assert.throws(() => observeWithVertical(map,{...session,scope},on),/SCOPE_MISMATCH/);
  }
  for (const patch of [{session_id:''},{clock:'seconds'},{fps:0},{start:-1},{frames:Array(20001).fill([])}]) {
    assert.throws(() => observeWithVertical(map,{...session,...patch},on),/SESSION_CLOCK/);
  }
  for (const patch of [{axes:'Z_DOWN'},{ground_z:1}]) {
    const bad = {...map,coordinate_system:{...map.coordinate_system,...patch}};
    assert.throws(() => observeWithVertical(bad,session,on),/COORDINATES/);
  }
  map.cameras[0].camera_parameters.image_space = 'raw';
  assert.throws(() => observeWithVertical(map,session,on),/IMAGE_SPACE/);
});

test('Kiểm cả phiên trước M05, kể cả nguồn cuối và ngân sách điểm × camera × vật cản',async () => {
  const scene = exampleScene();
  scene.objects = Array.from({length:250},(_,i) => ({...scene.objects[0],id:String(i)}));
  const map = await synthetic(scene);
  const run = frames => observeWithVertical(map,sessionFor(map,frames),on);
  assert.throws(() => run([[point],[{...point,sources:[['missing','1']]}]]),/TRACK_SOURCE/);
  assert.throws(() => run([[point,point]]),/TRACK_POINT/);
  assert.throws(() => run([[{...point,source_kinds:['prediction']}]]),/TRACK_ORIGIN/);
  assert.throws(() => run([[{...point,spread_m:-1}]]),/TRACK_SPREAD/);
  assert.throws(() => run([Array(129).fill(point)]),/FRAME_SIZE/);
  assert.throws(() => run(Array(4001).fill([point])),/FRAME_SIZE/);
});
