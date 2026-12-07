import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { authorizedFile } from '../replay2d/index.mjs';
import { computeBehavior } from './behavior_metrics.mjs';
import { digest } from './bundle.mjs';

export const dt01DataPath = '/twin/dt01.json';
export const dt01VideoPath = '/twin/dt01-video.mp4';
export const dt01Files = {
  geometry: 'spatial-model.json',
  replay: 'camera-replay.json',
  video: 'site03-C0001056_v2-sensor0.mp4',
};
const sealName = 'dt01-bundle.json';
const scope = {
  siteId: 'site03', sceneId: 'site03_scene03', sessionId: '007_site03_sparse_tracks',
  cameraId: 'C0001056_v2', sensorId: 'sensor0', coordinateFrame: 'dataset_world',
};
const bounds = [-6, -3, 3, 10];
const dimensions = [896, 672];
const timebase = { numerator: 1, denominator: 15360 };
const ticksPerFrame = 1024;
const frameCount = 90;
const sourcePins = {
  sourceVideoSha256: 'f761eba90c9a470618a85032d0245a9b883609b882a35e3c1f2b4c42d667e048',
  calibrationSha256: '80958186d2addb698e5c9ade2cad09ace7939cae149f6d45560e978684f5ff0c',
  sceneCalibrationSha256: '32a986770ecccca5e15225f62d52ce1b3ca21bbd592d2cb02a5c7deef5ec047b',
  modelSha256: '427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7',
};
const check = (value, code) => { if (!value) throw new TypeError(code); };
const numbers = (value, count) => Array.isArray(value) && value.length === count && value.every(Number.isFinite);
const inBounds = (x, y) => x >= bounds[0] && x <= bounds[2] && y >= bounds[1] && y <= bounds[3];
const digestFile = bytes => ({ sha256: digest(bytes), bytes: bytes.length });
const sameScope = value => Object.entries(scope).every(([name, expected]) => value?.[name] === expected);
const parse = bytes => JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/u, ''));

function readBundleFiles(root) {
  const limits = { geometry: 128 * 1024, replay: 2 * 1024 * 1024, video: 24 * 1024 * 1024 };
  return Object.fromEntries(Object.entries(dt01Files).map(([kind, name]) => [
    kind, readFileSync(authorizedFile(root, name, limits[kind])),
  ]));
}

function validateGeometry(geometry) {
  check(geometry.schemaVersion === 1 && sameScope(geometry.scope) && geometry.scope.unit === 'metre' &&
    numbers(geometry.bounds, 4) && geometry.bounds.every((value, index) => value === bounds[index]), 'DT01_GEOMETRY_SCOPE');
  check(Array.isArray(geometry.objects) && geometry.objects.length > 0 && geometry.objects.length <= 128, 'DT01_GEOMETRY_OBJECTS');
  check(new Set(geometry.objects.map(object => object.id)).size === geometry.objects.length, 'DT01_GEOMETRY_IDS');
  for (const object of geometry.objects) {
    const evidence = object.evidence;
    check(typeof object.id === 'string' && object.id.length > 0 && typeof object.type === 'string' &&
      ['real', 'reconstructed'].includes(object.provenance) && Array.isArray(object.coordinates) &&
      object.coordinates.length >= 2 && object.coordinates.length <= 128 &&
      object.coordinates.every(point => numbers(point, 2) && inBounds(...point)) &&
      (object.heightMetres === null || (Number.isFinite(object.heightMetres) && object.heightMetres >= 0)),
    'DT01_GEOMETRY_OBJECT');
    check(evidence?.cameraId === scope.cameraId && evidence.sensorId === scope.sensorId &&
      Number.isSafeInteger(object.referenceFrame) && object.referenceFrame >= 0 && object.referenceFrame < frameCount &&
      evidence.sourceFrameIndex === object.referenceFrame && evidence.pts === object.referenceFrame * ticksPerFrame,
    'DT01_GEOMETRY_REFERENCE');
  }
  check(Array.isArray(geometry.cameras) && geometry.cameras.some(camera =>
    camera.id === scope.cameraId && camera.sensorId === scope.sensorId && numbers(camera.position, 3)), 'DT01_CAMERA_POSE');
}

