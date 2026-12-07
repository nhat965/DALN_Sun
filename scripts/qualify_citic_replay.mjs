import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, linkSync, unlinkSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authorizedFile } from '../packages/replay2d/index.mjs';
import { digest, loadCITICAssets } from '../packages/spatial_foundation/bundle.mjs';
import { clipPins, frameCount, qualifyCITICReplay, videoDirectory } from '../packages/spatial_foundation/citic_replay.mjs';
import { readCITICSource } from '../packages/spatial_foundation/setup.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const executable = name => path.join(root, '.tools', 'ffmpeg', 'bin', name + (process.platform === 'win32' ? '.exe' : ''));
const ffmpeg = process.env.SMARTSTORE_FFMPEG || executable('ffmpeg');
const ffprobe = process.env.SMARTSTORE_FFPROBE || executable('ffprobe');

function execute(file, args) {
  const result = spawnSync(file, args, { encoding: 'utf8', timeout: 60000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
  if (result.status !== 0 || result.error) throw new Error(`${path.basename(file)} failed: ${result.error?.message ?? result.stderr}`);
  return result.stdout;
}

function verifyTimeline(file, width, height, count, clip) {
  const probe = JSON.parse(execute(ffprobe, ['-v', 'error', '-show_frames', '-show_streams', '-show_entries',
    'stream=codec_type,codec_name,width,height,time_base,start_pts,r_frame_rate,avg_frame_rate,sample_aspect_ratio:stream_side_data=rotation:frame=pts,media_type',
    '-of', 'json', file]));
  const video = probe.streams.filter(row => row.codec_type === 'video');
  const [stream] = video;
  const frames = probe.frames.filter(frame => frame.media_type === 'video');
  if (video.length !== 1 || (clip && probe.streams.length !== 1) || stream.codec_name !== 'h264' || stream.width !== width ||
      stream.height !== height || stream.time_base !== '1/12800' || stream.start_pts !== 0 || stream.r_frame_rate !== '25/1' ||
      stream.avg_frame_rate !== '25/1' || stream.sample_aspect_ratio !== '1:1' || stream.side_data_list?.some(item => item.rotation) ||
      frames.length !== count || frames.some((frame, index) => frame.pts !== index * 512)) throw new Error('CITIC_VIDEO_TIMELINE');
  return { width, height, frames: count, firstPts: frames[0].pts, lastPts: frames.at(-1).pts, audioStreams: probe.streams.filter(row => row.codec_type === 'audio').length };
}

function prepareDirectory(assetRoot) {
  let directory = realpathSync.native(assetRoot);
  for (const part of videoDirectory.split('/')) {
    directory = path.join(directory, part);
    try { mkdirSync(directory); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    if (realpathSync.native(directory) !== directory) throw new Error('CITIC_VIDEO_OUTPUT_REDIRECT');
  }
  return directory;
}

function renderClip(input, target, pin) {
  execute(ffmpeg, ['-v', 'error', '-nostdin', '-i', input, '-map', '0:v:0', '-frames:v', String(frameCount), '-an', '-sn', '-dn',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-pix_fmt', 'yuv420p', '-threads', '1', '-video_track_timescale', '12800',
    '-map_metadata', '-1', '-movflags', '+faststart', '-n', target]);
  verifyClipHash(target, pin);
  verifyTimeline(target, pin.width, pin.height, frameCount, true);
}

function verifyClipHash(target, pin) {
  const result = readFileSync(target);
  if (result.length !== pin.bytes || digest(result) !== pin.sha256) throw new Error('CITIC_REPRODUCED_CLIP_HASH');
}

try {
  const [flag, ...rest] = process.argv.slice(2);
  if (rest.length || (flag && flag !== '--build-clips')) throw new Error('Usage: node scripts/qualify_citic_replay.mjs [--build-clips]');
  const assetRoot = process.env.SMARTSTORE_DATA_ROOT ?? root;
  const { policy, read } = readCITICSource(root, assetRoot);
  const bundle = loadCITICAssets(assetRoot);
  const verified = [];
  const output = flag ? prepareDirectory(assetRoot) : undefined;
  for (const [id, pin] of Object.entries(clipPins)) {
    const { ref } = read(`video:${id}`);
    const input = authorizedFile(assetRoot, ref.relativePath, ref.bytes);
    const source = verifyTimeline(input, pin.width, pin.height, 4094, false);
    const relative = `${videoDirectory}/${id}.mp4`;
    const destination = output && path.join(output, `${id}.mp4`);
    if (destination && !lstatSync(destination, { throwIfNoEntry: false })) {
      const work = mkdtempSync(path.join(output, '.clip-'));
      const file = path.join(work, 'video.mp4');
      try {
        renderClip(input, file, pin);
        if (realpathSync.native(output) !== output) throw new Error('CITIC_VIDEO_OUTPUT_REDIRECT');
        try { linkSync(file, destination); } catch (error) { if (error.code !== 'EEXIST') throw error; }
      } finally {
        try { unlinkSync(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        rmdirSync(work);
      }
    }
    const selected = authorizedFile(assetRoot, relative, pin.bytes);
    verifyClipHash(selected, pin);
    const clip = verifyTimeline(selected, pin.width, pin.height, frameCount, true);
    verified.push({ id, source, clip });
  }
  const replay = qualifyCITICReplay(bundle, assetRoot);
  console.log(JSON.stringify({ provenance: 'real', clipProvenance: 'reconstructed', dataLicense: policy.dataLicense,
    ...replay.metadata, verified, mapping: bundle.view.mappingCounts }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
