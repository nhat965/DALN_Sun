
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { authorizedFile } from '../replay2d/index.mjs';
import { dt02SourceRoot } from './dt02_bundle.mjs';
import { dt02InBounds, finiteTuple } from './dt02_analysis.mjs';

const inspectPath = '/twin/recovery-inspect.json';
const streamPath = '/twin/recovery-stream.ndjson';
const imagePath = /^\/twin\/recovery-image\/([a-f0-9-]{36})\/(native|rectified)\.jpg$/u;
const workerPath = path.join(dt02SourceRoot, 'packages','spatial_foundation','recovery_camera.py');
const manifest = JSON.parse(readFileSync(new URL('../../datasets/manifests/perceive-site03-scenario007.json', import.meta.url), 'utf8'));
const jsonHeaders = { 'Content-Type':'application/json; charset=utf-8' };
const send = (response, status, body) => {
  if (!response.destroyed) response.writeHead(status,jsonHeaders).end(JSON.stringify(body));
};
const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 120;

async function readRequest(request) {
  if (request.headers['content-type']?.split(';',1)[0].trim().toLowerCase() !== 'application/json') {
    request.resume();
    throw new Error('Cần yêu cầu JSON.');
  }
  const parts = [];
  let count = 0;
  for await (const part of request.iterator({ destroyOnReturn:false })) {
    count += part.length;
    if (count > 128 * 1024) {
      request.resume();
      throw new Error('Yêu cầu vượt giới hạn.');
    }
    parts.push(part);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(Buffer.concat(parts)));
}

function validObjects(objects) {
  return Array.isArray(objects) && objects.length <= 35 && objects.every(object =>
    validId(object?.id) && typeof object.analysisQualified === 'boolean' &&
    (object.heightMetres === null || Number.isFinite(object.heightMetres) && object.heightMetres >= 0 && object.heightMetres <= 10) &&
    (object.coordinates === null || Array.isArray(object.coordinates) && object.coordinates.length >= 2 &&
      object.coordinates.length <= 40 && object.coordinates.every(xy => finiteTuple(xy,2) && dt02InBounds(xy))));
}

function validLandmarks(rows) {
  return Array.isArray(rows) && rows.length <= 40 && rows.every(row =>
    validId(row?.id) && finiteTuple(row.world,3) && dt02InBounds(row.world) && row.world[2] >= 0 && row.world[2] <= 10 &&
    (row.observed == null || finiteTuple(row.observed,2) && row.observed[0] >= 0 && row.observed[0] < 896 &&
      row.observed[1] >= 0 && row.observed[1] < 672));
}

function pythonStart(python, payload) {
  const child = spawn(python, ['-B',workerPath], {
    cwd:dt02SourceRoot, windowsHide:true, stdio:['pipe','pipe','ignore'],
  });
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(payload));
  return child;
}

function readInspection(python, payload, response) {
  const child = pythonStart(python,payload);
  return new Promise((resolve,reject) => {
    const timeout = setTimeout(() => child.kill(),30000);
    const onClose = () => { if (!response.writableFinished) child.kill(); };
    response.once('close',onClose);
    const parts = [];
    let size = 0;
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 3 * 1024 * 1024) child.kill();
      else parts.push(chunk);
    });
    child.once('error',reject);
    child.once('close', code => {
      clearTimeout(timeout);
      response.removeListener('close',onClose);
      try {
        if (code !== 0) throw new Error('CAMERA_INSPECTION_WORKER');
        resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));
      } catch (error) { reject(error); }
    });
  });
}