function validateReplay(replay, video) {
  check(replay.schemaVersion === 1 && replay.mode === 'FILE_REPLAY' && sameScope(replay) &&
    replay.clipFilename === dt01Files.video && replay.width === dimensions[0] && replay.height === dimensions[1] &&
    replay.nativeTimebase?.numerator === timebase.numerator && replay.nativeTimebase?.denominator === timebase.denominator &&
    Array.isArray(replay.frames) && replay.frames.length === frameCount, 'DT01_REPLAY_SCOPE');
  check(replay.evidence?.actualInference === true && replay.evidence.sourceProvenance === 'real' &&
    replay.evidence.predictionsProvenance === 'reconstructed' && replay.evidence.clipBytes === video.bytes &&
    replay.evidence.clipSha256 === video.sha256 &&
    Object.entries(sourcePins).every(([name, pin]) => replay.evidence[name] === pin), 'DT01_REPLAY_LINEAGE');
  for (const [index, frame] of replay.frames.entries()) {
    check(frame.index === index && frame.pts === index * ticksPerFrame && frame.playbackPts === frame.pts &&
      Number.isFinite(frame.playbackSeconds) && Math.abs(frame.playbackSeconds - index / 15) < 1e-6 &&
      Array.isArray(frame.boxes) && frame.boxes.length <= 300, 'DT01_FRAME_TIMELINE');
    const seen = new Set();
    for (const { xyxy, score, localId, floorPoint } of frame.boxes) {
      check(numbers(xyxy, 4) && xyxy[0] >= 0 && xyxy[1] >= 0 && xyxy[2] <= replay.width && xyxy[3] <= replay.height &&
        xyxy[0] < xyxy[2] && xyxy[1] < xyxy[3] && Number.isFinite(score) && score >= 0 && score <= 1, 'DT01_BOX');
      if (localId !== null) {
        check(typeof localId === 'string' && localId.length > 0 && localId.length <= 96 && !seen.has(localId), 'DT01_TRACK_ID');
        seen.add(localId);
      }
      // Ray-plane intersection is susceptible to sub-nanometre floating-point residue.
      check(floorPoint === null || (localId !== null && numbers(floorPoint, 3) &&
        Math.abs(floorPoint[2]) <= 1e-9 && inBounds(floorPoint[0], floorPoint[1])), 'DT01_GROUND_POINT');
    }
  }
}

function videoTimingMatches(probe) {
  const [stream] = probe.streams ?? [];
  return probe.streams?.length === 1 && stream.codec_type === 'video' && stream.codec_name === 'h264' &&
    stream.width === dimensions[0] && stream.height === dimensions[1] &&
    stream.time_base === '1/15360' && stream.avg_frame_rate === '15/1' &&
    probe.frames?.length === frameCount && probe.frames.every((frame, index) => frame.pts === index * ticksPerFrame);
}

export function sealDT01Bundle(root, probe, videoSha256) {
  const files = readBundleFiles(root);
  const entries = Object.fromEntries(Object.entries(files).map(([kind, bytes]) => [kind, digestFile(bytes)]));
  validateGeometry(parse(files.geometry));
  validateReplay(parse(files.replay), entries.video);
  check(videoTimingMatches(probe) && entries.video.sha256 === videoSha256, 'DT01_VIDEO_TIMELINE');
  const seal = {
    schemaVersion: 1, scope, frameCount, ticksPerFrame, timebase,
    entries,
  };
  writeFileSync(path.join(root, sealName), JSON.stringify(seal, null, 2) + '\n', { flag: 'wx' });
  return seal;
}

function computeReplayHeat(replay) {
  const byId = new Map();
  for (const frame of replay.frames) {
    for (const { localId, floorPoint } of frame.boxes) {
      if (!floorPoint) continue;
      if (!byId.has(localId)) byId.set(localId, []);
      byId.get(localId).push({ frame: frame.index, state: 'OBSERVED', position: floorPoint, segment: 0 });
    }
  }
  const [x0, y0, x1, y1] = bounds;
  const result = computeBehavior({
    scope: { ...scope, timebase, ticksPerFrame, maxFrame: frameCount },
    bounds, coverage: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], zones: [],
    tracks: [...byId].map(([id, points]) => ({ id, points })),
    frames: replay.frames.map(frame => ({ index: frame.index, processed: true, detections: frame.boxes.length })),
    capabilities: { footfall: { status: 'NOT_EVALUATED' } },
  }, { start: 0, end: frameCount, cellSize: 0.5 });
  return {
    cellSize: result.heatmap.cellSize,
    cells: result.heatmap.cells.map(({ x, y, seconds }) => ({ x, y, personSeconds: seconds })),
    maxValue: result.heatmap.max, seconds: result.heatmap.seconds, unit: 'track-seconds',
    eligiblePairs: result.quality.eligiblePairs,
  };
}

export function loadDT01Bundle(root) {
  const seal = parse(readFileSync(authorizedFile(root, sealName, 8192)));
  check(seal.schemaVersion === 1 && sameScope(seal.scope) && seal.frameCount === frameCount &&
    seal.ticksPerFrame === ticksPerFrame && seal.timebase?.numerator === timebase.numerator &&
    seal.timebase?.denominator === timebase.denominator, 'DT01_SEAL_SCOPE');
  const files = readBundleFiles(root);
  for (const [kind, bytes] of Object.entries(files)) {
    const pin = seal.entries?.[kind];
    check(pin?.bytes === bytes.length && pin.sha256 === digest(bytes), 'DT01_BUNDLE_INTEGRITY');
  }
  const geometry = parse(files.geometry);
  const replay = parse(files.replay);
  validateGeometry(geometry);
  validateReplay(replay, seal.entries.video);
  const heat = computeReplayHeat(replay);
  return {
    view: { status: 'AVAILABLE', geometry, replay: { ...replay, videoUrl: dt01VideoPath }, heat },
    video: files.video,
  };
}
