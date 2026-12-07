import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRetailActionHandler } from '../packages/retailaction_product/server.mjs';

// Synthetic wire fixtures. These files never enter the real research snapshot.
const root = fileURLToPath(new URL('../', import.meta.url));
const sid = '000001';
const dataset = {id:'RetailAction', revision:'49cb590723db921a4bd5a38adea92f6abd3f7a00', split:'validation'};
const qualification = 'BEST_OBSERVED_TRAIN_DEVELOPMENT_CANDIDATE';
const fakeSha = '1'.repeat(64);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const model = {status:'AVAILABLE', name:'Baseline fixture', revision:'baseline-fixture'};
const previous = {status:'AVAILABLE',name:'B1702 fixture',revision:'b1702-fixture', qualification:'BEST_OBSERVED_DEVELOPMENT_CANDIDATE', split:'validation', sample_count:1};
const candidate = {status:'AVAILABLE',name:'Candidate fixture',revision:'candidate-ra05-fixture',
  task:'EVENT_LOCALIZATION',qualification,split:'validation',sample_count:1,prediction_review_state:'UNREVIEWED'};
const modelRef = {revision:candidate.revision,checkpoint_sha256:fakeSha,preprocess_sha256:fakeSha,
  output_capabilities:['ACTION_CLASS','TEMPORAL_INTERVAL','CONTACT_POINTS']};
const annotation = {
  schema_version:'1.0.0',record_type:'RETAIL_EVENT',source_type:'ANNOTATION',asset_class:'real',
  dataset,sample_id:sid,event_id:'annotation-1',action_class:'take',task:'EVENT_LOCALIZATION',
  temporal:{state:'AVAILABLE',start:0,end:1,unit:'normalized_raw',
    convention:'RA02_INTERNAL_HALF_OPEN',source_semantics:'UNRESOLVED_FRAME_VS_DURATION'},
  contacts:{rank0:{state:'AVAILABLE',x:0.5,y:0.5},rank1:{state:'MISSING',x:null,y:null}},
  coordinate_convention:'normalized_image_xy_xright_ydown',confidence:null,model:null,
  annotation:{metadata_sha256:fakeSha,archive_sha256:fakeSha,member_path:'validation/000001/metadata.json'},
};
const prediction = {...annotation, source_type:'PREDICTION',event_id:'prediction-1',
  annotation:null,model:modelRef,confidence:0.75};
const views = Object.fromEntries(['rank0','rank1'].map(rank=>[rank,
  {frames:12,timestamp_status:'count_match',pose_status:'missing'}]));

function summary(channel,count) {
  return {status:'AVAILABLE',source_channel:channel,sample_count:1,event_count:count,
    class_counts:{take:count,put:0,touch:0},positive_samples:count,no_event_samples:1-count,multi_event_samples:0,
    class_share:{take:count ? 1 : null,put:count ? 0 : null,touch:count ? 0 : null},
    confidence:null,scope_label:'Synthetic fixture',limitations:['Synthetic fixture']};
}

function fixture(t, options={}) {
  const base = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(base,'ra05-candidate-test-'));
  t.after(()=>{
    assert.equal(path.dirname(fs.realpathSync(dir)),base);
    assert.match(path.basename(dir),/^ra05-candidate-test-/u);
    fs.rmSync(dir,{recursive:true});
  });
  const exported = path.join(dir,'product');
  fs.mkdirSync(exported);
  fs.mkdirSync(path.join(dir,'schemas'));
  fs.copyFileSync(path.join(root,'schemas/retail-event-1.0.0.schema.json'),
    path.join(dir,'schemas/retail-event-1.0.0.schema.json'));
  const entries = {rank0:null,rank1:null,masked_mean_pair:{model,events:{},summary:summary('PREDICTION',0)}};
  const overview = {status:'AVAILABLE',dataset:{id:dataset.id,revision:dataset.revision,asset_class:'real'},
    counts:{validation:1},model,analytics:{annotation:summary('ANNOTATION',1),prediction:summary('PREDICTION',0)},
    limitations:['Synthetic fixture'],evaluation:{models:{masked_mean_pair:{presence:{f1:0.3}}}}};
  const manifest = {asset_class:'real',schema_version:'1.0.0',dataset,sample_count:1,assets:{},inputs:{}};
  const baselineEval = path.join(dir,'baseline.json');
  fs.writeFileSync(baselineEval,JSON.stringify({official_benchmark:false,dataset}));
  manifest.inputs.evaluation_sha256=sha(fs.readFileSync(baselineEval));
  entries.candidate = {model:previous,events:{},summary:summary('PREDICTION',0)};
  overview.candidate=previous;
  overview.evaluation.models.candidate={presence:{f1:0.4}};
  manifest.inputs.ra03_candidate={baseline_product_manifest_sha256:fakeSha,result_sha256:fakeSha,evaluation_sha256:sha(fs.readFileSync(baselineEval)),prediction_manifest_sha256:fakeSha,checkpoint_sha256:fakeSha,qualification:previous.qualification};
  const earlier={...candidate,name:'E21702 fixture',revision:'e21702-fixture'};
  entries.candidate_ra04={model:earlier,events:{},summary:summary('PREDICTION',0)};
  overview.candidate_ra04=earlier;
  overview.evaluation.models.candidate_ra04={gate:{}};
  manifest.inputs.ra04_candidate={baseline_product_manifest_sha256:fakeSha,result_sha256:fakeSha,evaluation_sha256:fakeSha,prediction_manifest_sha256:fakeSha,checkpoint_sha256:fakeSha,selection_sha256:fakeSha,qualification};
  if (!options.missing) {
    entries.candidate_ra05 = {model:candidate,events:{[sid]:[options.record ?? prediction]},summary:summary('PREDICTION',1)};
    overview.candidate_ra05=candidate;
    overview.evaluation.models.candidate_ra05={presence:{f1:0.4},gate:{positive_false_negatives:0,positive_clips:1},count_error:{samples:1,mae:0,bias:0}};
    manifest.inputs.ra05_candidate={baseline_product_manifest_sha256:fakeSha,result_sha256:fakeSha,
      evaluation_sha256:fakeSha,prediction_manifest_sha256:fakeSha,checkpoint_sha256:fakeSha,selection_sha256:fakeSha,threshold_receipt_sha256:fakeSha,qualification};
  }
  const media=Object.fromEntries(['rank0','rank1'].map(rank=>[rank,{bytes:1,sha256:fakeSha}]));
  const assets = {'overview.json':overview,'samples.json':{samples:[
    {sample_id:sid,split:'validation',classes:['take'],event_count:1,views},
  ]},'events.json':{annotation:{[sid]:[annotation]},models:entries},'media.json':{samples:{[sid]:media}}};
  for(const [name,object] of Object.entries(assets)){
    const data=Buffer.from(JSON.stringify(object));
    fs.writeFileSync(path.join(exported,name),data);
    manifest.assets[name]={bytes:data.length,sha256:sha(data)};
  }
  const bytes=Buffer.from(JSON.stringify(manifest));
  fs.writeFileSync(path.join(exported,'manifest.json'),bytes);
  return {dir,exported,baselineEval,config:{product_root:'product',manifest_sha256:sha(bytes),schema_version:'1.0.0'}};
}

