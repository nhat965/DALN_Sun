import test from 'node:test';
import assert from 'node:assert/strict';
import {exampleScene} from '../packages/shopmap/example.mjs';
import {importScene} from '../packages/shopmap/index.mjs';
import {visibility} from '../packages/shopmap/spatial.mjs';
import {verticalVisibility} from '../packages/shopmap/vertical_visibility.mjs';

const synthetic = scene => importScene(JSON.stringify(scene),'m05',{synthetic:true});
const measure = (map,point,height) => verticalVisibility(map,'A',point,{enabled:true,height});
const shelf = (rect,height) => ({kind:'shelf',rect,height});

// Camera synthetic nhìn theo +Y, độ sâu y-1, pixel (4+4(x-4)/(y-1), 4+4(2-z)/(y-1)).
function horizontal(...boxes) {
  const camera = {
    id:'A', resolutions:[[8,8]], camera_xyz:[4,1,2],
    K:[[4,0,4],[0,4,4],[0,0,1]], E:[[1,0,0,-4],[0,0,-1,2],[0,1,0,-1]],
    floor_to_pixel:[[4,4,-20],[0,4,4],[0,1,-1]],
    pixel_to_floor:[[.25,.5,-3],[0,.125,.5],[0,.125,-.5]],
  };
  return synthetic({...exampleScene(),cameras:[camera],
    objects:boxes.map((box,i) => ({...box,id:String(i)}))});
}

test('Tắt mặc định, không đọc bản đồ. Khi bật kiểm tra camera, XY và chiều cao',async () => {
  assert.equal(verticalVisibility(null),null);
  assert.equal(verticalVisibility(null,null,null,{enabled:false,height:0}),null);
  const map = await horizontal();
  assert.throws(() => verticalVisibility(map,'A',[4,5],{enabled:'false'}),/ENABLED/);
  assert.throws(() => verticalVisibility(map,'missing',[4,5],{enabled:true}),/RAY/);
  for (const height of [0,-1,Infinity,NaN,'1.5']) assert.throws(() => measure(map,[4,5],height),/RAY/);
  for (const point of [[4],[4,5,6],[4,NaN],new Array(2)]) assert.throws(() => measure(map,point),/RAY/);
  assert.deepEqual(measure(map,[4,7.01]),{
    inFrameFraction:null,visibleFraction:null,footInFrame:null,footVisible:null,status:'unknown',
  });
  assert.equal(measure(map,[4,7]).status,'visible_candidate');
});

test('Giữ các ca cổ điển trên bản đồ mẫu và không sửa đầu vào',async () => {
  const map = await synthetic(exampleScene());
  const before = structuredClone(map);
  for (const [id,point,status] of [
    ['A',[9,6],'outside_fov'], ['A',[-1,0],'unknown'], ['A',[1,1],'visible_candidate'],
    ['A',[3.9,3.1],'feet_hidden'], ['B',[3.9,3.1],'occluded_candidate'],
  ]) {
    assert.equal(visibility(map,id,point),status);
    assert.equal(verticalVisibility(map,id,point,{enabled:true}).status,status);
  }
  assert.deepEqual(map,before);
});

test('Chân bị cắt đáy, thân trong ảnh kể cả khi cả hai đầu đoạn ngoài ảnh',async () => {
  const map = await horizontal();
  assert.equal(visibility(map,'A',[4,2]),'outside_fov');
  assert.deepEqual(measure(map,[4,2]),{
    inFrameFraction:1/3,visibleFraction:1/3,footInFrame:false,footVisible:false,status:'feet_outside',
  });
  // Tại y=2 chỉ 1 < Z <= 3 lọt ảnh. Tại y=3 chỉ riêng chân chạm mép dưới.
  assert.deepEqual(measure(map,[4,2],4),{
    inFrameFraction:.5,visibleFraction:.5,footInFrame:false,footVisible:false,status:'feet_outside',
  });
  assert.deepEqual(measure(map,[4,3]),{
    inFrameFraction:1,visibleFraction:1,footInFrame:false,footVisible:false,status:'feet_outside',
  });
});

test('Rìa trái thuộc ảnh, rìa phải bị loại, độ sâu phải dương',async () => {
  const map = await horizontal();
  assert.deepEqual(measure(map,[1,4]),{
    inFrameFraction:1,visibleFraction:1,footInFrame:true,footVisible:true,status:'visible_candidate',
  });
  for (const xy of [[7,4],[4,1],[4,1-1e-10],[4,0]]) {
    assert.deepEqual(measure(map,xy,2),{
      inFrameFraction:0,visibleFraction:0,footInFrame:false,footVisible:false,status:'outside_fov',
    });
  }
  assert.ok(measure(map,[4,1+1e-10],2).visibleFraction > 0);
});

