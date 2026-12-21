// M05 · Đối chiếu độc lập bằng các tia riêng lẻ. Không nạp dữ liệu tracking.
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {importScene} from '../packages/shopmap/index.mjs';
import {visibility, barriers} from '../packages/shopmap/spatial.mjs';
import {verticalVisibility} from '../packages/shopmap/vertical_visibility.mjs';

function intersects(origin,target,{rect:[x,y,X,Y],height}) {
  const min=[x,y,0], max=[X,Y,height];
  let begin=0,end=1;
  for(let i=0;i<3;i++) {
    const dir=target[i]-origin[i];
    if(dir===0) {
      if(origin[i]<=min[i] || origin[i]>=max[i]) return false;
    } else {
      const a=(min[i]-origin[i])/dir, b=(max[i]-origin[i])/dir;
      begin=Math.max(begin,Math.min(a,b));
      end=Math.min(end,Math.max(a,b));
    }
  }
  return end>begin;
}

function ray({K,E,center,resolution:[w,h]},boxes,x,y,z) {
  const [a,b,c]=E.map(v=>v[0]*x+v[1]*y+v[2]*z+v[3]);
  const [u,v,d]=K.map(r=>r[0]*a+r[1]*b+r[2]*c);
  if(!(d>0 && u/d>=0 && u/d<w && v/d>=0 && v/d<h)) return 0;
  return boxes.some(o=>intersects(center,[x,y,z],o)) ? 1 : 2;
}

export function audit(map,{nx=24,ny=40,n=256,height=1.5}={}) {
  assert.ok([nx,ny,n].every(q=>Number.isSafeInteger(q)&&q>0));
  assert.ok(Number.isFinite(height)&&height>0);
  const result={};
  const {width,depth}=map.floor_geometry;
  for(const {camera_id:id,camera_parameters:camera} of map.cameras) {
    let tested=0,missed=0,noSample=0,narrow=0,maxFrameError=0,maxVisibleError=0,markers=0;
    const transitions={};
    for(let i=0;i<nx;i++) for(let j=0;j<ny;j++) {
      const p=[(i+.5)*width/nx,(j+.5)*depth/ny];
      if(barriers(map,p).length) continue;
      const legacy=visibility(map,id,p,height);
      assert.equal(verticalVisibility(map,id,p),null);
      const profile=verticalVisibility(map,id,p,{enabled:true,height});
      const foot=ray(camera,map.obstacles,...p,0);
      assert.equal(foot>0,profile.footInFrame);
      assert.equal(foot===2,profile.footVisible);
      let inside=0,visible=0;
      for(let k=0;k<n;k++) {
        const value=ray(camera,map.obstacles,...p,(k+.5)*height/n);
        inside+=Number(value>0);
        visible+=Number(value===2);
      }
      maxFrameError=Math.max(maxFrameError,Math.abs(inside/n-profile.inFrameFraction));
      maxVisibleError=Math.max(maxVisibleError,Math.abs(visible/n-profile.visibleFraction));
      assert.ok(maxFrameError<=1/n+1e-10 && maxVisibleError<=1/n+1e-10);
      tested++;
      if(legacy==='outside_fov' && visible>0) {
        missed++;
        if(profile.status==='feet_outside') markers++;
      }
      if(legacy==='feet_hidden' && visible===0) {
        noSample++;
        if(profile.visibleFraction>0) narrow++;
      }
      const key=legacy+' → '+profile.status;
      transitions[key]=(transitions[key]??0)+1;
    }
    result[id]={tested,missed,markers,noSample,narrow,maxFrameError,maxVisibleError,transitions};
  }
  return {nx,ny,n,height,result};
}

async function main() {
  const [source,store,pin,out,n='256']=process.argv.slice(2);
  const hash=data=>createHash('sha256').update(data).digest('hex');
  const raw=await readFile(source);
  assert.equal(hash(raw),pin);
  const map=await importScene(raw.toString('utf8'),store);
  assert.equal(map.validation_status,'MAP_ONLY');
  const files={};
  for(const file of ['index','geometry','spatial','vertical_visibility']) {
    files[file]=hash(await readFile(new URL('../packages/shopmap/'+file+'.mjs',import.meta.url)));
  }
  const data={...audit(map,{n:Number(n)}),store_id:store,map_version:map.map_version,
    status:map.validation_status,calibration_version:map.calibration_version,
    scaleVerified:false,physicalAccuracy:null,source:map.provenance,probes:'synthetic',files,
    driver:hash(await readFile(fileURLToPath(import.meta.url)))};
  await writeFile(out,JSON.stringify(data,null,2),{flag:'wx'});
  for(const [id,m] of Object.entries(data.result)) console.log(id,m.tested,m.missed,m.markers,m.maxVisibleError);
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) await main();