async function serve(t, config, dir) {
  const server=http.createServer(createRetailActionHandler(dir,{config}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url='http://127.0.0.1:'+server.address().port+'/retailaction/';
  return (route)=>fetch(url+route);
}

test('baseline stays default and candidate prediction requires explicit selection',async(t)=>{
  const item=fixture(t);
  const get=await serve(t,item.config,item.dir);
  const route='sample.json?split=validation&sample='+sid;
  const baseline=await (await get(route)).json();
  const selected=await (await get(route+'&model=candidate_ra05')).json();
  const b1702=await (await get(route+'&model=candidate')).json();
  const e21702=await (await get(route+'&model=candidate_ra04')).json();
  assert.equal(e21702.model.revision,'e21702-fixture');
  assert.equal(b1702.model.revision,previous.revision);
  assert.equal(baseline.model.revision,model.revision);
  assert.equal(selected.model.qualification,qualification);
  assert.equal(selected.model.prediction_review_state,'UNREVIEWED');
  assert.equal(selected.model.revision,candidate.revision);
  assert.deepEqual(selected.annotation,baseline.annotation);
  assert.deepEqual(selected.prediction.events,[prediction]);
});

test('missing candidate never substitutes annotation and cohort drift is rejected',async(t)=>{
  const missing=fixture(t,{missing:true});
  const production=await serve(t,missing.config,missing.dir);
  const route='sample.json?split=validation&sample='+sid+'&model=candidate_ra05';
  const selected=await (await production(route)).json();
  assert.deepEqual(selected.annotation.events,[annotation]);
  assert.deepEqual(selected.prediction,{status:'MODEL_NOT_AVAILABLE',events:[]});
  for(const record of [annotation,{...prediction,dataset:{...dataset,split:'train'}}]){
    const invalid=fixture(t,{record});
    const get=await serve(t,invalid.config,invalid.dir);
    assert.equal((await get('overview.json')).status,503);
  }
});

test('exporter rejects validation evaluation hash mismatch before publishing', (t)=>{
  const item=fixture(t,{missing:true});
  const run=path.join(item.dir,'TRAINING_RESULTS/l1-s1702');
  const output=path.join(item.dir,'must-not-publish');
  fs.mkdirSync(run,{recursive:true});
  fs.writeFileSync(path.join(run,'validation-selected-evaluation.json'),'{}');
  const thresholds=path.join(item.dir,'VALIDATION_RESULTS/l1-selection.json');
  fs.mkdirSync(path.dirname(thresholds),{recursive:true});
  fs.writeFileSync(thresholds,JSON.stringify({feasible:true,used_validation:false,registry_sha256:fakeSha,
    selection_scope:'train/DEV_MODEL_SELECTION1024'}));
  const selection=path.join(item.dir,'MODEL_SELECTION.json');
  const decision={qualification,used_validation:false,default_promotion:false,family:'L1',
    development_keys:{L1:[]},completed_families:['L1'],registry_sha256:fakeSha,export_seed:1702,
    threshold_receipt_sha256:{L1:sha(fs.readFileSync(thresholds))}};
  const python=process.env.SMARTSTORE_PYTHON ?? path.join(root,'.tools/python-embed/python.exe');
  const runExporter=(value) => {
    fs.writeFileSync(selection,JSON.stringify(value));
    return spawnSync(python,['-B',path.join(root,'scripts/build_ra05_retailaction_product.py'),
      '--baseline',item.exported,'--baseline-sha256',item.config.manifest_sha256,
      '--report-root',item.dir,'--selection-sha256',sha(fs.readFileSync(selection)),
      '--evaluation-sha256',fakeSha,'--out',output],{cwd:root,encoding:'utf8'});
  };
  const result=runExporter(decision);
  assert.equal(result.status,1,result.error?.message ?? result.stderr);
  assert.match(result.stderr,/RA05 evaluation pin mismatch/u);
  const unselected=runExporter({...decision,family:null,qualification:'NO_FEASIBLE_CANDIDATE'});
  assert.equal(unselected.status,1,unselected.error?.message);
  assert.match(unselected.stderr,/No eligible RA05 model/u);
  assert.equal(fs.existsSync(output),false);
});