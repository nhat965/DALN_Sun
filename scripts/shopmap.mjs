import { readFile, stat } from 'node:fs/promises';
import { importScene } from '../packages/shopmap/index.mjs';
import { observe } from '../packages/shopmap/spatial.mjs';

async function load(file, max) {
  const info = await stat(file);
  if (!info.isFile() || info.size > max) throw Error('SIZE');
  return readFile(file,'utf8');
}
try {
  const args = process.argv.slice(2), synthetic = args[0] === '--synthetic';
  if (synthetic) args.shift();
  if (args.length < 2 || args.length > 3 || (!synthetic && args[2])) throw Error('SCOPE');
  const [store,scene,session] = args;
  const map = await importScene(await load(scene,4000000),store,{synthetic});
  const review = session ? observe(map,JSON.parse(await load(session,12000000))) : null;
  process.stdout.write(JSON.stringify({map,review}));
} catch (e) {
  console.error(/^[A-Z_]+$/.test(e.message) ? e.message : 'SCENE_IMPORT_FAILED');
  process.exitCode = 1;
}
