// Chỉ đọc và ghi kết quả ra stdout. Dùng trực tiếp sourceReview cho bộ dữ liệu synthetic.
import fs from 'node:fs';
import {sourceReview} from '../packages/shopmap/source_review.mjs';

function read(path,limit) {
  const stat = fs.lstatSync(path);
  if (!stat.isFile() || stat.size>limit) throw new Error('INPUT_FILE');
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(fs.readFileSync(path));
}

try {
  const [pins,map,evidence,...absent] = process.argv.slice(2);
  if (!evidence) throw new Error('USAGE');
  const report = await sourceReview(read(map,2_000_000),read(evidence,10_000_000),
    JSON.parse(read(pins,4096)),absent,{enabled:true});
  console.log(JSON.stringify(report));
} catch (error) {
  console.error('Dùng node scripts/shopmap_source_review.mjs pins.json scene.json objects.json [camera ...]');
  console.error(/^[A-Z_]+$/.test(error.message)?error.message:'INVALID_INPUT');
  process.exitCode = 1;
}
