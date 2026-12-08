import assert from 'node:assert/strict';
import test from 'node:test';
import { fitGroundHomography, projectWorldPolygon, transformPoint } from '../src/scene/studioCalibration.mjs';

const model=[75,3,130,5,-56,320,.014,.018,1];
const config={width:896,height:672,bounds:[0,0,8,5]};
const sites=[[0,0],[8,0],[8,5],[0,5],[2,2],[5,3],[.8,.9],[6,4.2]];
const dataset=()=>sites.map((world,i)=>({id:String(i),world,image:transformPoint(model,world),split:i<6?'construction':'holdout'}));

test('fits a projective map and keeps frame pixels, metres, coverage, and holdout separate',()=>{
  const rows=dataset();
  const exact=fitGroundHomography(rows,config);
  assert.ok(exact.residuals.every(row=>row.imageErrorPixels<1e-8&&row.worldErrorMetres<1e-9));
  assert.deepEqual(exact.coveragePolygon,sites.slice(0,4));
  assert.ok(Math.hypot(...transformPoint(exact.imageToWorld,rows[0].image))<1e-9);
  rows[6].image[0]+=5;
  const changed=fitGroundHomography(rows,config);
  assert.deepEqual(changed.imageToWorld,exact.imageToWorld);
  assert.ok(Math.abs(changed.residuals[6].imageErrorPixels-5)<1e-9);
  assert.ok(changed.residuals[6].worldErrorMetres>0);
});

test('rejects missing holdout evidence, repeated or out-of-domain marks, and collinearity',()=>{
  const rows=dataset();
  assert.throws(()=>fitGroundHomography(rows.slice(0,7),config), /6 mốc/);
  assert.throws(()=>fitGroundHomography(rows.map(r=>({...r,image:rows[0].image})),config), /mốc ảnh và mốc sàn riêng/);
  assert.throws(()=>fitGroundHomography(rows.map(r=>({...r,image:[900,10]})),config), /ngoài ảnh/);
  const line=rows.map((r,i)=>({...r,world:[i,i*.5],image:[100+20*i,200+15*i]}));
  assert.throws(()=>fitGroundHomography(line,config), /phân bố hai chiều/);
});

test('keeps horizons and malformed overlay points out of geometry rendering',()=>{
  const horizon=[0,0,1,0,1,0,1,0,0];
  assert.equal(transformPoint(horizon,[0,1]),null);
  assert.equal(projectWorldPolygon(horizon,[[-1,1],[1,2]]),null);
  assert.equal(projectWorldPolygon(model,[[1,2],[NaN,2]]),null);
  assert.ok(projectWorldPolygon(model,[[1,2],[1,3],[2,3]]).length===3);
});
