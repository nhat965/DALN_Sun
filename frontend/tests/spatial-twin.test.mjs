import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSpatialApi, spatialBase } from '../../packages/retail_dashboard/spatial_api.mjs';
import { replay, layout, fit, demand } from '../src/intelligence/inventory/spatial/contracts.ts';
import { mapMarkers } from '../src/intelligence/inventory/spatial/presentation.ts';

function query(t){
  const api=createSpatialApi(join(tmpdir(),'spatial-no-data','study'),join(tmpdir(),'spatial-no-data'));
  t.after(()=>api.close());
  return async (route,args='')=>(await api.query(spatialBase+route+'.json',args)).body;
}
test('all R12 ledger days and explicit late review survive UI validation, cross-scope and future data do not', async t=>{
  const get=query(t);
  const shape=await get('geometry','source=r12');
  assert.ok(layout.parse(shape).data.display.furnishings.length);
  assert.equal(fit.parse(await get('cameras','camera=synthetic-camera-b')).data.checkCount,2);
  for(let i=0;i<14;i++){
    const r=replay.parse(await get('inventory','day='+i));
    assert.equal(r.data.timeline.length,i+1);
    assert.equal(r.data.knownAt,r.data.date);
  }
  const args='&sku=VN-GAO-01&leadTime=2&quantity=3&dailyDemand=2';
  assert.equal(demand.parse(await get('replenishment','day=4'+args)).data.status,'BLOCKED_EVIDENCE');
  assert.equal(demand.parse(await get('replenishment','day=1'+args)).data.runs.length,2);
  const late=replay.parse(await get('inventory','day=7&review=1&known=8'));
  assert.ok(late.data.retrospective);
  const ready=await get('inventory','day=1');
  for(const change of [
    x=>{x.data.products[1].locations[0].view.observations[0].storeId='another';},
    x=>{x.data.products[1].locations[0].view.observations[0].availableAt='2026-12-10';},
    x=>{x.data.products[1].locations[0].placement.effectiveTo=x.timestamp;},
    x=>{x.data.products[1].inventory.businessDate='2027-01-01';},
    x=>{x.data.products[1].locations[0].view.shelfOnHand=20;},
    x=>{x.data.products[1].history[0].knownAt='2027-01-01';},
    x=>{x.data.queue[0].workItem.storeId='site03';},
    x=>{x.data.mappingVersion='old';},
  ]){
    const copy=structuredClone(ready); change(copy);
    assert.equal(replay.safeParse(copy).success,false);
  }
});

test('shelf markers are scoped to the chosen layer, dates and camera outages', async t=>{
  const get=query(t);
  const g=layout.parse(await get('geometry','source=r12')).data;
  const d=replay.parse(await get('inventory','day=1')).data;
  const off=replay.parse(await get('inventory','day=2')).data;
  const key='essentials-shelf', cam='synthetic-camera-b';
  assert.equal(mapMarkers(d,g,'availability',cam)[key].symbol,'!');
  assert.equal(mapMarkers(d,g,'placement',cam)['featured-display'].symbol,'2');
  assert.equal(mapMarkers(d,g,'work',cam)[key].symbol,'1');
  assert.equal(mapMarkers(off,g,'camera',cam)[key].symbol,'?');
  assert.equal(mapMarkers(off,g,'work',cam)[key].symbol,'2');
  assert.deepEqual(mapMarkers(undefined,g,'availability',cam),{});
});