export function createRecoveryApi({ loaded, dataRoot, python } = {}) {
  const imageCache = new Map();
  let inspecting = false;
  let streaming = false;

  function inputs(cameraId) {
    const sealed = loaded?.indexed.get(cameraId);
    const camera = manifest.cameras.find(row => row.id === cameraId);
    if (!sealed || !camera || !python) throw new Error('RECOVERY_SOURCE_UNAVAILABLE');
    const video = authorizedFile(dataRoot, manifest.root + '/' + camera.video, 64 * 1024 * 1024);
    const ffmpeg = path.resolve(dataRoot, '.tools', 'ffmpeg', 'bin', 'ffmpeg.exe');
    if (!existsSync(ffmpeg)) throw new Error('RECOVERY_FFMPEG_UNAVAILABLE');
    return { cameraId, contract: loaded.calibration, video, videoBytes:statSync(video).size,
      sourceSha256:camera.sha256, ffmpeg };
  }

  async function inspect(request,response) {
    if (request.method !== 'POST') { request.resume(); send(response,405,{ message:'Dùng POST.' }); return; }
    if (!loaded || !python) { request.resume(); send(response,503,{ message:'Cần dữ liệu và Python đã xác minh.' }); return; }
    let report;
    try { report = await readRequest(request); }
    catch { send(response,400,{ message:'Yêu cầu hình học chưa hợp lệ.' }); return; }
    const { cameraId, sourceFrame, objects, landmarks = [] } = report ?? {};
    const replay = loaded.indexed.get(cameraId)?.replay;
    if (!Number.isSafeInteger(sourceFrame) || !replay?.frames[sourceFrame]?.processed ||
      !validObjects(objects) || !validLandmarks(landmarks)) {
      send(response,422,{ message:'Kiểm tra camera, khung hợp lệ, footprint và mốc ảnh.' }); return;
    }
    if (inspecting) { send(response,429,{ message:'Đang xử lý một khung khác.' }); return; }
    inspecting = true;
    try {
      const result = await readInspection(python,{ ...inputs(cameraId), action:'INSPECT',sourceFrame,objects,landmarks },response);
      const token = randomUUID();
      imageCache.set(token,{ native:Buffer.from(result.native.image,'base64'), rectified:Buffer.from(result.rectified.image,'base64') });
      if (imageCache.size > 6) imageCache.delete(imageCache.keys().next().value);
      for (const kind of ['native','rectified']) {
        delete result[kind].image;
        result[kind].url = '/twin/recovery-image/' + token + '/' + kind + '.jpg';
      }
      send(response,200,result);
    } catch {
      send(response,503,{ message:'Không thể tạo ảnh kiểm chiếu từ nguồn Site03. Kiểm dữ liệu, FFmpeg và Python.' });
    } finally { inspecting = false; }
  }

  function stream(request,response,url) {
    if (request.method !== 'GET') { send(response,405,{ message:'Dùng GET.' }); return; }
    const cameraId = url.searchParams.get('cameraId');
    if (cameraId !== 'C0001056_v2') { send(response,422,{ message:'Lát cắt liên tục dùng camera 1056.' }); return; }
    if (streaming) { send(response,429,{ message:'Một phiên suy luận từ tệp đang chạy.' }); return; }
    let payload;
    try {
      payload = { ...inputs(cameraId), action:'FILE_STREAM_INFERENCE', count:150,
        model:authorizedFile(dataRoot,'models/yolox/0.1.1rc0/yolox_tiny.onnx',20_219_662) };
    } catch { send(response,503,{ message:'Cần video, model và công cụ local đã xác minh.' }); return; }
    streaming = true;
    let child;
    try { child = pythonStart(python,payload); }
    catch { streaming = false; send(response,503,{ message:'Không khởi động được worker.' }); return; }
    const timer = setTimeout(() => child.kill(),45000);
    // A slow response pauses stdout reads and the producer. There is no in-memory frame queue.
    response.writeHead(200,{ 'Content-Type':'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering':'no' });
    child.stdout.pipe(response,{ end:false });
    response.once('close',() => { if (child.exitCode === null) child.kill(); });
    child.once('error',() => {
      if (!response.destroyed) response.end(JSON.stringify({ type:'error', message:'Worker không khả dụng.' }) + '\n');
    });
    child.once('close',code => {
      clearTimeout(timer);
      streaming = false;
      if (response.destroyed || response.writableEnded) return;
      if (code === 0) response.end();
      else response.end(JSON.stringify({ type:'error', message:'Suy luận dừng trước khi hết đoạn kiểm.' }) + '\n');
    });
  }

  return (request,response) => {
    if (request.url === inspectPath) { void inspect(request,response); return true; }
    if (request.url.split('?',1)[0] === streamPath) {
      stream(request,response,new URL(request.url,'http://127.0.0.1'));
      return true;
    }
    const found = imagePath.exec(request.url);
    if (!found) return false;
    const bytes = imageCache.get(found[1])?.[found[2]];
    if (request.method !== 'GET' || !bytes) response.writeHead(bytes ? 405 : 404).end();
    else response.writeHead(200,{ 'Content-Type':'image/jpeg','Content-Length':bytes.length }).end(bytes);
    return true;
  };
}
