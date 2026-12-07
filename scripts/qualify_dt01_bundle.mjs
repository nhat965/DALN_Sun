import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { authorizedFile } from '../packages/replay2d/index.mjs';
import { digest } from '../packages/spatial_foundation/bundle.mjs';
import { dt01Files, sealDT01Bundle } from '../packages/spatial_foundation/dt01_replay.mjs';

const [root, ffprobe = 'ffprobe'] = process.argv.slice(2);
if (!root || process.argv.length > 4) throw new Error('Usage: node scripts/qualify_dt01_bundle.mjs <bundle-directory> [ffprobe]');
const video = authorizedFile(root, dt01Files.video, 24 * 1024 * 1024);
const videoSha256 = digest(readFileSync(video));
const result = spawnSync(ffprobe, [
  '-v', 'error', '-show_streams', '-show_frames', '-show_entries',
  'stream=codec_name,codec_type,width,height,time_base,avg_frame_rate:frame=pts', '-of', 'json', video,
], { encoding: 'utf8', timeout: 30_000, maxBuffer: 256 * 1024, windowsHide: true });
if (result.error || result.status !== 0) throw new Error('DT-01 ffprobe verification failed', { cause: result.error ?? result.stderr });
console.log(JSON.stringify({ status: 'AVAILABLE', ...sealDT01Bundle(root, JSON.parse(result.stdout), videoSha256) }, null, 2));
