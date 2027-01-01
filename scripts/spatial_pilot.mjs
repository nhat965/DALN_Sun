// Explicitly requested, sanitized metadata only. Never walk a handoff, inspect row files or grant permission.
import { constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, isAbsolute, join, parse, resolve } from 'node:path';
import { isPathContained, validateRelativeAssetPath } from '../packages/dataset_validation/secure_path.mjs';
import { pilotSchema, blankManifest, planTemplate, sheets, headerOf, dictionary } from '../packages/dataset_manifest/spatial_pilot.mjs';
import { assessCollection } from '../packages/retail_dashboard/spatial_pilot.mjs';

const repo=resolve(fileURLToPath(new URL('../',import.meta.url)));
const requireValue=test=>{if(!test)throw Error('PILOT_INPUT');};
const json=value=>JSON.stringify(value,null,2)+'\n';

function folder(value,create=false){
  requireValue(typeof value==='string' && value.length<1024 && isAbsolute(value) &&
    (process.platform!=='win32' || /^[A-Za-z]:[\\/]/.test(value)));
  const location=resolve(value);
  validateRelativeAssetPath(location.slice(parse(location).root.length));
  requireValue(!isPathContained(repo,location) && !isPathContained(location,repo));
  let current=create?dirname(location):location;
  for(;;){
    const s=lstatSync(current);
    requireValue(s.isDirectory() && !s.isSymbolicLink() && resolve(realpathSync.native(current))===current);
    if(dirname(current)===current)break;
    current=dirname(current);
  }
  return location;
}

export function createPilotKit(target){
  const root=folder(target,true);
  // Creation is exclusive. A previous or partially completed collection cannot be replaced.
  mkdirSync(root);
  const write=(key,content)=>writeFileSync(join(root,key),content,{encoding:'utf8',flag:'wx'});
  const directories=new Set(['images','authorization','zones','checksums',...sheets.map(s=>dirname(s.file))]);
  for(const name of directories)mkdirSync(join(root,name));
  for(const sheet of sheets)write(sheet.file,headerOf(sheet));
  write('README.md',dictionary());
  write('store_manifest.json',json(blankManifest()));
  write('capture_plan.json',json(planTemplate));
  write(pilotSchema.properties.schemaVersion.const+'.schema.json',json(pilotSchema));
  return {status:'EMPTY_TEMPLATES',sheets:sheets.length,ownerApproval:false,privateRowsRead:0};
}

function metadata(root,name,limit){
  const p=join(root,name);
  const s=lstatSync(p,{bigint:true});
  requireValue(s.isFile() && s.nlink===1n && s.size>0n && s.size<=limit && !s.isSymbolicLink()
    && resolve(realpathSync.native(p))===p);
  const fd=openSync(p,constants.O_RDONLY | (constants.O_NOFOLLOW??0));
  try{
    const stat=fstatSync(fd,{bigint:true});
    requireValue(stat.dev===s.dev && stat.ino===s.ino && stat.size===s.size && stat.nlink===1n);
    const data=Buffer.alloc(Number(s.size)+1);
    const bytes=readSync(fd,data,0,data.length,0);
    requireValue(bytes===Number(s.size));
    const text=new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(0,bytes));
    const result=JSON.parse(text);
    requireValue(result && Object.getPrototypeOf(result)===Object.prototype);
    return result;
  } finally {closeSync(fd);}
}

export function reviewPilotKit(target){
  const root=folder(target);
  const plan=metadata(root,'capture_plan.json',32_768);
  const doc=metadata(root,'store_manifest.json',262_144);
  requireValue(Object.keys(doc).every(key=>Object.hasOwn(pilotSchema.properties,key)));
  return assessCollection(plan,doc,root);
}

if(import.meta.main){
  const [action,target,...rest]=process.argv.slice(2);
  try{
    requireValue(target && !rest.length && ['init','preflight'].includes(action));
    const out=action==='init'?createPilotKit(target):reviewPilotKit(target);
    console.log(json(out));
    if(out.gate?.status==='BLOCKED')process.exitCode=2;
  }catch{
    console.error('Cần lệnh init hoặc preflight cùng đường dẫn tuyệt đối bên ngoài dự án. '+
      'Chỉ dùng hai tệp mô tả đúng mẫu, không có liên kết. init cần tên thư mục mới.');
    process.exitCode=1;
  }
}
