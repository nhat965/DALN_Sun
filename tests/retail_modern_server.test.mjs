import assert from 'node:assert/strict';
import {once} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {request} from 'node:http';
import test from 'node:test';
import {createModernFrontendServer} from '../frontend/start.mjs';

async function start(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'smartstore-modern-server-'));
  const dist=path.join(root,'dist');fs.mkdirSync(path.join(dist,'assets'),{recursive:true});
  fs.writeFileSync(path.join(dist,'index.html'),'<!doctype html><title>Synthetic server fixture</title>');
  fs.writeFileSync(path.join(dist,'assets/test.js'),'/* synthetic fixture */');
  fs.writeFileSync(path.join(dist,'private.txt'),'synthetic non-public marker');
  const server=createModernFrontendServer(root,dist);server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));fs.rmSync(root,{recursive:true,force:true});});
  const port=server.address().port;
  return {server,port,url:'http://127.0.0.1:'+port};
}

test('modern shell composes the prior synthetic API with optional legacy research availability',async t=>{
  const {url}=await start(t);
  assert.equal((await fetch(url+'/',{redirect:'manual'})).headers.get('location'),'/app/');
  assert.match(await(await fetch(url+'/app/?source=RESEARCH&dataset=citic')).text(),/Synthetic server fixture/);
  assert.equal((await(await fetch(url+'/store/context.json')).json()).scope.mode,'SIMULATION');
  const detail=await fetch(url+'/app/api/scenario-detail.json?kind=checkout');assert.equal(detail.status,200);
  assert.equal((await detail.json()).kind,'checkout');
  const research=await(await fetch(url+'/product/research.json')).json();
  assert.equal(research.mode,'RESEARCH');assert.equal(research.site03.status,'UNAVAILABLE');
  assert.equal((await(await fetch(url+'/twin/citic.json')).json()).status,'UNAVAILABLE');
});

test('modern entry preserves local request guards and never serves arbitrary paths',async t=>{
  const {url,port}=await start(t);
  for(const route of ['/app/private.txt','/app/assets/%2e%2e/private.txt','/store/context.json?unexpected=1'])assert.equal((await fetch(url+route)).status,404);
  assert.equal((await fetch(url+'/app/',{method:'POST'})).status,405);
  assert.equal((await fetch(url+'/store/context.json',{headers:{Origin:'https://example.invalid'}})).status,403);
  assert.equal((await fetch(url+'/store/checkout.json?'+'x'.repeat(81))).status,400);
  assert.equal((await fetch(url+'/app/api/scenario-detail.json?'+'x'.repeat(151))).status,400);
  const response=await new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port,path:'/app/',headers:{Host:'example.invalid'}},resolve);req.on('error',reject);req.end();
  });assert.equal(response.statusCode,403);response.resume();
  assert.match((await fetch(url+'/app/')).headers.get('content-security-policy'),/default-src 'self'/);
});
