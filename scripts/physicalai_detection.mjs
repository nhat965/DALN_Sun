import { produce,evaluate,validateBundle,requireThat } from '../packages/physicalai_detection/index.mjs';

const [command,...args]=process.argv.slice(2), options={};
try {
  requireThat(args.length%2===0,'KEY_VALUE_ARGUMENTS');
  for(let i=0;i<args.length;i+=2) {
    requireThat(args[i].startsWith('--') && !Object.hasOwn(options,args[i]),'DUPLICATE_ARGUMENT');
    options[args[i]]=args[i+1];
  }
  const allowed=command==='produce' ? ['--output','--selection','--authorization'] : command==='evaluate' ? ['--bundle','--gt','--availability','--output','--temp','--authorization'] : command==='validate' ? ['--bundle','--temp','--authorization'] : [];
  requireThat(allowed.length && Object.keys(options).every(k=>allowed.includes(k)),'COMMAND_OR_OPTION');
  const authorization=options['--authorization'] ?? null;
  const result=command==='produce' ? await produce({outputDirectory:options['--output'],selectionKind:options['--selection'],authorization}) : command==='evaluate' ? await evaluate({bundleDirectory:options['--bundle'],gtPath:options['--gt'],availabilityPath:options['--availability'] ?? null,outputDirectory:options['--output'],tempDirectory:options['--temp'],authorization}) : await validateBundle(options['--bundle'],{tempDirectory:options['--temp'],authorization});
  console.log(JSON.stringify(result));
} catch(error) {console.error(error.message);process.exitCode=1;}
