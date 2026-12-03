import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateContract, validatePredictionJsonlStream } from '../contracts/index.mjs';
import { authorizeSource, frameRequest, validateSourceArtifact } from '../physicalai_source/index.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const PINS = Object.freeze(JSON.parse(fs.readFileSync(path.join(ROOT,'configs/evaluation/physicalai-detection-pins-1.0.0.json'),'utf8')));
export function requireThat(ok, code) { if (!ok) throw new Error(code); }
export function executionGate(authorization) {
  requireThat(authorization === 'AUTHORIZED_STAGE_D2' && process.env.SMARTSTORE_NVIDIA_DETECTION_EXECUTION === authorization,
    'NVIDIA_EXECUTION_REQUIRES_SEPARATE_STAGE_D2_AUTHORIZATION');
}
export function safePath(value, exists=true) {
  requireThat(typeof value === 'string' && !value.split(/[\\/]/).includes('..'), 'TRAVERSAL');
  const absolute=path.resolve(value);
  let current=absolute;
  while (true) {
    if (fs.existsSync(current) || (()=>{ try{return fs.lstatSync(current).isSymbolicLink();}catch{return false;} })()) {
      requireThat(!fs.lstatSync(current).isSymbolicLink() && fs.realpathSync.native(current).toLowerCase() === current.toLowerCase(),'LINK_FORBIDDEN');
    }
    const parent=path.dirname(current); if(parent===current) break; current=parent;
  }
  if(exists) requireThat(fs.existsSync(absolute),'PATH_MISSING');
  return absolute;
}
export function child(root, relative) {
  requireThat(typeof relative==='string' && /^[A-Za-z0-9_./-]{1,180}$/.test(relative) && relative.split('/').every(p=>p && p!=='.' && p!=='..') && !relative.startsWith('/'),'RELATIVE_PATH_INVALID');
  const result=safePath(path.join(root,relative));
  requireThat(path.relative(root,result) && !path.relative(root,result).startsWith('..') && fs.statSync(result).isFile(),'OUTSIDE_ROOT');
  return result;
}
export function readJson(file, maxBytes=1024*1024) {
  safePath(file); requireThat(fs.statSync(file).size<=maxBytes,'JSON_SIZE');
  const bytes=fs.readFileSync(file); requireThat(bytes.length<=maxBytes,'JSON_SIZE'); return JSON.parse(bytes);
}
export function assertContract(kind,value) {
  const result=validateContract(kind,value); requireThat(result.ok,`CONTRACT_${kind}: ${JSON.stringify(result)}`); return value;
}
async function* boundedStream(file) {
  let bytes=0;
  for await(const chunk of fs.createReadStream(file)) {
    bytes+=chunk.length; requireThat(bytes<=64*1024*1024,'ARTIFACT_SIZE'); yield chunk;
  }
}
async function validateCoverage(file, integrity) {
  const hash=crypto.createHash('sha256'); let buffer=Buffer.alloc(0),count=0,size=0;
  for await(const chunk of boundedStream(file)) {
    hash.update(chunk);size+=chunk.length;buffer=Buffer.concat([buffer,chunk]);
    let end;
    while((end=buffer.indexOf(10))>=0) {
      requireThat(end+1<=16384,'LINE_SIZE');
      const line=buffer.subarray(0,end);buffer=buffer.subarray(end+1);
      assertContract('detection_coverage',JSON.parse(line.toString('utf8')));count++;
      requireThat(count<=3000,'COVERAGE_BOUND');
    }
    requireThat(buffer.length<=16384,'LINE_SIZE');
  }
  requireThat(buffer.length===0 && count===integrity.record_count && size===integrity.size_bytes && hash.digest('hex')===integrity.sha256,'COVERAGE_INTEGRITY');
}
export function worker(request, timeout=300000) {
  const python=process.env.SMARTSTORE_PYTHON ?? path.join(ROOT,'.tools/python-embed/python.exe');
  const result=spawnSync(python,['-B','-m','packages.physicalai_detection.worker'],{cwd:ROOT,input:JSON.stringify(request),encoding:'utf8',timeout,maxBuffer:1024*1024,windowsHide:true,env:{...process.env,PYTHONUTF8:'1',PYTHONDONTWRITEBYTECODE:'1'}});
  requireThat(!result.error && result.status===0,`DETECTION_WORKER_FAILED: ${result.error?.message ?? ''} ${result.stderr}`);
  return JSON.parse(result.stdout);
}
export async function validateBundle(directory,{tempDirectory,authorization=null}={}) {
  const root=safePath(directory), manifest=assertContract('detection_run',readJson(child(root,'run-manifest.json')));
  if(manifest.evidence_class==='MODEL_PREDICTION') executionGate(authorization);
  requireThat(manifest.status==='COMPLETE','INCOMPLETE_RUN');
  for(const shard of manifest.shards) {
    const file=child(root,shard.relative_path);
    requireThat(fs.statSync(file).size<=64*1024*1024,'ARTIFACT_SIZE');
    await validatePredictionJsonlStream(boundedStream(file),shard,{maxLineBytes:16384,maxRecords:3000});
  }
  await validateCoverage(child(root,'coverage.jsonl'),manifest.coverage.integrity);
  return worker({mode:'VALIDATE',bundle_directory:root,temp_directory:safePath(tempDirectory ?? path.dirname(root)),authorization});
}
export async function produce({outputDirectory,selectionKind,authorization}) {
  executionGate(authorization);
  requireThat(['SMOKE','FULL'].includes(selectionKind),'FIXED_SELECTION_REQUIRED');
  const auth=authorizeSource();
  const result=worker({mode:'PRODUCE',source_request:frameRequest(auth),output_directory:safePath(outputDirectory,false),selection_kind:selectionKind,authorization},3630000);
  await validateBundle(outputDirectory,{authorization});
  return result;
}
export async function evaluate({bundleDirectory,gtPath,availabilityPath=null,outputDirectory,tempDirectory,authorization=null}) {
  const manifest=readJson(child(safePath(bundleDirectory),'run-manifest.json'));
  if(manifest.evidence_class==='MODEL_PREDICTION') {
    executionGate(authorization);
    requireThat(manifest.selection.kind==='FULL','SMOKE_SCORING_FORBIDDEN');
    for(const file of [gtPath,availabilityPath]) {
      const absolute=safePath(file), sourceManifest=readJson(absolute+'.manifest.json');
      requireThat(sourceManifest.relative_path===path.basename(absolute),'GT_MANIFEST_PATH');
      await validateSourceArtifact(path.dirname(absolute),sourceManifest);
    }
  } else {
    requireThat(availabilityPath===null,'FIXTURE_ISOLATION');
    assertContract('detection_fixture',readJson(safePath(gtPath),4*1024*1024));
  }
  await validateBundle(bundleDirectory,{tempDirectory,authorization});
  const output=safePath(outputDirectory,false);
  const result=worker({mode:'EVALUATE',bundle_directory:safePath(bundleDirectory),gt_path:safePath(gtPath),availability_path:availabilityPath,output_directory:output,temp_directory:safePath(tempDirectory),authorization});
  const scalarPath=child(output,'scalar-results.jsonl');
  requireThat(fs.statSync(scalarPath).size<=4*1024*1024,'RESULT_SIZE');
  const lines=fs.readFileSync(scalarPath,'utf8').trim().split('\n');
  requireThat(lines.length===result.scalar_count,'RESULT_COUNT');
  for(const line of lines) assertContract('evaluation',JSON.parse(line));
  const pending=child(output,'evaluation.pending.json');
  const marker=readJson(pending); marker.status='COMPLETE';
  fs.writeFileSync(pending,JSON.stringify(marker)+'\n');
  fs.renameSync(pending,path.join(output,'evaluation-manifest.json'));
  return result;
}