test('Ảnh 8×8, 400 điểm thập phân đúng biên và 800 điểm dịch ±1e-10 m',async () => {
  const map = await horizontal();
  // Tính bằng cm nguyên để x và y được làm tròn độc lập. Tại d=200 cm chân chạm đáy.
  for (let d=200; d<400; d++) for (const side of [-1,1]) {
    const x = (400+side*d)/100, y = (100+d)/100;
    for (const dx of [-1e-10,0,1e-10]) {
      const inside = side < 0 ? dx >= 0 : dx < 0;
      const foot = inside && d > 200;
      assert.deepEqual(measure(map,[x+dx,y],2),{
        inFrameFraction:Number(inside),visibleFraction:Number(inside),
        footInFrame:foot,footVisible:foot,
        status:!inside ? 'outside_fov' : foot ? 'visible_candidate' : 'feet_outside',
      },`x=${x}, y=${y}, dx=${dx}`);
    }
  }
});

test('Chân đúng mép trên thuộc ảnh, đúng mép dưới bị loại, dịch vào vẫn thấy đoạn ngắn',async () => {
  const map = await synthetic({...exampleScene(),objects:[]});
  // Camera nhìn xuống, mép trên C ở y=1.6+3.1, mép dưới B ở y=5.3-3.4.
  for (const [id,x,y,inward] of [['C',8.2,4.7,-1],['B',7.7,1.9,1]]) {
    const at = dy => verticalVisibility(map,id,[x,y+dy],{enabled:true,height:2});
    assert.equal(at(0).footInFrame,id === 'C');
    assert.equal(at(0).visibleFraction,0);
    assert.equal(at(-inward*1e-10).footInFrame,false);
    assert.ok(at(inward*1e-10).visibleFraction > 0);
  }
});

test('Đỉnh đoạn vừa chạm đáy hoặc mép trên không tạo dải thừa hay thiếu',async () => {
  const map = await horizontal();
  for (let i=1; i<200; i++) {
    // Với d=y-1, ảnh chứa 2-d < Z <= 2+d.
    const bottom = (200-i)/100, top = (400+i)/100;
    const near = height => measure(map,[4,(100+i)/100],height).visibleFraction;
    const far = height => measure(map,[4,(300+i)/100],height).visibleFraction;
    assert.equal(near(bottom),0);
    assert.ok(near(bottom+1e-10) > 0);
    assert.equal(far(top),1);
    assert.ok(far(top+1e-10) < 1);
  }
});

test('Phân biệt hệ số Z triệt tiêu do phép chiếu với hệ số nhỏ thực sự',async () => {
  const base = {id:'A',resolutions:[[8,8]],camera_xyz:[4,1,2]};
  const scene = camera => synthetic({...exampleScene(),objects:[],cameras:[{...base,...camera}]});
  // u = 3(x-4)+4(y-1). Hệ số 2.4×0.6 − 1.8×0.8 của Z phải triệt tiêu.
  const rolled = await scene({
    K:[[2.4,1.8,4],[0,4,4],[0,0,1]], E:[[.8,0,.6,-4.4],[.6,0,-.8,-.8],[0,1,0,-1]],
    floor_to_pixel:[[3,4,-16],[2.4,4,-7.2],[0,1,-1]],
    pixel_to_floor:[[-1/6,.625,-11/6],[-.125,.15625,.875],[-.125,.15625,-.125]],
  });
  assert.equal(measure(rolled,[0,4],2).visibleFraction,1);
  // u = 4x+s(1-Z). Tại x=0, đúng nửa đoạn nằm trong ảnh cho cả hai dấu.
  for (const s of [-1e-18,1e-18]) {
    const tiny = await scene({
      camera_xyz:[s/4,1,2],K:[[4,s,0],[0,4,4],[0,0,1]],
      E:[[1,0,0,-s/4],[0,0,-1,2],[0,1,0,-1]],
      floor_to_pixel:[[4,0,s],[0,4,4],[0,1,-1]],
      pixel_to_floor:[[.25,-s/32,s/8],[0,.125,.5],[0,.125,-.5]],
    });
    const result = measure(tiny,[0,4],2);
    assert.equal(result.visibleFraction,.5);
    assert.equal(result.footInFrame,s > 0);
  }
});

test('Camera nhìn xuống, độ sâu thay đổi và đoạn có thể vượt qua tâm camera',async () => {
  const map = await synthetic({...exampleScene(),objects:[]});
  assert.equal(measure(map,[2,2],4).visibleFraction,3.5/4);
  // Chỉ Z=0 chạm cạnh trên. Cờ chân độc lập với độ dài trong ảnh.
  assert.deepEqual(measure(map,[2,5.5]),{
    inFrameFraction:0,visibleFraction:0,footInFrame:true,footVisible:true,status:'outside_fov',
  });
  // x=6 cho u=320+960/(3.5-Z), ra khỏi mép phải tại Z=0.5.
  assert.deepEqual(measure(map,[6,2]),{
    inFrameFraction:1/3,visibleFraction:1/3,footInFrame:true,footVisible:true,status:'visible_candidate',
  });
});

