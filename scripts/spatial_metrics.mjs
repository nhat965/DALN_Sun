// Nearest-rank timings, local process CPU, optional metered evidence publication.
import assert from 'node:assert/strict';
import {cpus,totalmem} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {pythonCommand} from './spatial.mjs';

export const root=fileURLToPath(new URL('../',import.meta.url));
export function distribution(values){
  assert.ok(values.every(x=>Number.isFinite(x)&&x>=0));
  const list=values.toSorted((a,b)=>a-b);
  const n=list.length;
  const at=p=>list[Math.ceil(n*p)-1]??null;
  const total=values.reduce((a,x)=>a+x,0);
  return {n,p50:at(.5),p95:n>=20?at(.95):null,p99:n>=100?at(.99):null,max:list.at(-1)??null,
    mean:n?total/n:null,total};
}
export function host(){
  return {os:process.platform,arch:process.arch,node:process.version,cpu:cpus()[0].model,logical:cpus().length,
    ram:totalmem(),revision:spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true})
      .stdout?.trim()||null};
}
export function clock(){
  const start=performance.now(),initial=process.cpuUsage();
  return ()=>{
    const wallMs=performance.now()-start;
    const {user,system}=process.cpuUsage(initial);
    return {wallMs,cpuMs:(user+system)/1000,peakNodeRSS:process.resourceUsage().maxRSS*1024,nodeRSS:process.memoryUsage.rss()};
  };
}
export function save(report,name){
  assert.ok(['http','browser','qa'].includes(name));
  const [binary,...flags]=pythonCommand();
  const task="import json,sys; from packages.dataset_manifest.spatial_outputs import publish,encode_json; "+
    "data=json.loads(sys.stdin.buffer.read(2000001)); print(json.dumps(publish({'spatial-"+name+".json':encode_json(data,pretty=True)})))";
  const child=spawnSync(binary,[...flags,'-B','-c',task],{cwd:root,encoding:'utf8',input:JSON.stringify(report),
    stdio:['pipe','pipe','inherit'],windowsHide:true,timeout:90000});
  assert.equal(child.status,0,'Kiểm tra Python và ngân sách lưu trữ.');
  return JSON.parse(child.stdout);
}
