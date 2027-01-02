import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/spatial-start.mjs';
import { buildIdentity, verifyBuild } from '../frontend/spatial-build.mjs';
import { destination, pythonCommand, verifyRuntime } from '../scripts/spatial.mjs';
import { installLauncher, spatialShortcut } from '../scripts/inventory_launch.mjs';

function temp(t) {
  const p=mkdtempSync(join(tmpdir(),'spatial-test '));
  t.after(()=>rmSync(p,{recursive:true,force:true}));
  return p;
}
test('a partial build and a modified source or chunk invalidate the UI identity',t=>{
  const base=temp(t);
  for(const name of ['src','dist','dist/assets','dist/.vite'])mkdirSync(join(base,name));
  for(const name of ['index.html','vite.config.ts','package-lock.json','package.json','spatial-build.mjs',
    'src/Scene.tsx','dist/.vite/manifest.json','dist/assets/Twin.js','dist/index.html'])
    writeFileSync(join(base,name),name);
  assert.throws(()=>verifyBuild(base),/frontend:build/);
  const first=buildIdentity(base);
  writeFileSync(join(base,'dist/.vite/spatial-build.json'),JSON.stringify(first));
  assert.deepEqual(verifyBuild(base),first);
  writeFileSync(join(base,'src/Scene.tsx'),'changed');
  assert.throws(()=>verifyBuild(base),/frontend:build/);
  writeFileSync(join(base,'src/Scene.tsx'),'src/Scene.tsx');
  writeFileSync(join(base,'dist/assets/Twin.js'),'replaced');
  assert.throws(()=>verifyBuild(base),/frontend:build/);
});
test('spatial entry checks the active loopback process, an actual replay, and pilot isolation',async t=>{
  const app=await startModernFrontend({args:['--public-inventory'],env:{SMARTSTORE_FRONTEND_PORT:'0',
    SMARTSTORE_INVENTORY_ROOT:temp(t),SMARTSTORE_SHOPMAP_ROOT:temp(t)}});
  t.after(()=>stopModernFrontendServer(app.server));
  const result=await verifyRuntime(app);
  assert.equal(result.url.searchParams.get('iv.tab'),'twin');
  assert.equal(result.ready.capabilities.shelf,false);
  assert.equal((await verifyRuntime(app,'motion')).url.searchParams.get('iv.tab'),'motion');
  assert.equal(destination(app.url,'shelf').searchParams.get('iv.photo'),'tray-apple');
  await assert.rejects(verifyRuntime(app,'shelf'),/AgriShelf/);
  await assert.rejects(verifyRuntime({...app,url:app.url.replace('127.0.0.1','example.invalid')}),/Địa chỉ/);
  const bad=new URL(app.url);
  bad.port='1';
  await assert.rejects(verifyRuntime({...app,url:bad.href}),/cổng/);
  assert.throws(()=>destination(app.url,'../..'),/Chọn/);
  assert.deepEqual(pythonCommand(true,{SMARTSTORE_INVENTORY_PYTHON:'inventory'}),['inventory']);
  assert.deepEqual(pythonCommand(false,{SMARTSTORE_SPATIAL_PYTHON:'geometry'}),['geometry']);
});
test('the Windows spatial launcher binds only this workspace and preserves prior files',
  {skip:process.platform!=='win32' && 'Windows only'},t=>{
    const base=temp(t), folder=join(base,'demo');
    mkdirSync(join(base,'scripts'));
    copyFileSync(new URL('../scripts/'+spatialShortcut,import.meta.url),join(base,'scripts',spatialShortcut));
    writeFileSync(join(base,'scripts/spatial.mjs'),'');
    const installed=installLauncher(base,folder,'spatial');
    assert.equal(installed,join(folder,spatialShortcut));
    assert.ok(readFileSync(installed,'utf8').includes('set "ROOT='+base+'"'));
    assert.equal(installLauncher(base,folder,'spatial'),installed);
    writeFileSync(installed,'owner');
    assert.throws(()=>installLauncher(base,folder,'spatial'),/Giữ nguyên/);
    assert.equal(readFileSync(installed,'utf8'),'owner');
  });
