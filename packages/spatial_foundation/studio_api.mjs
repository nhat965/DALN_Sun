import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { link, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { fitGroundHomography } from '../../frontend/src/scene/studioCalibration.mjs';
import { streamStudioInference } from './studio_inference.mjs';

const execFileAsync = promisify(execFile);
const studioRoutes = new Set(['/studio/stores', '/studio/asset', '/studio/inference']);
const token = /^[a-z0-9][a-z0-9_-]{0,63}$/u;
const assetId = /^[0-9a-f-]{36}$/u;
const types = {
  'image/jpeg': { extension: '.jpg', kind: 'reference', codecs: ['mjpeg'] },
  'image/png': { extension: '.png', kind: 'reference', codecs: ['png'] },
  'video/mp4': { extension: '.mp4', kind: 'video', codecs: ['h264', 'hevc', 'av1', 'mpeg4', 'vp9'] },
};
const acceptableGeometry = new Set(['VERIFIED', 'RECONSTRUCTED', 'MANUALLY_ANNOTATED', 'APPROXIMATE', 'UNKNOWN']);
const maxVideoBytes = 128 * 1024 * 1024;
const maxImageBytes = 12 * 1024 * 1024;
const revisionName = /^\d{8}\.json$/u;

export const isStudioRoute = pathname => studioRoutes.has(pathname);

function fail(status, message) {
  throw Object.assign(new Error(message), { studioStatus: status });
}

function requireValue(condition, message, status = 422) {
  if (!condition) fail(status, message);
}

function hash() {
  return createHash('sha256');
}

async function fileHash(file) {
  const digest = hash();
  for await (const bytes of createReadStream(file)) digest.update(bytes);
  return digest.digest('hex');
}

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
}

async function readJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}

