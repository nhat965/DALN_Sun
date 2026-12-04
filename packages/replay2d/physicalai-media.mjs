import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveSecureAssetPath } from '../dataset_validation/secure_path.mjs';
import { POLICY, REPO_ROOT, requireScope } from '../physicalai_source/policy.mjs';

const ffprobe = fileURLToPath(new URL(`../../.tools/ffmpeg/bin/ffprobe${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
const expectedProbeHash = 'df0199f606faa88e9ad192732a7c3987acfb647663534c297772e17730611a08';

function hashOpenFile(fd) {
  const hash = createHash('sha256');
  const buffer = Buffer.alloc(1024 * 1024);
  let position = 0;
  for (let size; (size = readSync(fd, buffer, 0, buffer.length, position)) > 0; position += size) {
    hash.update(buffer.subarray(0, size));
  }
  return hash.digest('hex');
}

function stamp(fd) {
  const stat = fstatSync(fd, { bigint: true });
  if (!stat.isFile()) throw new Error('Expected a regular media file');
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

function verifyTimeline(file, frames) {
  const run = spawnSync(ffprobe, ['-v', 'error', '-read_intervals', '%+#330', '-show_frames', '-show_streams',
    '-show_entries', 'stream=codec_type,codec_name,width,height,time_base,start_pts,r_frame_rate,avg_frame_rate,sample_aspect_ratio:stream_side_data=rotation:frame=pts',
    '-of', 'json', file], { encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true });
  if (run.status !== 0 || run.error) throw new Error('FFprobe could not verify replay media');
  const probe = JSON.parse(run.stdout);
  const [stream] = probe.streams;
  if (probe.streams.length !== 1 || stream.codec_type !== 'video' || stream.codec_name !== 'h264' ||
      stream.width !== 1920 || stream.height !== 1080 || stream.time_base !== '1/15360' ||
      stream.start_pts !== 0 || stream.r_frame_rate !== '30/1' || stream.avg_frame_rate !== '30/1' ||
      ![undefined, '1:1'].includes(stream.sample_aspect_ratio) || stream.side_data_list?.some(item => item.rotation)) {
    throw new Error('Replay media stream does not match the mono capture geometry');
  }
  if (frames.some((frame, index) => probe.frames[index]?.pts !== frame.timestamp.ticks)) {
    throw new Error('Replay media timestamps differ from sealed prediction coverage');
  }
}

// Exported for HTTP and range tests. The server only calls this with verified allowlist entries.
export function servePhysicalaiMedia(request, response, media) {
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  if (request.headers['sec-fetch-site'] === 'cross-site') {
    response.writeHead(403).end();
    return;
  }
  let fd;
  try {
    fd = openSync(media.file, 'r');
    if (stamp(fd) !== media.stamp) throw new Error('Verified media changed');
  } catch {
    if (fd !== undefined) closeSync(fd);
    response.writeHead(409).end();
    return;
  }
  const range = request.headers.range;
  let start = 0;
  let end = media.size - 1;
  if (range !== undefined) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const bounded = match && match.slice(1).every(part => !part || Number.isSafeInteger(Number(part)));
    if (match?.[1]) {
      start = Number(match[1]);
      end = match[2] ? Math.min(Number(match[2]), end) : end;
    } else if (match?.[2]) {
      start = Math.max(0, media.size - Number(match[2]));
    }
    if (!bounded || (!match[1] && !match[2]) ||
        start < 0 || start >= media.size || end < start) {
      closeSync(fd);
      response.writeHead(416, { 'Content-Range': `bytes */${media.size}`, 'Accept-Ranges': 'bytes' }).end();
      return;
    }
  }
  const headers = {
    'Content-Type': 'video/mp4', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  if (range !== undefined) headers['Content-Range'] = `bytes ${start}-${end}/${media.size}`;
  response.writeHead(range === undefined ? 200 : 206, headers);
  if (request.method === 'HEAD') {
    closeSync(fd);
    response.end();
    return;
  }
  const stream = createReadStream(null, { fd, start, end, autoClose: true });
  stream.on('error', error => response.destroy(error));
  response.once('close', () => stream.destroy());
  stream.pipe(response);
}

export function loadPhysicalaiMedia(experiment) {
  requireScope(experiment.scope);
  const raw = path.join(REPO_ROOT, POLICY.raw_root);
  const root = realpathSync.native(raw);
  if (path.relative(root, raw) !== '') throw new Error('Unexpected raw media root');
  const binary = openSync(ffprobe, 'r');
  try {
    if (hashOpenFile(binary) !== expectedProbeHash) throw new Error('Unpinned FFprobe');
  } finally {
    closeSync(binary);
  }

  const allowlist = new Map();
  for (const camera of experiment.cameras) {
    const id = camera.binding.camera_id;
    if (!POLICY.camera_ids.includes(id) || camera.binding.video_id !== `video:${id}`) continue;
    const relativePath = `${id}/video.mp4`;
    const pin = POLICY.assets[relativePath];
    try {
      const resolved = resolveSecureAssetPath({ canonicalRoot: root, relativePath });
      if (!resolved.exists || path.relative(path.join(root, relativePath), resolved.canonicalPath) !== '') continue;
      const fd = openSync(resolved.canonicalPath, 'r');
      try {
        const verifiedStamp = stamp(fd);
        if (fstatSync(fd).size !== pin.size_bytes || hashOpenFile(fd) !== pin.sha256) continue;
        verifyTimeline(resolved.canonicalPath, camera.frames);
        if (stamp(fd) !== verifiedStamp) continue;
        const route = `/media/scene041/${id}.mp4`;
        allowlist.set(route, { file: resolved.canonicalPath, size: pin.size_bytes, stamp: verifiedStamp });
        camera.video_path = route;
      } finally {
        closeSync(fd);
      }
    } catch {
      // No video URL is exposed if identity, source timestamps or access cannot be verified.
    }
  }
  return allowlist;
}
