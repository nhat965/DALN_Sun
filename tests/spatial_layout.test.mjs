import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { evidenceChecksum as hash } from '../packages/contracts/evidence_state.mjs';
import { createSpatialApi, spatialBase } from '../packages/retail_dashboard/spatial_api.mjs';
import { simulateLayout } from '../packages/retail_dashboard/spatial_layout.mjs';
import { indexedReplay } from '../packages/retail_dashboard/spatial_replay.mjs';
import { spatialRegistry } from '../packages/retail_dashboard/spatial_registration.mjs';

const run=(scenario,extra={},day=1)=>simulateLayout(day,{scenario,...extra});
const sum=rows=>rows.reduce((a,[,x,X])=>a+X-x,0);

test('a blocked entrance midpoint leaves a usable west passage, but a full barrier isolates the floor',async()=>{
  const {derived:{reachability:r}}=await run('S1',{dx:-5.7,dy:2.6});
  assert.ok(r.reachableCells>0);
  assert.equal(r.exitAccessible,true);
  assert.ok(r.shelves.every(s=>s.reachable));
  const closed=await run('S2',{shelf:'essentials-shelf',angle:90});
  assert.ok(closed.derived.reachability.exitAccessible);
});

test('a shelf face viewed edge-on has zero projected area',async()=>{
  const {derived:d}=await run('S4',{cx:0,cy:2.5});
  const face=d.reachability.shelves.find(s=>s.shelfId==='specialty-shelf');
  assert.equal(face.visibility[1].status,'GRAZING');
  assert.equal(d.coverage.visibleFaces,1);
});

test('R12 access paths, coverage partition and immutable calibration across ten scenarios',async()=>{
  const snapshot=await indexedReplay(1);
  const registry=await spatialRegistry();
  const baseline=hash([registry.geometry,registry.map,snapshot]);
  for(let i=0;i<=9;i++){
    const result=await run('S'+i);
    assert.equal(result.replay.snapshotChecksum,snapshot.checksum);
    assert.equal(result.physicalValidation,'NOT_EVALUATED');
    assert.equal(result.assumptions.scaleVerified,false);
    assert.ok(Object.isFrozen(result.derived.boxes[0]));
    assert.ok(result.geometryAdmissible);
    assert.equal(result.derived.calibrationChecksum===result.baseline.calibrationChecksum,![4,9].includes(i));
    assert.equal(result.derived.geometryChecksum===result.baseline.geometryChecksum,[0,3,5,8].includes(i));
    const {coverage:c,reachability:r}=result.derived;
    assert.equal(c.visibleCells+c.unknownCells+c.occludedCells,c.freeCells);
    assert.equal(sum(c.visible),c.visibleCells);
    assert.equal(sum(c.unknown),c.unknownCells);
    assert.equal(sum(c.occluded),c.occludedCells);
    assert.equal(sum(r.unreachable),r.walkableCells-r.reachableCells);
    for(const s of r.shelves){
      if(!s.reachable){
        assert.equal(s.distance,null);
        assert.deepEqual(s.route,[]);
        continue;
      }
      assert.ok(r.origins.some(origin=>origin[0]===s.route[0][0] && origin[1]===s.route[0][1]));
      assert.equal(s.route[0][0],.05);
      assert.ok(s.route[0][1]>3.2 && s.route[0][1]<4.8);
      let travel=0;
      for(let j=1;j<s.route.length;j++){
        const [x,y]=s.route[j],[l,b]=s.route[j-1];
        assert.ok(x===l||y===b);
        travel+=Math.abs(l-x)+Math.abs(b-y);
        for(const {rect:[L,B,R,T]} of result.derived.boxes)
          assert.ok(Math.max(x,l)<L-.2||Math.min(x,l)>R+.2||Math.max(y,b)<B-.2||Math.min(y,b)>T+.2);
      }
      assert.ok(Math.abs(travel-s.distance)<1e-8);
      assert.ok(s.goal.every((p,j)=>Math.abs(p-s.route.at(-1)[j])<.051));
    }
  }
  assert.equal(hash([registry.geometry,registry.map,await indexedReplay(1)]),baseline);
  assert.equal((await run('S1')).checksum,(await run('S1',{dy:2.5,dx:0})).checksum);
});

