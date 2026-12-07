import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { authorizedFile } from '../replay2d/index.mjs';
import { buildCITICView, digest, MODEL_SHA, SCOPE } from './bundle.mjs';
import { buildSpatialModel } from './geometry.mjs';
import { readCITICSource } from './setup.mjs';

export const videoDirectory = 'reports/generated/ss-03-citic-video';
export const frameCount = 750;
export const canonicalManifest = 'e285ea8d05f7f754b9bf45c02a300e02f69528aed6cc4a12efd9f26160901009';
export const clipPins = {
  HallSeg: { width: 720, height: 576, bytes: 10641392, sha256: '60f8b42f66697ada54e6d7486cc0b8400d9f51ea26a40e7e791323f62a027191' },
  HallWide: { width: 1280, height: 720, bytes: 18042368, sha256: '0d23c92e5329a2ca7ecf8147573253920dbd3f9e5ce4b15867a2927725f2931a' },
};

const codeRoot = fileURLToPath(new URL('../../', import.meta.url));
const check = (condition, code) => { if (!condition) throw new Error(code); };
const equal = (value, expected) => JSON.stringify(value) === JSON.stringify(expected);

export function qualifyCITICReplay(bundle, assetRoot, { clipRoot = assetRoot, repoRoot = codeRoot } = {}) {
  check(bundle?.manifestSha256 === canonicalManifest, 'CITIC_REPLAY_MANIFEST');
  const { policy, read } = readCITICSource(repoRoot, assetRoot);
  const sourceRefs = {};
  const sourceBytes = new Map();
  const cameras = Object.keys(clipPins);
  for (const { id, path, bytes, sha256, provenance } of policy.assets) {
    if (id === 'annotation:floor') continue;
    const verified = read(id).bytes;
    if (!id.startsWith('video:')) sourceBytes.set(id, verified);
    sourceRefs[id] = { path, sha256, bytes, provenance };
  }
  const run = JSON.parse(bundle.runBytes);
  check(run.schemaVersion === 1 && equal(run.scope, SCOPE) && equal(run.sourceIndexWindow, [0, frameCount]) &&
    run.execution === 'EXECUTED_PINNED_WORKER' && run.predictionsSha256 === digest(bundle.predictionBytes) &&
    run.modelSha256 === MODEL_SHA && equal(run.sourceRefs, sourceRefs), 'CITIC_REPLAY_LINEAGE');
  const model = buildSpatialModel({ scope: SCOPE, sourceRefs, imageUrl: '/twin/citic-media/map.png',
    roomMap: JSON.parse(sourceBytes.get('layout:rooms')),
    cameraNodes: cameras.map(id => JSON.parse(sourceBytes.get(`calibration:${id}`))) });
  const rebuilt = buildCITICView({ predictions: JSON.parse(bundle.predictionBytes), model, count: frameCount, sourceRefs });
  check(equal(rebuilt, bundle.view) && bundle.assets.get(model.map.imageUrl)?.[1].equals(sourceBytes.get('layout:raster')),
    'CITIC_REPLAY_VIEW_MISMATCH');
  const videos = new Map();
  const bindings = cameras.map(id => {
    const pin = clipPins[id];
    const bytes = readFileSync(authorizedFile(clipRoot, `${videoDirectory}/${id}.mp4`, pin.bytes));
    check(bytes.length === pin.bytes && digest(bytes) === pin.sha256, 'CITIC_REPLAY_CLIP_HASH');
    const url = `/twin/citic-video/${id}.mp4`;
    videos.set(url, bytes);
    return { id, url, ...pin, sourceVideoSha256: sourceRefs[`video:${id}`].sha256,
      calibrationSha256: sourceRefs[`calibration:${id}`].sha256 };
  });
  return {
    videos,
    metadata: { schemaVersion: 1, status: 'AVAILABLE', mode: 'RESEARCH', dataMode: 'PREDICTED', scope: SCOPE,
      provenance: { sourceVideo: 'real', playbackClip: 'reconstructed', predictions: 'reconstructed' },
      manifestSha256: canonicalManifest, predictionsSha256: run.predictionsSha256, modelSha256: MODEL_SHA,
      frameWindow: [0, frameCount], cameras: bindings },
  };
}

export function serveCITICVideo(request, response, bytes) {
  const range = request.headers.range;
  let start = 0;
  let end = bytes.length - 1;
  if (range !== undefined) {
    const match = /^bytes=(\d*)-(\d*)$/u.exec(range);
    if (!match || (!match[1] && !match[2]) || match.slice(1).some(value => !Number.isSafeInteger(Number(value)))) {
      response.writeHead(416, { 'Content-Range': `bytes */${bytes.length}`, 'Accept-Ranges': 'bytes' }).end();
      return;
    }
    if (match[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else start = Math.max(0, bytes.length - Number(match[2]));
    if (start > end) {
      response.writeHead(416, { 'Content-Range': `bytes */${bytes.length}`, 'Accept-Ranges': 'bytes' }).end();
      return;
    }
  }
  const headers = { 'Content-Type': 'video/mp4', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' };
  if (range !== undefined) headers['Content-Range'] = `bytes ${start}-${end}/${bytes.length}`;
  response.writeHead(range === undefined ? 200 : 206, headers).end(request.method === 'HEAD' ? undefined : bytes.subarray(start, end + 1));
}