test('Chỉ trừ phần che giao với khoảng trong ảnh, mẫu số luôn là chiều cao',async () => {
  const map = await horizontal(shelf([3,1.25,5,1.5],1.625));
  // Tia rời hộp tại t=1/2. Z bị che đến 1.25, trong ảnh từ 1 đến 1.5.
  assert.deepEqual(measure(map,[4,2]),{
    inFrameFraction:1/3,visibleFraction:1/6,footInFrame:false,footVisible:false,status:'feet_outside',
  });
  const blocked = await horizontal(shelf([3,1.25,5,1.5],1.75));
  assert.deepEqual(measure(blocked,[4,2]),{
    inFrameFraction:1/3,visibleFraction:0,footInFrame:false,footVisible:false,status:'occluded_candidate',
  });
});

test('Hợp bóng kệ lồng, trùng và rời nhau không phụ thuộc thứ tự',async () => {
  const outer = shelf([3,2,5,3],1.5); // che tới Z=1
  const inner = shelf([3.5,2.25,4.5,2.75],1.125);
  const far = shelf([3,3.5,5,4],1.4375); // che tới Z=1.25
  assert.equal(measure(await horizontal(outer,inner,outer),[4,5]).visibleFraction,1/3);
  for (const boxes of [[outer,inner,far],[far,inner,outer]]) {
    assert.deepEqual(measure(await horizontal(...boxes),[4,5]),{
      inFrameFraction:1,visibleFraction:1/6,footInFrame:true,footVisible:false,status:'feet_hidden',
    });
  }
});

test('Chạm nóc, chạy dọc mặt, chạm góc hoặc chỉ chạm đích đều không xuyên hộp',async () => {
  const map = await horizontal(shelf([3,2,5,3],1),shelf([4,2,5,3],3),shelf([3,5,5,6],3));
  assert.equal(measure(map,[4,5]).footVisible,true);
  const corner = await horizontal(shelf([4,3,5,4],3));
  assert.equal(measure(corner,[6,5]).visibleFraction,1);
  assert.equal(measure(corner,[5.99,5]).visibleFraction,0);
  const decimal = await horizontal(shelf([4.02,1,5,1.05],3));
  assert.equal(measure(decimal,[6,6]).footVisible,true);
  assert.equal(measure(decimal,[6.0000000001,6]).footVisible,false);
});

test('Tiếp xúc ở hai đầu đoạn không tạo dải che hoặc dải nhìn giả do làm tròn',async () => {
  const at = async (i,h) => measure(await horizontal(shelf([3,1,5,1+i/20],h)),[4,6]);
  // t=i/100, kiểm tra lần lượt tia tới Z=0 và Z=1.5. Hộp phải cao hơn 0.05 m.
  for (let i=1; i<100; i++) {
    if (i<=97) assert.equal((await at(i,(100-i)/50)).footVisible,true,'chân '+i);
    assert.equal((await at(i,(400-i)/200)).visibleFraction,0,'đỉnh '+i);
  }
  assert.equal((await at(20,1.6000000001)).footVisible,false);
  assert.ok((await at(20,1.8999999999)).visibleFraction > 0);
});

test('Góc thập phân ở 1/5 đường đi và hai phía rất gần',async () => {
  // Tọa độ phần trăm mét. Điểm chạm X được tính bằng số nguyên.
  for (let i=1; i<=15; i++) {
    const left = 400+2*i;
    const x = (400+10*i)/100;
    const map = await horizontal(shelf([left/100,1,6,2],3));
    assert.equal(measure(map,[x,6]).visibleFraction,1,'chạm '+i);
    assert.equal(measure(map,[x-1e-10,6]).visibleFraction,1,'ngoài '+i);
    assert.equal(measure(map,[x+1e-10,6]).visibleFraction,0,'trong '+i);
  }
});

test('Nóc trên tâm camera dùng điểm vào, kể cả camera nằm trong hộp',async () => {
  const tall = await horizontal(shelf([3,2,5,3],2.25)); // t vào 1/4, che tới Z=3
  assert.equal(measure(tall,[4,5],4).visibleFraction,.25);
  const inside = await horizontal(shelf([3,0,5,2],2.25));
  assert.equal(measure(inside,[4,5],4).status,'occluded_candidate');
  const level = await horizontal(shelf([3,0,5,2],2));
  assert.equal(measure(level,[4,5],4).visibleFraction,.5);
});