async function list(pathname, options) {
  try { return await readdir(pathname, options); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

async function readBody(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 1024 * 1024) fail(413, 'Cấu hình vượt quá 1 MB.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { fail(400, 'Cấu hình JSON không hợp lệ.'); }
}

function scoped(value, label) {
  requireValue(typeof value === 'string' && token.test(value), label + ' phải gồm chữ thường, số, gạch ngang hoặc gạch dưới.', 400);
  return value;
}

const number = value => typeof value === 'number' && Number.isFinite(value);
const safeXY = point => Array.isArray(point) && point.length === 2 && point.every(v => number(v) && Math.abs(v) <= 10000);
const text = (value, size) => typeof value === 'string' && Boolean(value.trim()) && value.length <= size;
const vector3 = value => Array.isArray(value) && value.length === 3 && value.every(number);

function simpleFloor(points, bounds) {
  if (!points || points.length < 3) return false;
  const [x0, y0, x1, y1] = bounds;
  if (points.some(([x, y]) => x < x0 - 1e-5 || x > x1 + 1e-5 || y < y0 - 1e-5 || y > y1 + 1e-5)) return false;
  const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-5;
  const side = ([x, y], [u, v], [p, q]) => (u - x) * (q - y) - (v - y) * (p - x);
  const on = (a, b, p) => Math.abs(side(a, b, p)) < 1e-10 &&
    p.every((value, axis) => value >= Math.min(a[axis], b[axis]) && value <= Math.max(a[axis], b[axis]));
  const intersects = (a, b, c, d) =>
    (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) ||
    on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b);
  let area = 0;
  for (const [i, a] of points.entries()) {
    const next = (i + 1) % points.length;
    const b = points[next];
    if (same(a, b)) return false;
    area += a[0] * b[1] - b[0] * a[1];
    for (let j = i + 2; j < points.length; j++) {
      const other = (j + 1) % points.length;
      if (other !== i && intersects(a, b, points[j], points[other])) return false;
    }
  }
  return Math.abs(area) >= .0002;
}

function normalizeDesign(input, site03) {
  const { bounds, objects } = input ?? {};
  requireValue(Array.isArray(bounds) && bounds.length === 4 && safeXY(bounds.slice(0, 2)) && safeXY(bounds.slice(2)) &&
    bounds[2] - bounds[0] >= .1 && bounds[3] - bounds[1] >= .1, 'Khung XY theo mét không hợp lệ.');
  requireValue(Array.isArray(objects) && objects.length <= 500, 'Số lượng đối tượng phải từ 0 đến 500.');
  const ids = new Set();
  return { bounds, objects: objects.map(row => {
    const { id, label, type, coordinates, heightMetres, geometryStatus, parametric } = row ?? {};
    requireValue(text(id, 100) && !ids.has(id) && text(label, 200) && text(type, 80) &&
      acceptableGeometry.has(geometryStatus), 'Định danh hoặc loại đối tượng không hợp lệ.');
    ids.add(id);
    requireValue(coordinates === null || Array.isArray(coordinates) && coordinates.length >= 2 &&
      coordinates.length <= 128 && coordinates.every(safeXY), 'Tọa độ đối tượng không hợp lệ.');
    if (!site03 && ['floor', 'floor_surface', 'walkable_region'].includes(type)) {
      requireValue(simpleFloor(coordinates, bounds), 'Đa giác sàn phải đơn và nằm trong vùng vẽ.');
    }
    requireValue(heightMetres === null || number(heightMetres) && heightMetres >= 0 && heightMetres <= 200,
      'Chiều cao theo mét không hợp lệ.');
    if (parametric) {
      const { kind, center, width, depth, angleDegrees } = parametric;
      requireValue(text(kind, 80) && safeXY(center) && number(width) && number(depth) &&
        width >= .02 && width <= 500 && depth >= .02 && depth <= 500 && number(angleDegrees),
      'Kích thước hoặc góc của vật thể không hợp lệ.');
    }
    return { id, label, type, coordinates, heightMetres, geometryStatus, analysisQualified: false,
      ...(parametric ? { parametric } : {}) };
  }) };
}

function opticalMetadata(camera) {
  const { intrinsics, distortion, pose } = camera;
  const result = {};
  if (intrinsics) {
    const { fx, fy, cx, cy } = intrinsics;
    requireValue([fx, fy, cx, cy].every(number) && fx > 0 && fy > 0, 'Thông số nội tại không hợp lệ.');
    result.intrinsics = { fx, fy, cx, cy };
  }
  if (distortion) {
    const { model, coefficients } = distortion;
    requireValue(text(model, 100) && Array.isArray(coefficients) && coefficients.length <= 32 &&
      coefficients.every(number), 'Thông số méo ảnh không hợp lệ.');
    result.distortion = { model, coefficients };
  }
  if (pose) {
    const { position, orientationDegrees, qualification } = pose;
    requireValue(vector3(position) && vector3(orientationDegrees) && text(qualification, 300), 'Thông số pose không hợp lệ.');
    result.pose = { position, orientationDegrees, qualification };
  }
  return result;
}

async function probeAsset(dataRoot, filename, media) {
  const packaged = path.join(dataRoot, '.tools', 'ffmpeg', 'bin', 'ffprobe.exe');
  const ffprobe = process.env.SMARTSTORE_FFPROBE || (existsSync(packaged) ? packaged : 'ffprobe');
  let raw;
  try {
    const { stdout } = await execFileAsync(ffprobe, ['-v', 'error', '-protocol_whitelist', 'file',
      '-show_entries', 'stream=codec_type,codec_name,width,height,avg_frame_rate:stream_side_data=rotation:format=format_name',
      '-of', 'json', filename], { timeout: 15_000, windowsHide: true });
    raw = JSON.parse(stdout);
  } catch (error) {
    if (error.code === 'ENOENT') fail(503, 'Cần FFprobe để kiểm tra tệp camera.');
    fail(422, 'Không đọc được media camera.');
  }
  const video = raw.streams?.filter(row => row.codec_type === 'video');
  const stream = video?.[0];
  const format = raw.format?.format_name?.split(',') ?? [];
  requireValue(video?.length === 1 && media.codecs.includes(stream.codec_name) &&
    Number.isInteger(stream.width) && Number.isInteger(stream.height) && stream.width >= 16 && stream.height >= 16 &&
    stream.width <= 7680 && stream.height <= 4320 &&
    !stream.side_data_list?.some(item => item.rotation), 'Codec, kích thước hoặc hướng xoay của media chưa hỗ trợ.');
  const [frames, interval] = (stream.avg_frame_rate ?? '').split('/').map(Number);
  const fps = frames / interval;
  if (media.kind === 'video') {
    requireValue(format.includes('mp4') && number(fps) && fps > 0 && fps <= 240, 'Video cần container MP4 có FPS hợp lệ.');
    return { width: stream.width, height: stream.height, fps };
  }
  return { width: stream.width, height: stream.height };
}

export function createStudioHandler(dataRoot, stateRoot = process.env.SMARTSTORE_STUDIO_ROOT ||
  path.join(dataRoot, 'reports', 'generated', 'studio-local')) {
  const studioRoot = path.resolve(stateRoot);
  const assets = (store, camera) => path.join(studioRoot, 'assets', store, camera);
  const revisions = store => path.join(studioRoot, 'stores', store);
  const latest = async (store) => {
    const names = (await list(revisions(store))).filter(name => revisionName.test(name)).sort();
    return names.length ? readJson(path.join(revisions(store), names.at(-1))) : undefined;
  };
  const assetMetadata = async (store, camera, id) => {
    requireValue(typeof id === 'string' && assetId.test(id), 'Mã tệp camera không hợp lệ.', 400);
    const entry = await readJson(path.join(assets(store, camera), id + '.json'));
    requireValue(entry, 'Không tìm thấy tệp thuộc camera này.', 404);
    const media = types[entry.contentType];
    requireValue(media && entry.asset?.id === id, 'Thông tin lưu tệp bị lỗi.', 500);
    return { ...entry, path: path.join(assets(store, camera), id + media.extension), kind: media.kind };
  };

  async function normalizeCamera(storeId, draft, previous, design) {
    const id = scoped(draft?.id, 'Camera ID');
    requireValue(draft.sourceType === 'local-file', 'Studio hỗ trợ camera từ tệp cục bộ.');
    const attachments = {};
    for (const kind of ['reference', 'video']) {
      if (!draft[kind]) continue;
      const source = await assetMetadata(storeId, id, draft[kind].id);
      requireValue(source.kind === kind, 'Tệp sai loại.');
      attachments[kind] = source.asset;
    }
    const { reference, video } = attachments;
    const width = video?.width ?? reference?.width ?? draft.width;
    const height = video?.height ?? reference?.height ?? draft.height;
    const fps = video?.fps ?? draft.fps;
    requireValue(Number.isInteger(width) && width >= 16 && width <= 7680 && Number.isInteger(height) &&
      height >= 16 && height <= 4320 && number(fps) && fps > 0 && fps <= 240, 'Độ phân giải hoặc FPS không hợp lệ.');
    requireValue(typeof draft.coverageNotes === 'string' && draft.coverageNotes.length <= 1000, 'Ghi chú vùng phủ quá dài.');
    let calibration;
    if (draft.calibration) {
      const submitted = draft.calibration;
      requireValue(reference?.sha256 && submitted.referenceSha256 === reference.sha256 &&
        submitted.width === reference.width && submitted.height === reference.height,
      'Hiệu chuẩn phải khớp ảnh tham chiếu của camera.');
      if (submitted.videoSha256 !== undefined) {
        requireValue(video?.sha256 && submitted.videoSha256 === video.sha256 &&
          video.width === reference.width && video.height === reference.height,
        'Hiệu chuẩn video phải khớp SHA-256 và lưới pixel của ảnh tham chiếu.');
      }
      let fit;
      try { fit = fitGroundHomography(submitted.landmarks, { width: reference.width, height: reference.height, bounds: design.bounds }); }
      catch (error) { fail(422, error.message); }
      const calibrationInput = { ...fit, schemaVersion: 1, method: 'GROUND_HOMOGRAPHY',
        width: reference.width, height: reference.height, landmarks: submitted.landmarks, referenceSha256: reference.sha256,
        ...(submitted.videoSha256 ? { videoSha256: video.sha256 } : {}) };
      const prev = previous?.calibration;
      const same = prev && prev.referenceSha256 === calibrationInput.referenceSha256 &&
        prev.videoSha256 === calibrationInput.videoSha256 && JSON.stringify(prev.landmarks) === JSON.stringify(calibrationInput.landmarks);
      const revision = same ? prev.revision : (previous?.calibrationRevisionCounter ?? prev?.revision ?? 0) + 1;
      calibration = { ...calibrationInput, revision };
    }
    return { id, sourceType: 'local-file', width, height, fps, coverageNotes: draft.coverageNotes, ...opticalMetadata(draft),
      ...attachments, ...(calibration ? { calibration } : {}),
      calibrationRevisionCounter: calibration?.revision ?? previous?.calibrationRevisionCounter ?? previous?.calibration?.revision ?? 0 };
  }

  async function save(request, response) {
    const draft = await readBody(request);
    const id = scoped(draft?.id, 'Store ID');
    const previous = await latest(id);
    requireValue(draft.revision === (previous?.revision ?? 0), 'Đã có bản lưu mới. Mở lại cửa hàng trước khi ghi đè.', 409);
    const { name, schemaVersion, provenance, workflow, coordinateSystem, site03 } = draft;
    requireValue(schemaVersion === 1 && text(name, 120) && ['real', 'synthetic', 'reconstructed'].includes(provenance) &&
      ['measured', 'camera-assisted', 'site03-candidate'].includes(workflow), 'Cấu hình cửa hàng không hợp lệ.');
    const isSite03 = workflow === 'site03-candidate';
    requireValue(coordinateSystem?.unit === 'metre' && coordinateSystem.floorZ === 0 &&
      coordinateSystem.frame === (isSite03 ? 'dataset_world' : 'store-local-xy'), 'Quy ước tọa độ không hợp lệ.');
    requireValue(isSite03 ? provenance === 'reconstructed' && text(site03?.baseGeometryRevision, 100) &&
      (site03.candidateRevision === undefined || text(site03.candidateRevision, 100)) : site03 === undefined && provenance !== 'reconstructed',
    'Nguồn hình học và chế độ Studio không khớp.');
    requireValue(!previous || previous.provenance === provenance && previous.workflow === workflow &&
      JSON.stringify(previous.site03) === JSON.stringify(site03), 'Nguồn cửa hàng đã lưu không thể thay đổi.');
    const design = normalizeDesign(draft.design, isSite03);
    requireValue(Array.isArray(draft.cameras) && draft.cameras.length <= 24 &&
      draft.cameras.length === new Set(draft.cameras.map(row => row?.id)).size, 'Danh sách camera không hợp lệ hoặc bị trùng.');
    requireValue(!isSite03 || !draft.cameras.length, 'Ứng viên Site03 sử dụng tuyến replay nghiên cứu theo đúng camera gốc.');
    const cameras = await Promise.all(draft.cameras.map(row =>
      normalizeCamera(id, row, previous?.cameras.find(item => item.id === row.id), design)));
    const revision = draft.revision + 1;
    const snapshot = { id, revision, name: name.trim(), schemaVersion: 1, provenance, workflow, coordinateSystem,
      design, cameras, ...(site03 ? { site03 } : {}) };
    const folder = revisions(id);
    await mkdir(folder, { recursive: true });
    const temporary = path.join(folder, '.' + randomUUID() + '.tmp');
    try {
      await writeFile(temporary, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' });
      await link(temporary, path.join(folder, String(revision).padStart(8, '0') + '.json'));
    } catch (error) {
      if (error.code === 'EEXIST') fail(409, 'Đã có phiên khác lưu revision này. Mở lại cửa hàng để tiếp tục.');
      throw error;
    } finally { await rm(temporary, { force: true }); }
    json(response, 200, snapshot);
  }

  async function upload(request, response, query) {
    const store = scoped(query.get('storeId'), 'Store ID');
    const camera = scoped(query.get('cameraId'), 'Camera ID');
    const contentType = request.headers['content-type'];
    const media = types[contentType];
    requireValue(media && media.kind === query.get('kind'), 'Chọn ảnh JPEG/PNG hoặc video MP4 phù hợp.', 415);
    const limit = media.kind === 'video' ? maxVideoBytes : maxImageBytes;
    requireValue(Number(request.headers['content-length']) <= limit, 'Tệp vượt giới hạn upload.', 413);
    const provenance = query.get('provenance') ?? 'real';
    requireValue(['real', 'synthetic'].includes(provenance), 'Nguồn tệp camera không hợp lệ.');
    const filename = query.get('name');
    requireValue(text(filename, 180) && !/[\\/]/u.test(filename), 'Tên tệp không hợp lệ.', 400);
    const folder = assets(store, camera);
    await mkdir(folder, { recursive: true });
    const id = randomUUID();
    const temp = path.join(folder, '.' + id + media.extension);
    const output = path.join(folder, id + media.extension);
    const digest = hash();
    let total = 0;
    let ready = false;
    const meter = new Transform({
      transform(chunk, _, callback) {
        total += chunk.length;
        if (total > limit) { callback(Object.assign(new Error('Tệp vượt giới hạn upload.'), { studioStatus: 413 })); return; }
        digest.update(chunk);
        callback(null, chunk);
      },
    });
    try {
      await pipeline(request, meter, createWriteStream(temp, { flags: 'wx' }));
      const metadata = await probeAsset(dataRoot, temp, media);
      const asset = { id, name: filename, provenance, bytes: total, sha256: digest.digest('hex'), ...metadata,
        url: '/studio/asset?' + new URLSearchParams({ storeId: store, cameraId: camera, id }) };
      await rename(temp, output);
      await writeFile(path.join(folder, id + '.json'), JSON.stringify({ asset, contentType }), { flag: 'wx' });
      ready = true;
      json(response, 201, asset);
    } finally {
      await rm(temp, { force: true });
      if (!ready) await rm(output, { force: true });
    }
  }

  async function serveAsset(request, response, query) {
    const store = scoped(query.get('storeId'), 'Store ID');
    const camera = scoped(query.get('cameraId'), 'Camera ID');
    const asset = await assetMetadata(store, camera, query.get('id'));
    const { size } = await stat(asset.path);
    const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/u);
    const headers = { 'Content-Type': asset.contentType, 'Accept-Ranges': 'bytes' };
    let start = 0, end = size - 1;
    if (range) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(end, Number(range[2]));
      if (start > end) { response.writeHead(416, { 'Content-Range': 'bytes */' + size }).end(); return; }
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
    }
    headers['Content-Length'] = end - start + 1;
    response.writeHead(range ? 206 : 200, headers);
    await pipeline(createReadStream(asset.path, { start, end }), response);
  }

  async function inference(request, response, query) {
    const store = await latest(scoped(query.get('storeId'), 'Store ID'));
    const id = scoped(query.get('cameraId'), 'Camera ID');
    requireValue(store && store.revision === Number(query.get('revision')), 'Chọn revision cửa hàng đã lưu.', 409);
    const camera = store.cameras.find(row => row.id === id);
    requireValue(camera?.video, 'Camera chưa có video đã lưu.', 404);
    const video = await assetMetadata(store.id, id, camera.video.id);
    requireValue(video.asset.sha256 === camera.video.sha256 && await fileHash(video.path) === camera.video.sha256,
      'Nội dung video đã thay đổi từ khi cấu hình được lưu.', 409);
    if (camera.calibration?.videoSha256) {
      const reference = await assetMetadata(store.id, id, camera.reference.id);
      requireValue(await fileHash(reference.path) === camera.calibration.referenceSha256, 'Ảnh hiệu chuẩn đã thay đổi.', 409);
    }
    const maxFrames = Number(query.get('maxFrames') ?? 150);
    requireValue(Number.isInteger(maxFrames) && maxFrames >= 1 && maxFrames <= 150, 'Chọn từ 1 đến 150 khung hình.');
    await streamStudioInference({ request, response, dataRoot, store, camera, videoPath: video.path, maxFrames });
  }

  return async (request, response, pathname, queryString) => {
    const query = new URLSearchParams(queryString);
    try {
      if (pathname === '/studio/inference' && request.method === 'POST') return await inference(request, response, query);
      if (pathname === '/studio/asset' && request.method === 'POST') return await upload(request, response, query);
      if (pathname === '/studio/asset' && request.method === 'GET') return await serveAsset(request, response, query);
      if (pathname === '/studio/stores' && request.method === 'PUT') return await save(request, response);
      if (pathname === '/studio/stores' && request.method === 'GET') {
        if (query.has('storeId')) {
          const snapshot = await latest(scoped(query.get('storeId'), 'Store ID'));
          requireValue(snapshot, 'Chưa có bản lưu cho cửa hàng này.', 404);
          return json(response, 200, snapshot);
        }
        const entries = await list(path.join(studioRoot, 'stores'), { withFileTypes: true });
        const stores = await Promise.all(entries.filter(row => row.isDirectory() && token.test(row.name)).map(row => latest(row.name)));
        return json(response, 200, stores.filter(Boolean).map(({ id, name, revision, provenance, workflow }) =>
          ({ id, name, revision, provenance, workflow })));
      }
      fail(405, 'Phương thức không hỗ trợ.');
    } catch (error) {
      if (response.destroyed || response.writableEnded) return;
      if (response.headersSent) { response.destroy(); return; }
      if (!error.studioStatus) console.error('Studio request:', error);
      json(response, error.studioStatus ?? 500, { error: error.studioStatus ? error.message : 'Không thể hoàn tất thao tác Studio.' });
    }
  };
}
