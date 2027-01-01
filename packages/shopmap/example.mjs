// M05/M07 synthetic fixture. Coordinates are compatibility inputs, not a physical site.
import { floorProjection, inverse3 } from './geometry.mjs';
import { coordinates, importScene, scopeOf } from './index.mjs';
import { observe } from './spatial.mjs';

export function downwardCamera(id, x, y, z, focal=240) {
  const K = [[focal,0,320],[0,focal,240],[0,0,1]];
  const E = [[1,0,0,-x],[0,-1,0,y],[0,0,-1,z]];
  const projection = floorProjection(K,E);
  return { id, K, E, camera_xyz:[x,y,z], resolutions:[[640,480]],
    floor_to_pixel:projection, pixel_to_floor:inverse3(projection) };
}

export function exampleScene() {
  const shapes = [[2,1.6,3.3,4.8],[4.5,1.6,5.6,4.8],[6.6,1.6,7.7,4.8],[0.4,5.8,3,6.5]];
  return { version:1, source:'M05 / M07 synthetic compatibility scene', asset_type:'synthetic',
    synthetic_fixture:true, scale_verified:false, coordinate_system:coordinates,
    width:10, depth:7, walls:['left','right','back'], warnings:['Mẫu tổng hợp, chỉ dùng để thử hình học.'],
    quality:{ connected:true, usable_for_review:true, floor_inlier_fraction:1 },
    cameras:[downwardCamera('A',2,2,3.5),downwardCamera('B',7.7,5.3,3.4),downwardCamera('C',8.2,1.6,3.1)],
    objects:shapes.map((rect,i) => ({ id:String(i+1).padStart(2,'0'), kind:i===3?'counter':'shelf',
      height:i===3?1:1.9, views:['A','B'], rect })) };
}

export async function syntheticExample() {
  const sceneText = JSON.stringify(exampleScene()), store = 'm07-synthetic';
  const map = await importScene(sceneText,store,{synthetic:true});
  const frames = Array.from({length:101}, (_,i) => {
    const row = [];
    const add = (id,x,y,camera,ref,kind='detection') => row.push({ id, x, y, kind, sources:[[camera,ref]] });
    const x = 0.8+0.08*i;
    add('G1',x,1,x<6?'A':'C','1');
    if (i<38 || i>45) add('G2',8.8-0.075*i,5.35,'B','2');
    add('G3',3.9,1+0.042*i,'A','3');
    if (i>=49 && i<=53) add('G4',x+0.18,1,'A','1','prediction');
    return row;
  });
  const session = { scope:scopeOf(map), session_id:'m07', clock:'frame_index', start:0, fps:10, frames };
  return { map, sceneText, store, session, review:observe(map,session) };
}
