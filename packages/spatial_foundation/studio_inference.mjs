import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authorizedFile } from '../replay2d/index.mjs';

const codeRoot = fileURLToPath(new URL('../../', import.meta.url));
const pin = /^[a-f0-9]{64}$/u;
const id = /^[A-Za-z0-9_-]{1,100}$/u;
const tuple = (value, size) => Array.isArray(value) && value.length === size && value.every(Number.isFinite);
const polygon = value => Array.isArray(value) && value.length >= 3 && value.length <= 128 && value.every(p => tuple(p, 2));
let active = false;

function qualifiedProjection(store, camera) {
  const c = camera.calibration;
  if (!c) return null;
  if (c.schemaVersion !== 1 || c.method !== 'GROUND_HOMOGRAPHY' ||
      !Number.isInteger(c.revision) || c.revision < 1 ||
      !pin.test(c.referenceSha256) || c.referenceSha256 !== camera.reference?.sha256 ||
      c.videoSha256 !== camera.video.sha256 || c.width !== camera.width || c.height !== camera.height ||
      !tuple(c.imageToWorld, 9) || !polygon(c.coveragePolygon)) return null;
  const floors = (store.design?.objects ?? []).filter(o =>
    ['floor', 'floor_surface', 'walkable_region'].includes(o.type))
    .map(o => o.points ?? o.coordinates);
  const bounds = store.design?.bounds;
  if (!tuple(bounds, 4) || bounds[0] >= bounds[2] || bounds[1] >= bounds[3] || !floors.every(polygon)) return null;
  return {
    revision: c.revision, imageToWorld: c.imageToWorld, coveragePolygon: c.coveragePolygon, floors, bounds,
  };
}

const send = (response, status, message) => {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify({ message }));
};

export async function streamStudioInference({ request, response, dataRoot, store, camera, videoPath, maxFrames = 150 }) {
  if (request.method !== 'POST') { send(response, 405, 'Dùng POST.'); return; }
  if (typeof store?.id !== 'string' || !id.test(store.id) || typeof camera?.id !== 'string' || !id.test(camera.id) ||
      !Number.isInteger(store.revision) || store.revision < 0 ||
      camera.sourceType !== 'local-file' || !pin.test(camera.video?.sha256) ||
      !Number.isInteger(maxFrames) || maxFrames < 1 || maxFrames > 150 ||
      ![camera.width, camera.height].every(v => Number.isInteger(v) && v >= 32 && v <= 1920) ||
      camera.width * camera.height > 1920 * 1080 ||
      !Number.isFinite(camera.fps) || camera.fps < 1 || camera.fps > 60 ||
      camera.video.width !== camera.width || camera.video.height !== camera.height ||
      !Number.isFinite(camera.video.fps) || Math.abs(camera.video.fps - camera.fps) > 0.01) {
    send(response, 422, 'Cần video cục bộ đúng camera, kích thước, tốc độ và phiên bản cấu hình.');
    return;
  }
  if (active) { send(response, 429, 'Một phiên suy luận Studio đang chạy.'); return; }

  let payload, python;
  try {
    const canonical = realpathSync.native(videoPath);
    const file = statSync(canonical);
    if (!file.isFile() || path.extname(canonical).toLowerCase() !== '.mp4' || file.size < 1 ||
        file.size > 128 * 1024 * 1024 ||
        (Number.isInteger(camera.video.bytes) && file.size !== camera.video.bytes)) {
      send(response, 422, 'Tệp MP4 vượt giới hạn hoặc đã thay đổi.');
      return;
    }
    const locate = (name, relative, limit) => process.env[name]
      ? realpathSync.native(process.env[name]) : authorizedFile(dataRoot, relative, limit);
    python = locate('SMARTSTORE_PYTHON', '.tools/python-embed/python.exe', 100 * 1024 * 1024);
    payload = {
      mode: 'FILE_STREAM_INFERENCE', storeId: store.id, revision: store.revision, cameraId: camera.id,
      runId: randomUUID(), width: camera.width, height: camera.height, fps: camera.fps, maxFrames,
      video: canonical, videoBytes: file.size, videoSha256: camera.video.sha256,
      projection: qualifiedProjection(store, camera),
      ffmpeg: locate('SMARTSTORE_FFMPEG', '.tools/ffmpeg/bin/ffmpeg.exe', 500 * 1024 * 1024),
      ffprobe: locate('SMARTSTORE_FFPROBE', '.tools/ffmpeg/bin/ffprobe.exe', 500 * 1024 * 1024),
      model: authorizedFile(dataRoot, 'models/yolox/0.1.1rc0/yolox_tiny.onnx', 20_219_662),
    };
  } catch {
    send(response, 503, 'Cần tệp, model và công cụ local đã xác minh.');
    return;
  }

  active = true;
  let child;
  try {
    child = spawn(python, ['-B', '-c',
      'import runpy,sys; sys.path.insert(0,sys.argv[1]); runpy.run_module("packages.spatial_foundation.studio_inference",run_name="__main__")',
      codeRoot], {
      cwd: codeRoot, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
    });
  } catch {
    active = false;
    send(response, 503, 'Không khởi động được worker.');
    return;
  }
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(payload));
  const timeout = setTimeout(() => child.kill(), 75_000);
  response.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no', 'Cache-Control': 'no-store',
  });
  child.stdout.pipe(response, { end: false });
  function stop() { if (child.exitCode === null) child.kill(); }
  response.once('close', stop);
  await new Promise(resolve => {
    child.once('error', () => {});
    child.once('close', code => {
      clearTimeout(timeout);
      active = false;
      response.removeListener('close', stop);
      if (!response.destroyed && !response.writableEnded) {
        if (code !== 0) response.write(JSON.stringify({ type: 'error', message: 'Suy luận dừng trước khi hết đoạn kiểm.' }) + '\n');
        response.end();
      }
      resolve();
    });
  });
}
