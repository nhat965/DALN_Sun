// Prove that the served inventory UI and the current checkout have the same inputs.
// The stamp stays in dist/.vite and contains no paths or environment values.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('./', import.meta.url));
const out = '.vite/spatial-build.json';
const digest = buffer => createHash('sha256').update(buffer).digest('hex');

function collect(root, prefix) {
  return readdirSync(join(root, prefix), {withFileTypes:true}).flatMap(file => {
    const key = prefix+'/'+file.name;
    if (file.isSymbolicLink()) throw Error('Đầu vào giao diện có liên kết. Kiểm tra lại thư mục nguồn.');
    if (file.isDirectory()) return collect(root, key);
    return file.isFile() ? [key] : [];
  }).sort();
}
function fingerprint(root, keys) {
  const hash = createHash('sha256');
  for (const key of keys) {
    hash.update(key+'\0'+digest(readFileSync(join(root, key)))+'\0');
  }
  return hash.digest('hex');
}
export function buildIdentity(root = here) {
  const dist = join(root,'dist');
  const source = ['index.html','package-lock.json','package.json','vite.config.ts','spatial-build.mjs',...collect(root,'src')];
  // These shared modules are bundled into the local annotation worker by Vite.
  if(source.includes('src/intelligence/inventory/spatial/panel.worker.ts')){
    for(const name of ['optical_panel','panel_fit','geometry'])source.push('../packages/shopmap/'+name+'.mjs');
    source.push('../packages/contracts/shelf_image_note.mjs');
  }
  const bundles = ['index.html','.vite/manifest.json',...collect(dist,'assets')];
  return {version:'smartstore.spatial.build.1',source:fingerprint(root,source),bundle:fingerprint(dist,bundles)};
}
export function verifyBuild(root = here) {
  try {
    const stamp = JSON.parse(readFileSync(join(root,'dist',out),'utf8'));
    const current = buildIdentity(root);
    if (Object.keys(current).every(key => stamp[key] === current[key])) return current;
  } catch { /* A missing stamp and a changed build need the same remedy. */ }
  throw Error('Giao diện thiếu tệp hoặc khác mã nguồn. Chạy npm run frontend:build trong đúng workspace.');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const stamp = buildIdentity();
  writeFileSync(join(here,'dist',out), JSON.stringify(stamp)+'\n', { flag:'wx' });
  console.log('SmartStore Spatial UI · '+stamp.bundle.slice(0,12));
}
