import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { authorizedFile } from '../packages/replay2d/index.mjs';
import { buildSpatialModel } from '../packages/spatial_foundation/geometry.mjs';
import { buildCITICView, digest, SCOPE, validateWorkerPredictions } from '../packages/spatial_foundation/bundle.mjs';

const codeRoot=fileURLToPath(new URL('../',import.meta.url));
const fail=message=>{throw new Error(message);};
const read=(root,relative,max=64*1024*1024)=>fs.readFileSync(authorizedFile(root,relative,max));
const write=(target,value)=>fs.writeFileSync(target,typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value,null,2)+'\n',{flag:'wx'});
function execute(exe,args,options={}) {
  const result=spawnSync(exe,args,{cwd:codeRoot,windowsHide:true,encoding:'utf8',timeout:240000,maxBuffer:48*1024*1024,
    env:{...process.env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8'},...options});
  if(result.status!==0||result.error)fail(`CITIC_PROCESS_FAILED: ${result.error?.message??result.stderr?.slice(-4000)}`);
  return result;
}

export function buildCITICRun({sourceRoot=codeRoot,outputRoot=codeRoot,runName,start=0,count=750,predictionPath,predictionSha,select=false}) {
  if(!/^[a-z0-9][a-z0-9-]{1,70}$/u.test(runName??'')||!Number.isInteger(start)||start<0||!Number.isInteger(count)||count<1||count>750||start+count>4094)fail('CITIC_RUN_OR_WINDOW_INVALID');
  sourceRoot=fs.realpathSync.native(sourceRoot);outputRoot=fs.realpathSync.native(outputRoot);
  const config=JSON.parse(read(codeRoot,'configs/sources/citic-capture3-1.0.0.json',32768));
  if(config.revision!==SCOPE.revision)fail('CITIC_SOURCE_PIN');
  const sourceRefs={},assets=new Map();
  // Evaluation annotations are deliberately not opened by the operational builder.
  for(const asset of config.assets.filter(a=>a.id!=='annotation:floor')) {
    const bytes=read(sourceRoot,`${config.datasetRoot}/${asset.path}`);
    if(bytes.length!==asset.bytes||digest(bytes)!==asset.sha256)fail(`CITIC_SOURCE_INTEGRITY: ${asset.id}`);
    assets.set(asset.id,bytes);sourceRefs[asset.id]={path:asset.path,sha256:asset.sha256,bytes:asset.bytes,provenance:asset.provenance};
  }
  const ffmpeg=process.env.SMARTSTORE_FFMPEG||path.join(sourceRoot,'.tools/ffmpeg/bin/ffmpeg.exe');
  const ffprobe=process.env.SMARTSTORE_FFPROBE||path.join(path.dirname(ffmpeg),'ffprobe.exe');
  const cameras=['HallSeg','HallWide'].map(id=>{
    const asset=config.assets.find(a=>a.id===`video:${id}`),videoPath=authorizedFile(sourceRoot,`${config.datasetRoot}/${asset.path}`);
    const probe=JSON.parse(execute(ffprobe,['-v','error','-select_streams','v:0','-show_frames','-show_entries','frame=pts','-of','json',videoPath]).stdout);
    if(probe.frames?.length!==4094||probe.frames.some((f,i)=>Number(f.pts)!==i*512))fail('CITIC_SOURCE_PTS');
    return {id,videoPath,sha256:asset.sha256,bytes:asset.bytes,width:id==='HallSeg'?720:1280,height:id==='HallSeg'?576:720,
      frames:Array.from({length:count},(_,i)=>({index:start+i,pts:(start+i)*512}))};
  });
  const request={schemaVersion:1,modelPath:path.join(sourceRoot,'models/yolox/0.1.1rc0/yolox_tiny.onnx'),ffmpegPath:ffmpeg,cameras};
  const begun=performance.now();let bytes,stderr='';
  if(predictionPath) {
    if(!/^[a-f0-9]{64}$/u.test(predictionSha??''))fail('CITIC_REUSED_PREDICTIONS_REQUIRE_HASH');
    const stat=fs.statSync(predictionPath);if(!stat.isFile()||stat.size>48*1024*1024)fail('CITIC_PREDICTION_FILE_LIMIT');
    bytes=fs.readFileSync(predictionPath);if(digest(bytes)!==predictionSha)fail('CITIC_REUSED_PREDICTION_HASH');
  } else {
    const python=process.env.SMARTSTORE_PYTHON||path.join(sourceRoot,'.venv/Scripts/python.exe');
    const result=execute(python,['-m','packages.spatial_foundation.inference'],{input:JSON.stringify(request)});
    bytes=Buffer.from(result.stdout);stderr=result.stderr;
  }
  const predictions=validateWorkerPredictions(JSON.parse(bytes),{start,count});
  const model=buildSpatialModel({roomMap:JSON.parse(assets.get('layout:rooms')),cameraNodes:['HallSeg','HallWide'].map(id=>JSON.parse(assets.get(`calibration:${id}`))),
    scope:SCOPE,sourceRefs,imageUrl:'/twin/citic-media/map.png'});
  const view=buildCITICView({predictions,model,start,count,sourceRefs});
  const relative=`reports/generated/citic-spatial/${runName}`,directory=path.join(outputRoot,relative);
  let parent=outputRoot;
  for(const part of ['reports','generated','citic-spatial']) {
    parent=path.join(parent,part);fs.mkdirSync(parent,{recursive:true});
    if(fs.realpathSync.native(parent)!==parent)fail('CITIC_OUTPUT_DIRECTORY_REDIRECT');
  }
  fs.mkdirSync(directory); // Refuse any existing run, even an incomplete one.
  write(path.join(directory,'predictions.json'),bytes);write(path.join(directory,'view.json'),view);write(path.join(directory,'map.png'),assets.get('layout:raster'));
  for(const camera of cameras) {
    fs.mkdirSync(path.join(directory,camera.id));
    execute(ffmpeg,['-v','error','-nostdin','-i',camera.videoPath,'-vf',`trim=start_frame=${start}:end_frame=${start+count},setpts=PTS-STARTPTS,scale=640:${camera.id==='HallSeg'?512:360}`,
      '-frames:v',String(count),'-fps_mode','passthrough','-q:v','5','-start_number',String(start),path.join(directory,camera.id,'%06d.jpg')]);
    const files=fs.readdirSync(path.join(directory,camera.id));if(files.length!==count)fail('CITIC_FRAME_EXTRACTION_COUNT');
  }
  const run={schemaVersion:1,scope:SCOPE,sourceIndexWindow:[start,start+count],wallSeconds:(performance.now()-begun)/1000,
    execution:predictionPath?'REUSED_HASH_VERIFIED_WORKER_OUTPUT':'EXECUTED_PINNED_WORKER',predictionsSha256:digest(bytes),modelSha256:predictions.modelSha256,
    sourceRefs,mappingCounts:view.mappingCounts,analytics:view.analytics,scientific:view.scientific,stderr,
    classification:{source:'real',geometry:'reconstructed',predictions:'reconstructed'},
    imagePolicy:'640px proportional source JPEG; boxes retain original source coordinates; SVG viewBox performs display scaling.'};
  write(path.join(directory,'run.json'),run);
  const names=['view.json','predictions.json','map.png','run.json',...cameras.flatMap(c=>c.frames.map(f=>`${c.id}/${String(f.index).padStart(6,'0')}.jpg`))];
  const entries=names.map(name=>{const content=read(directory,name,32*1024*1024);return {path:name,bytes:content.length,sha256:digest(content)};});
  const manifest={schemaVersion:1,status:'COMPLETE',writePolicy:'NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE',entries};
  const manifestBytes=JSON.stringify(manifest,null,2)+'\n';write(path.join(directory,'bundle-manifest.json'),manifestBytes);
  const selection={schemaVersion:1,runPath:relative,manifestSha256:digest(manifestBytes)};
  if(select) {
    const target=path.join(outputRoot,'configs/spatial/citic-capture3-run.json');fs.mkdirSync(path.dirname(target),{recursive:true});
    if(fs.realpathSync.native(path.dirname(target))!==path.dirname(target))fail('CITIC_SELECTION_DIRECTORY_REDIRECT');
    // Explicit --select is a reviewable pointer update; sealed runs are immutable.
    const temporary=target+'.'+process.pid+'.part';
    write(temporary,selection);fs.renameSync(temporary,target);
  }
  return {selection,directory,files:entries.length,bytes:entries.reduce((n,e)=>n+e.bytes,0),mappingCounts:view.mappingCounts,
    cameras:view.analytics.cameras.map(({id,localTrackCount,localizedTrackCount,peakOccupancy,observedSpansSeconds})=>({id,localTrackCount,localizedTrackCount,peakOccupancy,observedSpansSeconds}))};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const args=process.argv.slice(2),options={};
    const allowed={'--source-root':'sourceRoot','--output-root':'outputRoot','--run':'runName','--start':'start','--count':'count','--predictions':'predictionPath','--predictions-sha':'predictionSha'};
    for(let i=0;i<args.length;i++) {
      const key=args[i];if(key==='--select'){options.select=true;continue;}
      if(!allowed[key]||!args[i+1]||args[i+1].startsWith('--'))fail('Usage: node scripts/build_citic_spatial.mjs --run NAME [--start N --count 1..750] [--source-root ROOT --output-root ROOT] [--predictions FILE --predictions-sha SHA] [--select]');
      options[allowed[key]]=['--start','--count'].includes(key)?Number(args[++i]):args[++i];
    }
    console.log(JSON.stringify(buildCITICRun(options),null,2));
  } catch(error) {console.error(error.message);process.exitCode=1;}
}
