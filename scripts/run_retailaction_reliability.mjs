import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const cpu=process.env.SMARTSTORE_PYTHON??path.join(root,'.tools/python-embed/python.exe');
const gpu=process.env.SMARTSTORE_RA_GPU_PYTHON??'D:/SmartStore_Envs/ra-gpu/Scripts/python.exe';
const [command,...args]=process.argv.slice(2);
function run(executable,parameters){
 const result=spawnSync(executable,parameters,{cwd:root,stdio:'inherit',windowsHide:true,env:{...process.env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8'}});
 if(result.error)throw result.error;
 if(result.status!==0)process.exit(result.status??1);
}
if(command==='test'){
 const files=['test_retailaction_reliable_model.py','test_retailaction_representation.py','test_retailaction_reliability_evaluation.py'].map(name=>'tests/python/'+name);
 const code=`import sys,pytest;sys.path.insert(0,${JSON.stringify(root)});sys.exit(pytest.main(${JSON.stringify(['-q',...files])}))`;
 run(cpu,['-c',code]);
 for(const name of fs.readdirSync(path.join(root,'tests')).filter(name=>/^retailaction_ra04.*\.test\.mjs$/.test(name)))run(process.execPath,['--test',path.join('tests',name)]);
}else if(command==='experiment')run(gpu,[path.join(root,'scripts/run_ra04_reliability.py'),...args]);
else if(command==='features')run(cpu,[path.join(root,'scripts/build_ra04_features.py'),...args]);
else throw new Error('Usage: node scripts/run_retailaction_reliability.mjs test|experiment|features [arguments]');
