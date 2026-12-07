import { randomUUID } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { demoStoreConfiguration, validateStoreCameraConfig } from './store_camera_registration.mjs';

export const storeConfigurationPath = '/store/configuration.json';
export const validateConfigurationPath = '/store/configuration/validate';
const revisionFile = /^revision-([1-9][0-9]{0,14})\.json$/u;
const maximumBytes = 128 * 1024;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function storageDirectory(dataRoot, create = false) {
  let directory = realpathSync.native(dataRoot);
  for (const segment of ['reports', 'generated', 'store-configuration']) {
    directory = path.join(directory, segment);
    if (create) {
      try { mkdirSync(directory); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const stat = lstatSync(directory, { throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isDirectory() || realpathSync.native(directory) !== directory) throw new Error('Invalid configuration directory');
  }
  return directory;
}

function readCurrent(directory) {
  const revision = directory ? readdirSync(directory).reduce((latest, name) => {
    const match = revisionFile.exec(name);
    return match ? Math.max(latest, Number(match[1])) : latest;
  }, 0) : 0;
  if (revision === 0) return { revision, configuration: demoStoreConfiguration() };
  const filename = path.join(directory, `revision-${revision}.json`);
  const stat = lstatSync(filename);
  if (!stat.isFile() || stat.size > maximumBytes || realpathSync.native(filename) !== filename) throw new Error('Invalid stored configuration file');
  const configuration = JSON.parse(readFileSync(filename, 'utf8'));
  if (!validateStoreCameraConfig(configuration).valid) throw new Error('Invalid stored configuration');
  return { revision, configuration };
}

export function readStoreConfiguration(dataRoot) {
  return readCurrent(storageDirectory(dataRoot));
}

function save(dataRoot, revision, configuration) {
  const directory = storageDirectory(dataRoot, true);
  const current = readCurrent(directory);
  if (revision !== current.revision) throw new RequestError(409, 'Cấu hình đã được thay đổi. Tải bản mới trước khi lưu.');
  const next = current.revision + 1;
  if (next > 999_999_999_999_999) throw new Error('Invalid next configuration revision');
  const target = path.join(directory, `revision-${next}.json`);
  const partial = path.join(directory, `${randomUUID()}.part`);
  writeFileSync(partial, JSON.stringify(configuration) + '\n', { flag: 'wx', flush: true });
  try {
    if (storageDirectory(dataRoot) !== directory) throw new Error('Configuration directory changed');
    // Publish only a complete file and never replace a concurrent writer's revision.
    linkSync(partial, target);
  } catch (error) {
    if (error.code === 'EEXIST') throw new RequestError(409, 'Cấu hình đã được thay đổi. Tải bản mới trước khi lưu.');
    throw error;
  } finally {
    unlinkSync(partial);
  }
  return { revision: next, configuration };
}

async function readJson(request) {
  if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    request.resume();
    throw new RequestError(415, 'Yêu cầu phải dùng định dạng JSON.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maximumBytes) {
      request.resume();
      throw new RequestError(413, 'Cấu hình vượt quá 128 KiB.');
    }
    chunks.push(chunk);
  }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new RequestError(400, 'JSON cấu hình chưa hợp lệ.'); }
}

const send = (response, status, body, headers) => {
  if (!response.destroyed) response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers }).end(JSON.stringify(body));
};

// Invoked by the modern server after its loopback and same-origin checks.
export async function handleStoreConfiguration(request, response, dataRoot, route, query) {
  const isValidation = route === validateConfigurationPath;
  const allow = isValidation ? 'POST' : 'GET, PUT';
  try {
    if (query) throw new RequestError(400, 'Chọn cấu hình cửa hàng từ màn thiết lập.');
    if (!allow.split(', ').includes(request.method)) {
      request.resume();
      send(response, 405, { message: 'Thao tác không được hỗ trợ.' }, { Allow: allow });
      return;
    }
    if (request.method === 'GET') {
      send(response, 200, readStoreConfiguration(dataRoot));
      return;
    }
    const payload = await readJson(request);
    const configuration = isValidation ? payload : payload?.configuration;
    if (!isValidation && (!Number.isSafeInteger(payload?.revision) || payload.revision < 0 || Object.keys(payload).length !== 2)) {
      throw new RequestError(400, 'Thiếu phiên bản cấu hình đã tải.');
    }
    const validation = validateStoreCameraConfig(configuration);
    if (isValidation || !validation.valid) {
      send(response, isValidation ? 200 : 422, { ...validation, message: validation.valid ? undefined : 'Kiểm tra các mục cấu hình chưa hợp lệ.' });
      return;
    }
    send(response, 200, save(dataRoot, payload.revision, configuration));
  } catch (error) {
    send(response, error instanceof RequestError ? error.status : 503, {
      message: error instanceof RequestError ? error.message : 'Kho cấu hình đang không khả dụng. Thử tải lại cấu hình.',
    });
  }
}
