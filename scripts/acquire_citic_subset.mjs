import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, lstat, mkdir, open, readFile, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';

const configBytes = await readFile(new URL('../configs/sources/citic-capture3-1.0.0.json', import.meta.url));
const sha = data => createHash('sha256').update(data).digest('hex');
if (sha(configBytes) !== 'edca71562bad07a40e61a8f043dd7cd69597338f320be10403b583705cb034f1') {
  throw Error('CITIC pinned source policy changed');
}
const policy = JSON.parse(configBytes);
const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--canonical-root') throw Error('Usage: node scripts/acquire_citic_subset.mjs --canonical-root <canonical repo>');
const requested = path.resolve(args[1]);
const root = await realpath(requested);
if (root !== requested || !(await lstat(root)).isDirectory()) throw Error('Unsafe canonical root');

const inRoot = target => {
  const relative = path.relative(root, target);
  return relative !== '' && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
};
async function secureDirectory(relative) {
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    if (!inRoot(current)) throw Error('Directory outside canonical root');
    await mkdir(current).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const status = await lstat(current);
    if (!status.isDirectory() || status.isSymbolicLink() || await realpath(current) !== current) throw Error('Unsafe directory: ' + current);
  }
  return current;
}
async function check(target, asset) {
  let stat;
  try { stat = await lstat(target); }
  catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== asset.bytes || await realpath(target) !== target) {
    throw Error('Existing target is not the authorized asset: ' + asset.path);
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(target)) hash.update(chunk);
  if (hash.digest('hex') !== asset.sha256) throw Error('Existing target hash differs: ' + asset.path);
  return true;
}
for (const asset of policy.assets) {
  const directory = await secureDirectory(policy.datasetRoot + '/' + path.posix.dirname(asset.path).replace(/^\.$/u, ''));
  const target = path.join(directory, path.posix.basename(asset.path));
  if (await check(target, asset)) {
    console.log('REUSED', asset.path, asset.bytes, asset.sha256);
    continue;
  }
  const response = await fetch(asset.url, { redirect: 'error', signal: AbortSignal.timeout(120_000),
    headers: { 'User-Agent': 'SmartStore CITIC reproduction', 'Accept-Encoding': 'identity' } });
  if (response.status !== 200 || response.headers.has('content-range') ||
    (response.headers.has('content-length') && Number(response.headers.get('content-length')) !== asset.bytes)) {
    await response.body?.cancel();
    throw Error('Unexpected source headers: ' + asset.path + ' status ' + response.status);
  }
  const partial = target + '.' + randomUUID() + '.part';
  const handle = await open(partial, 'wx');
  try {
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > asset.bytes) throw Error('Download exceeds pinned byte budget');
      hash.update(chunk);
      await handle.writeFile(chunk);
    }
    if (bytes !== asset.bytes || hash.digest('hex') !== asset.sha256) throw Error('Downloaded hash or length mismatch: ' + asset.path);
    await handle.sync();
    await handle.close();
    if (await realpath(directory) !== directory) throw Error('Unsafe destination');
    // A same-volume hard link publishes atomically and fails if a file exists.
    await link(partial, target);
    console.log('ACQUIRED', asset.path, asset.bytes, asset.sha256);
  } finally {
    await handle.close();
    await unlink(partial);
  }
}
