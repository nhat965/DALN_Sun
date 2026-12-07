
import { spawnSync } from 'node:child_process';
import { sealDT02Bundle } from '../packages/spatial_foundation/dt02_bundle.mjs';

const [root, ffprobe = 'ffprobe'] = process.argv.slice(2);
if (!root || process.argv.length > 4) throw new Error('Usage: node scripts/qualify_dt02_bundle.mjs <bundle> [ffprobe]');
const result = sealDT02Bundle(root, video => {
  const child = spawnSync(ffprobe, ['-v','error','-show_streams','-show_frames','-show_entries',
    'stream=codec_name,codec_type,width,height,time_base,avg_frame_rate:frame=pts','-of','json',video],
  { encoding: 'utf8', timeout: 30_000, maxBuffer: 512 * 1024, windowsHide: true });
  if (child.error || child.status !== 0) throw new Error('DT-02 ffprobe failed', { cause: child.error ?? child.stderr });
  return JSON.parse(child.stdout);
});
console.log(JSON.stringify({ status: 'AVAILABLE', ...result }, null, 2));
