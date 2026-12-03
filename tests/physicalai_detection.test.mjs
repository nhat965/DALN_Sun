import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {ROOT,evaluate,validateBundle,readJson} from '../packages/physicalai_detection/index.mjs';
import {validateContract} from '../packages/contracts/index.mjs';

let directory,fixture;
before(()=>{
  const parent=path.join(ROOT,'reports/generated/physicalai-detection');fs.mkdirSync(parent,{recursive:true});
  directory=fs.mkdtempSync(path.join(parent,'d1-node-fixture-'));
  const result=spawnSync(process.env.SMARTSTORE_PYTHON??path.join(ROOT,'.tools/python-embed/python.exe'),['-B','-m','packages.physicalai_detection.fixture',directory],{cwd:ROOT,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1024*1024});
  assert.equal(result.status,0,result.stderr);fixture=JSON.parse(result.stdout);
});
after(()=>{assert.ok(directory.startsWith(path.join(ROOT,'reports/generated/physicalai-detection/d1-node-fixture-')));fs.rmSync(directory,{recursive:true});});

test('complete mono fixture satisfies existing Prediction/Artifact1.2 and new coverage/run contracts',async()=>{
  const result=await validateBundle(fixture.bundle,{tempDirectory:directory});
  assert.deepEqual(result,{status:'VALIDATED',images:6,records:3});
});
test('saved-input evaluation produces valid1.1 scalars and identical semantic replay',async()=>{
  const run=out=>evaluate({bundleDirectory:fixture.bundle,gtPath:fixture.gt,outputDirectory:path.join(directory,out),tempDirectory:directory});
  const a=await run('replay-a'),b=await run('replay-b');
  assert.equal(a.semantic_sha256,b.semantic_sha256);assert.equal(a.scalar_count,40);
  const r=readJson(path.join(directory,'replay-a/results.json'));
  assert.equal(r.scientific_evaluation,'NOT_EVALUATED');
  assert.equal(r.provenance.evidence_class,'SYNTHETIC_FIXTURE');
  assert.equal(r.results.policies.B_IMAGE_CLIPPED.macro.ap50.value,.5);
  assert.ok(Math.abs(r.results.policies.B_IMAGE_CLIPPED.pooled.metrics.ap50.value-11/101)<1e-14);
  assert.equal(readJson(path.join(directory,'replay-a/evaluation-manifest.json')).status,'COMPLETE');
});
test('EvaluationResult1.0 stays strict while1.1 supports MONO and explicit context',async()=>{
  const out=path.join(directory,'contracts');await evaluate({bundleDirectory:fixture.bundle,gtPath:fixture.gt,outputDirectory:out,tempDirectory:directory});
  const scalars=fs.readFileSync(path.join(out,'scalar-results.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  const modern=scalars[0];assert.ok(validateContract('evaluation',modern).ok);
  const legacy=structuredClone(modern);legacy.schema_version='1.0.0';delete legacy.detection_context;
  assert.equal(validateContract('evaluation',legacy).ok,false);
  legacy.coordinate_representation.prediction_space='SENSOR_REGION_DISTORTED_PIXELS';legacy.coordinate_representation.ground_truth_space='SENSOR_REGION_DISTORTED_PIXELS';
  assert.ok(validateContract('evaluation',legacy).ok);
  const undefinedResult=scalars.find(s=>s.status==='INSUFFICIENT_EVIDENCE');
  assert.ok(undefinedResult.reason);assert.ok(!Object.hasOwn(undefinedResult,'value'));
  const bad=structuredClone(undefinedResult);bad.value=0;
  assert.equal(validateContract('evaluation',bad).ok,false);
});
test('coverage records expose processed empty, failed and unprocessed statuses',()=>{
  const m=readJson(path.join(fixture.bundle,'run-manifest.json'));
  const rows=fs.readFileSync(path.join(fixture.bundle,'coverage.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  const empty=rows.find(c=>c.status==='PROCESSED_EMPTY');assert.equal(empty.prediction_count,0);
  for(const status of ['FAILED','UNPROCESSED']){
    const c={...empty,status,reason:'SYNTHETIC_TEST'};assert.ok(validateContract('detection_coverage',c).ok);
  }
  const bad={...empty,prediction_count:1};assert.equal(validateContract('detection_coverage',bad).ok,false);
  assert.ok(validateContract('detection_run',m).ok);
});
test('required result provenance, population and protocol policy cannot be omitted',async()=>{
  const out=path.join(directory,'required');await evaluate({bundleDirectory:fixture.bundle,gtPath:fixture.gt,outputDirectory:out,tempDirectory:directory});
  const r=JSON.parse(fs.readFileSync(path.join(out,'scalar-results.jsonl'),'utf8').split('\n')[0]);
  for(const key of ['protocol_sha256','producer_sha256','model_sha256','manifest_sha256','gt_sha256','availability_sha256','counts','exclusions','denominator','box_policy']){
    const bad=structuredClone(r);delete bad.detection_context[key];assert.equal(validateContract('evaluation',bad).ok,false,key);
  }
});
test('result semantics reject inconsistent counts, scope, box policy and macro definedness',async()=>{
  const out=path.join(directory,'semantics');await evaluate({bundleDirectory:fixture.bundle,gtPath:fixture.gt,outputDirectory:out,tempDirectory:directory});
  const rows=fs.readFileSync(path.join(out,'scalar-results.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  for(const mutate of [r=>r.detection_context.counts.FP++,r=>r.detection_context.dataset_scope.session_id='foreign',r=>r.protocol='foreign-policy',r=>r.value=1.1]){
    const bad=structuredClone(rows[0]);mutate(bad);assert.equal(validateContract('evaluation',bad).ok,false);
  }
  const macro=structuredClone(rows.find(r=>r.detection_context.scope_kind==='MACRO'));
  macro.detection_context.defined_cameras=3;
  assert.equal(validateContract('evaluation',macro).ok,false);
});
