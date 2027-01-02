// Local, non-commercial screen recording of qualified research outputs. Never publish the media to Git.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream,lstatSync,mkdtempSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {withBrowser} from './spatial_browser.mjs';
import {walkthrough} from './spatial_tour.mjs';
import {pythonCommand} from './spatial.mjs';
import {siteSummary} from '../packages/dataset_manifest/spatial_review.mjs';

const [hash,flag,...other]=process.argv.slice(2);
const record=flag==='--record';
assert.ok(!other.length && (record||!flag) && /^[a-f0-9]{64}$/.test(hash),
  'npm run retail:spatial:demo -- <SHA-256 của capture-results.json Site03> [--record]');
const [python,...prefix]=pythonCommand();
const execute=(binary,args,options={})=>{
  const result=spawnSync(binary,args,{windowsHide:true,encoding:'utf8',timeout:180000,...options});
  if(result.status!==0)throw Error(result.error?.message||result.stderr||'Demo prerequisite failed');
  return result.stdout?.trim();
};
const root=execute(python,[...prefix,'-B','-c',
  'from packages.dataset_manifest.spatial_outputs import output_root; print(output_root())']);
const checked=(pin,name)=>{
  assert.match(pin,/^[0-9a-f]{64}$/);
  const file=join(root,pin+'-'+name);
  const info=lstatSync(file);
  assert.ok(info.isFile() && !info.isSymbolicLink() && info.nlink===1 && info.size<=2000000 &&
    realpathSync(file)===resolve(file));
  const bytes=readFileSync(file);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),pin);
  return [file,JSON.parse(bytes)];
};
const [resultPath,study]=checked(hash,'capture-results.json');
const expected=siteSummary().inputs.filter(v=>v.frame===45);
assert.ok(study.intake.example==='SITE03_FRAME_45' && expected.length===6 && study.images.length===6 &&
  expected.every(v=>study.images.some(i=>i.imageId===v.imageId&&i.sourceChecksum===v.sourceChecksum)));
const [reviewPath]=checked(study.artifacts['capture-review.json'].sha256,'capture-review.json');
const captures=[resultPath,reviewPath];
const viewport={width:1920,height:1080};
let output,video;
if(record){
  execute('ffmpeg',['-version']);
  execute('ffprobe',['-version']);
  execute(python,[...prefix,'-B','-c',
    'from packages.dataset_manifest.spatial_outputs import output_root, measure, reserve, require; '+
    'peak=310000000; reserve(peak); require(measure(output_root())+peak<=1000000000,"Demo budget")']);
  output=mkdtempSync(join(root,'spatial-demo-'));
  console.log('Thư mục ghi hình',basename(output));
}
const take=await withBrowser(async ctx=>{
  video=ctx.page.video();
  return walkthrough(ctx,{captures,output});
},{viewport,...(record?{recordVideo:{dir:output,size:viewport}}:{})});
if(record){
  const raw=await video.path();
  assert.equal(dirname(resolve(raw)),resolve(output));
  writeFileSync(join(output,'take.json'),JSON.stringify({...take,hash,recording:basename(raw)},null,2),{flag:'wx'});
  const receipt=JSON.parse(execute(python,[...prefix,'-B','-m','scripts.spatial_movie',basename(output)],{timeout:300000}));
  assert.equal(receipt.chapters,take.marks.length);
  assert.equal(receipt.filename,'SmartStore_Spatial_Twin_v1.mp4');
  for(const [file,expected] of [[raw,receipt.recordedSha256],[join(output,receipt.filename),receipt.sha256]]){
    const hash=createHash('sha256');
    for await (const data of createReadStream(file))hash.update(data);
    assert.equal(hash.digest('hex'),expected);
  }
  writeFileSync(join(output,'movie.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  console.log(receipt);
  // Only the recording owned by this context, after the encoded movie has been verified.
  await video.delete();
}
console.log(take.marks.length+' chặng · '+(record?'Đã ghi hình':'Đã kiểm tra bằng trình duyệt'));