test('collision is explicit, wall crossing is not clamped, and visual coverage is independent of access',async()=>{
  const offMap=await run('S1',{dx:0,dy:-1.7});
  const shelf=offMap.derived.reachability.shelves.find(s=>s.shelfId==='essentials-shelf');
  assert.ok(shelf.goal[1]>0 && shelf.goal[1]<8);
  assert.equal(shelf.reason,'OUTSIDE_MODEL');
  assert.equal(shelf.reachable,false);
  assert.equal(shelf.distance,null);
  assert.deepEqual(shelf.route,[]);
  const overlap=await run('S1',{dx:2.5,dy:2.1});
  assert.equal(overlap.geometryAdmissible,false);
  assert.deepEqual(overlap.derived.collisions,[{type:'OVERLAP',objects:['essentials-shelf','checkout-counter-2']}]);
  const crossing=await run('S1',{dx:-7,dy:0});
  assert.deepEqual(crossing.derived.collisions.map(x=>x.type),['OUTSIDE','WALL']);
  assert.equal(crossing.derived.reachability.shelves[1].reachable,false);
  assert.equal(crossing.derived.reachability.shelves[1].visibility[0].status,'OUTSIDE_MODEL');
  const isolated=await run('S7');
  assert.equal(isolated.derived.coverage.visibleFaces,3);
  assert.equal(isolated.derived.reachability.unreachableShelves,2);
  assert.equal(isolated.derived.reachability.exitAccessible,false);
  assert.equal((await run('S6')).derived.reachability.exitAccessible,true);
  const rotate=await run('S2');
  const box=rotate.derived.boxes[1];
  assert.deepEqual(box.face.normal,[-1,0]);
  assert.ok(Math.abs(box.rect[3]-box.rect[1]-1.85)<1e-6);
  assert.equal(rotate.derived.reachability.shelves[1].visibility[1].status,'OCCLUDED');
});

test('relocated camera retains orientation and intrinsics, unavailable cameras contribute no rays',async()=>{
  const shifted=await run('S4');
  assert.deepEqual(shifted.derived.cameras[1].center,[6,4.5,6]);
  const footprint=shifted.derived.cameras[1].footprint;
  assert.deepEqual(footprint.map(p=>p.map(Math.round)).map(p=>p[0]).sort((a,b)=>a-b),[2,2,10,10]);
  assert.ok(footprint.every(([,y])=>Math.min(Math.abs(y-1.5),Math.abs(y-7.5))<1e-8));
  const lost=await run('S5');
  assert.ok(lost.derived.coverage.visibleCells<lost.baseline.coverage.visibleCells);
  const noCoverage=await run('S5',{camera:'synthetic-camera-a'},2);
  assert.equal(noCoverage.derived.coverage.visibleCells,0);
  assert.equal(noCoverage.derived.coverage.unknownCells,noCoverage.derived.coverage.freeCells);
  assert.equal(noCoverage.derived.coverage.occludedRatio,null);
});

test('derived SKU and stock scenarios keep the store balance singular without moving past observations',async()=>{
  for(const scenario of ['S3','S8']){
    const args={sku:'VN-GAO-01',shelf:'essentials-shelf',...(scenario==='S3'?{target:'featured-display'}:{})};
    const blocked=await run(scenario,args,5);
    assert.equal(blocked.inventory.status,'BLOCKED_EVIDENCE');
    assert.equal(blocked.inventory.reason,'SHELF_SOURCE_CONFLICT');
    assert.deepEqual(blocked.changedObjects,[]);
  }
  const changed=await run('S3');
  assert.deepEqual(changed.inventory.after,['essentials-shelf']);
  assert.equal(changed.inventory.observationCarried,false);
  const dup=await run('S3',{sku:'VN-GAO-01',shelf:'essentials-shelf',target:'featured-display'});
  assert.equal(dup.inventory.reason,'DUPLICATE_TARGET');
  assert.equal((await run('S8',{},4)).inventory.reason,'NEED_SUFFICIENT_BALANCE');
  assert.equal((await run('S8',{},10)).inventory.reason,'NO_ACTIVE_PLACEMENT');
  assert.equal((await run('S8',{quantity:21})).inventory.status,'BLOCKED_EVIDENCE');
  const {inventory:i}=await run('S8');
  assert.equal(i.storeOnHand,20);
  assert.equal(i.afterStoreOnHand,i.storeOnHand);
  assert.equal(i.shelfOnHand,null);
  assert.equal(i.afterShelfOnHand,null);
  assert.equal(i.backroomDelta+i.displayDelta,0);
});

test('simulation endpoint limits values and only accepts an as-known R12 replay',async t=>{
  const api=createSpatialApi(join(tmpdir(),'sim-empty-study'));
  t.after(()=>api.close());
  const get=q=>api.query(spatialBase+'simulation.json','day=1&'+q);
  for(const q of ['scenario=S7&dx=0','scenario=S8&quantity=-3','scenario=S2&angle=45','scenario=S3&sku=other',
    'scenario=S4&cx=-11','scenario=S1&dx=1.03','scenario=S4&cy=NaN','scenario=S5&camera=site03',
    'scenario=S1&store=site03','scenario=S1&review=1&known=3','scenario=__proto__','scenario=S9&dx=1&dx=2'])
    assert.equal((await get(q)).status,400,q);
  assert.equal((await get('scenario=S9&snapshot=stale')).status,409);
  const answer=await get('scenario=S9&dx=-1.5&cy=1');
  assert.equal(answer.status,200);
  assert.equal(answer.body.data.replay.snapshotId,answer.body.snapshotId);
  assert.equal(answer.body.data.evidenceStatus,'SIMULATION_ONLY');
  assert.ok(JSON.stringify(answer.body).length<524288);
});
