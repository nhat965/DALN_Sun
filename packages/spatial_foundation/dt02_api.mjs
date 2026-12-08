
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, lstatSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { dt02DataPath, dt02SourceRoot, loadDT02Bundle } from './dt02_bundle.mjs';
import { dt02InBounds, dt02Scope, finiteTuple, validateDT02Objects } from './dt02_analysis.mjs';
import { createRecoveryApi } from './recovery_api.mjs';
import { loadMultiviewDiagnostic, multiviewDiagnosticPath } from './multiview_diagnostic.mjs';

const candidatePath = '/twin/dt02-candidate.json';
const projectPath = '/twin/dt02-ground.json';
const revisionFilename = /^candidate-([1-9]\d{0,8})\.json$/u;
const maximumBytes = 512 * 1024;

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const response = (res, status, value, headers) => {
  if (!res.destroyed) res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers }).end(JSON.stringify(value));
};

async function body(request) {
  if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    request.resume();
    throw new RequestError(415, 'Cần yêu cầu JSON.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maximumBytes) {
      request.resume();
      throw new RequestError(413, 'Bản chỉnh sửa vượt quá 512 KiB.');
    }
    chunks.push(chunk);
  }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new RequestError(400, 'JSON chưa hợp lệ.'); }
}

function candidateDirectory(root, bundle) {
  if (!root) return null;
  const resolved = path.resolve(root);
  const directory = realpathSync.native(resolved);
  if (!lstatSync(resolved).isDirectory() || directory !== resolved) throw new Error('DT02_CANDIDATE_DIR');
  const inside = path.relative(realpathSync.native(bundle), directory);
  if (inside === '' || (!path.isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + path.sep))) {
    throw new Error('DT02_CANDIDATE_INSIDE_EVIDENCE');
  }
  return directory;
}

function readCandidate(directory, geometry) {
  let revision = 0;
  if (directory) {
    for (const filename of readdirSync(directory)) {
      const match = revisionFilename.exec(filename);
      if (match) revision = Math.max(revision, Number(match[1]));
    }
  }
  const baseGeometryRevision = geometry.geometryRevision;
  if (revision === 0) return { revision, baseGeometryRevision, objects: geometry.objects };
  const file = path.join(directory, 'candidate-' + revision + '.json');
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > maximumBytes || realpathSync.native(file) !== file) throw new Error('DT02_CANDIDATE_FILE');
  const draft = JSON.parse(readFileSync(file, 'utf8'));
  if (draft.revision !== revision || draft.baseGeometryRevision !== baseGeometryRevision) {
    throw new RequestError(409, 'Bản chỉnh sửa thuộc bản đồ gốc khác.');
  }
  validateDT02Objects(draft.objects);
  return draft;
}

function saveCandidate(directory, geometry, payload) {
  if (!directory) throw new RequestError(503, 'Chưa cấu hình thư mục lưu bản ứng viên DT-02.');
  const current = readCandidate(directory, geometry);
  if (!Number.isSafeInteger(payload?.revision) || payload.revision < 0 || !Array.isArray(payload.objects)) {
    throw new RequestError(400, 'Thiếu revision và danh sách hình học.');
  }
  if (current.revision !== payload.revision) throw new RequestError(409, 'Revision đã đổi. Tải lại trước khi lưu.');
  let objects;
  try {
    const baseById = new Map(geometry.objects.map(object => [object.id, object]));
    const shape = object => JSON.stringify([object.label, object.type, object.coordinates, object.heightMetres]);
    objects = payload.objects.map(object => {
      const base = baseById.get(object.id);
      if (base && shape(base) === shape(object)) return base;
      return { id: object.id, label: object.label, type: object.type,
        coordinates: object.coordinates, footprint: object.coordinates, heightMetres: object.heightMetres,
        geometryStatus: object.coordinates === null ? 'UNKNOWN' : 'MANUALLY_ANNOTATED', analysisQualified: false,
        geometryRevision: 'candidate-' + (current.revision + 1), sourceSite: dt02Scope.siteId,
        coordinateFrame: dt02Scope.coordinateFrame, unit: 'metre', method: 'LOCAL_CANDIDATE_EDIT',
        provenance: 'reconstructed', intendedUse: 'VIEW_ONLY_CANDIDATE', uncertainty: { status: 'UNQUANTIFIED' },
        evidence: base ? { parentObjectId: base.id, qualification: 'CANDIDATE_GEOMETRY_NOT_VERIFIED' } : undefined };
    });
    validateDT02Objects(objects);
  } catch { throw new RequestError(422, 'Kiểm tra tên, ID, footprint và chiều cao của đối tượng.'); }
  const revision = current.revision + 1;
  const candidate = { revision, baseGeometryRevision: geometry.geometryRevision, objects };
  const text = JSON.stringify(candidate) + '\n';
  if (Buffer.byteLength(text) > maximumBytes || revision > 999_999_999) throw new RequestError(413, 'Bản chỉnh sửa quá lớn.');
  const partial = path.join(directory, randomUUID() + '.part');
  writeFileSync(partial, text, { flag: 'wx', flush: true });
  try { linkSync(partial, path.join(directory, 'candidate-' + revision + '.json')); }
  catch (error) {
    if (error.code === 'EEXIST') throw new RequestError(409, 'Revision đã đổi. Tải lại trước khi lưu.');
    throw error;
  } finally { unlinkSync(partial); }
  return candidate;
}

