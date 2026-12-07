import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {ROOT,executionGate,produce,worker,safePath,child,readJson} from '../packages/physicalai_detection/index.mjs';

test('actual NVIDIA producer rejects before source authorization/model construction',async()=>{
  const previous=process.env.SMARTSTORE_NVIDIA_DETECTION_EXECUTION;
  delete process.env.SMARTSTORE_NVIDIA_DETECTION_EXECUTION;
  try{
    assert.throws(()=>executionGate(null),/STAGE_D2/);
    await assert.rejects(produce({outputDirectory:'unused',selectionKind:'SMOKE',authorization:null}),/STAGE_D2/);
  }finally{if(previous!==undefined)process.env.SMARTSTORE_NVIDIA_DETECTION_EXECUTION=previous;}
});
test('worker rejects GT-bearing producer and unknown downstream roles',()=>{
  assert.throws(()=>worker({mode:'PRODUCE',gt_path:'forbidden'}),/UNEXPECTED_FIELDS/);
  assert.throws(()=>worker({mode:'WORLD_SCORING'}),/ROLE_FORBIDDEN/);
});
test('relative paths reject traversal, Windows drives, UNC and stream names',()=>{
  for(const value of ['../x','/x','C:/x','a:b','a\\b','//server/x','./x','a//b'])
    assert.throws(()=>child(ROOT,value),/RELATIVE_PATH/);
  assert.throws(()=>safePath(path.join(ROOT,'..','x')+'/../y'),/TRAVERSAL/);
});
test('arbitrary oversized JSON input remains bounded',()=>{
  const parent=path.join(ROOT,'reports/generated/physicalai-detection');fs.mkdirSync(parent,{recursive:true});
  const dir=fs.mkdtempSync(path.join(parent,'d1-size-'));
  try{const p=path.join(dir,'large.json');fs.writeFileSync(p,' '.repeat(1024*1024+1));assert.throws(()=>readJson(p),/JSON_SIZE/);}
  finally{assert.ok(dir.startsWith(parent+path.sep));fs.rmSync(dir,{recursive:true});}
});
test('junction/symlink inputs cannot authorize an artifact root',()=>{
  const parent=path.join(ROOT,'reports/generated/physicalai-detection');fs.mkdirSync(parent,{recursive:true});
  const dir=fs.mkdtempSync(path.join(parent,'d1-link-')),target=path.join(dir,'target'),link=path.join(dir,'link');fs.mkdirSync(target);
  try{fs.symlinkSync(target,link,process.platform==='win32'?'junction':'dir');assert.throws(()=>safePath(link),/LINK/);}
  finally{if(fs.existsSync(link))fs.unlinkSync(link);fs.rmSync(dir,{recursive:true});}
});
test('CLI refuses unapproved smoke with no output and no model side effects',()=>{
  const result=spawnSync(process.execPath,['scripts/physicalai_detection.mjs','produce','--selection','SMOKE','--output','unused'],{cwd:ROOT,encoding:'utf8',windowsHide:true,timeout:15000});
  assert.equal(result.status,1);assert.match(result.stderr,/STAGE_D2/);
});
