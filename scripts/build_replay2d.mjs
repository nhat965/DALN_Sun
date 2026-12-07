import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishReplay, verifyPublishedReplay } from '../packages/replay2d/index.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2);
const value=(name)=>{const i=args.indexOf(name);return i>=0?args[i+1]:null};
try{
  if(args.some(x=>!['--run-name','--ffmpeg','--json'].includes(x)&&x!==value('--run-name')&&x!==value('--ffmpeg')))throw Error('REPLAY_CLI_ARGUMENT_INVALID');
  const result=publishReplay({repoRoot:root,runName:value('--run-name'),ffmpeg:value('--ffmpeg')??process.env.SMARTSTORE_FFMPEG_PATH??null});
  verifyPublishedReplay(result.directory);
  console.log(JSON.stringify(result,null,args.includes('--json')?0:2));
}catch(error){console.error(error.message);process.exitCode=1}
