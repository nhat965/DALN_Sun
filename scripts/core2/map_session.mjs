// Cầu E01 ngoại tuyến, từ chối mọi dữ liệu ngoài mô phỏng có phạm vi xác định.
import assert from "node:assert/strict";
import fs from "node:fs";
import {importScene,scopeOf} from "../../packages/shopmap/index.mjs";
import {unprojectFoot} from "../../packages/shopmap/geometry.mjs";
import {projectAssociatedTracks} from "../../packages/shopmap/mot.mjs";
import {observe} from "../../packages/shopmap/spatial.mjs";
import {loadViewer} from "../../packages/shopmap/viewer.mjs";

const {sceneText,store,source,causal,raw}=JSON.parse(fs.readFileSync(0,"utf8"));
const map=await importScene(sceneText,store,{synthetic:true});
assert.equal(map.validation_status,"SYNTHETIC_ONLY");
assert.deepEqual(scopeOf(map),source.scope);
assert.equal(source.frames.length,causal.length);
assert.equal(source.frames.length,raw.length);
assert.deepEqual([source.fps,source.start,source.frames.length,source.clock],[15,0,180,"frame_index"]);
const cams=new Map(map.cameras.map(c=>[c.camera_id,c]));
let worst=0;
const used=new Set();
for(const [t,row] of source.frames.entries()) for(const p of row) {
  const key=JSON.stringify([t,p.camera_id,p.detection]);
  assert.ok(!used.has(key) && Number.isSafeInteger(p.detection) && p.detection>=0);
  used.add(key);
  const det=raw[t][p.camera_id][p.detection];
  assert.deepEqual(p.box,det.box);
  assert.equal(p.confidence,det.score);
  const [left,,right,bottom]=det.box;
  assert.deepEqual(p.pixel,[(left+right)/2,bottom]);
  assert.equal(p.kind,"detection");
  const xy=unprojectFoot(cams.get(p.camera_id),p.pixel,p.resolution,p.image_space);
  worst=Math.max(worst,Math.hypot(xy[0]-p.projected[0],xy[1]-p.projected[1]));
}
assert.ok(Number.isFinite(worst) && worst<1e-6,"PROJECTION_MISMATCH");
const projected=projectAssociatedTracks(map,source);
let discrepancy=0, maximum=0, count=0;
const frames=projected.frames.map((row,t)=>{
  const decisions=new Map(causal[t].map(d=>[d.id,d]));
  assert.equal(decisions.size,causal[t].length);
  assert.equal(decisions.size,row.length);
  return row.map(p=>{
    const decision=decisions.get(p.id);
    assert.ok(decision && decisions.delete(p.id));
    assert.deepEqual(p.sources,decision.sources);
    const [x,y]=decision.xy;
    const delta=Math.hypot(x-p.x,y-p.y);
    discrepancy+=delta;
    maximum=Math.max(maximum,delta);
    count++;
    // Lưu sai khác riêng, tránh hợp nhất ngầm lần hai.
    return {...p,x,y};
  });
});
const session={...projected,frames};
const original=JSON.stringify(session);
const checks=observe(map,session,{route:true,nearMetres:.5});
assert.equal(JSON.stringify(session),original,"MUTATION");
assert.deepEqual(observe(map,session,{enabled:false}).frames,session.frames);
const document={format:"shopmap-synthetic-v1",sceneText,store,session,summary:{
  provenance:"synthetic",release:false,association:"core2-synthetic",
  note:"Mô phỏng. Hộp và camera giả lập. Tâm lọc nhân quả, không sử dụng tại cửa hàng."}};
const replay=await loadViewer(JSON.stringify(document),store);
assert.deepEqual(replay.session,session);
assert.deepEqual(replay.review.frames,session.frames);
const rejects=[];
function reject(test,code){
  assert.throws(test,e=>e.message===code);
  rejects.push(code);
}
reject(()=>projectAssociatedTracks({...map,validation_status:"MAP_ONLY"},source),"MAP_ONLY");
for(const key of ["store_id","map_version","calibration_version","frame_id","measurement_unit","provenance"]){
  reject(()=>projectAssociatedTracks(map,{...source,scope:{...source.scope,[key]:"wrong"}}),"SCOPE_MISMATCH");
}
reject(()=>projectAssociatedTracks(map,{...source,clock:"seconds"}),"SESSION_CLOCK");
const one=source.frames.flat()[0];
assert.ok(one && count);
const invalid=rows=>projectAssociatedTracks(map,{...source,start:one.frame,frames:[rows]});
for(const patch of [{session_id:"wrong"},{frame:one.frame+1},{scope:{}}]){
  reject(()=>invalid([{...one,...patch}]),"OBSERVATION_SCOPE");
}
reject(()=>invalid([one,one]),"SOURCE_CONFLICT");
reject(()=>invalid([{...one,image_space:"raw"}]),"IMAGE_SPACE");
process.stdout.write(JSON.stringify({document,notes:checks.notes,
  projection:{maxRayDifference:worst,meanCenterDifference:discrepancy/count,
    maxCenterDifference:maximum,points:count,rejects}}));
