import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const python=process.env.SMARTSTORE_PYTHON??path.join(root,'.tools/python-embed/python.exe');
const [command,...args]=process.argv.slice(2);
const scripts={source:'retailaction_source.py',baseline:'run_retailaction_baseline.py',product:'build_retailaction_product.py','historical-isolated':'run_isolated_physicalai_regression.py'};
function run(executable,params){
 const result=spawnSync(executable,params,{cwd:root,stdio:'inherit',windowsHide:true,env:{...process.env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8'}});
 if(result.error)throw result.error;
 if(result.status!==0)process.exit(result.status??1);
}
if(command==='test'){
 const files=['source','events','evaluation','model'].map(name=>`tests/python/test_retailaction_${name}.py`);
 const code=`import sys,pytest;sys.path.insert(0,${JSON.stringify(root)});sys.exit(pytest.main(${JSON.stringify(['-q',...files])}))`;
 run(python,['-c',code]);
 for(const file of ['tests/retailaction_contract.test.mjs','tests/retailaction_product.test.mjs']){
  if(!fs.existsSync(path.join(root,file)))throw new Error(`Missing RetailAction suite ${file}`);
  run(process.execPath,['--test',file]);
 }
 run(process.execPath,['--test','frontend/tests/retailaction.test.mjs']);
}else if(Object.hasOwn(scripts,command))run(python,[path.join(root,'scripts',scripts[command]),...args]);
else throw new Error('Usage: node scripts/run_retailaction.mjs source|baseline|product|test|historical-isolated [arguments]');
