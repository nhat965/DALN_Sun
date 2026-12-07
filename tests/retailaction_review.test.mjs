import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createReviewStore } from '../packages/retailaction_product/review-store.mjs';

function fixture(t) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'ra07-review-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const event={source_type:'PREDICTION',sample_id:'000002',event_id:'synthetic-event',
    action_class:'put',dataset:{id:'RetailAction',revision:'49cb590723db921a4bd5a38adea92f6abd3f7a00',split:'validation'},
    model:{revision:'synthetic-fixture-model',checkpoint_sha256:'a'.repeat(64)}};
  const options={directory,snapshot:'b'.repeat(64),assetClass:'synthetic',
    resolvePrediction:(id,model,eventId)=>id==='000002'&&model==='masked_mean_pair'&&eventId===event.event_id?event:null};
  const store=createReviewStore(options);
  const item=store.view('000002','masked_mean_pair',[event]).items[0];
  const body={schema_version:'1.0.0',mode:'RESEARCH',snapshot_sha256:options.snapshot,
    sample_id:'000002',model_key:'masked_mean_pair',event_id:event.event_id,event_sha256:item.event_sha256,
    expected_version:0,status:'CONFIRMED',note:'Synthetic review fixture',reviewer_id:'fixture-reviewer'};
  return {directory,event,options,store,body};
}

test('review decisions persist with optimistic versioning and immutable prediction',t=>{
  const f=fixture(t),before=JSON.stringify(f.event);
  const first=f.store.append(f.body);
  assert.equal(first.item.version,1);assert.equal(first.item.status,'CONFIRMED');
  assert.throws(()=>f.store.append(f.body),e=>e.code==='VERSION_CONFLICT');
  const restarted=createReviewStore(f.options);
  assert.equal(restarted.view('000002','masked_mean_pair',[f.event]).history.length,1);
  restarted.append({...f.body,expected_version:1,status:'UNCERTAIN'});
  const view=restarted.view('000002','masked_mean_pair',[f.event]);
  assert.equal(view.items[0].status,'UNCERTAIN');assert.equal(view.history.length,2);
  assert.equal(view.history[1].previous_record_id,view.history[0].record_id);
  assert.equal(JSON.stringify(f.event),before);
});
test('reject mode, annotation, altered lineage and unexpected fields',t=>{
  const f=fixture(t);
  for(const patch of [{mode:'SIMULATION'},{snapshot_sha256:'c'.repeat(64)},
    {sample_id:'../../file'},{model_key:'annotation'},{event_id:'source-annotation'},
    {event_sha256:'0'.repeat(64)},{note:'x'.repeat(1001)},{expected_version:-1},{status:'AUTO_CONFIRMED'},
    {confirmed_from_gt:true}]) assert.throws(()=>f.store.append({...f.body,...patch}));
  assert.equal(f.store.view('000002','masked_mean_pair',[f.event]).history.length,0);
});
test('latest-only review analytics keep raw AI and unreviewed channel separate',t=>{
  const f=fixture(t);
  let s=f.store.summary(null,'masked_mean_pair',[f.event]);
  assert.equal(s.status_counts.PENDING,1);assert.equal(s.reviewed_event_count,0);
  f.store.append(f.body);f.store.append({...f.body,expected_version:1,status:'REJECTED'});
  s=f.store.summary('000002','masked_mean_pair',[f.event]);
  assert.equal(s.ai_event_count,1);assert.equal(s.reviewed_event_count,1);assert.equal(s.review_record_count,2);
  assert.equal(s.status_counts.CONFIRMED,0);assert.equal(s.status_counts.REJECTED,1);
  assert.equal(s.action_distribution.PREDICTION.put,1);assert.equal(s.action_distribution.REJECTED.put,1);
  assert.equal(f.store.summary(null,'candidate',[]).reviewed_event_count,0);
});
test('corruption and concurrent writer fail closed and preserve bytes',t=>{
  const f=fixture(t);f.store.append(f.body);
  const file=fs.readdirSync(f.directory).find(n=>n.endsWith('.jsonl'));
  fs.writeFileSync(path.join(f.directory,file+'.lock'),'synthetic concurrent writer');
  assert.throws(()=>f.store.append({...f.body,expected_version:1}),e=>e.code==='REVIEW_STORE_BUSY');
  fs.unlinkSync(path.join(f.directory,file+'.lock'));
  const bytes=fs.readFileSync(path.join(f.directory,file));
  fs.writeFileSync(path.join(f.directory,file),bytes.toString().replace('CONFIRMED','REJECTED'));
  const changed=fs.readFileSync(path.join(f.directory,file));
  assert.throws(()=>f.store.view('000002','masked_mean_pair',[f.event]));
  assert.throws(()=>f.store.append({...f.body,expected_version:1}));
  assert.deepEqual(fs.readFileSync(path.join(f.directory,file)),changed);
});