function projectWithPython(executable, input) {
  return new Promise((resolve, reject) => {
    const worker = path.join(dt02SourceRoot, 'packages', 'spatial_foundation', 'dt02_ground.py');
    const child = spawn(executable, ['-B', worker], {
      cwd: dt02SourceRoot, stdio: ['pipe','pipe','ignore'], windowsHide: true,
    });
    let text = '';
    const timer = setTimeout(() => child.kill(), 5000);
    child.on('error', reject);
    child.stdin.on('error', () => {});
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', value => {
      text += value;
      if (text.length > 4096) child.kill();
    });
    child.on('close', status => {
      clearTimeout(timer);
      try {
        if (status !== 0) throw new Error('DT02_PROJECTION_WORKER');
        resolve(JSON.parse(text));
      } catch (error) { reject(error); }
    });
    child.stdin.end(JSON.stringify(input));
  });
}

export function createDT02Api({ bundle, candidates, python, dataRoot, policy, multiviewDiagnostic } = {}) {
  let loaded;
  try { if (bundle) loaded = loadDT02Bundle(bundle, policy); }
  catch { /* DT-02 cannot affect the other modes. */ }
  const view = loaded?.view ?? { status: 'UNAVAILABLE', reason: 'Cần bundle Site03 DT-02 đã qua xác minh.' };
  const assets = new Map([[dt02DataPath, ['application/json; charset=utf-8', JSON.stringify(view)]]]);
  const comparison = loadMultiviewDiagnostic(multiviewDiagnostic, loaded?.view.geometry);
  assets.set(multiviewDiagnosticPath, ['application/json; charset=utf-8', JSON.stringify(comparison)]);
  const videos = new Map();
  for (const { info, replay, analysis, video } of loaded?.indexed.values() ?? []) {
    assets.set(info.replayUrl, ['application/json; charset=utf-8', JSON.stringify({ replay, analysis })]);
    videos.set(info.videoUrl, video);
  }
  const defaultPython = dataRoot && path.join(dataRoot, '.tools','python-embed','python.exe');
  const executable = python ?? (defaultPython && existsSync(defaultPython) ? defaultPython : undefined);
  const recovery = createRecoveryApi({ loaded, dataRoot, python: executable });
  let projecting = false;
  async function handle(request, res) {
    const route = request.url;
    const method = request.method;
    const allow = route === candidatePath ? ['GET','PUT'] : ['POST'];
    try {
      if (!allow.includes(method)) {
        request.resume();
        response(res, 405, { message: 'Thao tác không được hỗ trợ.' }, { Allow: allow.join(', ') });
        return;
      }
      if (!loaded) { request.resume(); response(res, 503, { message: view.reason }); return; }
      if (route === candidatePath) {
        const directory = candidateDirectory(candidates, bundle);
        const geometry = loaded.view.geometry;
        const result = method === 'GET' ? readCandidate(directory, geometry) : saveCandidate(directory, geometry, await body(request));
        response(res, 200, result);
        return;
      }
      if (!executable) {
        request.resume();
        throw new RequestError(503, 'Cần Python calibration runtime đã cài đặt.');
      }
      const payload = await body(request);
      const { cameraId, pixel, plane, sourceFrame } = payload ?? {};
      const camera = loaded.indexed.get(cameraId);
      if (!Number.isSafeInteger(sourceFrame) || !camera?.replay.frames[sourceFrame]?.processed ||
        plane !== 'z=0' || !finiteTuple(pixel, 2) ||
        pixel[0] < 0 || pixel[0] >= 896 || pixel[1] < 0 || pixel[1] >= 672) {
        throw new RequestError(400, 'Chọn điểm sàn trên khung sensor0 hợp lệ.');
      }
      if (projecting) throw new RequestError(429, 'Đang xử lý mốc trước.');
      projecting = true;
      try {
        const ground = await projectWithPython(executable, { cameraId, pixel, contract: loaded.calibration });
        if (!ground || !finiteTuple(ground.world, 3) || ground.world[2] !== 0 ||
          !dt02InBounds(ground.world) || !finiteTuple(ground.pixel, 2)) {
          throw new RequestError(422, 'Điểm ngoài miền chiếu hợp lệ.');
        }
        response(res, 200, { ...ground, sourceFrame, pts: camera.replay.frames[sourceFrame].pts });
      } finally { projecting = false; }
    } catch (error) {
      response(res, error instanceof RequestError ? error.status : 503,
        { message: error instanceof RequestError ? error.message : 'Dịch vụ hình học chưa khả dụng.' });
    }
  }
  return { assets, videos, handle: (request, res) => {
    if (recovery(request, res)) return true;
    if (request.url !== candidatePath && request.url !== projectPath) return false;
    void handle(request, res);
    return true;
  } };
}
